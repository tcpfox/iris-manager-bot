const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const decorationsRepo = require('../../database/repositories/decorationsRepo');
const panelManager = require('../../utils/panelManager');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('deldeco')
        .setDescription('Xóa decoration')
        .addIntegerOption(option =>
            option.setName('id')
                .setDescription('ID của decoration cần xóa')
                .setRequired(true)),

    async execute(interaction) {
        try {
            await interaction.deferReply({ ephemeral: true });

            const decorationId = interaction.options.getInteger('id');

            const deletedDecoration = await decorationsRepo.remove(decorationId);

            if (!deletedDecoration) {
                const errorEmbed = new EmbedBuilder()
                    .setTitle('❌ Lỗi!')
                    .setDescription(`Không tìm thấy decoration với ID: ${decorationId}`)
                    .setColor('#ff0000');

                return await interaction.editReply({ embeds: [errorEmbed] });
            }

            await panelManager.updateDecoList(interaction.client);

            const successEmbed = new EmbedBuilder()
                .setTitle('✅ Thành công!')
                .setDescription(`Đã xóa decoration:\n\n` +
                    `🆔 **ID:** ${deletedDecoration.id}\n` +
                    `💰 **Giá gốc:** ${deletedDecoration.originalPrice.toLocaleString('vi-VN')} VND\n` +
                    `💵 **Giá bán:** ${deletedDecoration.sellPrice.toLocaleString('vi-VN')} VND\n` +
                    `🎯 **Loại tài khoản:** ${deletedDecoration.hasNitro ? 'Có Nitro' : 'Không có Nitro'}`)
                .setColor('#00ff00')
                .setTimestamp();

            await interaction.editReply({ embeds: [successEmbed] });

        } catch (error) {
            console.error('Error in deldeco command:', error);

            const errorEmbed = new EmbedBuilder()
                .setTitle('❌ Lỗi!')
                .setDescription('Đã xảy ra lỗi khi xóa decoration. Vui lòng thử lại sau.')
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
