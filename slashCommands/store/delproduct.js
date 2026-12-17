const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const productsRepo = require('../../database/repositories/productsRepo');
const { productAutocomplete } = require('../../utils/commandHelpers');
const panelManager = require('../../utils/panelManager');

const commandBuilder = new SlashCommandBuilder()
    .setName('delproduct')
    .setDescription('Xóa sản phẩm khỏi cửa hàng')
    .addStringOption(option =>
        option.setName('product')
            .setDescription('Chọn sản phẩm cần xóa')
            .setRequired(true)
            .setAutocomplete(true));

module.exports = {
    data: commandBuilder,

    async autocomplete(interaction) {
        await productAutocomplete(interaction);
    },

    async execute(interaction) {
        try {
            await interaction.deferReply({ ephemeral: true });

            const productName = interaction.options.getString('product');

            const product = await productsRepo.removeByName(productName);

            if (!product) {
                return await interaction.editReply({
                    content: `❌ Không tìm thấy sản phẩm "${productName}"!`,
                    ephemeral: true
                });
            }

            await panelManager.updatePriceList(interaction.client);

            const embed = new EmbedBuilder()
                .setTitle('🗑️ Xóa Sản Phẩm Thành Công')
                .setDescription([
                    `**Sản phẩm đã xóa:** ${product.name}`,
                    `**Mô tả:** ${product.description}`,
                    `**Giá:** ${product.price.toLocaleString()} VND`,
                    '',
                    'Sản phẩm đã được xóa khỏi cơ sở dữ liệu.'
                ].join('\n'))
                .setColor('#ff0000')
                .setThumbnail(product.imageUrl)
                .setTimestamp()
                .setFooter({ text: 'Iris Market • Quản lý sản phẩm' });

            await interaction.editReply({
                embeds: [embed]
            });

        } catch (error) {
            console.error('Error in delproduct command:', error);
            await interaction.editReply({
                content: '❌ Đã xảy ra lỗi khi xóa sản phẩm.',
                ephemeral: true
            });
        }
    }
};
