// IRIS-P2-DATALAYER: one-time idempotent backfill of database/*.json into
// Postgres. Safe to re-run (ON CONFLICT DO UPDATE on every table). JSON files
// are left untouched as a backup; this script only reads them.
//
// Usage:
//   node scripts/import-json.js            real import (requires DATABASE_URL)
//   node scripts/import-json.js --dry-run   count-only, no DB connection made
//
// orders.json holds real customer data: this script never logs record
// contents, only per-table counts.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env'), quiet: true });

const fs = require('fs');
const path = require('path');
const { toSnake } = require('../database/caseMap');

const DRY_RUN = process.argv.includes('--dry-run');
const DB_DIR = path.join(__dirname, '..', 'database');

const TABLES = {
    categories: {
        pk: 'id',
        camelKeys: ['id', 'name', 'description', 'icon', 'additionalInfo', 'position',
            'showInPriceList', 'displayStyle', 'displayOrder', 'displayAfterProducts',
            'createdAt', 'createdBy', 'updatedAt', 'updatedBy']
    },
    products: {
        pk: 'id',
        camelKeys: ['id', 'name', 'description', 'price', 'categoryId', 'additionalInfo',
            'imageUrl', 'requestContent', 'tosContent', 'createdAt', 'createdBy']
    },
    decorations: {
        pk: 'id',
        camelKeys: ['id', 'originalPrice', 'sellPrice', 'hasNitro']
    },
    orders: {
        pk: 'order_id',
        camelKeys: ['orderId', 'userId', 'username', 'orderName', 'price', 'purchaseDate',
            'addedBy', 'addedAt', 'channelId', 'hasWarranty', 'hasFeedback',
            'warrantyEligible', 'leftServer', 'leftDate', 'feedbackDate', 'vouchImage']
    }
};

function loadSourceData() {
    const categories = JSON.parse(fs.readFileSync(path.join(DB_DIR, 'categories.json'), 'utf8')).items;
    const products = JSON.parse(fs.readFileSync(path.join(DB_DIR, 'products.json'), 'utf8')).items;
    const decorations = JSON.parse(fs.readFileSync(path.join(DB_DIR, 'decorations.json'), 'utf8')).decorations;
    const orders = JSON.parse(fs.readFileSync(path.join(DB_DIR, 'orders.json'), 'utf8')).orders;
    const botState = JSON.parse(fs.readFileSync(path.join(DB_DIR, 'data.json'), 'utf8'));
    return { categories, products, decorations, orders, botState };
}

// Table/column names come only from the fixed allowlists above, never from
// JSON keys directly, so this is not an injection vector.
async function upsertTable(client, table, pk, camelKeys, rows) {
    let upserted = 0;
    let rejected = 0;
    for (const row of rows) {
        const presentKeys = camelKeys.filter(k => row[k] !== undefined);
        const cols = presentKeys.map(toSnake);
        const values = presentKeys.map(k => row[k] ?? null);
        const placeholders = cols.map((_, i) => `$${i + 1}`);
        const updateSet = cols
            .filter(c => c !== pk)
            .map(c => `${c} = EXCLUDED.${c}`)
            .join(', ');
        const sql = `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${placeholders.join(', ')})
                     ON CONFLICT (${pk}) DO UPDATE SET ${updateSet}`;
        try {
            await client.query(sql, values);
            upserted++;
        } catch (err) {
            rejected++;
            console.error(`❌ Reject in ${table} (pk=${row[presentKeys.find(k => toSnake(k) === pk)] ?? '?'}): ${err.message}`);
        }
    }
    return { upserted, rejected };
}

async function main() {
    const { categories, products, decorations, orders, botState } = loadSourceData();

    if (DRY_RUN) {
        console.log('--dry-run: no DB connection will be made.');
        console.log(`categories: ${categories.length}`);
        console.log(`products: ${products.length}`);
        console.log(`decorations: ${decorations.length}`);
        console.log(`orders: ${orders.length}`);
        console.log(`bot_state keys: ${Object.keys(botState).length}`);
        return;
    }

    const { pool, withTransaction, shutdown } = require('../database/db');
    const botStateRepo = require('../database/repositories/botStateRepo');

    try {
        const results = {};
        await withTransaction(async client => {
            results.categories = await upsertTable(client, 'categories', TABLES.categories.pk, TABLES.categories.camelKeys, categories);
            results.products = await upsertTable(client, 'products', TABLES.products.pk, TABLES.products.camelKeys, products);
            results.decorations = await upsertTable(client, 'decorations', TABLES.decorations.pk, TABLES.decorations.camelKeys, decorations);
            results.orders = await upsertTable(client, 'orders', TABLES.orders.pk, TABLES.orders.camelKeys, orders);
        });

        for (const [key, value] of Object.entries(botState)) {
            await botStateRepo.set(key, value);
        }

        // Re-sync the sequence after explicit-id inserts, so future
        // /adddeco calls don't collide with imported ids. setval's 2nd arg
        // can't go below the sequence minimum (1), so an empty table is
        // floored at 1 with is_called=false (next nextval() still returns 1,
        // rather than skipping straight to 2).
        await pool.query(`
            SELECT setval(
                'decorations_id_seq',
                GREATEST((SELECT COALESCE(MAX(id), 0) FROM decorations), 1),
                (SELECT MAX(id) FROM decorations) IS NOT NULL
            )
        `);

        console.log('--- Import results (upserted / rejected) ---');
        console.log(`categories: ${results.categories.upserted} / ${results.categories.rejected}`);
        console.log(`products: ${results.products.upserted} / ${results.products.rejected}`);
        console.log(`decorations: ${results.decorations.upserted} / ${results.decorations.rejected}`);
        console.log(`orders: ${results.orders.upserted} / ${results.orders.rejected}`);
        console.log(`bot_state keys set: ${Object.keys(botState).length}`);

        console.log('--- Count comparison (JSON source vs DB) ---');
        const dbCounts = await pool.query(`
            SELECT
                (SELECT COUNT(*) FROM categories)::int AS categories,
                (SELECT COUNT(*) FROM products)::int AS products,
                (SELECT COUNT(*) FROM decorations)::int AS decorations,
                (SELECT COUNT(*) FROM orders)::int AS orders
        `);
        const db = dbCounts.rows[0];
        console.log(`categories: json=${categories.length} db=${db.categories} ${categories.length === db.categories ? 'OK' : 'MISMATCH'}`);
        console.log(`products: json=${products.length} db=${db.products} ${products.length === db.products ? 'OK' : 'MISMATCH'}`);
        console.log(`decorations: json=${decorations.length} db=${db.decorations} ${decorations.length === db.decorations ? 'OK' : 'MISMATCH'}`);
        console.log(`orders: json=${orders.length} db=${db.orders} ${orders.length === db.orders ? 'OK' : 'MISMATCH'}`);
    } finally {
        await shutdown();
    }
}

main()
    .then(() => process.exit(0))
    .catch(err => {
        console.error('❌ Import failed:', err.message);
        process.exit(1);
    });
