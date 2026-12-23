const functions = require("../utils/functions");

module.exports = {
    returnUnitsOfMeasurement: () => functions.executeSql(`SELECT * FROM units_of_measurement`),
};
