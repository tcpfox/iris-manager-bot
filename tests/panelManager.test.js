const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');

const { shutdown, createMockInteraction } = require('./helpers/testUtils');
const botStateRepo = require('../database/repositories/botStateRepo');
const categoriesRepo = require('../database/repositories/categoriesRepo');
const productsRepo = require('../database/repositories/productsRepo');
const panelManager = require('../utils/panelManager');
const editproduct = require('../slashCommands/store/editproduct');

const TEST_STATE_KEY = 'testPanelMessageIds_panelManagerSpec';
const BOT_USER_ID = 'panel_test_bot_user';

// Mimics the subset of a Discord TextChannel that panelManager touches: fetch by
// single ID (throws when unknown, like discord.js), fetch({limit}) for the first-run
// bulk listing, send/edit/delete on individual messages, and a bulkDelete spy that
// should never be called by panel code (Discord rejects bulkDelete once any message
// in the batch is >14 days old).
function createFakeChannel() {
    const messagesById = new Map();
    let bulkDeleteCalls = 0;
    let nextId = 1;

    function makeMessage(authorId, createdAt) {
        const message = {
            id: `msg_${nextId++}`,
            author: { id: authorId },
            createdAt,
            payload: null,
            edits: [],
            async edit(newPayload) {
                message.payload = newPayload;
                message.edits.push(newPayload);
            },
            async delete() {
                messagesById.delete(message.id);
            }
        };
        return message;
    }

    return {
        _messagesById: messagesById,
        _bulkDeleteCallCount: () => bulkDeleteCalls,
        _seedMessage(authorId, createdAt = new Date()) {
            const message = makeMessage(authorId, createdAt);
            messagesById.set(message.id, message);
            return message;
        },
        messages: {
            async fetch(arg) {
                if (typeof arg === 'string') {
                    const message = messagesById.get(arg);
                    if (!message) {
                        const error = new Error('Unknown Message');
                        error.code = 10008;
                        throw error;
                    }
                    return message;
                }
                return Array.from(messagesById.values());
            }
        },
        async bulkDelete() {
            bulkDeleteCalls += 1;
        },
        async send(payload) {
            const message = makeMessage(BOT_USER_ID, new Date());
            message.payload = payload;
            messagesById.set(message.id, message);
            return {
                id: message.id,
                async pin() {},
                async edit(p) {
                    return message.edit(p);
                }
            };
        }
    };
}

function createFakeClient(channel) {
    return {
        user: { id: BOT_USER_ID },
        channels: {
            async fetch() {
                return channel;
            }
        }
    };
}

async function cleanupTestStateKey() {
    await botStateRepo.remove(TEST_STATE_KEY);
}

after(async () => {
    await shutdown();
});

describe('panelManager.syncPanel (mocked channel/messages)', () => {
    it('first run with no stored state deletes only bot-authored prior messages, then sends and stores fresh ones', async () => {
        const channel = createFakeChannel();
        const staleBotMessage = channel._seedMessage(BOT_USER_ID, new Date('2020-01-01'));
        const otherUserMessage = channel._seedMessage('some_other_user_id', new Date());
        const client = createFakeClient(channel);

        try {
            await cleanupTestStateKey();

            const ok = await panelManager.syncPanel(client, {
                channelId: 'chan_test',
                stateKey: TEST_STATE_KEY,
                payloads: [{ content: 'panel v1' }]
            });

            assert.equal(ok, true);
            assert.equal(channel._messagesById.has(staleBotMessage.id), false, 'stale bot-authored message should be deleted individually');
            assert.equal(channel._messagesById.has(otherUserMessage.id), true, 'non-bot message must never be touched');
            assert.equal(channel._bulkDeleteCallCount(), 0, 'bulkDelete must never be called');

            const stored = (await botStateRepo.getAll())[TEST_STATE_KEY];
            assert.equal(stored.length, 1);
            const sentMessage = channel._messagesById.get(stored[0]);
            assert.ok(sentMessage);
            assert.deepEqual(sentMessage.payload, { content: 'panel v1' });
        } finally {
            await cleanupTestStateKey();
        }
    });

    it('edits the existing message in place on a repeat sync with the same payload count', async () => {
        const channel = createFakeChannel();
        const client = createFakeClient(channel);

        try {
            await cleanupTestStateKey();
            await panelManager.syncPanel(client, { channelId: 'c', stateKey: TEST_STATE_KEY, payloads: [{ content: 'v1' }] });
            const firstIds = (await botStateRepo.getAll())[TEST_STATE_KEY];

            await panelManager.syncPanel(client, { channelId: 'c', stateKey: TEST_STATE_KEY, payloads: [{ content: 'v2' }] });
            const secondIds = (await botStateRepo.getAll())[TEST_STATE_KEY];

            assert.deepEqual(secondIds, firstIds, 'message id must be reused, not replaced');
            const message = channel._messagesById.get(firstIds[0]);
            assert.deepEqual(message.payload, { content: 'v2' });
            assert.equal(message.edits.length, 1);
            assert.equal(channel._bulkDeleteCallCount(), 0);
        } finally {
            await cleanupTestStateKey();
        }
    });

    it('grows: sends an extra message when the payload count increases', async () => {
        const channel = createFakeChannel();
        const client = createFakeClient(channel);

        try {
            await cleanupTestStateKey();
            await panelManager.syncPanel(client, { channelId: 'c', stateKey: TEST_STATE_KEY, payloads: [{ content: 'only' }] });
            const before = (await botStateRepo.getAll())[TEST_STATE_KEY];

            await panelManager.syncPanel(client, {
                channelId: 'c',
                stateKey: TEST_STATE_KEY,
                payloads: [{ content: 'first' }, { content: 'second' }]
            });
            const after = (await botStateRepo.getAll())[TEST_STATE_KEY];

            assert.equal(after.length, 2);
            assert.equal(after[0], before[0], 'first message id is reused/edited');
            assert.ok(channel._messagesById.has(after[1]), 'second message is newly sent');
            assert.equal(channel._bulkDeleteCallCount(), 0);
        } finally {
            await cleanupTestStateKey();
        }
    });

    it('shrinks: deletes surplus messages individually (never bulkDelete) when the payload count decreases', async () => {
        const channel = createFakeChannel();
        const client = createFakeClient(channel);

        try {
            await cleanupTestStateKey();
            await panelManager.syncPanel(client, {
                channelId: 'c',
                stateKey: TEST_STATE_KEY,
                payloads: [{ content: 'first' }, { content: 'second' }]
            });
            const before = (await botStateRepo.getAll())[TEST_STATE_KEY];
            assert.equal(before.length, 2);

            await panelManager.syncPanel(client, { channelId: 'c', stateKey: TEST_STATE_KEY, payloads: [{ content: 'only' }] });
            const after = (await botStateRepo.getAll())[TEST_STATE_KEY];

            assert.equal(after.length, 1);
            assert.equal(after[0], before[0]);
            assert.equal(channel._messagesById.has(before[1]), false, 'surplus message must be deleted individually');
            assert.equal(channel._bulkDeleteCallCount(), 0);
        } finally {
            await cleanupTestStateKey();
        }
    });

    it('sends a fresh message and re-stores its id when a stored message is missing/unknown', async () => {
        const channel = createFakeChannel();
        const client = createFakeClient(channel);

        try {
            await botStateRepo.set(TEST_STATE_KEY, ['msg_does_not_exist']);

            const ok = await panelManager.syncPanel(client, { channelId: 'c', stateKey: TEST_STATE_KEY, payloads: [{ content: 'recovered' }] });

            assert.equal(ok, true);
            const stored = (await botStateRepo.getAll())[TEST_STATE_KEY];
            assert.equal(stored.length, 1);
            assert.notEqual(stored[0], 'msg_does_not_exist');
            const message = channel._messagesById.get(stored[0]);
            assert.deepEqual(message.payload, { content: 'recovered' });
            assert.equal(channel._bulkDeleteCallCount(), 0);
        } finally {
            await cleanupTestStateKey();
        }
    });

    it('edits an existing message in place even when it is older than Discord\'s 14-day bulkDelete window', async () => {
        const channel = createFakeChannel();
        const oldMessage = channel._seedMessage(BOT_USER_ID, new Date(Date.now() - 20 * 24 * 60 * 60 * 1000));
        const client = createFakeClient(channel);

        try {
            await botStateRepo.set(TEST_STATE_KEY, [oldMessage.id]);

            await panelManager.syncPanel(client, { channelId: 'c', stateKey: TEST_STATE_KEY, payloads: [{ content: 'still editable' }] });

            assert.deepEqual(oldMessage.payload, { content: 'still editable' });
            assert.equal(channel._bulkDeleteCallCount(), 0, 'an old message must be edited, never bulk-deleted');
            const stored = (await botStateRepo.getAll())[TEST_STATE_KEY];
            assert.deepEqual(stored, [oldMessage.id]);
        } finally {
            await cleanupTestStateKey();
        }
    });
});

describe('panelManager fire-and-forget safety', () => {
    it('updatePriceList resolves to false instead of throwing when the channel cannot be fetched', async () => {
        const throwingClient = {
            user: { id: BOT_USER_ID },
            channels: {
                async fetch() {
                    throw new Error('simulated Discord outage');
                }
            }
        };

        const result = await panelManager.updatePriceList(throwingClient);
        assert.equal(result, false);
    });

    it('/editproduct still replies with success even when the price-panel refresh throws', async () => {
        const existingCat = (await categoriesRepo.getAll())[0];
        const productName = 'QA Panel Refresh Failure Product';

        try {
            const ixAdd = createMockInteraction({
                commandName: 'addproduct',
                options: {
                    category: existingCat.name,
                    proname: productName,
                    description: 'Temporary QA product for panel-refresh-failure test',
                    price: 30000,
                    image: null
                }
            });
            const addproduct = require('../slashCommands/store/addproduct');
            await addproduct.execute(ixAdd);

            const ixEdit = createMockInteraction({
                commandName: 'editproduct',
                options: { product: productName, field: 'price', value: '40000' }
            });
            ixEdit.client.channels.fetch = async () => {
                throw new Error('simulated Discord outage');
            };

            await editproduct.execute(ixEdit);

            assert.equal(ixEdit._editReplies.length, 1);
            const embed = ixEdit._editReplies[0].embeds[0].data;
            assert.ok(/thành công/i.test(embed.title), 'command must still report success despite the panel refresh failing');
            assert.equal((await productsRepo.getByName(productName)).price, 40000);
        } finally {
            await productsRepo.removeByName(productName);
            await botStateRepo.remove(panelManager.PRICE_PANEL_STATE_KEY);
        }
    });
});
