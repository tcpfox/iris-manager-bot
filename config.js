// Đọc cấu hình từ file .env (xem .env.example). Giữ nguyên cấu trúc cũ của config.json.
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env'), quiet: true });

const env = process.env;
const list = (v, fallback = []) =>
    v ? v.split(',').map(s => s.trim()).filter(Boolean) : fallback;
const num = (v, fallback) => (v !== undefined && v !== '' && !isNaN(v) ? Number(v) : fallback);

const config = {
    TOKEN: env.TOKEN,
    PREFIX: env.PREFIX || '.',
    OWNER_ID: env.OWNER_ID,
    COLORS: {
        SUCCESS: env.COLOR_SUCCESS || '#00ff00',
        ERROR: env.COLOR_ERROR || '#ff0000',
        INFO: env.COLOR_INFO || '#0099ff',
        WARNING: env.COLOR_WARNING || '#ffaa00'
    },

    FEEDBACK_CHANNEL: env.FEEDBACK_CHANNEL,
    FEEDBACK_REACTIONS: list(env.FEEDBACK_REACTIONS, ['🔥', '⭐', '💯']),
    IMG: env.IMG,
    LEGITIMG: env.LEGITIMG,

    WELCOME_CHANNEL: env.WELCOME_CHANNEL,
    WELCOME_IMAGE: env.WELCOME_IMAGE || 'welcome.jpg',
    GOODBYE_CHANNEL: env.GOODBYE_CHANNEL,
    GOODBYE_IMAGE: env.GOODBYE_IMAGE || 'goodbye.jpg',

    CHANNELS: {
        PRICE_CHANNEL: env.PRICE_CHANNEL,
        DECO_CHANNEL: env.DECO_CHANNEL
    },

    BACKUP_FEEDBACK_CHANNEL: env.BACKUP_FEEDBACK_CHANNEL,
    BACKUP_TAG_USERNAME: env.BACKUP_TAG_USERNAME,

    THUMB: env.THUMB,
    GIFIMG: env.GIFIMG,

    WARRANTY: {
        FEEDBACK_DEADLINE_HOURS: num(env.WARRANTY_FEEDBACK_DEADLINE_HOURS, 30),
        AUTO_CHECK_INTERVAL_MINUTES: num(env.WARRANTY_AUTO_CHECK_INTERVAL_MINUTES, 1),
        ADMIN_NOTIFICATION_CHANNEL: env.WARRANTY_ADMIN_NOTIFICATION_CHANNEL,
        DEFAULT_SELLER_USERNAME: env.WARRANTY_DEFAULT_SELLER_USERNAME
    },

    STAFF_ROLES: list(env.STAFF_ROLES),

    // Đường dẫn file key Google service account (tương đối so với thư mục project)
    GOOGLE_KEY_FILE: path.resolve(__dirname, env.GOOGLE_KEY_FILE || 'authentication/google-key.json')
};

if (!config.TOKEN) {
    console.error('❌ Thiếu TOKEN trong file .env (sao chép .env.example thành .env và điền giá trị).');
}

module.exports = config;
