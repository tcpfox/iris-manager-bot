const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const config = require('../../config');
const { hasStaffRole } = require('../../utils/helpers');
const ordersRepo = require('../../database/repositories/ordersRepo');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('delorder')
        .setDescription('🗑️ Xóa đơn hàng của khách hàng')
        .addStringOption(option =>
            option.setName('orderid')
                .setDescription('🔢 Mã đơn hàng cần xóa')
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

            await interaction.deferReply({ ephemeral: true });

            const orderId = interaction.options.getString('orderid');

            // Find order
            const deletedOrder = await ordersRepo.getById(orderId);

            if (!deletedOrder) {
                return await interaction.editReply({
                    content: `❌ Không tìm thấy đơn hàng với mã: \`${orderId}\``,
                    ephemeral: true
                });
            }

            // Remove order
            await ordersRepo.remove(orderId);

            // Format date for display
            const purchaseDate = new Date(deletedOrder.purchaseDate);
            const formattedDate = purchaseDate.toLocaleDateString('vi-VN', {
                day: '2-digit',
                month: '2-digit',
                year: 'numeric'
            });

            const embed = new EmbedBuilder()
                .setTitle('✅ Xóa Đơn Hàng Thành Công')
                .setDescription([
                    `**Mã Đơn:** \`${deletedOrder.orderId}\``,
                    `**Khách Hàng:** ${deletedOrder.username}`,
                    `**Tên Đơn Hàng:** ${deletedOrder.orderName}`,
                    `**Giá Tiền:** ${deletedOrder.price.toLocaleString('vi-VN')}đ`,
                    `**Ngày Mua:** ${formattedDate}`,
                    '',
                    'Đơn hàng đã được xóa khỏi hệ thống!'
                ].join('\n'))
                .setColor('#ff0000')
                .setTimestamp()
                .setFooter({ text: 'Iris Market • Quản lý đơn hàng', iconURL: config.IMG });

            await interaction.editReply({
                embeds: [embed]
            });

        } catch (error) {
            console.error('Error in delorder command:', error);
            await interaction.editReply({
                content: '❌ Đã xảy ra lỗi khi xóa đơn hàng.',
                ephemeral: true
            });
        }
    }
};

