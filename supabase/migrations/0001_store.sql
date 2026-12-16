-- IRIS-P1-SCHEMA: store schema (categories, products, decorations, orders, bot_state)
-- Replaces database/{categories,products,decorations,orders,data}.json
-- Target: Postgres 15+ (Supabase). DESIGN ONLY — not applied to any project by this task.
-- See docs/adr/0001-supabase-postgres.md and docs/data-mapping.md for rationale/field mapping.

-- =========================================================================
-- categories  (was database/categories.json -> { items: [...] })
-- =========================================================================
CREATE TABLE categories (
    id                      TEXT PRIMARY KEY,              -- preserved verbatim from JSON (numeric-timestamp-like string id)
    name                    TEXT NOT NULL,
    description             TEXT,
    icon                    TEXT,
    additional_info         TEXT,
    position                INTEGER,
    show_in_price_list      BOOLEAN NOT NULL DEFAULT true,  -- optional in JSON; some legacy items omit it
    display_style           TEXT,                           -- optional in JSON
    display_order           INTEGER,                        -- optional in JSON
    display_after_products  BOOLEAN NOT NULL DEFAULT false, -- optional in JSON
    created_at              TIMESTAMPTZ,
    created_by              TEXT,                           -- Discord user id (snowflake), no FK (no users table)
    updated_at              TIMESTAMPTZ,
    updated_by              TEXT
);

ALTER TABLE categories ENABLE ROW LEVEL SECURITY;

-- =========================================================================
-- products  (was database/products.json -> { items: [...] })
-- =========================================================================
CREATE TABLE products (
    id                TEXT PRIMARY KEY,         -- slug derived from name (lowercase, non-alnum stripped), preserved verbatim
    name              TEXT NOT NULL,
    description       TEXT,
    price             INTEGER NOT NULL CHECK (price >= 0),   -- VND, integer, no decimals in current data
    category_id       TEXT NOT NULL REFERENCES categories(id) ON DELETE RESTRICT,
    additional_info   TEXT,
    image_url         TEXT,
    request_content   TEXT,                     -- real field for products (unlike decorations, see data-mapping.md)
    tos_content       TEXT,
    created_at        TIMESTAMPTZ,
    created_by        TEXT
);

CREATE INDEX idx_products_category_id ON products(category_id);

ALTER TABLE products ENABLE ROW LEVEL SECURITY;

-- =========================================================================
-- decorations  (was database/decorations.json -> { decorations: [...] })
-- NOTE: modeled on the verified, actually-used shape only. Several code
-- paths (manage.js decorations branch, editrequestdeco.js, buttonHandler.js
-- ~L200/228/249) reference an incompatible items[]/prices.withNitro shape
-- that has never matched the real file -- that is pre-existing dead/broken
-- application code, out of scope here. See ADR risk #1.
-- =========================================================================
CREATE TABLE decorations (
    id              INTEGER PRIMARY KEY,   -- sequential, app-assigned via max(id)+1; identity kept non-generated so import can set exact legacy ids
    original_price  INTEGER NOT NULL CHECK (original_price > 0),
    sell_price      INTEGER NOT NULL CHECK (sell_price > 0),
    has_nitro       BOOLEAN NOT NULL DEFAULT true,
    CONSTRAINT decorations_sell_lt_original CHECK (sell_price < original_price)
);

-- Keeps new app-assigned ids (max(id)+1 pattern in adddeco.js) working after
-- import without colliding with imported ids. Backend task must, after the
-- data backfill, run: SELECT setval('decorations_id_seq', (SELECT COALESCE(MAX(id),0) FROM decorations));
CREATE SEQUENCE decorations_id_seq OWNED BY decorations.id;
ALTER TABLE decorations ALTER COLUMN id SET DEFAULT nextval('decorations_id_seq');

ALTER TABLE decorations ENABLE ROW LEVEL SECURITY;

-- =========================================================================
-- orders  (was database/orders.json -> { orders: [...] }; file is gitignored
-- and absent from the repo working tree, but the schema below has been
-- VERIFIED by Tech Lead against the real file (2204 rows: all 16 fields
-- present exactly as mapped; purchase_date/added_at/feedback_date/left_date
-- are ISO-8601 UTC with 0 parse failures; price is integer >=0 or null
-- (1398 null); channel_id null for the same 1398 rows; order_id matches
-- ^ORD\d+[A-Z0-9]{5}$ for all rows; no empty user_id/username/order_name/
-- added_by). See docs/data-mapping.md for the full verified mapping.
-- =========================================================================
CREATE TABLE orders (
    order_id            TEXT PRIMARY KEY,       -- format: ORD<timestamp><5-char base36 upper>, app-generated, preserved verbatim
    user_id             TEXT NOT NULL,          -- Discord user id (snowflake), buyer
    username            TEXT NOT NULL,          -- snapshot at purchase time, not live-looked-up
    order_name          TEXT NOT NULL,
    price               INTEGER,                -- nullable: tool/collectFeedback.js backfills legacy orders with price = null
    purchase_date       TIMESTAMPTZ NOT NULL,
    added_by            TEXT NOT NULL,          -- Discord user id of staff who recorded the order (or invoker fallback)
    added_at            TIMESTAMPTZ NOT NULL,
    channel_id          TEXT,                   -- nullable: legacy backfilled orders have channelId = null
    has_warranty        BOOLEAN NOT NULL DEFAULT true,  -- legacy orders missing this field are auto-migrated to true by warrantyUtils.readOrdersData
    has_feedback        BOOLEAN NOT NULL DEFAULT false,
    warranty_eligible   BOOLEAN NOT NULL DEFAULT true,
    left_server         BOOLEAN NOT NULL DEFAULT false,
    left_date           TIMESTAMPTZ,
    feedback_date       TIMESTAMPTZ,
    vouch_image         TEXT                    -- catbox.moe URL, set by feedbackHandler.js on matched feedback message
);

-- userId lookups: info.js, warrantyUtils.findOrderByOrderName, markUserLeftServer
CREATE INDEX idx_orders_user_id ON orders(user_id);

-- addedBy + hasFeedback filter: warrantyUtils.findOrderByOrderNameAndSeller
CREATE INDEX idx_orders_added_by_feedback ON orders(added_by, has_feedback);

-- leaderboard.js: SUM(price)/COUNT(*) GROUP BY user_id
CREATE INDEX idx_orders_user_price ON orders(user_id, price);

-- warrantyAutoCheck.js sweep target: orders still eligible to flip on deadline.
-- Partial index keeps the periodic UPDATE ... WHERE scan cheap as the table grows.
CREATE INDEX idx_orders_warranty_sweep ON orders(purchase_date)
    WHERE has_feedback = false AND left_server = false AND has_warranty = true;

ALTER TABLE orders ENABLE ROW LEVEL SECURITY;

-- Convenience view for leaderboard.js (SUM/COUNT per user) -- query may also
-- be written ad hoc by the repository layer; the view just documents the
-- expected aggregate query Backend should use instead of loading all orders.
-- security_invoker = true: without it, a Postgres view runs with the
-- *owner's* rights and bypasses the underlying table's RLS, and Supabase's
-- default privileges grant anon/authenticated SELECT on new public-schema
-- objects -- which would let the anon key read per-user spending via the
-- REST API regardless of RLS on `orders`. See docs/adr/0001-supabase-postgres.md
-- security section.
CREATE VIEW order_customer_stats
    WITH (security_invoker = true) AS
SELECT
    user_id,
    COUNT(*)                                   AS order_count,
    COALESCE(SUM(price), 0)                    AS total_spent
FROM orders
GROUP BY user_id;

-- =========================================================================
-- bot_state  (was database/data.json -> flat kv object)
-- Generic key/value table backing database/database.js's Database class
-- (get/set/has/delete/getAll). JSONB value column keeps it generic for any
-- future key, matching the class's untyped get/set contract.
-- =========================================================================
CREATE TABLE bot_state (
    key         TEXT PRIMARY KEY,
    value       JSONB NOT NULL,
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE bot_state ENABLE ROW LEVEL SECURITY;

-- Seed rows matching current data.json keys (values illustrative; real
-- backfill is a Backend import task, not performed here).
-- INSERT INTO bot_state (key, value) VALUES
--     ('lastFeedbackEmbed', '"<message-id>"'),
--     ('qrCounter', '0');

-- =========================================================================
-- Lock down anon/authenticated access (Tech Lead review fix #1, security,
-- blocking). RLS with no policies is default-deny for those roles on
-- tables, but views run with owner rights and bypass RLS entirely, and
-- Supabase grants anon/authenticated privileges on new public-schema
-- objects by default. Explicit REVOKE closes that regardless of the RLS
-- state above. The bot's own role (e.g. iris_bot, see ADR) is unaffected --
-- it is never granted these roles and connects directly, not via PostgREST.
-- =========================================================================
REVOKE ALL ON categories, products, decorations, orders, bot_state, order_customer_stats
    FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SEQUENCE decorations_id_seq FROM PUBLIC, anon, authenticated;
