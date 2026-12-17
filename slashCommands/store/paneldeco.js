const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const panelManager = require('../../utils/panelManager');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('paneldeco')
        .setDescription('Tạo panel decoration'),

    async execute(interaction) {
        try {
            await interaction.deferReply({ ephemeral: true });

            const success = await panelManager.updateDecoList(interaction.client);

            if (success) {
                const embed = new EmbedBuilder()
                    .setTitle('✅ Thành công!')
                    .setDescription('Đã cập nhật bảng decoration thành công!')
                    .setColor('#00ff00')
                    .setTimestamp();

                await interaction.editReply({ embeds: [embed] });
            } else {
                const errorEmbed = new EmbedBuilder()
                    .setTitle('❌ Lỗi!')
                    .setDescription('Không thể cập nhật bảng decoration. Vui lòng kiểm tra lại cấu hình.')
                    .setColor('#ff0000')
                    .setTimestamp();

                await interaction.editReply({ embeds: [errorEmbed] });
            }
        } catch (error) {
            console.error('Error in paneldeco command:', error);
            
            const errorEmbed = new EmbedBuilder()
                .setTitle('❌ Lỗi!')
                .setDescription('Đã xảy ra lỗi khi tạo panel. Vui lòng thử lại sau.')
                .setColor('#ff0000')
                .setTimestamp();

            if (interaction.deferred) {
                await interaction.editReply({ embeds: [errorEmbed] });
            } else {
                await interaction.reply({ embeds: [errorEmbed], ephemeral: true });
            }
        }
    }
};
