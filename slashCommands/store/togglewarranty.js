const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const config = require('../../config');
const { hasStaffRole } = require('../../utils/helpers');
const ordersRepo = require('../../database/repositories/ordersRepo');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('togglewarranty')
        .setDescription('🔄 Chuyển đổi trạng thái bảo hành (có ↔ không)')
        .addStringOption(option =>
            option.setName('orderid')
                .setDescription('🔢 Mã đơn hàng cần chuyển đổi')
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

            // Find order
            const order = await ordersRepo.findByIdFlexible(orderId);

            if (!order) {
                return await interaction.editReply({
                    content: `❌ Không tìm thấy đơn hàng với mã: \`${orderId}\``,
                    ephemeral: true
                });
            }

            // Lưu trạng thái cũ
            const oldWarrantyEligible = order.warrantyEligible !== false;

            // Chuyển đổi trạng thái: nếu đang có thì thành không, nếu đang không thì thành có
            const newWarrantyEligible = !oldWarrantyEligible;
            order.warrantyEligible = newWarrantyEligible;

            // Save to database
            await ordersRepo.update(order.orderId, { warrantyEligible: newWarrantyEligible });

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
                .setTitle('✅ Chuyển Đổi Trạng Thái Bảo Hành Thành Công')
                .setDescription([
                    `**Mã Đơn:** \`${order.orderId}\``,
                    `**Khách Hàng:** ${userMention}`,
                    `**Tên Đơn Hàng:** ${order.orderName}`,
                    `**Giá Tiền:** ${order.price ? order.price.toLocaleString('vi-VN') + 'đ' : 'N/A'}`,
                    `**Ngày Mua:** ${formattedDate}`,
                    '',
                    `**Trạng Thái:** ${oldWarrantyEligible ? '✅ Có bảo hành' : '❌ Không có bảo hành'} → ${newWarrantyEligible ? '✅ Có bảo hành' : '❌ Không có bảo hành'}`,
                    '',
                    '🔄 **Trạng thái bảo hành đã được chuyển đổi!**'
                ].join('\n'))
                .setColor(newWarrantyEligible ? '#00ff00' : '#ff0000')
                .setTimestamp()
                .setFooter({ text: 'Iris Market • Quản lý bảo hành', iconURL: config.IMG });

            await interaction.editReply({
                embeds: [embed]
            });

        } catch (error) {
            console.error('Error in togglewarranty command:', error);
            await interaction.editReply({
                content: '❌ Đã xảy ra lỗi khi chuyển đổi trạng thái bảo hành.',
                ephemeral: true
            });
        }
    }
};

