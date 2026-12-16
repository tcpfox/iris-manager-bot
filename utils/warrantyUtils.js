const { EmbedBuilder } = require('discord.js');
const ordersRepo = require('../database/repositories/ordersRepo');
const config = require('../config');

/**
 * Đánh dấu user đã rời server
 */
async function markUserLeftServer(userId, leftDate) {
    const updated = await ordersRepo.markUserLeftServer(userId, leftDate);

    if (updated > 0) {
        console.log(`✅ Đã cập nhật ${updated} đơn hàng của user ${userId} - không bảo hành do rời server`);
    }

    return updated;
}

/**
 * Đánh dấu đơn hàng đã feedback
 * @param {string} orderId - ID đơn hàng
 * @param {string} feedbackDate - Ngày feedback (ISO string)
 * @param {string} userId - ID người dùng feedback
 * @param {string|null} vouchImage - Link CDN ảnh vouch từ catbox.moe (nếu có)
 */
async function markOrderFeedback(orderId, feedbackDate, userId, vouchImage = null) {
    return ordersRepo.withOrderLock(orderId, async order => {
        // Kiểm tra xem order có thuộc về user này không
        if (order.userId !== userId) {
            return null;
        }

        // Đánh dấu đã feedback (feedback luôn bắt buộc dù có bảo hành hay không)
        const patch = {
            hasFeedback: true,
            feedbackDate
        };

        if (vouchImage) {
            patch.vouchImage = vouchImage;
        }

        // Chỉ cập nhật warrantyEligible nếu đơn hàng có bảo hành (hasWarranty !== false)
        if (order.hasWarranty !== false) {
            const purchaseDate = new Date(order.purchaseDate);
            const feedbackDateObj = new Date(feedbackDate);
            const hoursDiff = (feedbackDateObj - purchaseDate) / (1000 * 60 * 60);
            const deadlineHours = config.WARRANTY?.FEEDBACK_DEADLINE_HOURS || 24;

            // Nếu feedback trong deadline (giờ) và user chưa rời server
            patch.warrantyEligible = (hoursDiff <= deadlineHours && !order.leftServer);
        } else {
            // Nếu đơn hàng không có bảo hành, warrantyEligible luôn là false
            patch.warrantyEligible = false;
        }

        return patch;
    });
}

/**
 * Tìm đơn hàng theo order name và userId
 */
async function findOrderByOrderName(userId, orderName) {
    return ordersRepo.findLatestUnfeedbackByUserAndNameSubstring(userId, orderName);
}

/**
 * Tìm đơn hàng theo userId và seller (addedBy)
 * Không cần kiểm tra tên đơn hàng - chỉ cần user và seller khớp
 * Trả về đơn hàng mới nhất chưa feedback
 */
async function findOrderByOrderNameAndSeller(userId, orderName, sellerId) {
    return ordersRepo.findLatestUnfeedbackByUserAndSeller(userId, sellerId);
}

/**
 * Kiểm tra và cập nhật trạng thái bảo hành cho tất cả đơn hàng
 */
async function checkWarrantyEligibility() {
    const deadlineHours = config.WARRANTY?.FEEDBACK_DEADLINE_HOURS || 24;
    const updated = await ordersRepo.sweepWarranty(deadlineHours);

    if (updated > 0) {
        console.log(`✅ Auto-check: Đã cập nhật ${updated} đơn hàng - không bảo hành do quá deadline`);
    }

    return updated;
}

/**
 * Lấy trạng thái bảo hành của đơn hàng
 */
async function getOrderWarrantyStatus(orderId) {
    const order = await ordersRepo.getById(orderId);

    if (!order) {
        return null;
    }

    const purchaseDate = new Date(order.purchaseDate);
    const now = new Date();
    const hoursDiff = (now - purchaseDate) / (1000 * 60 * 60);
    const deadlineHours = config.WARRANTY?.FEEDBACK_DEADLINE_HOURS || 24;
    const timeRemaining = deadlineHours - hoursDiff;

    // Nếu đơn hàng không có bảo hành (hasWarranty = false), warrantyEligible luôn là false
    const hasWarranty = order.hasWarranty !== false;
    let warrantyEligible = false;
    if (hasWarranty) {
        warrantyEligible = order.warrantyEligible !== false;
    }

    return {
        order,
        hasWarranty: hasWarranty,
        warrantyEligible: warrantyEligible,
        hasFeedback: order.hasFeedback || false,
        feedbackDate: order.feedbackDate || null,
        leftServer: order.leftServer || false,
        leftDate: order.leftDate || null,
        hoursRemaining: timeRemaining > 0 ? Math.ceil(timeRemaining) : 0,
        isOverdue: hoursDiff > deadlineHours && !order.hasFeedback
    };
}

/**
 * Tạo embed thông báo feedback cho admin/khách/ticket
 */
function createFeedbackNotificationEmbed(order, feedbackUser) {
    const hasWarranty = order.hasWarranty !== false;
    const warrantyText = hasWarranty
        ? '🛡️ **Đơn hàng đã có bảo hành**'
        : '⚠️ **Mặt hàng không nhận bảo hành**';

    const embed = new EmbedBuilder()
        .setTitle('✅ Khách Hàng Đã Feedback')
        .setDescription([
            `**Mã Đơn:** \`${order.orderId}\``,
            `**Khách Hàng:** <@${order.userId}> (${order.username})`,
            `**Tên Đơn Hàng:** ${order.orderName}`,
            `**Giá Tiền:** ${order.price ? order.price.toLocaleString('vi-VN') + 'đ' : 'N/A'}`,
            '',
            warrantyText,
            '📝 **Có thể đóng ticket**'
        ].join('\n'))
        .setColor(hasWarranty ? '#00ff00' : '#ffaa00')
        .setThumbnail(feedbackUser.displayAvatarURL({ dynamic: true }))
        .setTimestamp()
        .setFooter({ text: 'Iris Market • Hệ thống bảo hành', iconURL: config.IMG });

    return embed;
}

module.exports = {
    markUserLeftServer,
    markOrderFeedback,
    findOrderByOrderName,
    findOrderByOrderNameAndSeller,
    checkWarrantyEligibility,
    getOrderWarrantyStatus,
    createFeedbackNotificationEmbed
};
