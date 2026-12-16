-- IRIS-P1-SCHEMA: ticket module schema
-- Clean-room design from docs/ticket-feature-spec.md's approved feature list
-- only (panel, create, claim/unclaim, close/archive, reopen/delete,
-- transcript, participant management, alert/auto-close, logs, blacklist,
-- reviews, stats, close DM). No third-party ticket-bot source, config, or
-- file layout was read or referenced. Target: Postgres 15+ (Supabase).
-- DESIGN ONLY -- not applied to any project by this task.

-- =========================================================================
-- ticket_categories: staff-configured ticket categories (panel options)
-- =========================================================================
CREATE TABLE ticket_categories (
    id                        BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name                      TEXT NOT NULL UNIQUE,
    emoji                     TEXT,
    description               TEXT,
    discord_category_channel_id TEXT NOT NULL,   -- Discord channel-category new ticket channels are created under
    support_role_ids          TEXT[] NOT NULL DEFAULT '{}', -- Discord role ids pinged/granted access on ticket creation
    position                  INTEGER NOT NULL DEFAULT 0,   -- panel display order
    -- Per-category overrides; NULL = fall back to global TICKET_* .env defaults
    max_open_per_user         INTEGER,
    creation_cooldown_seconds INTEGER,
    inactivity_alert_hours    NUMERIC,
    auto_close_hours          NUMERIC,
    review_min_messages       INTEGER,
    is_active                 BOOLEAN NOT NULL DEFAULT true,  -- hide from panel without losing historical ticket references
    created_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by                TEXT NOT NULL,
    updated_at                TIMESTAMPTZ,
    updated_by                TEXT
);

ALTER TABLE ticket_categories ENABLE ROW LEVEL SECURITY;

-- =========================================================================
-- tickets
-- =========================================================================
CREATE TABLE tickets (
    id                BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    channel_id        TEXT UNIQUE,              -- nullable: cleared once the Discord channel is actually deleted (feature #5)
    category_id       BIGINT REFERENCES ticket_categories(id) ON DELETE SET NULL,
    category_name     TEXT NOT NULL,            -- snapshot of category name at creation time, survives category rename/delete
    title             TEXT,                     -- ticket channel display name/subject, editable via participant management (#7)
    creator_id        TEXT NOT NULL,            -- Discord user id who opened the ticket
    claimed_by        TEXT,                     -- Discord user id of the staff member who claimed it (feature #3)
    claimed_at        TIMESTAMPTZ,
    status            TEXT NOT NULL DEFAULT 'open'
                          CHECK (status IN ('open', 'closed', 'archived', 'deleted')),
    message_count     INTEGER NOT NULL DEFAULT 0, -- incremented by the message handler; gates review eligibility (#11)
    opened_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_activity_at  TIMESTAMPTZ NOT NULL DEFAULT now(), -- drives inactivity alert / auto-close (#8)
    alert_sent_at     TIMESTAMPTZ,              -- set once the inactivity alert has fired, to avoid re-alerting every sweep
    auto_closed       BOOLEAN NOT NULL DEFAULT false, -- true if closed by the auto-close job rather than a person (#8)
    closed_at         TIMESTAMPTZ,
    closed_by         TEXT,
    close_reason      TEXT,
    reopened_at       TIMESTAMPTZ,              -- most recent reopen (#5); history of all reopens lives in ticket_events
    reopened_by       TEXT,
    archived_at       TIMESTAMPTZ,              -- feature #4: close vs archive are distinct end states
    deleted_at        TIMESTAMPTZ,
    deleted_by        TEXT,
    transcript_url    TEXT                      -- feature #6: generated transcript, stored off-DB (e.g. catbox.moe or similar), URL only
);

CREATE INDEX idx_tickets_status ON tickets(status);
CREATE INDEX idx_tickets_creator_id ON tickets(creator_id);
CREATE INDEX idx_tickets_claimed_by ON tickets(claimed_by);
CREATE INDEX idx_tickets_category_id ON tickets(category_id);

-- Supports both the max-open-tickets-per-user check and the alert/auto-close
-- sweep ("find open tickets whose last_activity_at is old enough").
CREATE INDEX idx_tickets_open_creator ON tickets(creator_id) WHERE status = 'open';
CREATE INDEX idx_tickets_open_activity ON tickets(last_activity_at) WHERE status = 'open';

ALTER TABLE tickets ENABLE ROW LEVEL SECURITY;

-- =========================================================================
-- ticket_participants: users added to/removed from a ticket beyond the
-- creator (feature #7: add/remove/rename). Creator is tracked on tickets.creator_id
-- directly and does not need a row here unless explicitly added back after removal.
-- =========================================================================
CREATE TABLE ticket_participants (
    ticket_id   BIGINT NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
    user_id     TEXT NOT NULL,
    added_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    added_by    TEXT NOT NULL,
    removed_at  TIMESTAMPTZ,                    -- NULL = currently a participant; set on removal, cleared again on re-add
    removed_by  TEXT,
    PRIMARY KEY (ticket_id, user_id)
);

CREATE INDEX idx_ticket_participants_active ON ticket_participants(ticket_id) WHERE removed_at IS NULL;

ALTER TABLE ticket_participants ENABLE ROW LEVEL SECURITY;

-- =========================================================================
-- ticket_blacklist: users OR roles barred from opening new tickets.
-- Feature #2 ("blacklisted users/roles cannot open") covers both entity
-- kinds; feature #10's management command set is assumed to extend to
-- roles too, for the same blacklist/unblacklist-with-reason mechanic.
-- Single-guild bot (existing config is single-guild throughout; no guild_id
-- column added -- would be speculative for a capability not in scope).
-- =========================================================================
CREATE TABLE ticket_blacklist (
    entity_type        TEXT NOT NULL CHECK (entity_type IN ('user', 'role')),
    entity_id          TEXT NOT NULL,          -- Discord user id or role id, per entity_type
    reason             TEXT,
    blacklisted_by     TEXT NOT NULL,
    blacklisted_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    unblacklisted_at   TIMESTAMPTZ,
    unblacklisted_by   TEXT,
    PRIMARY KEY (entity_type, entity_id)
);

-- "Is this user/role currently blacklisted?" check used on every ticket-create attempt.
CREATE INDEX idx_ticket_blacklist_active ON ticket_blacklist(entity_type, entity_id) WHERE unblacklisted_at IS NULL;

ALTER TABLE ticket_blacklist ENABLE ROW LEVEL SECURITY;

-- =========================================================================
-- ticket_reviews: post-close rating/comment from the ticket creator (feature #11)
-- =========================================================================
CREATE TABLE ticket_reviews (
    ticket_id   BIGINT PRIMARY KEY REFERENCES tickets(id) ON DELETE CASCADE, -- one review per ticket
    user_id     TEXT NOT NULL,
    rating      SMALLINT NOT NULL CHECK (rating BETWEEN 1 AND 5),
    comment     TEXT,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE ticket_reviews ENABLE ROW LEVEL SECURITY;

-- =========================================================================
-- ticket_events: append-only audit/log trail backing the log-channel output
-- (feature #9) and stat counts that can't be derived from current-state
-- columns alone (e.g. "total claims" across reclaims after an unclaim).
-- =========================================================================
CREATE TABLE ticket_events (
    id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    ticket_id   BIGINT NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
    event_type  TEXT NOT NULL CHECK (event_type IN (
                    'create', 'claim', 'unclaim', 'close', 'reopen', 'archive',
                    'delete', 'participant_add', 'participant_remove', 'rename',
                    'alert_sent', 'auto_close'
                )),
    actor_id    TEXT,                           -- Discord user id who performed the action; NULL for system/auto-close events
    target_id   TEXT,                           -- e.g. the participant affected by participant_add/participant_remove
    metadata    JSONB,                           -- free-form extra detail (e.g. {"reason": "..."} for close, {"old_name": "...", "new_name": "..."} for rename)
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_ticket_events_ticket_id ON ticket_events(ticket_id);
CREATE INDEX idx_ticket_events_type ON ticket_events(event_type);

ALTER TABLE ticket_events ENABLE ROW LEVEL SECURITY;

-- =========================================================================
-- ticket_stats: convenience view for feature #12 (total tickets, open
-- tickets, total claims, average rating). Kept as a plain view (not
-- materialized) -- dataset size doesn't warrant materialization, and a view
-- can never go stale relative to the base tables.
-- security_invoker = true: see order_customer_stats in 0001_store.sql for
-- why this is required (owner-rights views otherwise bypass RLS and are
-- reachable via the anon/authenticated REST roles by Supabase default grants).
-- =========================================================================
CREATE VIEW ticket_stats
    WITH (security_invoker = true) AS
SELECT
    (SELECT COUNT(*) FROM tickets)                                   AS total_tickets,
    (SELECT COUNT(*) FROM tickets WHERE status = 'open')              AS open_tickets,
    (SELECT COUNT(*) FROM ticket_events WHERE event_type = 'claim')   AS total_claims,
    (SELECT ROUND(AVG(rating), 2) FROM ticket_reviews)                AS average_rating;

-- =========================================================================
-- Lock down anon/authenticated access (Tech Lead review fix #1, security,
-- blocking). Same rationale as 0001_store.sql: RLS alone doesn't stop an
-- owner-rights view, and Supabase grants anon/authenticated on new
-- public-schema objects by default.
-- =========================================================================
REVOKE ALL ON ticket_categories, tickets, ticket_participants, ticket_blacklist,
    ticket_reviews, ticket_events, ticket_stats
    FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SEQUENCE ticket_categories_id_seq, tickets_id_seq, ticket_events_id_seq
    FROM PUBLIC, anon, authenticated;
