const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const config = require('../../config');
const categoriesRepo = require('../../database/repositories/categoriesRepo');
const productsRepo = require('../../database/repositories/productsRepo');
const { categoryAutocomplete } = require('../../utils/commandHelpers');
const panelManager = require('../../utils/panelManager');

const commandBuilder = new SlashCommandBuilder()
    .setName('addproduct')
    .setDescription('Thêm một sản phẩm mới vào cửa hàng.')
    .addStringOption(option =>
        option.setName('category')
            .setDescription('Chọn danh mục cho sản phẩm')
            .setRequired(true)
            .setAutocomplete(true))
    .addStringOption(option =>
       option.setName('proname')
            .setDescription('Tên sản phẩm')
            .setRequired(true))
    .addStringOption(option =>
        option.setName('description')
            .setDescription('Mô tả sản phẩm')
            .setRequired(true))
    .addIntegerOption(option =>
        option.setName('price')
            .setDescription('Giá sản phẩm (VND)')
            .setRequired(true))
    .addStringOption(option =>
        option.setName('image')
            .setDescription('URL hình ảnh sản phẩm')
            .setRequired(false));

module.exports = {
    data: commandBuilder,

    async autocomplete(interaction) {
        await categoryAutocomplete(interaction);
    },

    async execute(interaction) {
        try {
            await interaction.deferReply({ ephemeral: true });

            const categoryName = interaction.options.getString('category');
            const productName = interaction.options.getString('proname');
            const description = interaction.options.getString('description');
            const price = interaction.options.getInteger('price');
            const imageUrl = interaction.options.getString('image') || config.GIFIMG;

            const category = await categoriesRepo.getByName(categoryName);

            if (!category) {
                return await interaction.editReply({
                    content: '❌ Không tìm thấy danh mục được chọn!',
                    ephemeral: true
                });
            }

            // Tạo product ID từ tên (loại bỏ ký tự đặc biệt)
            const productId = productName.toLowerCase()
                .replace(/[^a-z0-9\s]/g, '')
                .replace(/\s+/g, '_');

            const existingProduct = await productsRepo.getByName(productName);

            if (existingProduct) {
                return await interaction.editReply({
                    content: `❌ Sản phẩm "${productName}" đã tồn tại!`,
                    ephemeral: true
                });
            }

            const newProduct = await productsRepo.create({
                id: productId,
                name: productName,
                description: description,
                price: price,
                categoryId: category.id,
                imageUrl: imageUrl,
                additionalInfo: "Không có thông tin thêm",
                createdAt: new Date().toISOString(),
                createdBy: interaction.user.id
            });

            await panelManager.updatePriceList(interaction.client);

            const embed = new EmbedBuilder()
                .setTitle('✅ Thêm Sản Phẩm Thành Công')
                .setDescription([
                    `**Tên sản phẩm:** ${productName}`,
                    `**Mô tả:** ${description}`,
                    `**Giá:** ${price.toLocaleString()} VND`,
                    `**Danh mục:** ${categoryName}`,
                    '',
                    'Sản phẩm đã được thêm vào cơ sở dữ liệu và sẽ xuất hiện trong danh sách sản phẩm của danh mục.'
                ].join('\n'))
                .setColor('#00ff00')
                .setThumbnail(imageUrl)
                .setTimestamp()
                .setFooter({ text: 'Iris Market • Quản lý sản phẩm' });

            await interaction.editReply({
                embeds: [embed]
            });

        } catch (error) {
            console.error('Error in addproduct command:', error);
            await interaction.editReply({
                content: '❌ Đã xảy ra lỗi khi thêm sản phẩm.',
                ephemeral: true
            });
        }
    }
};
