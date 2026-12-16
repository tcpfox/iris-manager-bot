// IRIS-P2-DATALAYER: applies supabase/migrations/*.sql in filename order,
// tracked in a schema_migrations table, one transaction per file.
//
// Usage:
//   node scripts/migrate.js                 apply all pending migrations
//   node scripts/migrate.js --stop-after=0001   apply pending migrations up to
//                                                and including the first file
//                                                whose name starts with "0001",
//                                                then exit without touching any
//                                                later file (e.g. 0002_tickets.sql)
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env'), quiet: true });

const fs = require('fs');
const path = require('path');
const { pool, withTransaction, shutdown } = require('../database/db');

const MIGRATIONS_DIR = path.join(__dirname, '..', 'supabase', 'migrations');

function parseStopAfter(argv) {
    const arg = argv.find(a => a.startsWith('--stop-after='));
    return arg ? arg.slice('--stop-after='.length) : null;
}

async function ensureMigrationsTable() {
    await pool.query(`
        CREATE TABLE IF NOT EXISTS schema_migrations (
            filename    TEXT PRIMARY KEY,
            applied_at  TIMESTAMPTZ NOT NULL DEFAULT now()
        )
    `);
    // IRIS-P3-FIX: schema_migrations has no RLS policies of its own (it's not
    // app data), so an explicit REVOKE closes the same anon/authenticated
    // read gap the app tables already got in 0001_store.sql. Idempotent.
    await pool.query(`
        REVOKE ALL ON schema_migrations FROM PUBLIC, anon, authenticated
    `);
}

async function getAppliedFilenames() {
    const { rows } = await pool.query('SELECT filename FROM schema_migrations');
    return new Set(rows.map(r => r.filename));
}

async function applyMigration(filename) {
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, filename), 'utf8');
    await withTransaction(async client => {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (filename) VALUES ($1)', [filename]);
    });
}

async function main() {
    const stopAfter = parseStopAfter(process.argv.slice(2));

    const allFiles = fs.readdirSync(MIGRATIONS_DIR)
        .filter(f => f.endsWith('.sql'))
        .sort();

    await ensureMigrationsTable();
    const applied = await getAppliedFilenames();

    for (const filename of allFiles) {
        if (applied.has(filename)) {
            console.log(`⏭  Skipping already-applied: ${filename}`);
        } else {
            console.log(`▶  Applying: ${filename}`);
            await applyMigration(filename);
            console.log(`✅ Applied: ${filename}`);
        }

        if (stopAfter && filename.startsWith(stopAfter)) {
            console.log(`⏹  --stop-after=${stopAfter} reached at ${filename}, stopping.`);
            break;
        }
    }
}

main()
    .then(async () => {
        await shutdown();
        process.exit(0);
    })
    .catch(async err => {
        console.error('❌ Migration failed:', err.message);
        await shutdown();
        process.exit(1);
    });
