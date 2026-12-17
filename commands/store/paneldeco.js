const { EmbedBuilder } = require('discord.js');
const panelManager = require('../../utils/panelManager');

module.exports = {
    name: 'paneldeco',
    description: 'Tạo panel decoration',
    usage: 'paneldeco',
    aliases: ['pd', 'deco'],

    async execute(message, args) {
        try {
            const loadingEmbed = new EmbedBuilder()
                .setTitle('⏳ Đang xử lý...')
                .setDescription('Đang tạo bảng decoration, vui lòng đợi...')
                .setColor('#ffff00')
                .setTimestamp();

            const loadingMessage = await message.reply({ embeds: [loadingEmbed] });

            const success = await panelManager.updateDecoList(message.client);

            if (success) {
                const embed = new EmbedBuilder()
                    .setTitle('✅ Thành công!')
                    .setDescription('Đã cập nhật bảng decoration thành công!')
                    .setColor('#00ff00')
                    .setTimestamp();

                await loadingMessage.edit({ embeds: [embed] });
            } else {
                const errorEmbed = new EmbedBuilder()
                    .setTitle('❌ Lỗi!')
                    .setDescription('Không thể cập nhật bảng decoration. Vui lòng kiểm tra lại cấu hình.')
                    .setColor('#ff0000')
                    .setTimestamp();

                await loadingMessage.edit({ embeds: [errorEmbed] });
            }
        } catch (error) {
            console.error('Error in paneldeco command:', error);
            
            const errorEmbed = new EmbedBuilder()
                .setTitle('❌ Lỗi!')
                .setDescription('Đã xảy ra lỗi khi tạo panel. Vui lòng thử lại sau.')
                .setColor('#ff0000')
                .setTimestamp();

            await message.reply({ embeds: [errorEmbed] });
        }
    }
};
