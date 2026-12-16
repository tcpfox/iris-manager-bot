# Data mapping: JSON files → Postgres schema

Companion to `docs/adr/0001-supabase-postgres.md`,
`supabase/migrations/0001_store.sql`, and `supabase/migrations/0002_tickets.sql`.
Design only — no application code in this document has been written or
changed; the file lists are an input for a future Backend task.

## categories.json → `categories`

| JSON field | Column | Notes |
|---|---|---|
| `id` | `id` (TEXT, PK) | Numeric-timestamp-like string, preserved verbatim |
| `name` | `name` | |
| `description` | `description` | |
| `icon` | `icon` | |
| `additionalInfo` | `additional_info` | |
| `position` | `position` | |
| `showInPriceList` | `show_in_price_list` | **Optional in JSON** — some items omit it; defaults to `true` |
| `displayStyle` | `display_style` | Optional in JSON |
| `displayOrder` | `display_order` | Optional in JSON |
| `displayAfterProducts` | `display_after_products` | Optional in JSON; defaults to `false` |
| `createdAt` | `created_at` | |
| `createdBy` | `created_by` | Discord user id; no FK (no users table exists) |
| `updatedAt` | `updated_at` | Optional in JSON |
| `updatedBy` | `updated_by` | Optional in JSON |

## products.json → `products`

| JSON field | Column | Notes |
|---|---|---|
| `id` | `id` (TEXT, PK) | Slug generated from name (lowercase, non-alnum stripped, underscore-joined) |
| `name` | `name` | |
| `description` | `description` | |
| `price` | `price` | Integer VND, no decimals |
| `categoryId` | `category_id` | FK → `categories.id`, `ON DELETE RESTRICT` (no delete-category command exists today, so this can't currently be hit) |
| `additionalInfo` | `additional_info` | |
| `imageUrl` | `image_url` | Defaults to `config.GIFIMG` at the app layer, not the DB layer |
| `requestContent` | `request_content` | Real, used field (via `editrequest.js`) |
| `tosContent` | `tos_content` | Real, used field (via `editrequest.js`) |
| `createdAt` | `created_at` | |
| `createdBy` | `created_by` | |

`editproduct.js` never sets an `updatedAt`/`updatedBy`-style field — no such
columns were added, to avoid inventing data the app doesn't produce.

**Verified by Tech Lead against the real files** (field names and aggregate
statistics only): `products`/`categories` have no fields beyond this
mapping, 0 orphan `categoryId` references into `categories`, and 0 duplicate
ids in either file.

## decorations.json → `decorations`

| JSON field | Column | Notes |
|---|---|---|
| `id` | `id` (INTEGER, PK) | Sequential, app-assigned via `Math.max(...)+1` in `adddeco.js`; a Postgres sequence (`decorations_id_seq`) continues issuing ids after import — must be `setval`'d to `MAX(id)` post-backfill |
| `originalPrice` | `original_price` | `CHECK > 0`, matches app validation |
| `sellPrice` | `sell_price` | `CHECK > 0` and `CHECK (sell_price < original_price)`, matches app validation in `adddeco.js`/`editdeco.js` |
| `hasNitro` | `has_nitro` | |

**Verified by Tech Lead against the real file:** 0 `CHECK`-constraint
violations across all rows (`sellPrice < originalPrice`, both `> 0`) — the
`decorations_sell_lt_original` check and the `original_price`/`sell_price`
`> 0` checks in `0001_store.sql` can be applied to the real data as-is.

**Not mapped — pre-existing dead code, not represented in this schema:**
`manage.js` (decorations branch), `editrequestdeco.js`, and
`handlers/buttonHandler.js` (~L200, 228, 249) read/write a different,
never-actually-persisted shape: `items[].name`, `items[].requestContent`,
`items[].tosContent`, `items[].prices.withNitro.avatar`,
`items[].prices.withoutNitro.avatar`. This shape has never matched the real
`decorations.json` file. See ADR risk #1 — flagged for Tech Lead/Backend,
not fixed here.

## orders.json → `orders`

`orders.json` is gitignored and absent from the repository working tree, but
this mapping has been **verified by Tech Lead directly against the real file**
(2204 rows; field names and aggregate statistics only — no record contents
were copied into this or any document). Result: all 16 fields below are
present exactly as mapped, with 0 parse failures and 0 constraint violations.
Parse rule confirmed: `purchaseDate`/`addedAt`/`feedbackDate`/`leftDate` are
all ISO-8601 UTC in the exact form `YYYY-MM-DDTHH:MM:SS.sssZ` (safe to parse
directly into `TIMESTAMPTZ`, no format variants to handle). See ADR risk #2
(resolved) for the full verification summary.

| JSON field | Column | Notes |
|---|---|---|
| `orderId` | `order_id` (TEXT, PK) | Format `ORD<Date.now()><5-char random base36 upper>`, app-generated; verified matching `^ORD\d+[A-Z0-9]{5}$` for all 2204 rows |
| `userId` | `user_id` | Discord user id (buyer) |
| `username` | `username` | Snapshot at purchase time, not re-fetched live |
| `orderName` | `order_name` | One historical edge case: `backupvouch.js` detects an image URL sometimes embedded inside `orderName` via regex — a data-quality artifact of past manual entry, not a schema concern, but worth knowing when validating backfilled rows |
| `price` | `price` | **Nullable** — `tool/collectFeedback.js` backfills legacy orders with `price: null` when the historical feedback message didn't carry price info; verified non-negative integer or null across all rows (1398 null) |
| `purchaseDate` | `purchase_date` | Verified ISO-8601 UTC, 0 parse failures |
| `addedBy` | `added_by` | Resolved via `config.WARRANTY.DEFAULT_SELLER_USERNAME` guild-member lookup, falling back to the invoking staff member; verified never empty |
| `addedAt` | `added_at` | Verified ISO-8601 UTC, 0 parse failures |
| `channelId` | `channel_id` | **Nullable** — `collectFeedback.js` backfills legacy orders with `channelId: null`; verified null for the same 1398 rows as `price` |
| `hasWarranty` | `has_warranty` | **Default `true`** — `warrantyUtils.readOrdersData` auto-migrates any legacy order missing this field to `true` on read; the DB column default encodes the same rule |
| `hasFeedback` | `has_feedback` | Default `false` |
| `warrantyEligible` | `warranty_eligible` | Initial value mirrors `hasWarranty` at order creation (`hasWarranty ? true : false`); recomputed later by `warrantyUtils.markOrderFeedback`/the auto-check sweep/`togglewarranty`/`restorewarranty` |
| `leftServer` | `left_server` | Default `false` |
| `leftDate` | `left_date` | Nullable, set by `warrantyUtils.markUserLeftServer`; verified ISO-8601 UTC where present |
| `feedbackDate` | `feedback_date` | Nullable, set by `warrantyUtils.markOrderFeedback`; verified ISO-8601 UTC where present |
| `vouchImage` | `vouch_image` | Nullable, catbox.moe URL, set by `feedbackHandler.js` on a matched feedback message with an attachment |

**Business-rule note (not a schema concern):** `warrantyUtils.js`'s internal
fallback for `config.WARRANTY.FEEDBACK_DEADLINE_HOURS` is `24`, while
`.env.example` sets it to `30`; `AUTO_CHECK_INTERVAL_MINUTES` fallback is `60`
in code vs `1` in `.env.example`. `.env` wins at runtime either way — this
only matters if `.env` is ever missing the key, and doesn't change any column
or constraint.

**Query patterns the indexes in `0001_store.sql` support:**
- `info.js`: orders filtered by `user_id` → `idx_orders_user_id`.
- `warrantyUtils.findOrderByOrderNameAndSeller`: filtered by `added_by` +
  `has_feedback = false` → `idx_orders_added_by_feedback`.
- `leaderboard.js`: `SUM(price)`/`COUNT(*)` grouped by `user_id` → the
  `order_customer_stats` view, backed by `idx_orders_user_price`.
- `warrantyAutoCheck.js`'s periodic sweep: currently loads *every* order into
  memory and filters in JS; in Postgres this becomes a single set-based
  `UPDATE ... WHERE has_feedback = false AND left_server = false AND
  has_warranty = true AND purchase_date < now() - interval '<deadline> hours'`
  → `idx_orders_warranty_sweep` (partial index).
- `checkorder.js`: looks up by `order_id` or `` 'ORD' || <input> `` — this is
  an app-layer `WHERE order_id = $1 OR order_id = 'ORD'||$1` concern, not a
  schema/index concern (PK lookup either way).

## data.json → `bot_state`

| JSON key | Row | Notes |
|---|---|---|
| `lastFeedbackEmbed` | `('lastFeedbackEmbed', '"<message-id>"'::jsonb)` | Discord message id of the rotating feedback-instructions embed |
| `qrCounter` | `('qrCounter', '0'::jsonb)` | **No confirmed consumer found** — grep for `qrCounter` and for generic `.db.get/set/has/delete(...)` calls outside `database.js`'s own definition returned no matches. Likely tied to the dormant SePay QR-payment feature (`.env.example` has a full unused `SEPAY_*` config block). Kept for compatibility; not given a dedicated table |

`bot_state` is a generic `key/value` table (`value JSONB`) because
`database/database.js`'s `Database` class exposes an untyped
`get/set/has/delete/getAll` interface — any future key (string, number,
object) can be stored without a schema change.

## Ticket module (new scope, clean-room from `ticket-feature-spec.md` only)

No JSON mapping exists — this is new data, not a migration. Schema design
decisions and their rationale are documented inline as SQL comments in
`supabase/migrations/0002_tickets.sql`. Two decisions worth calling out
explicitly since they weren't fully specified in the feature list:

- **Per-category limits vs. global limits:** `ticket_categories` carries
  nullable override columns (`max_open_per_user`, `creation_cooldown_seconds`,
  `inactivity_alert_hours`, `auto_close_hours`, `review_min_messages`). A
  `NULL` means "use the global `TICKET_*` default from `.env`". This lets
  staff override per category without requiring every category to set every
  value — flagged as a design choice for Tech Lead to confirm, not a hard
  requirement from the spec.
- **"Total claims" stat:** since a ticket can be claimed, unclaimed, and
  reclaimed, counting `tickets.claimed_by IS NOT NULL` would undercount
  (loses history on unclaim). `ticket_events` logs every `claim` action
  separately so `ticket_stats.total_claims` counts actions, not just
  current-claim state.
- **Blacklist covers users and roles, not just users:** feature #2 states
  "blacklisted users/roles cannot open [a ticket]", so `ticket_blacklist`
  uses an `(entity_type, entity_id)` composite key rather than a bare
  `user_id`, even though feature #10's management-command wording only says
  "users" — assumed to extend to roles for the same mechanic, since #2
  requires it. Flagged for Tech Lead to confirm role-blacklist commands are
  actually wanted, since #10 didn't explicitly name them.

## Files requiring repository-layer changes (input for a Backend task)

Grouped by entity. This is an inventory of **every file found reading or
writing the corresponding JSON file directly via `fs`/`require`**, not a
file this task modified.

**categories / products (shared choice-loading concern):**
- `utils/commandHelpers.js` — `loadCategoryChoices`/`loadProductChoices`
  read the JSON files synchronously to build static Discord slash-command
  `.addChoices(...)` lists, matched by **name**, not id. Once this data is
  in Postgres, static choices must become Discord **autocomplete**
  (live query, no 25-option ceiling, no stale-until-redeploy problem) — see
  ADR risk #3. **Required change, not optional.**
- `slashCommands/store/panelprice.js` — reads both files to build the
  price-list panel embed/select menu.
- `slashCommands/store/manage.js` — generic CRUD UI for categories (and the
  dead-code decorations branch).
- `handlers/modalHandler.js`, `handlers/selectHandler.js`,
  `handlers/buttonHandler.js` — back the `manage.js` CRUD flows and the
  price-list select-menu interactions.

**categories:**
- Same choice-loading files above, plus `addproduct.js`/`editproduct.js`/
  `editrequest.js` (category lookup/validation by name, FK to `categories.id`
  once migrated).

**products:**
- `slashCommands/store/addproduct.js`, `editproduct.js`, `delproduct.js`,
  `editrequest.js`.

**decorations:**
- `slashCommands/store/adddeco.js`, `editdeco.js`, `listdeco.js`,
  `deldeco.js`, `paneldeco.js` (real schema, correct consumers).
- `slashCommands/store/manage.js` (decorations branch),
  `slashCommands/store/editrequestdeco.js`, `handlers/buttonHandler.js`
  (~L200, 228, 249) — dead-code consumers of the incompatible shape.
  **Decision recorded (Tech Lead, this review):** these 3 code paths will be
  ported by Backend in Phase 2 to the real `decorations` shape
  (`id, originalPrice, sellPrice, hasNitro`) with **no new behavior** — i.e.
  a straight rewrite onto the real columns, not a feature change or a
  removal. Not implemented in this design-only task.

**orders:**
- `slashCommands/store/addorder.js`, `editorder.js`, `delorder.js`,
  `checkorder.js`, `leaderboard.js`, `togglewarranty.js`, `info.js`,
  `totalfeedback.js`.
- `commands/store/addorder.js`, `editorder.js`, `restorewarranty.js` —
  legacy `!`-prefix duplicates of the same logic (no slash equivalent found
  for `restorewarranty`).
- `utils/warrantyUtils.js` — `readOrdersData`, `writeOrdersData`,
  `markUserLeftServer`, `markOrderFeedback`, `findOrderByOrderName`,
  `findOrderByOrderNameAndSeller`, `checkWarrantyEligibility`,
  `getOrderWarrantyStatus`.
- `utils/warrantyAutoCheck.js` — periodic sweep driver; becomes a single
  `UPDATE` statement against `idx_orders_warranty_sweep` instead of a
  full-table JS loop.
- `events/feedbackHandler.js` — parses feedback messages, calls
  `findOrderByOrderNameAndSeller`/`markOrderFeedback`.
- `tool/collectFeedback.js` — standalone legacy backfill script; needs its
  own Postgres-write path if it's ever re-run (currently writes directly to
  `orders.json`).
- `slashCommands/admin/backupvouch.js` — reads all orders to replay feedback
  messages to a backup channel.

**data.json / bot_state:**
- `database/database.js` — the `Database` class itself; its whole-file
  `loadData`/`saveData` implementation is what gets replaced with
  `bot_state` row reads/writes (`get`/`set`/`has`/`delete`/`getAll` keep the
  same external interface so callers don't need to change).

**Cross-cutting:**
- `database/database.js` is the only file that owns `data.json`'s I/O
  directly; every other file above talks to `categories.json`/`products.json`/
  `decorations.json`/`orders.json` directly via `fs`, with **no shared
  repository/DAO layer today** — part of the Backend task is introducing one
  (so 42 call sites don't each learn SQL), not just swapping `fs.readFile`
  for `pg` queries in place.

## SQL verification performed

No `psql`, Docker Postgres, or Supabase CLI was available in this
environment to execute the migration files against a real server — this is
stated explicitly per the task's acceptance criteria rather than claimed as
done. Both files were manually reviewed for Postgres 15+ syntax validity
(identity columns, `CHECK` constraints, partial indexes, generated/sequence
columns, `ON DELETE` actions, `WITH (security_invoker = true)`, multi-object
`REVOKE ALL ... FROM`). **Recommended follow-up (not performed here):**
`psql -f supabase/migrations/0001_store.sql` then `0002_tickets.sql` against
a scratch/empty database, or `supabase db push --dry-run` if the Supabase
CLI is available, before merging — this should also confirm the two
`REVOKE ALL` blocks reference the correct auto-generated sequence names
(`decorations_id_seq` is explicitly created; `ticket_categories_id_seq`,
`tickets_id_seq`, and `ticket_events_id_seq` are Postgres's default names for
`GENERATED ALWAYS AS IDENTITY` columns and were not independently verified
against a live server).
