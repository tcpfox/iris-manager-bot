const { EmbedBuilder } = require('discord.js');
const panelManager = require('../../utils/panelManager');

module.exports = {
    name: 'panelprice',
    description: 'Tạo panel giá sản phẩm',
    usage: 'panelprice',
    aliases: ['pp', 'price'],

    async execute(message, args) {
        try {
            const loadingEmbed = new EmbedBuilder()
                .setTitle('⏳ Đang xử lý...')
                .setDescription('Đang tạo bảng giá sản phẩm, vui lòng đợi...')
                .setColor('#ffff00')
                .setTimestamp();

            const loadingMessage = await message.reply({ embeds: [loadingEmbed] });

            const success = await panelManager.updatePriceList(message.client);

            if (success) {
                const embed = new EmbedBuilder()
                    .setTitle('✅ Thành công!')
                    .setDescription('Đã cập nhật bảng giá sản phẩm thành công!')
                    .setColor('#00ff00')
                    .setTimestamp();

                await loadingMessage.edit({ embeds: [embed] });
            } else {
                const errorEmbed = new EmbedBuilder()
                    .setTitle('❌ Lỗi!')
                    .setDescription('Không thể cập nhật bảng giá. Vui lòng kiểm tra lại cấu hình.')
                    .setColor('#ff0000')
                    .setTimestamp();

                await loadingMessage.edit({ embeds: [errorEmbed] });
            }
        } catch (error) {
            console.error('Error in panelprice command:', error);
            
            const errorEmbed = new EmbedBuilder()
                .setTitle('❌ Lỗi!')
                .setDescription('Đã xảy ra lỗi khi tạo panel. Vui lòng thử lại sau.')
                .setColor('#ff0000')
                .setTimestamp();

            await message.reply({ embeds: [errorEmbed] });
        }
    }
};
