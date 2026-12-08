// Đối soát thanh toán tự động qua SePay (https://developer.sepay.vn)
//
// Hai nguồn giao dịch, cùng đổ vào handleTransaction():
//  - "api":     gọi GET https://userapi.sepay.vn/v2/transactions định kỳ (chỉ khi có hoá đơn đang chờ).
//               Không cần mở cổng ra Internet.
//  - "webhook": SePay POST giao dịch vào HTTP server của bot. Cần URL công khai (domain/tunnel).
// SEPAY_MODE = api | webhook | both
const http = require('http');
const crypto = require('crypto');
const { EmbedBuilder } = require('discord.js');
const config = require('../config');

const SEPAY = config.SEPAY;
const API_URL = 'https://userapi.sepay.vn/v2/transactions';
const PAYMENT_TTL_MS = 15 * 60 * 1000;   // QR hết hạn sau 15 phút
const DEBUG = SEPAY.DEBUG;

const pendingPayments = new Map();        // key -> payment
const processedTx = new Map();            // "<source>:<id>" -> thời điểm xử lý (chống xử lý trùng)
let client = null;
let pollTimer = null;
let pollBlockedUntil = 0;

const log = (...a) => console.log('[SePay]', ...a);
const debug = (...a) => DEBUG && console.log('[SePay:debug]', ...a);
const normalize = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

// ───────────────────────── Hoá đơn chờ ─────────────────────────

function addPendingPayment(paymentData) {
    const key = `${paymentData.userId}-${paymentData.amount}-${Date.now()}`;
    pendingPayments.set(key, { ...paymentData, createdAt: Date.now() });
    log(`Thêm hoá đơn chờ: ${paymentData.username} - ${paymentData.amount}đ - ${paymentData.description}`);
    schedulePoll(0);
    return key;
}

async function expirePayments() {
    const now = Date.now();
    for (const [key, payment] of pendingPayments) {
        if (now - payment.createdAt <= PAYMENT_TTL_MS) continue;
        pendingPayments.delete(key);
        log(`Hoá đơn hết hạn: ${payment.description}`);
        const embed = new EmbedBuilder()
            .setColor('#ff0000')
            .setTitle('❌ Mã QR đã hết hạn!')
            .setDescription('Vui lòng tạo mã QR mới để tiếp tục thanh toán.')
            .setTimestamp()
            .setFooter({ text: 'Iris Market', iconURL: config.IMG });
        try {
            const user = await client.users.fetch(payment.userId);
            await user.send({ embeds: [embed] });
        } catch {
            log(`Không thể gửi DM cho ${payment.username}`);
        }
    }
    // Dọn danh sách giao dịch đã xử lý (giữ 2 giờ)
    for (const [id, at] of processedTx) {
        if (now - at > 2 * 60 * 60 * 1000) processedTx.delete(id);
    }
}

// ───────────────────────── Đối soát ─────────────────────────

// tx: { source, id, code, content, amount, date, referenceCode, gateway }
async function handleTransaction(tx) {
    const dedupKey = `${tx.source}:${tx.id}`;
    if (processedTx.has(dedupKey)) return false;

    debug('Giao dịch:', tx);
    const txCode = normalize(tx.code);
    const txContent = normalize(tx.content);

    for (const [key, payment] of pendingPayments) {
        const expected = normalize(payment.description);
        // Ưu tiên mã thanh toán SePay tách sẵn (field "code"); nếu SePay chưa cấu hình
        // tiền tố thì code = null, khi đó dò trong nội dung chuyển khoản.
        const codeMatch = txCode ? txCode === expected : txContent.includes(expected);
        if (!codeMatch) continue;

        if (tx.amount !== payment.amount) {
            log(`Mã ${payment.description} khớp nhưng sai số tiền: nhận ${tx.amount}đ, cần ${payment.amount}đ`);
            continue;
        }

        processedTx.set(dedupKey, Date.now());
        pendingPayments.delete(key);
        log(`✅ Xác nhận ${payment.description} - ${tx.amount}đ (${tx.source} #${tx.id})`);
        await notifySuccess(payment, tx);
        return true;
    }
    return false;
}

async function notifySuccess(payment, tx) {
    const successEmbed = new EmbedBuilder()
        .setColor('#00ff00')
        .setTitle('✅ Thanh toán thành công!')
        .setDescription(['```md', '# Chi tiết giao dịch', '```', '**Giao dịch đã được xác nhận thành công!**\n'].join('\n'))
        .addFields({
            name: '💰 Thông tin thanh toán',
            value: [
                `**Số tiền:** ${tx.amount.toLocaleString()}đ`,
                `**Nội dung:** ${tx.content}`,
                `**Thời gian:** ${tx.date}`,
                `**Mã tham chiếu:** ${tx.referenceCode || tx.id}`
            ].join('\n'),
            inline: false
        })
        .setTimestamp()
        .setFooter({ text: 'Iris Market • Cảm ơn bạn đã sử dụng dịch vụ', iconURL: config.IMG });

    try {
        await payment.interaction.editReply({ embeds: [successEmbed], files: [] });
    } catch (err) {
        log('Không sửa được tin nhắn hoá đơn:', err.message);
    }

    try {
        const user = await client.users.fetch(payment.userId);
        const dmEmbed = new EmbedBuilder()
            .setColor('#00ff00')
            .setTitle('💵 Thanh toán của bạn đã được xác nhận!')
            .setDescription(`Chúng tôi đã nhận được thanh toán **${tx.amount.toLocaleString()}đ** của bạn. Vui lòng chờ admin xử lý đơn hàng.`)
            .setTimestamp()
            .setFooter({ text: 'Iris Market • Cảm ơn bạn đã tin tưởng', iconURL: config.IMG });
        await user.send({ embeds: [dmEmbed] });
    } catch {
        log(`Không thể gửi DM cho ${payment.username}`);
    }
}

// ───────────────────────── Nguồn 1: API giao dịch ─────────────────────────
// Docs: https://developer.sepay.vn/vi/sepay-api/v2/giao-dich/danh-sach
// Giới hạn 3 request/giây/IP; vượt quá trả 429 kèm Retry-After.

function schedulePoll(delayMs) {
    if (!SEPAY.MODE.includes('api') || !SEPAY.API_TOKEN || !client) return;
    clearTimeout(pollTimer);
    pollTimer = setTimeout(pollOnce, delayMs);
}

async function pollOnce() {
    const next = () => schedulePoll(SEPAY.POLL_INTERVAL_SECONDS * 1000);
    if (pendingPayments.size === 0) return;          // không có hoá đơn chờ thì không gọi API
    if (Date.now() < pollBlockedUntil) return next();

    const params = new URLSearchParams({
        transfer_type: 'in',
        transaction_date_sort: 'desc',
        per_page: '50',
        timestamp_format: 'iso8601'
    });
    if (SEPAY.BANK) params.set('bank_brand_name', SEPAY.BANK);

    try {
        const res = await fetch(`${API_URL}?${params}`, {
            headers: { Authorization: `Bearer ${SEPAY.API_TOKEN}` },
            signal: AbortSignal.timeout(15000)
        });

        if (res.status === 429) {
            const retry = Number(res.headers.get('retry-after')) || 10;
            pollBlockedUntil = Date.now() + retry * 1000;
            log(`Bị giới hạn tốc độ (429), thử lại sau ${retry}s`);
            return next();
        }
        if (res.status === 401) {
            log('❌ SEPAY_API_TOKEN không hợp lệ (401). Tạm dừng gọi API 5 phút.');
            pollBlockedUntil = Date.now() + 5 * 60 * 1000;
            return next();
        }
        if (!res.ok) {
            log(`Lỗi API ${res.status}: ${(await res.text()).slice(0, 200)}`);
            return next();
        }

        const body = await res.json();
        const cutoff = Date.now() - PAYMENT_TTL_MS - 60 * 1000;
        for (const t of body.data || []) {
            const time = Date.parse(t.transaction_date);
            if (!Number.isNaN(time) && time < cutoff) continue;   // quá cũ so với mọi hoá đơn còn hạn
            await handleTransaction({
                source: 'api',
                id: t.id,
                code: t.code,
                content: t.transaction_content,
                amount: Number(t.amount_in),
                date: t.transaction_date,
                referenceCode: t.reference_number,
                gateway: t.bank_brand_name
            });
        }
    } catch (err) {
        log('Lỗi gọi API SePay:', err.message);
    }
    next();
}

// ───────────────────────── Nguồn 2: Webhook ─────────────────────────
// Docs: https://developer.sepay.vn/vi/sepay-webhooks/tich-hop-webhook
//       https://developer.sepay.vn/vi/sepay-webhooks/xac-thuc
// SePay coi là thành công khi nhận HTTP 200 với body đúng {"success": true} trong 30 giây.

function verifyWebhook(req, rawBody) {
    if (SEPAY.WEBHOOK_SECRET) {
        // HMAC-SHA256: X-SePay-Signature: sha256=<hex>, ký trên "<timestamp>.<raw body>"
        const signature = String(req.headers['x-sepay-signature'] || '');
        const timestamp = String(req.headers['x-sepay-timestamp'] || '');
        if (!signature.startsWith('sha256=') || !/^\d+$/.test(timestamp)) return false;
        if (Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return false;
        const expected = crypto.createHmac('sha256', SEPAY.WEBHOOK_SECRET)
            .update(`${timestamp}.`).update(rawBody).digest('hex');
        return safeEqual(signature.slice(7), expected);
    }
    // API Key: Authorization: Apikey <key>
    return safeEqual(String(req.headers.authorization || ''), `Apikey ${SEPAY.WEBHOOK_API_KEY}`);
}

function safeEqual(a, b) {
    const ba = Buffer.from(a), bb = Buffer.from(b);
    return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

function startWebhookServer() {
    if (!SEPAY.WEBHOOK_SECRET && !SEPAY.WEBHOOK_API_KEY) {
        log('❌ Không bật webhook: cần SEPAY_WEBHOOK_SECRET (HMAC) hoặc SEPAY_WEBHOOK_API_KEY.');
        return;
    }

    const server = http.createServer((req, res) => {
        const reply = (status, body) => {
            res.writeHead(status, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(body));
        };
        if (req.method !== 'POST' || req.url.split('?')[0] !== SEPAY.WEBHOOK_PATH) {
            return reply(404, { success: false });
        }

        const chunks = [];
        let size = 0;
        req.on('data', (c) => {
            size += c.length;
            if (size > 100 * 1024) req.destroy();
            else chunks.push(c);
        });
        req.on('end', () => {
            const rawBody = Buffer.concat(chunks);
            if (!verifyWebhook(req, rawBody)) {
                log(`Từ chối webhook không hợp lệ từ ${req.socket.remoteAddress}`);
                return reply(401, { success: false });
            }

            let data;
            try {
                data = JSON.parse(rawBody.toString('utf8'));
            } catch {
                return reply(400, { success: false, message: 'Body phải là JSON' });
            }

            // Phản hồi ngay theo khuyến nghị của SePay, xử lý sau
            reply(200, { success: true });

            if (data.transferType !== 'in') return;
            handleTransaction({
                source: 'webhook',
                id: data.id,
                code: data.code,
                content: data.content,
                amount: Number(data.transferAmount),
                date: data.transactionDate,
                referenceCode: data.referenceCode,
                gateway: data.gateway
            }).catch((err) => log('Lỗi xử lý webhook:', err.message));
        });
    });

    server.on('error', (err) => log('❌ Lỗi webhook server:', err.message));
    server.listen(SEPAY.WEBHOOK_PORT, () =>
        log(`Webhook đang lắng nghe tại :${SEPAY.WEBHOOK_PORT}${SEPAY.WEBHOOK_PATH} (xác thực: ${SEPAY.WEBHOOK_SECRET ? 'HMAC' : 'API Key'})`));
}

// ───────────────────────── Khởi động ─────────────────────────

function start(discordClient) {
    client = discordClient;
    setInterval(() => expirePayments().catch((e) => log('Lỗi kiểm tra hết hạn:', e.message)), 10 * 1000);

    if (SEPAY.MODE.includes('api')) {
        if (!SEPAY.API_TOKEN) log('❌ Thiếu SEPAY_API_TOKEN, chế độ API sẽ không hoạt động.');
        else log(`Chế độ API: kiểm tra mỗi ${SEPAY.POLL_INTERVAL_SECONDS}s khi có hoá đơn chờ`);
    }
    if (SEPAY.MODE.includes('webhook')) startWebhookServer();
}

module.exports = { start, addPendingPayment, handleTransaction };
