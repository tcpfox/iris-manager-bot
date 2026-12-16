const categoriesRepo = require('../database/repositories/categoriesRepo');
const productsRepo = require('../database/repositories/productsRepo');

async function loadCategoryChoices() {
    try {
        const categories = await categoriesRepo.getAll();
        return categories.map(cat => ({ name: cat.name, value: cat.name }));
    } catch (error) {
        console.error('Error loading category choices:', error);
        return [];
    }
}

async function loadProductChoices() {
    try {
        const products = await productsRepo.getAll();
        return products.map(prod => ({ name: prod.name, value: prod.name }));
    } catch (error) {
        console.error('Error loading product choices:', error);
        return [];
    }
}

// Discord autocomplete: live query instead of choices frozen at command-
// deploy time, capped at 25 results, filtered by the user's partial input.
function filterChoices(choices, focusedValue) {
    const search = (focusedValue || '').toLowerCase();
    return choices.filter(c => c.name.toLowerCase().includes(search)).slice(0, 25);
}

async function categoryAutocomplete(interaction) {
    const choices = await loadCategoryChoices();
    await interaction.respond(filterChoices(choices, interaction.options.getFocused()));
}

async function productAutocomplete(interaction) {
    const choices = await loadProductChoices();
    await interaction.respond(filterChoices(choices, interaction.options.getFocused()));
}

module.exports = {
    loadCategoryChoices,
    loadProductChoices,
    filterChoices,
    categoryAutocomplete,
    productAutocomplete
};
