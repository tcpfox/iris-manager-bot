const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const config = require('../../config');
const ordersRepo = require('../../database/repositories/ordersRepo');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('totalfeedback')
        .setDescription('📊 Hiển thị tổng số lượng feedback trong server'),
    
    async execute(interaction) {
        try {
            await interaction.deferReply({ ephemeral: false });

            // Đếm tổng số feedback
            const totalFeedback = await ordersRepo.count();

            // Tạo embed
            const embed = new EmbedBuilder()
                .setTitle('📊 Tổng Số Feedback')
                .setDescription(`**Tổng số feedback trong server:** \`${totalFeedback.toLocaleString('vi-VN')}\``)
                .setColor(config.COLORS.INFO)
                .setTimestamp()
                .setFooter({ text: 'Iris Market', iconURL: config.IMG });

            await interaction.editReply({ embeds: [embed] });

        } catch (error) {
            console.error('Error in totalfeedback command:', error);
            await interaction.editReply({
                content: '❌ Đã xảy ra lỗi khi lấy thông tin feedback.',
                ephemeral: true
            });
        }
    }
};

