const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');

const {
    shutdown,
    getBetaRowCounts,
    resetDecorationsSeq
} = require('./helpers/testUtils');

const ordersRepo = require('../database/repositories/ordersRepo');
const decorationsRepo = require('../database/repositories/decorationsRepo');
const warrantyUtils = require('../utils/warrantyUtils');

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

describe('Concurrency & Race-Condition Safety', () => {
    it('parallel order creation produces zero lost writes', async () => {
        const ts = Date.now();
        const ids = Array.from({ length: 5 }, (_, i) => `ORDTEST_CONC_${ts}_${i}`);

        try {
            const results = await Promise.all(
                ids.map((orderId, i) =>
                    ordersRepo.create({
                        orderId,
                        userId: `TEST_CONC_USER_${i}`,
                        username: `conc_user_${i}`,
                        orderName: `Concurrent Item ${i}`,
                        price: 10000 * (i + 1),
                        purchaseDate: new Date(ts + i * 1000).toISOString(),
                        addedBy: 'TEST_CONC_SELLER',
                        addedAt: new Date(ts).toISOString(),
                        channelId: 'ch_conc',
                        hasWarranty: true,
                        hasFeedback: false,
                        warrantyEligible: true,
                        leftServer: false
                    })
                )
            );

            assert.equal(results.length, 5);
            const fetched = await Promise.all(ids.map(id => ordersRepo.getById(id)));
            for (let i = 0; i < ids.length; i++) {
                assert.ok(fetched[i], `Order ${ids[i]} must exist after parallel create`);
                assert.equal(fetched[i].price, 10000 * (i + 1));
            }
        } finally {
            await Promise.all(ids.map(id => ordersRepo.remove(id)));
        }
    });

    it('parallel markOrderFeedback on the same order serializes via SELECT ... FOR UPDATE without errors', async () => {
        const ts = Date.now();
        const orderId = `ORDTEST_LOCK_${ts}`;
        const userId = 'TEST_LOCK_USER_01';
        const purchaseIso = new Date(ts - 10 * 60 * 1000).toISOString();

        try {
            await ordersRepo.create({
                orderId,
                userId,
                username: 'lock_buyer',
                orderName: 'Lock Test Item',
                price: 50000,
                purchaseDate: purchaseIso,
                addedBy: 'TEST_LOCK_SELLER',
                addedAt: purchaseIso,
                channelId: 'ch_lock',
                hasWarranty: true,
                hasFeedback: false,
                warrantyEligible: true,
                leftServer: false
            });

            const fbTime1 = new Date(ts - 1000).toISOString();
            const fbTime2 = new Date(ts).toISOString();

            const [r1, r2] = await Promise.all([
                warrantyUtils.markOrderFeedback(orderId, fbTime1, userId, 'https://files.catbox.moe/v1.png'),
                warrantyUtils.markOrderFeedback(orderId, fbTime2, userId, 'https://files.catbox.moe/v2.png')
            ]);

            assert.ok(r1);
            assert.ok(r2);
            assert.equal(r1.hasFeedback, true);
            assert.equal(r2.hasFeedback, true);

            const finalRow = await ordersRepo.getById(orderId);
            assert.equal(finalRow.hasFeedback, true);
            assert.equal(finalRow.warrantyEligible, true);
            assert.ok(
                finalRow.vouchImage === 'https://files.catbox.moe/v1.png' ||
                finalRow.vouchImage === 'https://files.catbox.moe/v2.png'
            );
        } finally {
            await ordersRepo.remove(orderId);
        }
    });

    it('parallel decorationsRepo.create assigns distinct sequential IDs with zero collision', async () => {
        const createdIds = [];
        try {
            const results = await Promise.all([
                decorationsRepo.create({ originalPrice: 210000, sellPrice: 120000, hasNitro: true }),
                decorationsRepo.create({ originalPrice: 220000, sellPrice: 130000, hasNitro: false }),
                decorationsRepo.create({ originalPrice: 230000, sellPrice: 140000, hasNitro: true })
            ]);
            for (const r of results) createdIds.push(r.id);

            const uniqueIds = new Set(createdIds);
            assert.equal(uniqueIds.size, 3, 'All concurrent creates must receive unique sequence IDs');
        } finally {
            for (const id of createdIds) {
                await decorationsRepo.remove(id);
            }
            await resetDecorationsSeq();
        }
    });

    it('BETA table counts remain strictly unchanged after concurrency tests (11/6/11/2204/2)', async () => {
        const counts = await getBetaRowCounts();
        assert.deepEqual(counts, EXPECTED_COUNTS);
    });
});