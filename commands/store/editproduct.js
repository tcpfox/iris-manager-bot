const { EmbedBuilder } = require('discord.js');
const config = require('../../config');
const productsRepo = require('../../database/repositories/productsRepo');
const categoriesRepo = require('../../database/repositories/categoriesRepo');
const panelManager = require('../../utils/panelManager');

module.exports = {
    name: 'editproduct',
    description: 'Chỉnh sửa thông tin một sản phẩm',
    usage: 'editproduct <product_name> <field> <new_value>',
    aliases: ['ep', 'editp'],
    
    async execute(message, args) {
        try {
            if (args.length < 3) {
                const embed = new EmbedBuilder()
                    .setTitle('❌ Lỗi cú pháp!')
                    .setDescription([
                        '**Cách sử dụng:**',
                        '`editproduct <product_name> <field> <new_value>`',
                        '',
                        '**Tham số:**',
                        '• `product_name` - Tên của sản phẩm',
                        '• `field` - Trường cần chỉnh sửa',
                        '• `new_value` - Giá trị mới',
                        '',
                        '**Các trường có thể chỉnh sửa:**',
                        '• `name` - Tên sản phẩm',
                        '• `description` - Mô tả',
                        '• `price` - Giá (số)',
                        '• `categoryName` - Tên danh mục',
                        '• `imageUrl` - URL hình ảnh',
                        '• `additionalInfo` - Thông tin bổ sung',
                        '',
                        '**Ví dụ:**',
                        '`editproduct "Nitro Boost" name "Nitro Boost Premium"`',
                        '`editproduct "Nitro Boost" price 95000`',
                        '`editproduct "Nitro Boost" categoryName "Spotify"`',
                    ].join('\n'))
                    .setColor('#ff0000')
                    .setTimestamp();

                return message.reply({ embeds: [embed] });
            }

            const productName = args[0];
            const field = args[1];
            const newValue = args.slice(2).join(' ');

            const validFields = ['name', 'description', 'price', 'categoryName', 'imageUrl', 'additionalInfo'];
            if (!validFields.includes(field)) {
                return message.reply('❌ Trường không hợp lệ! Các trường hợp lệ: ' + validFields.join(', '));
            }

            const loadingEmbed = new EmbedBuilder()
                .setTitle('⏳ Đang chỉnh sửa sản phẩm...')
                .setDescription('Vui lòng đợi...')
                .setColor('#ffff00')
                .setTimestamp();

            const loadingMessage = await message.reply({ embeds: [loadingEmbed] });

            const product = await productsRepo.getByName(productName);
            if (!product) {
                return await loadingMessage.edit({
                    content: '❌ Không tìm thấy sản phẩm với tên này!'
                });
            }

            const oldValue = product[field];
            const fields = {};

            // Validate field-specific data
            if (field === 'price') {
                const price = parseInt(newValue);
                if (isNaN(price) || price <= 0) {
                    return await loadingMessage.edit({
                        content: '❌ Giá sản phẩm phải là số dương!'
                    });
                }
                fields.price = price;
            } else if (field === 'categoryName') {
                // Check if category exists
                const category = await categoriesRepo.getByName(newValue);
                if (!category) {
                    return await loadingMessage.edit({
                        content: '❌ Không tìm thấy danh mục với tên này!'
                    });
                }
                fields.categoryId = category.id;
            } else {
                fields[field] = newValue;
            }

            const updatedProduct = await productsRepo.update(product.id, fields);
            Object.assign(product, updatedProduct);

            await panelManager.updatePriceList(message.client);

            const embed = new EmbedBuilder()
                .setTitle('✅ Chỉnh sửa sản phẩm thành công!')
                .setDescription(`Đã cập nhật **${field}** của sản phẩm **${product.name}**.`)
                .addFields(
                    { name: 'Tên sản phẩm', value: product.name, inline: true },
                    { name: 'Trường', value: field, inline: true },
                    { name: 'Giá trị cũ', value: oldValue?.toString() || 'Không có', inline: true },
                    { name: 'Giá trị mới', value: newValue, inline: true },
                    { name: 'ID sản phẩm', value: product.id, inline: true },
                    { name: 'Giá', value: `${product.price.toLocaleString()}₫`, inline: true }
                )
                .setColor('#00ff00')
                .setTimestamp()
                .setFooter({ text: 'Iris Market • Quản lý sản phẩm' });

            await loadingMessage.edit({ embeds: [embed] });

        } catch (error) {
            console.error('Error editing product:', error);
            await message.reply({
                content: '❌ Đã xảy ra lỗi khi chỉnh sửa sản phẩm. Vui lòng thử lại sau.'
            });
        }
    }
};
