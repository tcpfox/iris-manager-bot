const { query, withTransaction } = require('../db');
const { rowsToCamel, rowToCamel } = require('../caseMap');
const { buildSet } = require('../sqlHelpers');

async function getById(orderId) {
    const { rows } = await query('SELECT * FROM orders WHERE order_id = $1', [orderId]);
    return rowToCamel(rows[0]);
}

// Matches the app's long-standing "accept with or without the ORD prefix"
// lookup (checkorder.js, editorder.js, togglewarranty.js, restorewarranty.js).
async function findByIdFlexible(rawId) {
    const { rows } = await query(
        'SELECT * FROM orders WHERE order_id = $1 OR order_id = $2 LIMIT 1',
        [rawId, `ORD${rawId}`]
    );
    return rowToCamel(rows[0]);
}

async function getByUserId(userId) {
    const { rows } = await query(
        'SELECT * FROM orders WHERE user_id = $1 ORDER BY purchase_date DESC',
        [userId]
    );
    return rowsToCamel(rows);
}

// Chronological order, matching the original orders.json array order for
// tools (backupvouch.js) that must replay every order in sequence.
async function getAll() {
    const { rows } = await query('SELECT * FROM orders ORDER BY purchase_date ASC');
    return rowsToCamel(rows);
}

async function count() {
    const { rows } = await query('SELECT COUNT(*)::int AS count FROM orders');
    return rows[0].count;
}

async function getOrderTotals() {
    const { rows } = await query(`
        SELECT COUNT(*)::int AS total_orders,
               COUNT(DISTINCT user_id)::int AS unique_customers,
               COALESCE(SUM(price), 0)::int AS total_revenue
        FROM orders
    `);
    return rowToCamel(rows[0]);
}

// One aggregate query replacing leaderboard.js's full-table load. username is
// not a column on order_customer_stats (it's a per-order snapshot, not a
// per-customer attribute) -- array_agg(... ORDER BY purchase_date ASC)[1]
// reproduces the original behavior of taking the username from the first
// order encountered for that customer (orders.json array order == chronological).
async function getLeaderboardStats() {
    const { rows } = await query(`
        SELECT user_id,
               (array_agg(username ORDER BY purchase_date ASC))[1] AS username,
               COUNT(*)::int AS order_count,
               COALESCE(SUM(price), 0)::int AS total_spent
        FROM orders
        GROUP BY user_id
        ORDER BY total_spent DESC
    `);
    return rowsToCamel(rows);
}

async function findLatestUnfeedbackByUserAndNameSubstring(userId, orderName) {
    // position(...) avoids treating % / _ in Discord-supplied text as SQL
    // LIKE wildcards, preserving the original .toLowerCase().includes() semantics.
    const { rows } = await query(
        `SELECT * FROM orders
         WHERE user_id = $1 AND has_feedback = false
           AND position(lower($2) IN lower(order_name)) > 0
         ORDER BY purchase_date DESC LIMIT 1`,
        [userId, orderName]
    );
    return rowToCamel(rows[0]);
}

async function findLatestUnfeedbackByUserAndSeller(userId, sellerId) {
    const { rows } = await query(
        `SELECT * FROM orders
         WHERE user_id = $1 AND has_feedback = false AND added_by = $2
         ORDER BY purchase_date DESC LIMIT 1`,
        [userId, sellerId]
    );
    return rowToCamel(rows[0]);
}

async function create(order) {
    const { rows } = await query(
        `INSERT INTO orders (order_id, user_id, username, order_name, price, purchase_date, added_by, added_at, channel_id, has_warranty, has_feedback, warranty_eligible, left_server)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
         RETURNING *`,
        [
            order.orderId,
            order.userId,
            order.username,
            order.orderName,
            order.price ?? null,
            order.purchaseDate,
            order.addedBy,
            order.addedAt,
            order.channelId ?? null,
            order.hasWarranty,
            order.hasFeedback,
            order.warrantyEligible,
            order.leftServer
        ]
    );
    return rowToCamel(rows[0]);
}

async function update(orderId, fields) {
    const { setClause, values } = buildSet(fields, 2);
    const { rows } = await query(
        `UPDATE orders SET ${setClause} WHERE order_id = $1 RETURNING *`,
        [orderId, ...values]
    );
    return rowToCamel(rows[0]);
}

async function remove(orderId) {
    const { rows } = await query('DELETE FROM orders WHERE order_id = $1 RETURNING *', [orderId]);
    return rowToCamel(rows[0]);
}

// Multi-row update as a single statement (was a per-row JS loop). Not
// filtering on left_server/current warranty_eligible preserves the original
// "every order of this user purchased before leftDate" semantics exactly.
async function markUserLeftServer(userId, leftDateIso) {
    const { rowCount } = await query(
        `UPDATE orders
         SET left_server = true,
             left_date = $2,
             warranty_eligible = CASE WHEN has_warranty IS DISTINCT FROM false THEN false ELSE warranty_eligible END
         WHERE user_id = $1 AND purchase_date < $2`,
        [userId, leftDateIso]
    );
    return rowCount;
}

// Set-based sweep matching idx_orders_warranty_sweep exactly. Intentionally
// does NOT filter on the current warranty_eligible value, preserving the
// original behavior of re-counting every currently-overdue order on each run.
async function sweepWarranty(deadlineHours) {
    const { rowCount } = await query(
        `UPDATE orders
         SET warranty_eligible = false
         WHERE has_feedback = false
           AND left_server = false
           AND has_warranty = true
           AND purchase_date < now() - ($1 || ' hours')::interval`,
        [deadlineHours]
    );
    return rowCount;
}

// SELECT ... FOR UPDATE + the caller's read-then-write decision, in one
// transaction -- fixes the pre-existing read-modify-write race in
// markOrderFeedback (two concurrent feedback messages for the same order).
// mutateFn(order) returns a camelCase patch object to apply, or a falsy
// value to abort with no write (transaction still commits cleanly).
async function withOrderLock(orderId, mutateFn) {
    return withTransaction(async client => {
        const { rows } = await client.query('SELECT * FROM orders WHERE order_id = $1 FOR UPDATE', [orderId]);
        const order = rowToCamel(rows[0]);
        if (!order) return null;

        const patch = await mutateFn(order);
        if (!patch) return null;

        const { setClause, values } = buildSet(patch, 2);
        const { rows: updated } = await client.query(
            `UPDATE orders SET ${setClause} WHERE order_id = $1 RETURNING *`,
            [orderId, ...values]
        );
        return rowToCamel(updated[0]);
    });
}

module.exports = {
    getById,
    findByIdFlexible,
    getByUserId,
    getAll,
    count,
    getOrderTotals,
    getLeaderboardStats,
    findLatestUnfeedbackByUserAndNameSubstring,
    findLatestUnfeedbackByUserAndSeller,
    create,
    update,
    remove,
    markUserLeftServer,
    sweepWarranty,
    withOrderLock
};
