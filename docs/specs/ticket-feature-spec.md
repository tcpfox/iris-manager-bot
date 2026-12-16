# Ticket System — Functional Spec (clean-room)

Status: APPROVED SCOPE (user, 2026-12-16). Owner: Tech Lead.

## Clean-room rule (mandatory)
`tcpfox/iris-ticket` is a rebranded third-party commercial product (Plex Tickets). Its license is unverified.
- Do NOT read, copy, port or paraphrase its source code, config file, locale strings or file layout.
- Build from this feature list only, in the conventions of `iris-manager-bot` (discord.js v14, CommonJS, `.env` via `config.js`).

## In scope
1. **Ticket panel** — staff command posts an embed panel to a channel; users choose a ticket category (select menu or buttons). Categories configurable (name, emoji, description, Discord category channel, support roles).
2. **Create ticket** — private channel visible to creator + support roles of that category. Limits: max open tickets per user, optional creation cooldown, blacklisted users/roles cannot open. Opening embed with Close / Claim buttons, optional creator mention, channel topic.
3. **Claim / unclaim** — a support member claims a ticket; optionally restrict other staff's send permission while claimed; only claimer can unclaim.
4. **Close** — button + command; optional close reason (modal); confirm/cancel step; optionally restrict closing to support roles. After close: archive (lock for user, rename) with Re-open / Transcript / Delete buttons, or delete after a configurable delay.
5. **Re-open, delete** (delete restricted to staff).
6. **Transcript** — HTML or text transcript of the channel, posted to a transcript channel and optionally DM'd to the creator on close.
7. **Manage participants** — add user, remove user, rename ticket, pin message.
8. **Alert** — ping creator that ticket will auto-close after N hours without a reply; auto-close by a background check if no response (cancelled when the creator replies).
9. **Logs** — log channel events: create, close, delete, claim, unclaim, user add/remove, rename.
10. **Blacklist** — staff blacklist / unblacklist users (with reason).
11. **Reviews** — after close, DM creator a 1–5 rating + optional comment (min/max words); require min messages in ticket; post review to a review channel; average rating stat.
12. **Stats** — total tickets, open tickets, total claims, average rating; `/ticketstats` command; optional voice-channel counters.
13. **Close DM** — DM creator summary (category, claimed by, closed by, reason, transcript).

## Out of scope
PayPal, Stripe, crypto payments (bot already uses SePay), suggestion system, custom commands, auto-response, addon loader, bot activity rotation.

## Integration constraints
- Lives as a module inside `iris-manager-bot` (e.g. `features/tickets/`), reusing its command/event/handler loaders; no second bot process, no second token.
- No command name collisions with existing commands (`ping`, `help`, `info`, ...).
- All state in Supabase Postgres via the shared repository layer from Phase 2; Vietnamese user-facing text consistent with existing bot.
- New config keys go to `.env.example` with `TICKET_` prefix; no secrets committed.
