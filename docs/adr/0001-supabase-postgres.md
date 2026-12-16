# ADR 0001: Move bot storage from JSON files to Supabase PostgreSQL

- **Status:** Proposed (design only — no code or live migration applied)
- **Date:** 2026-12-16
- **Task:** IRIS-P1-SCHEMA
- **Author:** System Architect (design), for Tech Lead review

## Context

`iris-manager-bot` currently persists all state as whole-file JSON blobs under
`database/`:

| File | Shape | In repo? |
|---|---|---|
| `categories.json` | `{ items: [...] }` | yes |
| `products.json` | `{ items: [...] }` | yes |
| `decorations.json` | `{ decorations: [...] }` | yes |
| `data.json` | flat kv object (`lastFeedbackEmbed`, `qrCounter`) | yes |
| `orders.json` | `{ orders: [...] }` | no — gitignored (not in git); real file supplied locally and verified by Tech Lead, see Risk #2 |

Roughly 42 files (slash commands under `slashCommands/`, duplicated legacy
`!`-prefix commands under `commands/`, event/button/modal/select handlers,
`utils/warrantyUtils.js`, `utils/warrantyAutoCheck.js`, `utils/commandHelpers.js`,
`tool/collectFeedback.js`) each `fs.readFile`/`fs.writeFile` the *entire* file
on every read or mutation. This has no locking, no transactions, and no
concurrency control — two interactions that race (e.g. two staff editing
`orders.json` at once) can silently drop one write. There is also no backup,
replication, or query capability (e.g. the warranty-eligibility sweep and the
leaderboard both load *every* order into memory and filter/aggregate in JS).

A second, unrelated ticket module (new scope, clean-room from
`ticket-feature-spec.md` only — see risk below) is being added on top of this
same storage layer and needs the same durability/concurrency properties from
day one, so this ADR also covers its schema's storage engine.

Out of scope for this ADR/task: writing the repository-layer code that talks
to Postgres, running `npm install`, or applying any migration to a live
Supabase project. This is schema design handed to a Backend task.

## Decision

**Use `pg` (node-postgres) with raw parameterized SQL and version-controlled
migration files, not `@supabase/supabase-js`.** This confirms Tech Lead's
lean in the task brief.

### Options considered

| | `pg` (direct Postgres, SQL migrations) | `@supabase/supabase-js` (PostgREST) |
|---|---|---|
| Transactions | Native (`BEGIN`/`COMMIT`, `pool.connect()` + client) — needed for multi-row warranty sweeps and future ticket-claim races | Not supported for multi-statement atomicity; each call is one PostgREST request |
| Query shape | Arbitrary SQL — matches existing access patterns (filter by `userId`+`hasFeedback`, `GROUP BY userId`, range scans for the auto-check sweep) | PostgREST query builder; aggregates/`GROUP BY` are awkward (need DB views/RPC anyway) |
| RLS interaction | Bot connects as a normal DB role; RLS can be fully bypassed by role grants without needing policies | RLS is the *primary* access-control mechanism for PostgREST; since the bot is server-side and trusted, this adds a layer (policies) solely to defend against a request path the bot doesn't use (anon/public REST) |
| Realtime/Storage | Not needed — no feature in the current or planned scope uses Supabase Realtime or Storage (images already go to catbox.moe) | Would be the only reason to prefer this client, and it's unused |
| Migrations | Plain `.sql` files, run with `psql`/`supabase db push`/any Postgres tool — portable, diffable, reviewable | Same SQL files still required underneath; the JS client doesn't generate schema |
| Dependency footprint | `pg` only | `@supabase/supabase-js` (pulls in `postgrest-js`, `realtime-js`, `storage-js` the bot won't use) |

**Decision: `pg`.** The bot is a single trusted backend process, not a
browser client — PostgREST's RLS-centric request model solves a problem
(untrusted public clients) the bot doesn't have, while costing native
transactions the bot does need (warranty batch updates, future ticket
claim/unclaim race protection).

## Connection & pooling

- Connect through **Supabase's connection pooler**, not the direct
  `db.<ref>.supabase.co:5432` endpoint. Supabase's direct endpoint is
  IPv6-only by default; most hosting environments (incl. typical VPS/Docker
  hosts) are IPv4-only, so the direct endpoint will fail to resolve/connect
  unless the project has the paid IPv4 add-on.
- Use the **Session pooler** (`<project>.pooler.supabase.com:5432`), not the
  Transaction pooler (`:6543`). Rationale: the bot is one long-running Node
  process (not serverless/multi-instance), so there's no benefit to
  Transaction mode's aggressive connection multiplexing, and Session mode
  preserves full `pg` feature support (prepared statements via `pg`'s own
  statement cache, advisory locks if ever needed for the ticket
  claim/unclaim race) that Transaction mode restricts.
- `pg.Pool` with a small `max` (e.g. 5) — one Discord bot process with
  bursty, low-concurrency writes doesn't need a large pool, and Supabase's
  pooler itself caps total backend connections per project.
- Connection string goes in `DATABASE_URL` in `.env` only, following the
  project's existing `.env.example` pattern (see `.env.example`'s
  `SEPAY_*`/`WARRANTY.*` keys for precedent). Add a `DATABASE_URL=` line with
  a placeholder to `.env.example`; never commit a real value.

## Secrets handling

- `.env` is already gitignored in this repo (confirmed for `database/orders.json`;
  same pattern applies). `DATABASE_URL` (containing the DB role's password)
  lives there only.
- The Supabase **`service_role` key is not used at all** — `pg` authenticates
  as a native Postgres role, not through Supabase's API layer, so there is no
  service-role JWT to manage or leak.
- **Do not connect as the default `postgres` superuser.** Create a dedicated
  least-privilege role (e.g. `iris_bot`) at provisioning time with `GRANT`
  limited to `SELECT, INSERT, UPDATE, DELETE` on the application tables in
  `public` (no `DROP`/`ALTER`/`CREATE` at runtime — migrations are applied
  out-of-band by a human/CI with a separate, more privileged role). This is a
  provisioning step for whoever applies the migration (not performed in this
  task), noted here so it isn't lost.

## Row Level Security (RLS) stance

- `ENABLE ROW LEVEL SECURITY` is turned on for every table in both migration
  files, **with zero policies defined** (default-deny for PostgREST/anon
  paths). The bot's `pg` connection authenticates as the `iris_bot` database
  role directly and is **not subject to RLS policy evaluation the way the
  `anon`/`authenticated` PostgREST roles are** — RLS only restricts rows a
  role can see when policies specifically target that role; a role with
  direct table grants and no opposing policy still has full access via plain
  SQL unless `FORCE ROW LEVEL SECURITY` is also set.
- Rationale: the project's `security.md` rule mandates RLS "where applicable"
  as defense-in-depth. Since this bot never exposes a Supabase anon/public
  key to any client (no browser, no PostgREST usage), RLS enablement here is
  a safety net in case that assumption ever changes (e.g. someone later adds
  a web dashboard using `supabase-js` against the same project) — it costs
  nothing today and prevents an accidental future anon-key leak from exposing
  data.
- No `authenticated`/`anon` policies are created because there is no
  Supabase Auth user model in this bot (Discord IDs are not Supabase Auth
  UIDs).

## View security (Tech Lead review fix, blocking)

RLS on the base tables is not sufficient by itself once views exist on top
of them:

- **Views run with the view owner's rights, not the querying role's**, by
  default in Postgres — a `SELECT` against `order_customer_stats` or
  `ticket_stats` executes the underlying query as whoever owns the view
  (typically the migration-applying role), which **bypasses the RLS policy
  check that would otherwise apply to that role on `orders`/`tickets`**.
- **Supabase grants `anon`/`authenticated` default privileges on new
  public-schema objects.** Combined with the above, an unpatched view would
  let anyone holding the project's public `anon` key read
  `order_customer_stats` (per-user total spend) via the PostgREST API, even
  though the bot never uses that API path itself and RLS is enabled
  everywhere else.
- **Fix, applied in both migration files:**
  1. Both views (`order_customer_stats`, `ticket_stats`) are created
     `WITH (security_invoker = true)` (Postgres 15+), so they run with the
     querying role's own rights/RLS instead of the owner's.
  2. Each migration file ends with an explicit
     `REVOKE ALL ... FROM PUBLIC, anon, authenticated` covering every table,
     view, and identity/standalone sequence it creates. This closes the
     Supabase default-grant gap directly, independent of (1), and independent
     of whether `FORCE ROW LEVEL SECURITY` is ever set on a table.
- The bot's own `iris_bot` role is unaffected by either change — it is never
  a member of `anon`/`authenticated` and is granted access explicitly at
  provisioning time (see Secrets handling above), not through Supabase's
  default public-schema grants.

## Migration & rollback plan

1. **Schema first, no data moved yet:** apply `0001_store.sql` and
   `0002_tickets.sql` to a new/empty Supabase project (or a scratch schema)
   — this task does not do this; it only authors the SQL.
2. **Idempotent backfill (future Backend task):** a one-off script reads each
   JSON file and `INSERT ... ON CONFLICT (id) DO UPDATE` (or `ON CONFLICT
   (order_id) DO UPDATE` for orders) using the **existing JSON `id`/`orderId`
   values as the primary key**, so the import can be re-run safely and never
   duplicates rows. `orders.json` is not in this repo; the Backend task must
   source it from wherever the running bot instance keeps it (confirm path
   with Tech Lead/DevOps before writing the import script — flagged as a
   dependency, not guessed here).
3. **Expand/contract cutover:** keep the JSON-reading code path and add the
   Postgres-reading path behind a feature flag (e.g. `STORAGE_BACKEND=json|postgres`
   in `.env`) so the two can be validated side by side in staging before any
   JSON file is deleted. This also naturally gives a rollback: flip the flag
   back to `json` if a problem is found post-cutover.
4. **JSON files are kept as a backup** (renamed/moved aside, not deleted)
   until the Postgres path has run in production for an agreed soak period;
   only then does a later, separate PR remove the JSON read/write code paths
   entirely. Deleting the JSON code paths is explicitly **not** part of this
   design task.
5. Rollback at the schema level is just "don't cut over" / "flip the flag
   back" — there is no destructive step in this plan that isn't reversible
   until that final cleanup PR, which is its own change with its own
   approval.

## Risks / open questions (escalated, not decided unilaterally)

1. **Dead/incompatible decoration schema in current code.** Three files —
   `slashCommands/store/manage.js` (decorations branch),
   `slashCommands/store/editrequestdeco.js`, and `handlers/buttonHandler.js`
   (~lines 200, 228, 249) — read/write a decoration shape
   (`items[]` with `name`, `prices.withNitro.avatar`, `requestContent`,
   `tosContent`) that **does not match** the real `database/decorations.json`
   file (`decorations: [{ id, originalPrice, sellPrice, hasNitro }]`, the
   shape every other decoration command — `adddeco`/`editdeco`/`listdeco`/
   `deldeco`/`paneldeco` — actually reads and writes). This looks like
   pre-existing, non-functional code, unrelated to this migration. The
   `decorations` table in `0001_store.sql` is modeled on the **verified,
   actually-used shape only**. Fixing or removing the broken code paths is
   an application decision outside this task's authority — flagged for
   Tech Lead/Backend to decide.
2. ~~**`orders.json` is not in the repository** (gitignored). Its schema was
   reconstructed from every reader/writer of it found in the codebase and
   needed verification against the live file before backfill.~~
   **RESOLVED.** Tech Lead verified `orders.json` directly (2204 rows; field
   names and aggregate statistics only, no record contents copied into any
   document): all 16 fields match this schema exactly; `purchaseDate`/
   `addedAt`/`feedbackDate`/`leftDate` are all ISO-8601 UTC
   (`YYYY-MM-DDTHH:MM:SS.sssZ`) with 0 parse failures; `price` is a
   non-negative integer or `null` (1398 null rows); `channelId` is `null`
   for the same 1398 rows; `orderId` matches `^ORD\d+[A-Z0-9]{5}$` for every
   row; no row has an empty `userId`/`username`/`orderName`/`addedBy`. Also
   verified: `products`/`categories` have no fields beyond this schema's
   mapping, 0 orphan `categoryId` references, 0 duplicate ids, and 0
   decoration `CHECK`-constraint violations (`sellPrice < originalPrice`,
   both `> 0`) across the real data. No schema change was needed as a result
   of this verification. See `docs/data-mapping.md` for the verified mapping
   and parse rule, and the `orders` table comment in
   `supabase/migrations/0001_store.sql`.
3. **Static `require()`/`readFile` of JSON at command-registration time for
   Discord slash-command choices.** `utils/commandHelpers.js`
   (`loadCategoryChoices`/`loadProductChoices`) and several commands read
   `categories.json`/`products.json` synchronously (relative to command
   build, not interaction handling) to populate `SlashCommandBuilder`
   `.addChoices(...)`. Static choices only support ≤25 options and are read
   once at command deploy time. Once data lives in Postgres, this pattern
   must change to Discord **autocomplete** (`setAutocomplete(true)` +
   an `interactionCreate` autocomplete handler querying the DB live) to
   (a) avoid a stale-choices problem (adding a category wouldn't update the
   registered command until redeploy) and (b) avoid the 25-choice ceiling.
   **This is a required application-layer change for the Backend task**, not
   something this schema-only task implements.
4. **Choice/lookup values are category/product `name`, not `id`.**
   `loadCategoryChoices`/`loadProductChoices` and `editproduct.js`'s
   category lookup match by **name string**, not id. The schema preserves
   `name` as a plain (non-unique-constrained, matching current behavior —
   duplicates are possible today) column; whether to add a `UNIQUE(name)`
   constraint to close this is an application-behavior change outside this
   task's scope — flagged as an open question, not decided here.
5. **`qrCounter` in `data.json` appears unused.** Grep for `qrCounter` and
   for generic `.db.get/set/has/delete(...)` calls outside `database.js`'s
   own definition found no consumers. It's likely a remnant of the dormant
   SePay QR-payment feature (`.env.example` has a full unused `SEPAY_*`
   config block). Kept in `bot_state` as a generic kv row for compatibility;
   not given a dedicated table since it has no confirmed active use.
6. **Config fallback discrepancies are business-rule, not schema, risk.**
   `utils/warrantyUtils.js`'s internal default (`FEEDBACK_DEADLINE_HOURS || 24`,
   `AUTO_CHECK_INTERVAL_MINUTES` default 60) differs from `.env.example`'s
   committed values (30 and 1 respectively). `.env` wins at runtime in both
   cases, so this doesn't affect the schema, but is noted in
   `docs/data-mapping.md` so Backend doesn't mistake it for a migration bug.
7. **No soft-delete/audit trail exists today** (`delorder`/`delproduct`/
   `deldeco` all hard-delete via `findIndex`+`splice`). The new schema keeps
   hard deletes for store entities to match current behavior exactly
   (least-surprise migration); the ticket module's `ticket_events` table
   (see `0002_tickets.sql`) does add an audit log, but only because the
   ticket feature spec explicitly requires a "Logs" capability — this is not
   retroactively applied to the store schema.

## Verification performed

- No live Postgres/Supabase instance was used — no `psql`, Docker Postgres,
  or Supabase CLI was available in this environment to syntax-check the
  migration SQL against a real server. **This has not been executed; it is a
  suggested follow-up**, not a verified result. Recommend Tech Lead/DevOps
  run `psql -f supabase/migrations/0001_store.sql` (and `0002_...sql`)
  against a scratch database, or `supabase db push --dry-run` if the
  Supabase CLI is available, before merging.
- The SQL was manually reviewed for Postgres 15+ syntax (identity columns,
  `CHECK` constraints, partial indexes, `ON CONFLICT`) and for every JSON
  field found in the codebase being represented in `docs/data-mapping.md`.
- Tech Lead independently verified the `orders`/`products`/`categories`/
  `decorations` schema against the real, live JSON files (field names and
  aggregate statistics only) — see risk #2 above (now resolved) and
  `docs/data-mapping.md` for the verified result.
