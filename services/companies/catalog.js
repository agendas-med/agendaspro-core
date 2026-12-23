const functions = require("../../utils/functions");
const { HttpError } = require("../../middleware/errorHandler");

const MEASUREMENT_UNITS = { 1: "unidade", 2: "pessoa", 3: "peca", 4: "hora", 5: "sessao", 6: "m2", 7: "km" };
const unitOf = (id) => MEASUREMENT_UNITS[id] || "unidade";

// Item já usado não pode sumir: agendamentos e vendas antigas apontam para ele (chave estrangeira).
async function remove(table, id, company_id, { missing, used }) {
  try {
    const result = await functions.executeSql("DELETE FROM ?? WHERE id = ? AND company_id = ?", [table, id, company_id]);
    if (!result.affectedRows) throw new HttpError(404, missing);
  } catch (error) {
    if (/^ER_ROW_IS_REFERENCED/.test(error?.code || "")) throw new HttpError(409, used);
    throw error;
  }
}

// Catálogo da empresa: serviços e produtos.
module.exports = {
  createService: async function (company_id, name, value, cost, observations, duration, requires_location, accepts_quantity, measurement_unit_id) {
    await functions.executeSql(
      `INSERT INTO services (company_id, name, value, cost, observations, duration, requires_location, accepts_quantity, measurement_unit)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [company_id, name, value, cost, observations, duration, requires_location ? 1 : 0, accepts_quantity ? 1 : 0, unitOf(measurement_unit_id)],
    );
  },
  returnCompanyServices: function (company_id) {
    return functions.executeSql(
      `SELECT id, name, value, cost, observations, duration, requires_location, accepts_quantity, measurement_unit
         FROM services WHERE company_id = ?`,
      [company_id],
      true,
    );
  },
  editService: async function (company_id, service_id, name, value, cost, observations, duration, requires_location, accepts_quantity, measurement_unit_id) {
    const result = await functions.executeSql(
      `UPDATE services
          SET name = ?, value = ?, cost = ?, observations = ?, duration = ?, requires_location = ?, accepts_quantity = ?, measurement_unit = ?
        WHERE id = ? AND company_id = ?`,
      [name, value, cost, observations, duration, requires_location ? 1 : 0, accepts_quantity ? 1 : 0, unitOf(measurement_unit_id), service_id, company_id],
    );
    if (!result.affectedRows) throw new HttpError(404, "Serviço não encontrado");
  },
  excludeService: function (company_id, service_id) {
    return remove("services", service_id, company_id, {
      missing: "Serviço não encontrado",
      used: "Este serviço já tem agendamentos e não pode ser excluído.",
    });
  },
  createProduct: async function (company_id, name, value, cost, description, unit_of_measure) {
    await functions.executeSql(
      `INSERT INTO products (company_id, name, value, cost, description, unit_of_measure) VALUES (?, ?, ?, ?, ?, ?)`,
      [company_id, name, value, cost, description, unit_of_measure],
    );
  },
  returnCompanyProducts: function (company_id) {
    return functions.executeSql(
      `SELECT p.id, p.name, p.value, p.cost, p.description, p.unit_of_measure,
              um.name AS unit_of_measure_name, um.abbreviation AS unit_of_measure_abbreviation, p.current_stock AS available_quantity
         FROM products p
        INNER JOIN units_of_measurement um ON um.id = p.unit_of_measure
        WHERE p.company_id = ?`,
      [company_id],
      true,
    );
  },
  editProduct: async function (company_id, product_id, name, value, cost, description, unit_of_measure) {
    const result = await functions.executeSql(
      `UPDATE products SET name = ?, value = ?, cost = ?, description = ?, unit_of_measure = ? WHERE id = ? AND company_id = ?`,
      [name, value, cost, description, unit_of_measure, product_id, company_id],
    );
    if (!result.affectedRows) throw new HttpError(404, "Produto não encontrado");
  },
  excludeProduct: function (company_id, product_id) {
    return remove("products", product_id, company_id, {
      missing: "Produto não encontrado",
      used: "Este produto já tem vendas ou movimentação de estoque e não pode ser excluído.",
    });
  },
};
