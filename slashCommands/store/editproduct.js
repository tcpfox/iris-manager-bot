const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const config = require('../../config');
const categoriesRepo = require('../../database/repositories/categoriesRepo');
const productsRepo = require('../../database/repositories/productsRepo');
const { productAutocomplete } = require('../../utils/commandHelpers');
const panelManager = require('../../utils/panelManager');

const commandBuilder = new SlashCommandBuilder()
    .setName('editproduct')
    .setDescription('Chỉnh sửa thông tin sản phẩm')
    .addStringOption(option =>
        option.setName('product')
            .setDescription('Chọn sản phẩm cần chỉnh sửa')
            .setRequired(true)
            .setAutocomplete(true))
    .addStringOption(option =>
        option.setName('field')
            .setDescription('Trường cần chỉnh sửa')
            .setRequired(true)
            .addChoices(
                { name: 'Tên sản phẩm', value: 'name' },
                { name: 'Mô tả', value: 'description' },
                { name: 'Giá', value: 'price' },
                { name: 'Danh mục', value: 'categoryName' },
                { name: 'Hình ảnh', value: 'imageUrl' },
                { name: 'Thông tin thêm', value: 'additionalInfo' }
            ))
    .addStringOption(option =>
        option.setName('value')
            .setDescription('Giá trị mới')
            .setRequired(true));

module.exports = {
    data: commandBuilder,

    async autocomplete(interaction) {
        await productAutocomplete(interaction);
    },

    async execute(interaction) {
        try {
            await interaction.deferReply({ ephemeral: true });

            const productName = interaction.options.getString('product');
            const field = interaction.options.getString('field');
            const newValue = interaction.options.getString('value');

            const product = await productsRepo.getByName(productName);

            if (!product) {
                return await interaction.editReply({
                    content: `❌ Không tìm thấy sản phẩm "${productName}"!`,
                    ephemeral: true
                });
            }

            const fields = {};

            // Xử lý từng field
            switch (field) {
                case 'name':
                    fields.name = newValue;
                    // Cập nhật ID
                    fields.id = newValue.toLowerCase()
                        .replace(/[^a-z0-9\s]/g, '')
                        .replace(/\s+/g, '_');
                    break;
                case 'description':
                    fields.description = newValue;
                    break;
                case 'price':
                    const price = parseInt(newValue);
                    if (isNaN(price) || price < 0) {
                        return await interaction.editReply({
                            content: '❌ Giá phải là số dương hợp lệ!',
                            ephemeral: true
                        });
                    }
                    fields.price = price;
                    break;
                case 'categoryName':
                    const category = await categoriesRepo.getByName(newValue);
                    if (!category) {
                        return await interaction.editReply({
                            content: `❌ Không tìm thấy danh mục "${newValue}"!`,
                            ephemeral: true
                        });
                    }
                    fields.categoryId = category.id;
                    break;
                case 'imageUrl':
                    fields.imageUrl = newValue || config.GIFIMG;
                    break;
                case 'additionalInfo':
                    fields.additionalInfo = newValue;
                    break;
                default:
                    return await interaction.editReply({
                        content: '❌ Trường không hợp lệ!',
                        ephemeral: true
                    });
            }

            const updatedProduct = await productsRepo.update(product.id, fields);

            await panelManager.updatePriceList(interaction.client);

            const embed = new EmbedBuilder()
                .setTitle('✅ Chỉnh Sửa Sản Phẩm Thành Công')
                .setDescription([
                    `**Sản phẩm:** ${updatedProduct.name}`,
                    `**Trường đã chỉnh sửa:** ${field}`,
                    `**Giá trị mới:** ${newValue}`,
                    '',
                    'Sản phẩm đã được cập nhật trong cơ sở dữ liệu.'
                ].join('\n'))
                .setColor('#ffaa00')
                .setThumbnail(updatedProduct.imageUrl)
                .setTimestamp()
                .setFooter({ text: 'Iris Market • Quản lý sản phẩm' });

            await interaction.editReply({
                embeds: [embed]
            });

        } catch (error) {
            console.error('Error in editproduct command:', error);
            await interaction.editReply({
                content: '❌ Đã xảy ra lỗi khi chỉnh sửa sản phẩm.',
                ephemeral: true
            });
        }
    }
};
