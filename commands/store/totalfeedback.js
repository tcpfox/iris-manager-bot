const { EmbedBuilder } = require('discord.js');
const config = require('../../config');
const ordersRepo = require('../../database/repositories/ordersRepo');

module.exports = {
    name: 'totalfeedback',
    description: 'Hiển thị tổng số lượng feedback trong server',
    usage: 'totalfeedback',
    aliases: ['tf', 'totalfb'],
    
    async execute(message) {
        try {
            // Đếm tổng số feedback
            let totalFeedback;
            try {
                totalFeedback = await ordersRepo.count();
            } catch (error) {
                totalFeedback = 0;
            }

            // Tạo embed
            const embed = new EmbedBuilder()
                .setTitle('📊 Tổng Số Feedback')
                .setDescription(`**Tổng số feedback trong server:** \`${totalFeedback.toLocaleString('vi-VN')}\``)
                .setColor(config.COLORS.INFO)
                .setTimestamp()
                .setFooter({ text: 'Iris Market', iconURL: config.IMG });

            await message.reply({ embeds: [embed] });

        } catch (error) {
            console.error('Error in totalfeedback command:', error);
            await message.reply('❌ Đã xảy ra lỗi khi lấy thông tin feedback.');
        }
    }
};

