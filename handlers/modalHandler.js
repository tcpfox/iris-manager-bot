const { EmbedBuilder } = require('discord.js');
const productsRepo = require('../database/repositories/productsRepo');

module.exports = {
    async execute(interaction) {
        const customId = interaction.customId;

        try {
            // Xử lý modal editrequest
            if (customId.startsWith('editrequest_modal_')) {
                // Tách customId: editrequest_modal_[productId]_[type]
                const withoutPrefix = customId.replace('editrequest_modal_', '');
                const lastUnderscoreIndex = withoutPrefix.lastIndexOf('_');
                const productId = withoutPrefix.substring(0, lastUnderscoreIndex);
                const type = withoutPrefix.substring(lastUnderscoreIndex + 1);
                const content = interaction.fields.getTextInputValue('content_input');

                console.log('Modal customId:', customId);
                console.log('Parsed productId:', productId);
                console.log('Parsed type:', type);

                // Tìm sản phẩm theo ID hoặc tên
                let product = await productsRepo.getById(productId);

                // Nếu không tìm thấy theo ID, thử tìm theo tên
                if (!product) {
                    const allProducts = await productsRepo.getAll();
                    product = allProducts.find(prod =>
                        prod.name.toLowerCase().includes(productId.toLowerCase()) ||
                        productId.toLowerCase().includes(prod.name.toLowerCase())
                    );
                }

                if (!product) {
                    return await interaction.reply({
                        content: `❌ Không tìm thấy sản phẩm với ID: ${productId}!`,
                        ephemeral: true
                    });
                }

                const fields = type === 'request'
                    ? { requestContent: content }
                    : { tosContent: content };

                const updatedProduct = await productsRepo.update(product.id, fields);

                const embed = new EmbedBuilder()
                    .setTitle('✅ Chỉnh Sửa Yêu Cầu Thành Công')
                    .setDescription([
                        `**Sản phẩm:** ${updatedProduct.name}`,
                        `**Loại:** ${type === 'request' ? 'Yêu Cầu Khi Mua' : 'Term of Service'}`,
                        `**Nội dung:** ${content}`,
                        '',
                        'Nội dung đã được cập nhật và sẽ hiển thị khi khách hàng nhấn vào button tương ứng.'
                    ].join('\n'))
                    .setColor('#ffaa00')
                    .setThumbnail(updatedProduct.imageUrl)
                    .setTimestamp()
                    .setFooter({ text: 'Iris Market • Quản lý sản phẩm' });

                await interaction.reply({
                    embeds: [embed],
                    ephemeral: true
                });
            }

            // Xử lý modal tùy theo customId
            if (customId === 'example_modal') {
                const input = interaction.fields.getTextInputValue('input_field');

                await interaction.reply({
                    content: `✅ Bạn đã nhập: ${input}`,
                    ephemeral: true
                });
            }

        } catch (error) {
            console.error('Error in modal handler:', error);
            await interaction.reply({
                content: '❌ Đã xảy ra lỗi khi xử lý biểu mẫu.',
                ephemeral: true
            });
        }
    }
};
