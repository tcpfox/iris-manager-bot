const { SlashCommandBuilder, ActionRowBuilder, ModalBuilder, TextInputBuilder, TextInputStyle } = require('discord.js');
const productsRepo = require('../../database/repositories/productsRepo');
const { productAutocomplete } = require('../../utils/commandHelpers');

const commandBuilder = new SlashCommandBuilder()
    .setName('editrequest')
    .setDescription('Chỉnh sửa yêu cầu mua hàng cho sản phẩm')
    .addStringOption(option =>
        option.setName('product')
            .setDescription('Chọn sản phẩm cần chỉnh sửa')
            .setRequired(true)
            .setAutocomplete(true))
    .addStringOption(option =>
        option.setName('type')
            .setDescription('Loại nội dung cần chỉnh sửa')
            .setRequired(true)
            .addChoices(
                { name: 'Yêu Cầu Khi Mua', value: 'request' },
                { name: 'Term of Service', value: 'tos' }
            ));

module.exports = {
    data: commandBuilder,

    async autocomplete(interaction) {
        await productAutocomplete(interaction);
    },

    async execute(interaction) {
        try {
            const productName = interaction.options.getString('product');
            const type = interaction.options.getString('type');

            const product = await productsRepo.getByName(productName);

            if (!product) {
                return await interaction.reply({
                    content: `❌ Không tìm thấy sản phẩm "${productName}"!`,
                    ephemeral: true
                });
            }

            // Tạo modal form
            const modal = new ModalBuilder()
                .setCustomId(`editrequest_modal_${product.id}_${type}`)
                .setTitle('Chỉnh sửa nội dung');

            const contentInput = new TextInputBuilder()
                .setCustomId('content_input')
                .setLabel('Nhập thông tin')
                .setStyle(TextInputStyle.Paragraph)
                .setPlaceholder('Nhập nội dung mới...')
                .setValue(type === 'request' ? (product.requestContent || '') : (product.tosContent || ''))
                .setMaxLength(2000)
                .setRequired(true);

            const actionRow = new ActionRowBuilder().addComponents(contentInput);
            modal.addComponents(actionRow);

            await interaction.showModal(modal);

        } catch (error) {
            console.error('Error in editrequest command:', error);
            await interaction.reply({
                content: '❌ Đã xảy ra lỗi khi mở biểu mẫu.',
                ephemeral: true
            });
        }
    }
};
