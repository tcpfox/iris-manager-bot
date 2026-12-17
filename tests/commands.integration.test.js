const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');

const {
    shutdown,
    getBetaRowCounts,
    resetDecorationsSeq,
    createMockUser,
    createMockInteraction
} = require('./helpers/testUtils');

const ordersRepo = require('../database/repositories/ordersRepo');
const productsRepo = require('../database/repositories/productsRepo');
const decorationsRepo = require('../database/repositories/decorationsRepo');
const categoriesRepo = require('../database/repositories/categoriesRepo');
const botStateRepo = require('../database/repositories/botStateRepo');
const { PRICE_PANEL_STATE_KEY, DECO_PANEL_STATE_KEY } = require('../utils/panelManager');

async function cleanupPanelState() {
    await botStateRepo.remove(PRICE_PANEL_STATE_KEY);
    await botStateRepo.remove(DECO_PANEL_STATE_KEY);
}

const interactionCreate = require('../events/interactionCreate');
const addorder = require('../slashCommands/store/addorder');
const checkorder = require('../slashCommands/store/checkorder');
const editorder = require('../slashCommands/store/editorder');
const delorder = require('../slashCommands/store/delorder');
const togglewarranty = require('../slashCommands/store/togglewarranty');
const leaderboard = require('../slashCommands/store/leaderboard');
const totalfeedback = require('../slashCommands/store/totalfeedback');
const info = require('../slashCommands/store/info');
const listdeco = require('../slashCommands/store/listdeco');
const adddeco = require('../slashCommands/store/adddeco');
const editdeco = require('../slashCommands/store/editdeco');
const deldeco = require('../slashCommands/store/deldeco');
const addproduct = require('../slashCommands/store/addproduct');
const editproduct = require('../slashCommands/store/editproduct');
const delproduct = require('../slashCommands/store/delproduct');
const panelprice = require('../slashCommands/store/panelprice');
const paneldeco = require('../slashCommands/store/paneldeco');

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

describe('Read-Only Slash Commands Integration (Mocked Discord Interactions)', () => {
    it('/checkorder finds existing order both with and without ORD prefix, and handles missing ID', async () => {
        const existing = (await ordersRepo.getAll())[0];
        assert.ok(existing);

        // With ORD prefix
        const ix1 = createMockInteraction({
            commandName: 'checkorder',
            options: { orderid: existing.orderId }
        });
        await checkorder.execute(ix1);
        assert.equal(ix1.deferred, true);
        assert.equal(ix1._editReplies.length, 1);
        assert.ok(ix1._editReplies[0].embeds?.length === 1);
        assert.ok(ix1._editReplies[0].embeds[0].data.description.includes(existing.orderId));

        // Without ORD prefix
        const stripped = existing.orderId.replace(/^ORD/, '');
        const ix2 = createMockInteraction({
            commandName: 'checkorder',
            options: { orderid: stripped }
        });
        await checkorder.execute(ix2);
        assert.equal(ix2._editReplies.length, 1);
        assert.ok(ix2._editReplies[0].embeds[0].data.description.includes(existing.orderId));

        // Missing order
        const ix3 = createMockInteraction({
            commandName: 'checkorder',
            options: { orderid: 'ORD_NONEXISTENT_999999' }
        });
        await checkorder.execute(ix3);
        assert.equal(ix3._editReplies.length, 1);
        assert.equal(typeof ix3._editReplies[0].content, 'string');
    });

    it('/leaderboard renders overview totals, top customers, pagination buttons, and collector', async () => {
        const totals = await ordersRepo.getOrderTotals();
        const ix = createMockInteraction({ commandName: 'leaderboard' });
        await leaderboard.execute(ix);

        assert.equal(ix.deferred, true);
        assert.equal(ix._editReplies.length, 1);
        const reply = ix._editReplies[0];
        assert.equal(reply.embeds.length, 1);
        assert.equal(reply.components.length, 1);
        assert.equal(ix._collectors.length, 1);

        const overviewField = reply.embeds[0].data.fields[0].value;
        assert.ok(overviewField.includes(totals.totalOrders.toLocaleString('vi-VN')));
        assert.ok(overviewField.includes(totals.uniqueCustomers.toLocaleString('vi-VN')));
        assert.ok(overviewField.includes(totals.totalRevenue.toLocaleString('vi-VN')));
    });

    it('/totalfeedback returns exact order count', async () => {
        const count = await ordersRepo.count();
        const ix = createMockInteraction({ commandName: 'totalfeedback' });
        await totalfeedback.execute(ix);

        assert.equal(ix._editReplies.length, 1);
        const desc = ix._editReplies[0].embeds[0].data.description;
        assert.ok(desc.includes(count.toLocaleString('vi-VN')));
    });

    it('/listdeco renders all decorations grouped by Nitro status', async () => {
        const decos = await decorationsRepo.getAll();
        const ix = createMockInteraction({ commandName: 'listdeco' });
        await listdeco.execute(ix);

        assert.equal(ix._editReplies.length, 1);
        const desc = ix._editReplies[0].embeds[0].data.description;
        assert.ok(desc.includes(String(decos.length)));
    });

    it('/info works for a user with orders and a user with zero orders', async () => {
        const sample = (await ordersRepo.getAll())[0];
        const targetWithOrders = createMockUser({ id: sample.userId, username: 'masked_user' });
        const ix1 = createMockInteraction({
            commandName: 'info',
            options: { user: targetWithOrders }
        });
        await info.execute(ix1);
        assert.equal(ix1._editReplies.length, 1);
        assert.equal(ix1._editReplies[0].embeds.length, 1);

        const targetEmpty = createMockUser({ id: '999000000000999999', username: 'zero_order_user' });
        const ix2 = createMockInteraction({
            commandName: 'info',
            options: { user: targetEmpty }
        });
        await info.execute(ix2);
        assert.equal(ix2._editReplies.length, 1);
        assert.equal(ix2._editReplies[0].embeds.length, 1);
    });

    it('/panelprice and /paneldeco post and pin panels with mocked Discord channel', async () => {
        try {
            const ixPrice = createMockInteraction({ commandName: 'panelprice' });
            await panelprice.execute(ixPrice);
            assert.equal(ixPrice._panelChannelSent.length, 1);
            const menuOptions = ixPrice._panelChannelSent[0].components[0].components[0].options;
            assert.equal(menuOptions.length, EXPECTED_COUNTS.categories);
            assert.equal(ixPrice._getPanelMeta().pinnedCount, 1);

            const ixDeco = createMockInteraction({ commandName: 'paneldeco' });
            await paneldeco.execute(ixDeco);
            assert.equal(ixDeco._panelChannelSent.length, 1);
            assert.equal(ixDeco._panelChannelSent[0].components[0].components.length, 2);
            assert.equal(ixDeco._getPanelMeta().pinnedCount, 1);
        } finally {
            await cleanupPanelState();
        }
    });

    it('interactionCreate routes autocomplete for addproduct, editproduct, delproduct', async () => {
        const slashCommands = new Map([
            ['addproduct', addproduct],
            ['editproduct', editproduct],
            ['delproduct', delproduct]
        ]);

        const ixCat = createMockInteraction({
            commandName: 'addproduct',
            isChatInput: false,
            isAutocomplete: true,
            focusedValue: '',
            slashCommands
        });
        await interactionCreate.execute(ixCat);
        assert.equal(ixCat._respondedChoices.length, 1);
        assert.equal(ixCat._respondedChoices[0].length, EXPECTED_COUNTS.categories);

        const ixEdit = createMockInteraction({
            commandName: 'editproduct',
            isChatInput: false,
            isAutocomplete: true,
            focusedValue: '',
            slashCommands
        });
        await interactionCreate.execute(ixEdit);
        assert.equal(ixEdit._respondedChoices.length, 1);
        assert.equal(ixEdit._respondedChoices[0].length, EXPECTED_COUNTS.products);

        const ixDel = createMockInteraction({
            commandName: 'delproduct',
            isChatInput: false,
            isAutocomplete: true,
            focusedValue: 'nonexistent_xyz_filter',
            slashCommands
        });
        await interactionCreate.execute(ixDel);
        assert.equal(ixDel._respondedChoices.length, 1);
        assert.equal(ixDel._respondedChoices[0].length, 0);
    });
});

describe('Write Slash Commands Integration (Staff Gate + Full CRUD + Cleanup)', () => {
    it('non-staff users are rejected from /addorder, /editorder, /delorder, /togglewarranty', async () => {
        const fakeBuyer = createMockUser({ id: '999000000000000111', username: 'buyer_test' });
        for (const [cmd, opts] of [
            [addorder, { user: fakeBuyer, ordername: 'Blocked', price: 10000, warranty: true }],
            [editorder, { orderid: 'ORD_FAKE', warranty: false }],
            [delorder, { orderid: 'ORD_FAKE' }],
            [togglewarranty, { orderid: 'ORD_FAKE' }]
        ]) {
            const ix = createMockInteraction({
                commandName: cmd.data.name,
                isStaff: false,
                options: opts
            });
            await cmd.execute(ix);
            assert.equal(ix.deferred, false);
            assert.equal(ix._replies.length, 1);
            assert.equal(ix._replies[0].ephemeral, true);
        }
    });

    it('order command lifecycle: /addorder -> /checkorder -> /editorder -> /togglewarranty -> /delorder', async () => {
        const fakeBuyer = createMockUser({ id: '999000000000000222', username: 'qa_order_buyer' });
        let createdOrderId = null;

        try {
            // 1. /addorder
            const ixAdd = createMockInteraction({
                commandName: 'addorder',
                isStaff: true,
                options: {
                    user: fakeBuyer,
                    ordername: 'QA Test Order Item',
                    price: 125000,
                    warranty: true
                }
            });
            await addorder.execute(ixAdd);
            assert.equal(ixAdd._editReplies.length, 1);
            const desc = ixAdd._editReplies[0].embeds[0].data.description;
            const match = desc.match(/`(ORD[A-Z0-9]+)`/);
            assert.ok(match, 'addorder embed must contain generated ORD ID');
            createdOrderId = match[1];

            // Feedback request posted to channel + DM
            assert.equal(ixAdd._channelMessages.length, 1);
            assert.equal(fakeBuyer._dmMessages.length, 1);

            const dbRow = await ordersRepo.getById(createdOrderId);
            assert.ok(dbRow);
            assert.equal(dbRow.price, 125000);
            assert.equal(dbRow.hasWarranty, true);
            assert.equal(dbRow.warrantyEligible, true);

            // 2. /editorder -> warranty: false
            const ixEdit = createMockInteraction({
                commandName: 'editorder',
                isStaff: true,
                options: { orderid: createdOrderId.replace(/^ORD/, ''), warranty: false }
            });
            await editorder.execute(ixEdit);
            const afterEdit = await ordersRepo.getById(createdOrderId);
            assert.equal(afterEdit.hasWarranty, false);
            assert.equal(afterEdit.warrantyEligible, false);

            // 3. /togglewarranty -> flips warrantyEligible back to true
            const ixToggle = createMockInteraction({
                commandName: 'togglewarranty',
                isStaff: true,
                options: { orderid: createdOrderId }
            });
            await togglewarranty.execute(ixToggle);
            const afterToggle = await ordersRepo.getById(createdOrderId);
            assert.equal(afterToggle.warrantyEligible, true);

            // 4. /delorder -> deletes order cleanly
            const ixDel = createMockInteraction({
                commandName: 'delorder',
                isStaff: true,
                options: { orderid: createdOrderId }
            });
            await delorder.execute(ixDel);
            assert.equal(ixDel._editReplies.length, 1);
            assert.equal(ixDel._editReplies[0].embeds?.length, 1);
            const afterDel = await ordersRepo.getById(createdOrderId);
            assert.equal(afterDel, undefined);
            createdOrderId = null;
        } finally {
            if (createdOrderId) {
                await ordersRepo.remove(createdOrderId);
            }
        }
    });

    it('decoration command lifecycle: /adddeco (validation + create) -> /editdeco -> /deldeco', async () => {
        const before = await decorationsRepo.getAll();
        const maxId = before.reduce((m, d) => Math.max(m, d.id), 0);
        let createdId = null;

        try {
            // Invalid sell >= original rejected without DB insert
            const ixBad = createMockInteraction({
                commandName: 'adddeco',
                options: { originalprice: 50000, sellprice: 60000, hasnitro: true }
            });
            await adddeco.execute(ixBad);
            assert.equal((await decorationsRepo.getAll()).length, before.length);

            // Valid create
            const ixAdd = createMockInteraction({
                commandName: 'adddeco',
                options: { originalprice: 180000, sellprice: 115000, hasnitro: true }
            });
            await adddeco.execute(ixAdd);
            const addDesc = ixAdd._editReplies[0].embeds[0].data.description;
            const idMatch = addDesc.match(/\*\*ID:\*\*\s*(\d+)/);
            assert.ok(idMatch);
            createdId = Number(idMatch[1]);
            assert.equal(createdId, maxId + 1);

            // /editdeco
            const ixEdit = createMockInteraction({
                commandName: 'editdeco',
                options: { id: createdId, originalprice: 190000, sellprice: 110000, hasnitro: false }
            });
            await editdeco.execute(ixEdit);
            const updated = await decorationsRepo.getById(createdId);
            assert.equal(updated.originalPrice, 190000);
            assert.equal(updated.sellPrice, 110000);
            assert.equal(updated.hasNitro, false);

            // /deldeco
            const ixDel = createMockInteraction({
                commandName: 'deldeco',
                options: { id: createdId }
            });
            await deldeco.execute(ixDel);
            assert.equal(await decorationsRepo.getById(createdId), undefined);
            createdId = null;
        } finally {
            if (createdId !== null) {
                await decorationsRepo.remove(createdId);
            }
            await resetDecorationsSeq();
            await cleanupPanelState();
        }
    });

    it('product command lifecycle: /addproduct -> /editproduct (price & name/id) -> /delproduct', async () => {
        const existingCat = (await categoriesRepo.getAll())[0];
        const origName = 'QA Test Product Alpha';
        const renamedName = 'QA Test Product Beta';

        try {
            // /addproduct
            const ixAdd = createMockInteraction({
                commandName: 'addproduct',
                options: {
                    category: existingCat.name,
                    proname: origName,
                    description: 'Temporary QA test product',
                    price: 45000,
                    image: null
                }
            });
            await addproduct.execute(ixAdd);
            const created = await productsRepo.getByName(origName);
            assert.ok(created);
            assert.equal(created.id, 'qa_test_product_alpha');
            assert.equal(created.price, 45000);

            // Duplicate /addproduct rejected cleanly
            const ixDup = createMockInteraction({
                commandName: 'addproduct',
                options: {
                    category: existingCat.name,
                    proname: origName,
                    description: 'Dup',
                    price: 45000,
                    image: null
                }
            });
            await addproduct.execute(ixDup);
            assert.equal(typeof ixDup._editReplies[0].content, 'string');

            // /editproduct price
            const ixEditPrice = createMockInteraction({
                commandName: 'editproduct',
                options: { product: origName, field: 'price', value: '55000' }
            });
            await editproduct.execute(ixEditPrice);
            assert.equal((await productsRepo.getByName(origName)).price, 55000);

            // /editproduct name (updates PRIMARY KEY id slug too)
            const ixEditName = createMockInteraction({
                commandName: 'editproduct',
                options: { product: origName, field: 'name', value: renamedName }
            });
            await editproduct.execute(ixEditName);
            assert.equal(await productsRepo.getByName(origName), undefined);
            const renamed = await productsRepo.getByName(renamedName);
            assert.ok(renamed);
            assert.equal(renamed.id, 'qa_test_product_beta');

            // /delproduct
            const ixDel = createMockInteraction({
                commandName: 'delproduct',
                options: { product: renamedName }
            });
            await delproduct.execute(ixDel);
            assert.equal(await productsRepo.getByName(renamedName), undefined);
        } finally {
            await productsRepo.removeByName(origName);
            await productsRepo.removeByName(renamedName);
            await cleanupPanelState();
        }
    });

    it('BETA table counts remain strictly unchanged after all command tests (11/6/11/2204/2)', async () => {
        const counts = await getBetaRowCounts();
        assert.deepEqual(counts, EXPECTED_COUNTS);
    });
});