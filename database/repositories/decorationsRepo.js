const { query } = require('../db');
const { rowsToCamel, rowToCamel } = require('../caseMap');
const { buildSet } = require('../sqlHelpers');

async function getAll() {
    const { rows } = await query('SELECT * FROM decorations ORDER BY id');
    return rowsToCamel(rows);
}

async function getById(id) {
    const { rows } = await query('SELECT * FROM decorations WHERE id = $1', [id]);
    return rowToCamel(rows[0]);
}

// Lets decorations_id_seq assign the id (RETURNING id), instead of the
// current app-side Math.max(...ids)+1 computation in adddeco.js -- same
// eventual sequential values, but atomic (fixes a pre-existing race where
// two concurrent /adddeco calls could compute the same "next" id).
async function create({ originalPrice, sellPrice, hasNitro }) {
    const { rows } = await query(
        `INSERT INTO decorations (original_price, sell_price, has_nitro)
         VALUES ($1, $2, $3)
         RETURNING *`,
        [originalPrice, sellPrice, hasNitro]
    );
    return rowToCamel(rows[0]);
}

async function update(id, fields) {
    const { setClause, values } = buildSet(fields, 2);
    const { rows } = await query(
        `UPDATE decorations SET ${setClause} WHERE id = $1 RETURNING *`,
        [id, ...values]
    );
    return rowToCamel(rows[0]);
}

async function remove(id) {
    const { rows } = await query('DELETE FROM decorations WHERE id = $1 RETURNING *', [id]);
    return rowToCamel(rows[0]);
}

module.exports = { getAll, getById, create, update, remove };
