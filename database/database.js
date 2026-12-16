const botStateRepo = require('./repositories/botStateRepo');

// Same public API as the old fs-backed version (get/set/has/delete/getAll/
// setLastFeedbackEmbed/getLastFeedbackEmbed), now backed by the bot_state
// table. bot_state only ever holds a handful of keys (lastFeedbackEmbed,
// the unused legacy qrCounter), so an in-memory cache loaded once at init()
// keeps reads synchronous exactly like before; writes update the cache
// immediately and persist to Postgres fire-and-forget, matching the old
// saveData() call pattern (never awaited by callers).
class Database {
    constructor() {
        this.data = {};
        this.lastFeedbackEmbed = null;
    }

    async init() {
        try {
            this.data = await botStateRepo.getAll();
            this.lastFeedbackEmbed = this.data.lastFeedbackEmbed || null;
            console.log('✅ Database initialized');
        } catch (error) {
            console.error('❌ Database init error:', error.message);
        }
    }

    // Returns the persistence promise (resolves/rejects like botStateRepo.set)
    // so a caller that wants confirmation can await it, while the internal
    // .catch keeps the promise "handled" for existing fire-and-forget callers
    // that never read the return value -- same contract as before, just awaitable.
    set(key, value) {
        this.data[key] = value;
        const promise = botStateRepo.set(key, value);
        promise.catch(error => console.error(`❌ Save data error (key=${key}):`, error.message));
        return promise;
    }

    get(key) {
        return this.data[key];
    }

    delete(key) {
        delete this.data[key];
        const promise = botStateRepo.remove(key);
        promise.catch(error => console.error(`❌ Save data error (key=${key}):`, error.message));
        return promise;
    }

    has(key) {
        return key in this.data;
    }

    getAll() {
        return this.data;
    }

    clear() {
        const keys = Object.keys(this.data);
        this.data = {};
        this.lastFeedbackEmbed = null;
        const promise = Promise.all(keys.map(key => botStateRepo.remove(key)));
        promise.catch(error => console.error(`❌ Save data error (keys=${keys.join(', ')}):`, error.message));
        return promise;
    }

    setLastFeedbackEmbed(messageId) {
        this.lastFeedbackEmbed = messageId;
        this.set('lastFeedbackEmbed', messageId);
    }

    getLastFeedbackEmbed() {
        return this.lastFeedbackEmbed;
    }
}

module.exports = Database;
