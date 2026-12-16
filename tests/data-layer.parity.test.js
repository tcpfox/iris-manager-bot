const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');

const {
    pool,
    shutdown,
    loadJson,
    getBetaRowCounts,
    resetDecorationsSeq,
    withRolledBackTx
} = require('./helpers/testUtils');

const categoriesRepo = require('../database/repositories/categoriesRepo');
const productsRepo = require('../database/repositories/productsRepo');
const decorationsRepo = require('../database/repositories/decorationsRepo');
const ordersRepo = require('../database/repositories/ordersRepo');
const botStateRepo = require('../database/repositories/botStateRepo');
const Database = require('../database/database');
const warrantyUtils = require('../utils/warrantyUtils');
const commandHelpers = require('../utils/commandHelpers');
const config = require('../config');

const EXPECTED_COUNTS = {
    categories: 11,
    products: 6,
    decorations: 11,
    orders: 2204,
    bot_state: 2
};

after(async () => {
    await shutdown();
});

describe('Data Layer Parity vs Legacy JSON (Read-Only on BETA)', () => {
    it('BETA baseline table counts match imported JSON files', async () => {
        const counts = await getBetaRowCounts();
        assert.deepEqual(counts, EXPECTED_COUNTS);
    });

    it('categoriesRepo matches categories.json (getAll, getById, getByName)', async () => {
        const jsonCats = loadJson('database/categories.json').items;
        const dbCats = await categoriesRepo.getAll();

        assert.equal(dbCats.length, jsonCats.length);
        const jsonIds = new Set(jsonCats.map(c => c.id));
        const dbIds = new Set(dbCats.map(c => c.id));
        assert.deepEqual(dbIds, jsonIds);

        // Verify ordering: position ASC NULLS LAST, then name
        for (let i = 1; i < dbCats.length; i++) {
            const prev = dbCats[i - 1];
            const curr = dbCats[i];
            if (prev.position !== null && curr.position !== null) {
                assert.ok(prev.position <= curr.position);
            }
        }

        const sample = jsonCats[0];
        const byId = await categoriesRepo.getById(sample.id);
        assert.equal(byId.id, sample.id);
        assert.equal(byId.name, sample.name);

        const byNameMixedCase = await categoriesRepo.getByName(sample.name.toUpperCase());
        assert.equal(byNameMixedCase.id, sample.id);

        assert.equal(await categoriesRepo.getById('nonexistent_cat_id'), undefined);
    });

    it('productsRepo matches products.json (getAll, getByCategoryId, getById, getByName)', async () => {
        const jsonProds = loadJson('database/products.json').items;
        const dbProds = await productsRepo.getAll();

        assert.equal(dbProds.length, jsonProds.length);
        const jsonMap = new Map(jsonProds.map(p => [p.id, p]));
        for (const p of dbProds) {
            const orig = jsonMap.get(p.id);
            assert.ok(orig, 'Every DB product must exist in products.json');
            assert.equal(p.name, orig.name);
            assert.equal(p.price, orig.price);
            assert.equal(p.categoryId, orig.categoryId);
        }

        const sample = jsonProds[0];
        const byId = await productsRepo.getById(sample.id);
        assert.equal(byId.id, sample.id);

        const byName = await productsRepo.getByName(sample.name.toLowerCase());
        assert.equal(byName.id, sample.id);

        const byCat = await productsRepo.getByCategoryId(sample.categoryId);
        const expectedCatCount = jsonProds.filter(p => p.categoryId === sample.categoryId).length;
        assert.equal(byCat.length, expectedCatCount);
    });

    it('decorationsRepo matches decorations.json (getAll, getById)', async () => {
        const jsonDecos = loadJson('database/decorations.json').decorations;
        const dbDecos = await decorationsRepo.getAll();

        assert.equal(dbDecos.length, jsonDecos.length);
        const sortedJson = [...jsonDecos].sort((a, b) => a.id - b.id);
        for (let i = 0; i < sortedJson.length; i++) {
            assert.equal(dbDecos[i].id, sortedJson[i].id);
            assert.equal(dbDecos[i].originalPrice, sortedJson[i].originalPrice);
            assert.equal(dbDecos[i].sellPrice, sortedJson[i].sellPrice);
            assert.equal(dbDecos[i].hasNitro, sortedJson[i].hasNitro);
        }

        const first = await decorationsRepo.getById(sortedJson[0].id);
        assert.equal(first.sellPrice, sortedJson[0].sellPrice);
        assert.equal(await decorationsRepo.getById(999999), undefined);
    });

    it('ordersRepo count, getAll, getById, findByIdFlexible, getByUserId match orders.json', async () => {
        const jsonOrders = loadJson('database/orders.json').orders;

        const dbCount = await ordersRepo.count();
        assert.equal(dbCount, jsonOrders.length);

        const dbAll = await ordersRepo.getAll();
        assert.equal(dbAll.length, jsonOrders.length);

        // Verify chronological ordering of getAll()
        for (let i = 1; i < dbAll.length; i++) {
            assert.ok(new Date(dbAll[i - 1].purchaseDate) <= new Date(dbAll[i].purchaseDate));
        }

        // Null-price count parity (1398 legacy backfilled orders)
        const jsonNullPrices = jsonOrders.filter(o => o.price === null || o.price === undefined).length;
        const dbNullPrices = dbAll.filter(o => o.price === null).length;
        assert.equal(dbNullPrices, jsonNullPrices);

        // Lookup by exact ID and without ORD prefix (findByIdFlexible)
        const sample = jsonOrders.find(o => o.price !== null) || jsonOrders[0];
        const byExact = await ordersRepo.getById(sample.orderId);
        assert.equal(byExact.orderId, sample.orderId);
        assert.equal(byExact.price, sample.price);

        const stripped = sample.orderId.replace(/^ORD/, '');
        const byStripped = await ordersRepo.findByIdFlexible(stripped);
        assert.equal(byStripped.orderId, sample.orderId);
        const byWithPrefix = await ordersRepo.findByIdFlexible(sample.orderId);
        assert.equal(byWithPrefix.orderId, sample.orderId);

        // Lookup by userId (DESC by purchaseDate)
        const userOrdersJson = jsonOrders.filter(o => o.userId === sample.userId);
        const userOrdersDb = await ordersRepo.getByUserId(sample.userId);
        assert.equal(userOrdersDb.length, userOrdersJson.length);
        for (let i = 1; i < userOrdersDb.length; i++) {
            assert.ok(new Date(userOrdersDb[i - 1].purchaseDate) >= new Date(userOrdersDb[i].purchaseDate));
        }
    });

    it('ordersRepo.getOrderTotals and getLeaderboardStats match legacy JSON leaderboard logic', async () => {
        const jsonOrders = loadJson('database/orders.json').orders;

        // Exact legacy JS algorithm from main:slashCommands/store/leaderboard.js
        const expectedTotalOrders = jsonOrders.length;
        const expectedUniqueCustomers = new Set(jsonOrders.map(o => o.userId)).size;
        const expectedTotalRevenue = jsonOrders.reduce((sum, o) => sum + (o.price || 0), 0);

        const totals = await ordersRepo.getOrderTotals();
        assert.equal(totals.totalOrders, expectedTotalOrders);
        assert.equal(totals.uniqueCustomers, expectedUniqueCustomers);
        assert.equal(totals.totalRevenue, expectedTotalRevenue);

        // Per-customer totals
        const customerMap = new Map();
        for (const o of jsonOrders) {
            if (!customerMap.has(o.userId)) {
                customerMap.set(o.userId, { totalSpent: 0, orderCount: 0 });
            }
            const s = customerMap.get(o.userId);
            s.totalSpent += (o.price || 0);
            s.orderCount += 1;
        }
        const expectedSorted = Array.from(customerMap.entries())
            .map(([userId, v]) => ({ userId, ...v }))
            .sort((a, b) => b.totalSpent - a.totalSpent);

        const dbLeaderboard = await ordersRepo.getLeaderboardStats();
        assert.equal(dbLeaderboard.length, expectedSorted.length);

        // Check non-increasing spend ordering and exact per-user aggregates
        for (let i = 0; i < dbLeaderboard.length; i++) {
            if (i > 0) {
                assert.ok(dbLeaderboard[i - 1].totalSpent >= dbLeaderboard[i].totalSpent);
            }
            const expectedUser = customerMap.get(dbLeaderboard[i].userId);
            assert.ok(expectedUser, 'Leaderboard user must exist in JSON map');
            assert.equal(dbLeaderboard[i].totalSpent, expectedUser.totalSpent);
            assert.equal(dbLeaderboard[i].orderCount, expectedUser.orderCount);
        }

        // Top-10 spend values match exactly
        assert.deepEqual(
            dbLeaderboard.slice(0, 10).map(r => r.totalSpent),
            expectedSorted.slice(0, 10).map(r => r.totalSpent)
        );
    });

    it('botStateRepo and Database class match data.json', async () => {
        const jsonState = loadJson('database/data.json');
        const dbState = await botStateRepo.getAll();
        assert.deepEqual(dbState, jsonState);

        const db = new Database();
        await db.init();
        assert.deepEqual(db.getAll(), jsonState);
        for (const key of Object.keys(jsonState)) {
            assert.equal(db.has(key), true);
            assert.deepEqual(db.get(key), jsonState[key]);
        }
        assert.equal(db.getLastFeedbackEmbed(), jsonState.lastFeedbackEmbed || null);
    });

    it('warrantyUtils status & read-only sweep count match legacy JSON logic', async () => {
        const jsonOrders = loadJson('database/orders.json').orders;
        const deadlineHours = config.WARRANTY?.FEEDBACK_DEADLINE_HOURS || 24;

        // Read-only count comparison for sweepWarranty WHERE predicate
        const nowMs = Date.now();
        const jsSweepCount = jsonOrders.filter(o => {
            if (o.hasFeedback || o.leftServer) return false;
            if (o.hasWarranty === false) return false;
            const hoursDiff = (nowMs - new Date(o.purchaseDate).getTime()) / (1000 * 60 * 60);
            return hoursDiff > deadlineHours;
        }).length;

        const { rows } = await pool.query(
            `SELECT COUNT(*)::int AS c FROM orders
             WHERE has_feedback = false
               AND left_server = false
               AND has_warranty = true
               AND purchase_date < now() - ($1 || ' hours')::interval`,
            [deadlineHours]
        );
        assert.equal(rows[0].c, jsSweepCount);

        // getOrderWarrantyStatus on a real order
        const sample = jsonOrders[0];
        const status = await warrantyUtils.getOrderWarrantyStatus(sample.orderId);
        assert.ok(status);
        assert.equal(status.order.orderId, sample.orderId);
        assert.equal(status.hasWarranty, sample.hasWarranty !== false);
        assert.equal(status.hasFeedback, Boolean(sample.hasFeedback));
        assert.equal(status.leftServer, Boolean(sample.leftServer));

        // Non-existent order returns null
        assert.equal(await warrantyUtils.getOrderWarrantyStatus('ORD_DOES_NOT_EXIST'), null);
    });

    it('commandHelpers loads category/product choices and filters with 25-item cap', async () => {
        const catChoices = await commandHelpers.loadCategoryChoices();
        const prodChoices = await commandHelpers.loadProductChoices();
        assert.equal(catChoices.length, EXPECTED_COUNTS.categories);
        assert.equal(prodChoices.length, EXPECTED_COUNTS.products);

        const many = Array.from({ length: 40 }, (_, i) => ({ name: `Item ${i}`, value: `Item ${i}` }));
        const filtered = commandHelpers.filterChoices(many, 'item');
        assert.equal(filtered.length, 25);
        assert.equal(commandHelpers.filterChoices(many, 'ITEM 39').length, 1);
    });
});

describe('Data Layer Write Operations, Constraints & Warranty Mutations (Isolated / Rolled Back)', () => {
    it('decorations CHECK constraints reject invalid prices (rolled back)', async () => {
        await withRolledBackTx(async client => {
            await assert.rejects(
                client.query('INSERT INTO decorations (original_price, sell_price, has_nitro) VALUES ($1, $2, $3)', [0, 10000, true]),
                /check/i
            );
        });

        await withRolledBackTx(async client => {
            await assert.rejects(
                client.query('INSERT INTO decorations (original_price, sell_price, has_nitro) VALUES ($1, $2, $3)', [100000, 0, true]),
                /check/i
            );
        });

        await withRolledBackTx(async client => {
            await assert.rejects(
                client.query('INSERT INTO decorations (original_price, sell_price, has_nitro) VALUES ($1, $2, $3)', [50000, 50000, true]),
                /decorations_sell_lt_original/i
            );
        });

        await withRolledBackTx(async client => {
            await assert.rejects(
                client.query('INSERT INTO decorations (original_price, sell_price, has_nitro) VALUES ($1, $2, $3)', [50000, 60000, false]),
                /decorations_sell_lt_original/i
            );
        });
    });

    it('products FK constraint rejects nonexistent category_id and negative price (rolled back)', async () => {
        await withRolledBackTx(async client => {
            await assert.rejects(
                client.query(
                    `INSERT INTO products (id, name, description, price, category_id)
                     VALUES ('test_fk_prod', 'Test FK', 'Desc', 10000, 'nonexistent_category_999')`
                ),
                /foreign key/i
            );
        });

        const existingCat = (await categoriesRepo.getAll())[0];
        await withRolledBackTx(async client => {
            await assert.rejects(
                client.query(
                    `INSERT INTO products (id, name, description, price, category_id)
                     VALUES ('test_neg_prod', 'Test Neg', 'Desc', -1, $1)`,
                    [existingCat.id]
                ),
                /check/i
            );
        });
    });

    it('decorationsRepo create assigns id = max + 1, update & remove clean up properly', async () => {
        // Sequences are non-transactional: rolled-back failed INSERTs above still consumed ids.
        await resetDecorationsSeq();
        const before = await decorationsRepo.getAll();
        const maxId = before.reduce((m, d) => Math.max(m, d.id), 0);
        let createdId = null;

        try {
            const created = await decorationsRepo.create({
                originalPrice: 200000,
                sellPrice: 120000,
                hasNitro: true
            });
            createdId = created.id;
            assert.equal(created.id, maxId + 1);
            assert.equal(created.originalPrice, 200000);
            assert.equal(created.sellPrice, 120000);
            assert.equal(created.hasNitro, true);

            const updated = await decorationsRepo.update(createdId, { sellPrice: 110000, hasNitro: false });
            assert.equal(updated.sellPrice, 110000);
            assert.equal(updated.hasNitro, false);

            const removed = await decorationsRepo.remove(createdId);
            assert.equal(removed.id, createdId);
            createdId = null;
        } finally {
            if (createdId !== null) {
                await decorationsRepo.remove(createdId);
            }
            await resetDecorationsSeq();
        }
    });

    it('warrantyUtils markUserLeftServer & markOrderFeedback & finders behave identically to legacy JSON', async () => {
        const fakeUserId = 'TEST_USER_WARRANTY_001';
        const fakeSellerId = 'TEST_SELLER_001';
        const now = Date.now();
        const tMinus2h = new Date(now - 2 * 3600 * 1000).toISOString();
        const tMinus1h = new Date(now - 1 * 3600 * 1000).toISOString();
        const tPlus1h = new Date(now + 1 * 3600 * 1000).toISOString();

        const ord1 = `ORDTEST_${now}_A1`;
        const ord2 = `ORDTEST_${now}_A2`;
        const ord3 = `ORDTEST_${now}_A3`;
        const createdIds = [ord1, ord2, ord3];

        try {
            // Order 1: hasWarranty=true, bought 2h ago
            await ordersRepo.create({
                orderId: ord1,
                userId: fakeUserId,
                username: 'test_buyer',
                orderName: 'Nitro Boost 100%_Special',
                price: 99000,
                purchaseDate: tMinus2h,
                addedBy: fakeSellerId,
                addedAt: tMinus2h,
                channelId: 'ch_test',
                hasWarranty: true,
                hasFeedback: false,
                warrantyEligible: true,
                leftServer: false
            });

            // Order 2: hasWarranty=false, bought 1h ago (newer)
            await ordersRepo.create({
                orderId: ord2,
                userId: fakeUserId,
                username: 'test_buyer',
                orderName: 'NoWarranty Item',
                price: 50000,
                purchaseDate: tMinus1h,
                addedBy: fakeSellerId,
                addedAt: tMinus1h,
                channelId: 'ch_test',
                hasWarranty: false,
                hasFeedback: false,
                warrantyEligible: false,
                leftServer: false
            });

            // Order 3: bought in future (after leftDate)
            await ordersRepo.create({
                orderId: ord3,
                userId: fakeUserId,
                username: 'test_buyer',
                orderName: 'Future Order',
                price: 75000,
                purchaseDate: tPlus1h,
                addedBy: fakeSellerId,
                addedAt: tPlus1h,
                channelId: 'ch_test',
                hasWarranty: true,
                hasFeedback: false,
                warrantyEligible: true,
                leftServer: false
            });

            // Substring finder escapes % / _ literals (not SQL LIKE wildcard)
            const foundBySubstr = await warrantyUtils.findOrderByOrderName(fakeUserId, '100%_special');
            assert.equal(foundBySubstr.orderId, ord1);
            const notWildcard = await warrantyUtils.findOrderByOrderName(fakeUserId, '%');
            assert.equal(notWildcard.orderId, ord1); // literal % matches 100%_Special, NOT ord3

            // Seller finder returns latest unfeedback order (ord3)
            const foundBySeller = await warrantyUtils.findOrderByOrderNameAndSeller(fakeUserId, 'ignored', fakeSellerId);
            assert.equal(foundBySeller.orderId, ord3);

            // Wrong user rejected by markOrderFeedback
            const wrongUser = await warrantyUtils.markOrderFeedback(ord1, new Date(now).toISOString(), 'WRONG_USER', null);
            assert.equal(wrongUser, null);

            // Valid feedback within deadline keeps warrantyEligible=true & sets vouchImage
            const fb1 = await warrantyUtils.markOrderFeedback(
                ord1,
                new Date(now - 30 * 60 * 1000).toISOString(),
                fakeUserId,
                'https://files.catbox.moe/test.png'
            );
            assert.equal(fb1.hasFeedback, true);
            assert.equal(fb1.warrantyEligible, true);
            assert.equal(fb1.vouchImage, 'https://files.catbox.moe/test.png');

            // No-warranty order keeps warrantyEligible=false after feedback
            const fb2 = await warrantyUtils.markOrderFeedback(ord2, new Date(now).toISOString(), fakeUserId, null);
            assert.equal(fb2.hasFeedback, true);
            assert.equal(fb2.warrantyEligible, false);

            // markUserLeftServer updates only orders with purchaseDate < leftDate (ord1 & ord2, NOT ord3)
            const leftIso = new Date(now).toISOString();
            const leftUpdated = await warrantyUtils.markUserLeftServer(fakeUserId, leftIso);
            assert.equal(leftUpdated, 2);

            const ord1After = await ordersRepo.getById(ord1);
            const ord2After = await ordersRepo.getById(ord2);
            const ord3After = await ordersRepo.getById(ord3);
            assert.equal(ord1After.leftServer, true);
            assert.equal(ord1After.warrantyEligible, false);
            assert.equal(ord2After.leftServer, true);
            assert.equal(ord2After.warrantyEligible, false);
            assert.equal(ord3After.leftServer, false);
            assert.equal(ord3After.warrantyEligible, true);
        } finally {
            for (const id of createdIds) {
                await ordersRepo.remove(id);
            }
        }
    });

    it('sweepWarranty UPDATE logic flips only overdue eligible orders (rolled back)', async () => {
        const now = Date.now();
        const deadlineHours = config.WARRANTY?.FEEDBACK_DEADLINE_HOURS || 30;
        const overdueIso = new Date(now - (deadlineHours + 5) * 3600 * 1000).toISOString();
        const freshIso = new Date(now - 1 * 3600 * 1000).toISOString();

        const ordOverdue = `ORDTEST_SWEEP_OVER_${now}`;
        const ordFresh = `ORDTEST_SWEEP_FRESH_${now}`;

        await withRolledBackTx(async client => {
            await client.query(
                `INSERT INTO orders (order_id, user_id, username, order_name, price, purchase_date, added_by, added_at, has_warranty, has_feedback, warranty_eligible, left_server)
                 VALUES
                   ($1, 'TEST_SWEEP_U', 'test_u', 'Overdue Order', 10000, $3, 'TEST_SELLER', $3, true, false, true, false),
                   ($2, 'TEST_SWEEP_U', 'test_u', 'Fresh Order', 10000, $4, 'TEST_SELLER', $4, true, false, true, false)`,
                [ordOverdue, ordFresh, overdueIso, freshIso]
            );

            await client.query(
                `UPDATE orders
                 SET warranty_eligible = false
                 WHERE order_id IN ($1, $2)
                   AND has_feedback = false
                   AND left_server = false
                   AND has_warranty = true
                   AND purchase_date < now() - ($3 || ' hours')::interval`,
                [ordOverdue, ordFresh, deadlineHours]
            );

            const { rows } = await client.query(
                `SELECT order_id, warranty_eligible FROM orders WHERE order_id IN ($1, $2) ORDER BY order_id`,
                [ordOverdue, ordFresh]
            );
            const map = Object.fromEntries(rows.map(r => [r.order_id, r.warranty_eligible]));
            assert.equal(map[ordOverdue], false);
            assert.equal(map[ordFresh], true);
        });
    });

    it('botStateRepo set/remove round-trips JSONB key cleanly', async () => {
        const testKey = '__test_qa_bot_state_key__';
        try {
            await botStateRepo.set(testKey, { counter: 42, ok: true });
            const all = await botStateRepo.getAll();
            assert.deepEqual(all[testKey], { counter: 42, ok: true });
        } finally {
            await botStateRepo.remove(testKey);
        }
        const afterRemove = await botStateRepo.getAll();
        assert.equal(testKey in afterRemove, false);
    });

    it('BETA table counts remain completely unchanged (11/6/11/2204/2)', async () => {
        const counts = await getBetaRowCounts();
        assert.deepEqual(counts, EXPECTED_COUNTS);
    });
});