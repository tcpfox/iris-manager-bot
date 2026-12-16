const { query } = require('../db');
const { rowsToCamel, rowToCamel } = require('../caseMap');

// Only the operations actually used by application code today (see
// docs/data-mapping.md): no create/update/delete command exists for
// categories, so this repo stays read-only.

async function getAll() {
    const { rows } = await query('SELECT * FROM categories ORDER BY position NULLS LAST, name');
    return rowsToCamel(rows);
}

async function getByName(name) {
    const { rows } = await query(
        'SELECT * FROM categories WHERE lower(name) = lower($1) LIMIT 1',
        [name]
    );
    return rowToCamel(rows[0]);
}

async function getById(id) {
    const { rows } = await query('SELECT * FROM categories WHERE id = $1', [id]);
    return rowToCamel(rows[0]);
}

module.exports = { getAll, getByName, getById };
