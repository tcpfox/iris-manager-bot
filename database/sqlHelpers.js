const { toSnake } = require('./caseMap');

// Builds a "col1 = $1, col2 = $2" SET clause (+ matching values) from a
// camelCase fields object, for a generic partial UPDATE. Column names come
// only from toSnake() of our own repository code's own object keys, never
// from user-controlled strings, so this is not an injection vector.
function buildSet(fields, startIndex = 1) {
    const cols = Object.keys(fields);
    const setClause = cols
        .map((col, i) => `${toSnake(col)} = $${i + startIndex}`)
        .join(', ');
    const values = cols.map(col => fields[col]);
    return { setClause, values };
}

module.exports = { buildSet };
