const path = require('path');
const fs = require('fs');
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env'), quiet: true });

const { pool, shutdown } = require('../../database/db');
const config = require('../../config');

const REPO_ROOT = path.join(__dirname, '..', '..');

function loadJson(relPath) {
    return JSON.parse(fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8'));
}

async function getBetaRowCounts() {
    const tables = ['categories', 'products', 'decorations', 'orders', 'bot_state'];
    const counts = {};
    for (const table of tables) {
        const { rows } = await pool.query(`SELECT COUNT(*)::int AS c FROM ${table}`);
        counts[table] = rows[0].c;
    }
    return counts;
}

async function resetDecorationsSeq() {
    await pool.query(
        `SELECT setval('decorations_id_seq', COALESCE((SELECT MAX(id) FROM decorations), 0), true)`
    );
}

async function withRolledBackTx(fn) {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        return await fn(client);
    } finally {
        await client.query('ROLLBACK');
        client.release();
    }
}

function createMockUser({ id = '999000000000000001', username = 'test_user' } = {}) {
    const dmMessages = [];
    return {
        id,
        username,
        createdAt: new Date('2022-01-01T00:00:00.000Z'),
        toString() {
            return `<@${this.id}>`;
        },
        displayAvatarURL() {
            return 'https://example.com/avatar.png';
        },
        async send(payload) {
            dmMessages.push(payload);
            return payload;
        },
        _dmMessages: dmMessages
    };
}

function createMockInteraction({
    commandName = 'test',
    isStaff = true,
    user = null,
    options = {},
    focusedValue = '',
    isAutocomplete = false,
    isChatInput = true,
    slashCommands = null
} = {}) {
    const invoker = user || createMockUser({
        id: isStaff ? (config.OWNER_ID || '999000000000000099') : '999000000000000002',
        username: isStaff ? 'test_staff' : 'test_nonstaff'
    });

    const staffRoleIds = isStaff && config.STAFF_ROLES?.length ? [config.STAFF_ROLES[0]] : [];
    const roleObjects = staffRoleIds.map(id => ({ id, toString: () => `<@&${id}>` }));
    const mockMember = {
        id: invoker.id,
        user: invoker,
        displayName: invoker.username,
        joinedAt: new Date('2023-01-01T00:00:00.000Z'),
        roles: {
            highest: roleObjects[0] || { id: 'guild_id_test', toString: () => '@everyone' },
            cache: {
                some: fn => roleObjects.some(fn)
            }
        }
    };

    const replies = [];
    const editReplies = [];
    const followUps = [];
    const respondedChoices = [];
    const channelMessages = [];
    const panelChannelSent = [];
    let bulkDeleted = false;
    let pinnedCount = 0;
    let panelMsgCounter = 0;

    // Each test gets a fresh, empty channel (no cross-call message storage), so a
    // single-ID fetch always misses -- panelManager treats that as "message missing,
    // send fresh" rather than an error. bulkDelete is kept only as a safety net: panel
    // code should never call it (edit-in-place / individual delete only).
    const fakePanelChannel = {
        id: 'channel_panel_test',
        messages: {
            async fetch(arg) {
                if (typeof arg === 'string') {
                    return undefined;
                }
                return [];
            }
        },
        async bulkDelete() {
            bulkDeleted = true;
        },
        async send(payload) {
            panelChannelSent.push(payload);
            panelMsgCounter += 1;
            return {
                ...payload,
                id: `panel_msg_test_${panelMsgCounter}`,
                author: { id: 'test_bot_user_id' },
                async pin() {
                    pinnedCount += 1;
                }
            };
        }
    };

    const collectors = [];

    const interaction = {
        commandName,
        user: invoker,
        deferred: false,
        replied: false,
        isChatInputCommand: () => isChatInput,
        isAutocomplete: () => isAutocomplete,
        isButton: () => false,
        isStringSelectMenu: () => false,
        isModalSubmit: () => false,
        async deferReply(opts) {
            this.deferred = true;
            return opts;
        },
        async reply(payload) {
            this.replied = true;
            replies.push(payload);
            return payload;
        },
        async editReply(payload) {
            this.replied = true;
            editReplies.push(payload);
            return payload;
        },
        async followUp(payload) {
            followUps.push(payload);
            return payload;
        },
        async respond(choices) {
            respondedChoices.push(choices);
            return choices;
        },
        async fetchReply() {
            return {
                createMessageComponentCollector(opts) {
                    const handlers = {};
                    const collector = {
                        opts,
                        on(event, fn) {
                            handlers[event] = fn;
                        },
                        stop() {}
                    };
                    collectors.push(collector);
                    return collector;
                },
                async edit() {}
            };
        },
        options: {
            getString: key => (key in options ? options[key] : null),
            getInteger: key => (key in options ? options[key] : null),
            getBoolean: key => (key in options ? options[key] : null),
            getUser: key => (key in options ? options[key] : null),
            getFocused: () => focusedValue
        },
        guild: {
            id: 'guild_id_test',
            members: {
                async fetch(uid) {
                    if (uid === undefined) {
                        // Return collection-like array with .find()
                        return [mockMember];
                    }
                    if (uid === invoker.id) return mockMember;
                    return {
                        id: uid,
                        user: createMockUser({ id: uid, username: 'fetched_user' }),
                        displayName: 'fetched_user',
                        joinedAt: new Date('2023-06-01T00:00:00.000Z'),
                        roles: {
                            highest: { id: 'guild_id_test', toString: () => '@everyone' },
                            cache: { some: () => false }
                        }
                    };
                }
            }
        },
        channel: {
            id: 'channel_ticket_test',
            async send(payload) {
                channelMessages.push(payload);
                return payload;
            }
        },
        client: {
            user: { id: 'test_bot_user_id' },
            slashCommands: slashCommands || new Map(),
            users: {
                async fetch(uid) {
                    return createMockUser({ id: uid, username: `user_${uid.slice(-4)}` });
                }
            },
            channels: {
                async fetch() {
                    return fakePanelChannel;
                }
            }
        },
        _replies: replies,
        _editReplies: editReplies,
        _followUps: followUps,
        _respondedChoices: respondedChoices,
        _channelMessages: channelMessages,
        _panelChannelSent: panelChannelSent,
        _collectors: collectors,
        _getPanelMeta: () => ({ bulkDeleted, pinnedCount })
    };

    return interaction;
}

module.exports = {
    pool,
    shutdown,
    loadJson,
    getBetaRowCounts,
    resetDecorationsSeq,
    withRolledBackTx,
    createMockUser,
    createMockInteraction
};