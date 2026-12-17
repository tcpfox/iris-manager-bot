const { EmbedBuilder, ActionRowBuilder, StringSelectMenuBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const config = require('../config');
const categoriesRepo = require('../database/repositories/categoriesRepo');
const decorationsRepo = require('../database/repositories/decorationsRepo');
const botStateRepo = require('../database/repositories/botStateRepo');

const PRICE_PANEL_STATE_KEY = 'pricePanelMessageIds';
const DECO_PANEL_STATE_KEY = 'decoPanelMessageIds';

async function getStoredMessageIds(stateKey) {
    const state = await botStateRepo.getAll();
    const ids = state[stateKey];
    return Array.isArray(ids) ? ids : null;
}

async function fetchMessageOrNull(channel, messageId) {
    try {
        return await channel.messages.fetch(messageId);
    } catch (error) {
        // Unknown/deleted message -- treated as missing, never as a failure.
        return null;
    }
}

async function deletePriorBotMessages(channel, botUserId) {
    const existing = await channel.messages.fetch({ limit: 100 });
    const messages = Array.isArray(existing) ? existing : Array.from(existing.values());
    for (const message of messages) {
        if (message.author?.id === botUserId) {
            await message.delete();
        }
    }
}

// Reconciles a panel's messages against previously stored IDs by editing in place.
// Discord rejects bulkDelete once any message in the batch is >14 days old, so panel
// messages are always edited/sent/deleted individually, never bulk-deleted.
async function syncPanel(client, { channelId, stateKey, payloads }) {
    const channel = await client.channels.fetch(channelId);
    if (!channel) return false;

    const storedIds = await getStoredMessageIds(stateKey);
    if (!storedIds) {
        await deletePriorBotMessages(channel, client.user.id);
    }

    const nextIds = [];
    for (let i = 0; i < payloads.length; i++) {
        const existingId = storedIds ? storedIds[i] : null;
        const existingMessage = existingId ? await fetchMessageOrNull(channel, existingId) : null;

        if (existingMessage) {
            await existingMessage.edit(payloads[i]);
            nextIds.push(existingMessage.id);
        } else {
            const sent = await channel.send(payloads[i]);
            await sent.pin();
            nextIds.push(sent.id);
        }
    }

    if (storedIds) {
        for (let i = payloads.length; i < storedIds.length; i++) {
            const surplusMessage = await fetchMessageOrNull(channel, storedIds[i]);
            if (surplusMessage) await surplusMessage.delete();
        }
    }

    await botStateRepo.set(stateKey, nextIds);
    return true;
}

function buildPricePanelPayloads(categories) {
    const headerEmbed = new EmbedBuilder()
        .setColor('#c8f0ff')
        .setTitle('Iris Market <a:crown:1319714550920253543>')
        .setDescription([
            '```ini',
            '[🛍️ Bảng Giá Sản Phẩm & Dịch Vụ]',
            '```',
            '',
            '<a:sparkles:1323988763390509077> **Hướng dẫn sử dụng:**',
            '> Chọn danh mục hoặc sản phẩm từ menu bên dưới',
            '> Xem thông tin chi tiết về giá và điều khoản',
            '> Tạo ticket để được hỗ trợ mua hàng',
            '',
            '<a:warning:1323988763390509077> **Lưu ý quan trọng:**',
            '```md',
            '# Thông tin chung',
            '* Giá có thể thay đổi theo thời gian',
            '* Đọc kỹ điều khoản trước khi mua hàng',
            '* Support 24/7 qua ticket system',
            '```',
            '',
            '<a:gift:1323988763390509077> **Ưu đãi đặc biệt:**',
            '> • Giảm giá cho khách hàng thân thiết',
            '> • Bảo hành sản phẩm lâu dài',
            '> • Hỗ trợ setup miễn phí'
        ].join('\n'))
        .setThumbnail(config.THUMB)
        .setImage(config.GIFIMG)
        .setTimestamp()
        .setFooter({
            text: 'Iris Market • Premium Products & Services',
            iconURL: config.IMG
        });

    const menuOptions = categories.map(category => ({
        label: category.name,
        value: `category_${category.name}`,
        description: category.description?.substring(0, 100),
        emoji: category.icon || '📦'
    }));

    const row = new ActionRowBuilder()
        .addComponents(
            new StringSelectMenuBuilder()
                .setCustomId('menu_select')
                .setPlaceholder('🛍️ Chọn sản phẩm hoặc danh mục...')
                .addOptions(menuOptions)
        );

    return [{ embeds: [headerEmbed], components: [row] }];
}

function buildDecoPanelPayloads(decorations) {
    const withNitroDecorations = decorations
        .filter(deco => deco.hasNitro)
        .sort((a, b) => a.originalPrice - b.originalPrice);
    const withoutNitroDecorations = decorations
        .filter(deco => !deco.hasNitro)
        .sort((a, b) => a.originalPrice - b.originalPrice);

    const formatPriceList = (list) => list.map(deco =>
        `${deco.originalPrice.toLocaleString('vi-VN')} VND -> ${deco.sellPrice.toLocaleString('vi-VN')} VND`
    ).join('\n');

    const withNitroPrices = formatPriceList(withNitroDecorations);
    const withoutNitroPrices = formatPriceList(withoutNitroDecorations);

    const headerEmbed = new EmbedBuilder()
        .setColor('#c8f0ff')
        .setTitle('✨ Khung Trang Trí & Hiệu Ứng Hồ Sơ ✨')
        .setDescription([
            '📌 **Bên trái:** Giá gốc tại Discord',
            '📌 **Bên phải:** Giá bán tại Iris Market',
            '',
            '**Tài khoản có Nitro khi mua:**',
            '```ini',
            withNitroPrices || 'Chưa có decoration nào',
            '```',
            '',
            '**Tài khoản không có Nitro khi mua:**',
            '```ini',
            withoutNitroPrices || 'Chưa có decoration nào',
            '```'
        ].join('\n'))
        .setImage(config.GIFIMG)
        .setTimestamp()
        .setFooter({
            text: 'Iris Market • Premium Decorations',
            iconURL: config.IMG
        });

    const row = new ActionRowBuilder()
        .addComponents(
            new ButtonBuilder()
                .setCustomId('request_buy')
                .setLabel('Yêu cầu khi mua')
                .setStyle(ButtonStyle.Success)
                .setEmoji('📋'),
            new ButtonBuilder()
                .setCustomId('benefits_buy')
                .setLabel('Quyền lợi khi mua')
                .setStyle(ButtonStyle.Danger)
                .setEmoji('🎁')
        );

    return [{ embeds: [headerEmbed], components: [row] }];
}

async function updatePriceList(client) {
    try {
        const categories = await categoriesRepo.getAll();
        const payloads = buildPricePanelPayloads(categories);
        return await syncPanel(client, {
            channelId: config.CHANNELS.PRICE_CHANNEL,
            stateKey: PRICE_PANEL_STATE_KEY,
            payloads
        });
    } catch (error) {
        console.error('Error updating price list:', error.message);
        return false;
    }
}

async function updateDecoList(client) {
    try {
        const decorations = await decorationsRepo.getAll();
        const payloads = buildDecoPanelPayloads(decorations);
        return await syncPanel(client, {
            channelId: config.CHANNELS.DECO_CHANNEL,
            stateKey: DECO_PANEL_STATE_KEY,
            payloads
        });
    } catch (error) {
        console.error('Error updating decoration list:', error.message);
        return false;
    }
}

module.exports = {
    updatePriceList,
    updateDecoList,
    syncPanel,
    PRICE_PANEL_STATE_KEY,
    DECO_PANEL_STATE_KEY
};
