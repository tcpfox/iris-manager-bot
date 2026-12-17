const { EmbedBuilder } = require('discord.js');
const config = require('../../config');
const productsRepo = require('../../database/repositories/productsRepo');
const panelManager = require('../../utils/panelManager');

module.exports = {
    name: 'delproduct',
    description: 'Xóa một sản phẩm khỏi cửa hàng',
    usage: 'delproduct <product_name>',
    aliases: ['dp', 'delp', 'removeproduct'],
    
    async execute(message, args) {
        try {
            if (args.length < 1) {
                const embed = new EmbedBuilder()
                    .setTitle('❌ Lỗi cú pháp!')
                    .setDescription([
                        '**Cách sử dụng:**',
                        '`delproduct <product_name>`',
                        '',
                        '**Tham số:**',
                        '• `product_name` - Tên của sản phẩm cần xóa',
                        '',
                        '**Ví dụ:**',
                        '`delproduct "Nitro Boost"`',
                        '`delproduct "Spotify Premium"`',
                        '',
                        '**Lưu ý:**',
                        '• Lệnh này sẽ xóa vĩnh viễn sản phẩm khỏi database',
                        '• Không thể hoàn tác sau khi xóa',
                        '• Hãy chắc chắn về tên sản phẩm trước khi thực hiện'
                    ].join('\n'))
                    .setColor('#ff0000')
                    .setTimestamp();

                return message.reply({ embeds: [embed] });
            }

            const productName = args[0];

            const loadingEmbed = new EmbedBuilder()
                .setTitle('⏳ Đang xóa sản phẩm...')
                .setDescription('Vui lòng đợi...')
                .setColor('#ffff00')
                .setTimestamp();

            const loadingMessage = await message.reply({ embeds: [loadingEmbed] });

            const product = await productsRepo.removeByName(productName);
            if (!product) {
                return await loadingMessage.edit({
                    content: '❌ Không tìm thấy sản phẩm với tên này!'
                });
            }

            await panelManager.updatePriceList(message.client);

            const embed = new EmbedBuilder()
                .setTitle('✅ Xóa sản phẩm thành công!')
                .setDescription(`Đã xóa sản phẩm **${product.name}** khỏi cửa hàng.`)
                .addFields(
                    { name: 'Tên sản phẩm', value: product.name, inline: true },
                    { name: 'ID sản phẩm', value: product.id, inline: true },
                    { name: 'Giá', value: `${product.price.toLocaleString()}₫`, inline: true },
                    { name: 'Mô tả', value: product.description },
                    { name: 'Danh mục ID', value: product.categoryId, inline: true },
                    { name: 'Ngày tạo', value: new Date(product.createdAt).toLocaleDateString('vi-VN'), inline: true }
                )
                .setColor('#ff0000')
                .setTimestamp()
                .setFooter({ text: 'Iris Market • Quản lý sản phẩm' });

            await loadingMessage.edit({ embeds: [embed] });

        } catch (error) {
            console.error('Error deleting product:', error);
            await message.reply({
                content: '❌ Đã xảy ra lỗi khi xóa sản phẩm. Vui lòng thử lại sau.'
            });
        }
    }
};
