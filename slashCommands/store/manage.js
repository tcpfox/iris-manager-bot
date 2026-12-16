const { SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, StringSelectMenuBuilder, ModalBuilder, TextInputBuilder, TextInputStyle } = require('discord.js');
const categoriesRepo = require('../../database/repositories/categoriesRepo');
const decorationsRepo = require('../../database/repositories/decorationsRepo');

async function loadItems(type) {
    if (type === 'categories') return categoriesRepo.getAll();
    if (type === 'decorations') return decorationsRepo.getAll();
    return [];
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName('manage')
        .setDescription('Quản lý danh mục và decorations')
        .addStringOption(option =>
            option.setName('type')
                .setDescription('Loại quản lý')
                .setRequired(true)
                .addChoices(
                    { name: 'Categories', value: 'categories' },
                    { name: 'Decorations', value: 'decorations' }
                ))
        .addStringOption(option =>
            option.setName('action')
                .setDescription('Hành động')
                .setRequired(true)
                .addChoices(
                    { name: 'Add', value: 'add' },
                    { name: 'Edit', value: 'edit' },
                    { name: 'Delete', value: 'delete' },
                    { name: 'List', value: 'list' }
                )),

    async execute(interaction) {
        try {
            const type = interaction.options.getString('type');
            const action = interaction.options.getString('action');

            await interaction.deferReply({ ephemeral: true });

            if (action === 'list') {
                await this.listItems(interaction, type);
            } else if (action === 'add') {
                await this.showAddModal(interaction, type);
            } else if (action === 'edit') {
                await this.showEditSelect(interaction, type);
            } else if (action === 'delete') {
                await this.showDeleteSelect(interaction, type);
            }
        } catch (error) {
            console.error('Error in manage command:', error);

            const errorEmbed = new EmbedBuilder()
                .setTitle('❌ Lỗi!')
                .setDescription('Đã xảy ra lỗi khi thực hiện lệnh.')
                .setColor('#ff0000')
                .setTimestamp();

            if (interaction.deferred) {
                await interaction.editReply({ embeds: [errorEmbed] });
            } else {
                await interaction.reply({ embeds: [errorEmbed], ephemeral: true });
            }
        }
    },

    async listItems(interaction, type) {
        try {
            const items = await loadItems(type);

            const embed = new EmbedBuilder()
                .setTitle(`📋 Danh sách ${type}`)
                .setColor('#0099ff')
                .setTimestamp();

            if (items.length === 0) {
                embed.setDescription('Chưa có dữ liệu nào.');
            } else {
                const itemsList = items.map((item, index) => {
                    if (type === 'categories') {
                        return `${index + 1}. **${item.name}** - ${item.description}`;
                    } else if (type === 'decorations') {
                        return `${index + 1}. **#${item.id}** - ${item.originalPrice.toLocaleString()}₫ → ${item.sellPrice.toLocaleString()}₫${item.hasNitro ? ' (Nitro)' : ''}`;
                    }
                }).join('\n');

                embed.setDescription(itemsList);
            }

            await interaction.editReply({ embeds: [embed] });
        } catch (error) {
            console.error('Error listing items:', error);
            await interaction.editReply({ content: '❌ Lỗi khi đọc dữ liệu!' });
        }
    },

    async showAddModal(interaction, type) {
        const modal = new ModalBuilder()
            .setCustomId(`add_${type}`)
            .setTitle(`Thêm ${type.slice(0, -1)}`);

        if (type === 'categories') {
            modal.addComponents(
                new ActionRowBuilder().addComponents(
                    new TextInputBuilder()
                        .setCustomId('name')
                        .setLabel('Tên danh mục')
                        .setStyle(TextInputStyle.Short)
                        .setRequired(true)
                ),
                new ActionRowBuilder().addComponents(
                    new TextInputBuilder()
                        .setCustomId('description')
                        .setLabel('Mô tả')
                        .setStyle(TextInputStyle.Paragraph)
                        .setRequired(true)
                ),
                new ActionRowBuilder().addComponents(
                    new TextInputBuilder()
                        .setCustomId('icon')
                        .setLabel('Icon ID')
                        .setStyle(TextInputStyle.Short)
                        .setRequired(false)
                )
            );
        } else if (type === 'decorations') {
            modal.addComponents(
                new ActionRowBuilder().addComponents(
                    new TextInputBuilder()
                        .setCustomId('original_price')
                        .setLabel('Giá gốc (VND)')
                        .setStyle(TextInputStyle.Short)
                        .setRequired(true)
                ),
                new ActionRowBuilder().addComponents(
                    new TextInputBuilder()
                        .setCustomId('sell_price')
                        .setLabel('Giá bán (VND)')
                        .setStyle(TextInputStyle.Short)
                        .setRequired(true)
                ),
                new ActionRowBuilder().addComponents(
                    new TextInputBuilder()
                        .setCustomId('has_nitro')
                        .setLabel('Có Nitro (true/false)')
                        .setStyle(TextInputStyle.Short)
                        .setRequired(true)
                )
            );
        }

        await interaction.showModal(modal);
    },

    async showEditSelect(interaction, type) {
        try {
            const items = await loadItems(type);

            if (items.length === 0) {
                return await interaction.editReply({ content: 'Không có dữ liệu để chỉnh sửa!' });
            }

            const options = items.map(item => (
                type === 'categories'
                    ? {
                        label: item.name,
                        value: String(item.id),
                        description: item.description?.substring(0, 100)
                    }
                    : {
                        label: `#${item.id}`,
                        value: String(item.id),
                        description: `${item.sellPrice.toLocaleString()}₫${item.hasNitro ? ' (Nitro)' : ''}`
                    }
            ));

            const selectMenu = new StringSelectMenuBuilder()
                .setCustomId(`edit_${type}`)
                .setPlaceholder(`Chọn ${type.slice(0, -1)} để chỉnh sửa...`)
                .addOptions(options);

            const row = new ActionRowBuilder().addComponents(selectMenu);

            await interaction.editReply({
                content: `Chọn ${type.slice(0, -1)} để chỉnh sửa:`,
                components: [row]
            });
        } catch (error) {
            console.error('Error showing edit select:', error);
            await interaction.editReply({ content: '❌ Lỗi khi tải dữ liệu!' });
        }
    },

    async showDeleteSelect(interaction, type) {
        try {
            const items = await loadItems(type);

            if (items.length === 0) {
                return await interaction.editReply({ content: 'Không có dữ liệu để xóa!' });
            }

            const options = items.map(item => (
                type === 'categories'
                    ? {
                        label: item.name,
                        value: String(item.id),
                        description: item.description?.substring(0, 100)
                    }
                    : {
                        label: `#${item.id}`,
                        value: String(item.id),
                        description: `${item.sellPrice.toLocaleString()}₫${item.hasNitro ? ' (Nitro)' : ''}`
                    }
            ));

            const selectMenu = new StringSelectMenuBuilder()
                .setCustomId(`delete_${type}`)
                .setPlaceholder(`Chọn ${type.slice(0, -1)} để xóa...`)
                .addOptions(options);

            const row = new ActionRowBuilder().addComponents(selectMenu);

            await interaction.editReply({
                content: `Chọn ${type.slice(0, -1)} để xóa:`,
                components: [row]
            });
        } catch (error) {
            console.error('Error showing delete select:', error);
            await interaction.editReply({ content: '❌ Lỗi khi tải dữ liệu!' });
        }
    }
};
