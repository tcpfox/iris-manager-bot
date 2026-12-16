const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const config = require('../../config');
const { hasStaffRole } = require('../../utils/helpers');
const ordersRepo = require('../../database/repositories/ordersRepo');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('editorder')
        .setDescription('✏️ Sửa chế độ bảo hành của đơn hàng')
        .addStringOption(option =>
            option.setName('orderid')
                .setDescription('🔢 Mã đơn hàng cần sửa')
                .setRequired(true))
        .addBooleanOption(option =>
            option.setName('warranty')
                .setDescription('🛡️ Có bảo hành (true) hoặc không (false)')
                .setRequired(true)),

    async execute(interaction) {
        try {
            // Kiểm tra quyền staff
            const member = await interaction.guild.members.fetch(interaction.user.id);
            if (!hasStaffRole(member)) {
                return await interaction.reply({
                    content: '❌ Chỉ có staff mới có thể sử dụng lệnh này!',
                    ephemeral: true
                });
            }

            await interaction.deferReply({ ephemeral: false });

            const orderId = interaction.options.getString('orderid');
            const hasWarranty = interaction.options.getBoolean('warranty');

            // Find order
            const order = await ordersRepo.findByIdFlexible(orderId);

            if (!order) {
                return await interaction.editReply({
                    content: `❌ Không tìm thấy đơn hàng với mã: \`${orderId}\``,
                    ephemeral: true
                });
            }

            // Store old value
            const oldHasWarranty = order.hasWarranty !== false;

            // Update warranty status
            let warrantyEligible;

            // Update warrantyEligible based on hasWarranty
            if (!hasWarranty) {
                warrantyEligible = false;
            } else {
                // Nếu đã feedback và trong deadline và chưa rời server thì có bảo hành
                if (order.hasFeedback && !order.leftServer) {
                    const purchaseDate = new Date(order.purchaseDate);
                    const feedbackDate = new Date(order.feedbackDate);
                    const hoursDiff = (feedbackDate - purchaseDate) / (1000 * 60 * 60);
                    const deadlineHours = config.WARRANTY?.FEEDBACK_DEADLINE_HOURS || 24;

                    if (hoursDiff <= deadlineHours) {
                        warrantyEligible = true;
                    } else {
                        warrantyEligible = false;
                    }
                } else if (!order.hasFeedback && !order.leftServer) {
                    // Chưa feedback, kiểm tra deadline
                    const purchaseDate = new Date(order.purchaseDate);
                    const now = new Date();
                    const hoursDiff = (now - purchaseDate) / (1000 * 60 * 60);
                    const deadlineHours = config.WARRANTY?.FEEDBACK_DEADLINE_HOURS || 24;

                    if (hoursDiff <= deadlineHours) {
                        warrantyEligible = true; // Còn thời gian feedback
                    } else {
                        warrantyEligible = false; // Quá deadline
                    }
                } else {
                    warrantyEligible = false;
                }
            }

            // Save to database
            order.hasWarranty = hasWarranty;
            order.warrantyEligible = warrantyEligible;
            await ordersRepo.update(order.orderId, { hasWarranty, warrantyEligible });

            // Try to get user info
            let userMention = null;
            try {
                const user = await interaction.client.users.fetch(order.userId);
                userMention = user.toString();
            } catch (error) {
                userMention = `${order.username} (ID: ${order.userId})`;
            }

            // Format date for display
            const purchaseDate = new Date(order.purchaseDate);
            const formattedDate = purchaseDate.toLocaleDateString('vi-VN', {
                day: '2-digit',
                month: '2-digit',
                year: 'numeric'
            });

            const embed = new EmbedBuilder()
                .setTitle('✅ Sửa Đơn Hàng Thành Công')
                .setDescription([
                    `**Mã Đơn:** \`${order.orderId}\``,
                    `**Khách Hàng:** ${userMention}`,
                    `**Tên Đơn Hàng:** ${order.orderName}`,
                    `**Giá Tiền:** ${order.price ? order.price.toLocaleString('vi-VN') + 'đ' : 'N/A'}`,
                    `**Ngày Mua:** ${formattedDate}`,
                    '',
                    `**Bảo Hành:** ${oldHasWarranty ? '✅ Có' : '❌ Không'} → ${hasWarranty ? '✅ Có' : '❌ Không'}`,
                    '',
                    'Đơn hàng đã được cập nhật!',
                    hasWarranty ? '' : '⚠️ **Lưu ý:** Mặt hàng này không có bảo hành, nhưng feedback vẫn là bắt buộc.'
                ].join('\n'))
                .setColor('#00ff00')
                .setTimestamp()
                .setFooter({ text: 'Iris Market • Quản lý đơn hàng', iconURL: config.IMG });

            await interaction.editReply({
                embeds: [embed]
            });

        } catch (error) {
            console.error('Error in editorder command:', error);
            await interaction.editReply({
                content: '❌ Đã xảy ra lỗi khi sửa đơn hàng.',
                ephemeral: true
            });
        }
    }
};

