const { query } = require('../db');
const { rowsToCamel, rowToCamel } = require('../caseMap');
const { buildSet } = require('../sqlHelpers');

async function getAll() {
    const { rows } = await query('SELECT * FROM products ORDER BY name');
    return rowsToCamel(rows);
}

async function getByCategoryId(categoryId) {
    const { rows } = await query(
        'SELECT * FROM products WHERE category_id = $1 ORDER BY name',
        [categoryId]
    );
    return rowsToCamel(rows);
}

async function getByName(name) {
    const { rows } = await query(
        'SELECT * FROM products WHERE lower(name) = lower($1) LIMIT 1',
        [name]
    );
    return rowToCamel(rows[0]);
}

async function getById(id) {
    const { rows } = await query('SELECT * FROM products WHERE id = $1', [id]);
    return rowToCamel(rows[0]);
}

async function create(product) {
    const { rows } = await query(
        `INSERT INTO products (id, name, description, price, category_id, additional_info, image_url, request_content, tos_content, created_at, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
         RETURNING *`,
        [
            product.id,
            product.name,
            product.description,
            product.price,
            product.categoryId,
            product.additionalInfo,
            product.imageUrl,
            product.requestContent || null,
            product.tosContent || null,
            product.createdAt,
            product.createdBy
        ]
    );
    return rowToCamel(rows[0]);
}

// id may itself change (editproduct.js regenerates the slug when the name
// changes) -- updating the PRIMARY KEY in the same UPDATE is fine in Postgres.
async function update(currentId, fields) {
    const { setClause, values } = buildSet(fields, 2);
    const { rows } = await query(
        `UPDATE products SET ${setClause} WHERE id = $1 RETURNING *`,
        [currentId, ...values]
    );
    return rowToCamel(rows[0]);
}

async function removeByName(name) {
    const { rows } = await query(
        'DELETE FROM products WHERE lower(name) = lower($1) RETURNING *',
        [name]
    );
    return rowToCamel(rows[0]);
}

module.exports = { getAll, getByCategoryId, getByName, getById, create, update, removeByName };
