const { query } = require('../db');

async function getAll() {
    const { rows } = await query('SELECT key, value FROM bot_state');
    const out = {};
    for (const row of rows) out[row.key] = row.value;
    return out;
}

async function set(key, value) {
    await query(
        `INSERT INTO bot_state (key, value, updated_at)
         VALUES ($1, $2::jsonb, now())
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
        [key, JSON.stringify(value)]
    );
}

async function remove(key) {
    await query('DELETE FROM bot_state WHERE key = $1', [key]);
}

module.exports = { getAll, set, remove };
