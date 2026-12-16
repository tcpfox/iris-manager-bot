const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');

// Supabase's Postgres/pooler certificate chains to Supabase's own root CA,
// not a public one, so verification needs that CA explicitly -- otherwise
// rejectUnauthorized: true fails every connection with "self-signed
// certificate in certificate chain". DATABASE_SSL_CA_PATH (resolved from the
// repo root) lets ops supply that cert without weakening verification; if
// unset, ssl.ca is simply omitted (same behavior as before this fix).
function buildSslConfig() {
    const ssl = { rejectUnauthorized: true };
    if (process.env.DATABASE_SSL_CA_PATH) {
        const caPath = path.resolve(path.join(__dirname, '..'), process.env.DATABASE_SSL_CA_PATH);
        ssl.ca = fs.readFileSync(caPath, 'utf8');
    }
    return ssl;
}

// Session pooler (port 5432), not the transaction pooler — this bot is a
// long-running single Node process, not serverless, so it needs a stable
// session per connection (prepared statements, LISTEN/NOTIFY-free but still
// session-scoped transactions). See docs/adr/0001-supabase-postgres.md.
const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: buildSslConfig(),
    max: 5
});

pool.on('error', err => {
    console.error('❌ Unexpected Postgres pool error:', err.message);
});

function query(text, params) {
    return pool.query(text, params);
}

async function withTransaction(fn) {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const result = await fn(client);
        await client.query('COMMIT');
        return result;
    } catch (err) {
        await client.query('ROLLBACK');
        throw err;
    } finally {
        client.release();
    }
}

let shuttingDown = false;
async function shutdown() {
    if (shuttingDown) return;
    shuttingDown = true;
    await pool.end();
}

module.exports = { pool, query, withTransaction, shutdown, buildSslConfig };
