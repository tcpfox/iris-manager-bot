const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const decorationsRepo = require('../../database/repositories/decorationsRepo');

function decorationLabel(deco) {
    return `#${deco.id} — ${deco.sellPrice.toLocaleString('vi-VN')} VND${deco.hasNitro ? ' (Nitro)' : ''}`;
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName('editrequestdeco')
        .setDescription('Chỉnh sửa yêu cầu mua hàng cho decoration')
        .addIntegerOption(option =>
            option.setName('decoration')
                .setDescription('ID của decoration')
                .setRequired(true))
        .addStringOption(option =>
            option.setName('type')
                .setDescription('Loại nội dung cần chỉnh sửa')
                .setRequired(true)
                .addChoices(
                    { name: 'Yêu Cầu Khi Mua', value: 'request' },
                    { name: 'Term of Service', value: 'tos' }
                ))
        .addStringOption(option =>
            option.setName('content')
                .setDescription('Nội dung mới')
                .setRequired(true)
                .setMaxLength(1024)),

    async execute(interaction) {
        try {
            await interaction.deferReply({ ephemeral: true });

            const decorationId = interaction.options.getInteger('decoration');

            const decoration = await decorationsRepo.getById(decorationId);

            if (!decoration) {
                return await interaction.editReply({
                    content: `❌ Không tìm thấy decoration với ID: ${decorationId}!`,
                    ephemeral: true
                });
            }

            const embed = new EmbedBuilder()
                .setTitle('ℹ️ Không hỗ trợ')
                .setDescription([
                    `**Decoration:** ${decorationLabel(decoration)}`,
                    '',
                    'Decoration không hỗ trợ nội dung yêu cầu mua/điều khoản dịch vụ tùy chỉnh.',
                    'Nội dung mặc định hiển thị khi khách hàng nhấn vào button tương ứng sẽ được sử dụng.'
                ].join('\n'))
                .setColor('#ffaa00')
                .setTimestamp()
                .setFooter({ text: 'Iris Market • Quản lý decorations' });

            await interaction.editReply({
                embeds: [embed]
            });

        } catch (error) {
            console.error('Error in editrequestdeco command:', error);
            await interaction.editReply({
                content: '❌ Đã xảy ra lỗi khi chỉnh sửa.',
                ephemeral: true
            });
        }
    }
};
