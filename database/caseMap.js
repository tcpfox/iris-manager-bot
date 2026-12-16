// snake_case (Postgres columns) <-> camelCase (JS) conversion helpers.
// Every table in supabase/migrations/0001_store.sql maps 1:1 by case style
// only (no field renames), so a single generic mapper covers all repositories.

function toCamel(key) {
    return key.replace(/_([a-z0-9])/g, (_, c) => c.toUpperCase());
}

function toSnake(key) {
    return key.replace(/[A-Z]/g, c => '_' + c.toLowerCase());
}

function rowToCamel(row) {
    if (!row) return row;
    const out = {};
    for (const key of Object.keys(row)) {
        out[toCamel(key)] = row[key];
    }
    return out;
}

function rowsToCamel(rows) {
    return rows.map(rowToCamel);
}

module.exports = { toCamel, toSnake, rowToCamel, rowsToCamel };
