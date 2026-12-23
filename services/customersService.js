const functions = require("../utils/functions");
const { uploadImageToS3 } = require("../config/s3");
const { HttpError } = require("../middleware/errorHandler");

const escapeLike = (value) => String(value).replace(/[\\%_]/g, (char) => "\\" + char);
const listItem = ({ id, name, cpf, email, birthday, tel, image }) => ({ id, name, cpf, email, birthday, tel, image: image || "" });

// Sem nome na chave do arquivo (dado pessoal na URL): config/s3.js acrescenta identificador aleatório.
async function saveImage(company_id, image) {
    try {
        return await uploadImageToS3(image, `companies/${company_id}/clientes`);
    } catch (error) {
        console.error("[clientes] falha ao salvar imagem:", error?.code || error?.name);
        throw new HttpError(502, "Não foi possível salvar a imagem do cliente. Tente novamente ou salve sem imagem.");
    }
}

// Exclusão fica em privacyService.deleteCustomer (preserva o histórico financeiro).
const customersService = {
    create: async function (company_id, name, cpf, birthday, tel, image, email) {
        const imageUrl = await saveImage(company_id, image);
        await functions.executeSql(
            `INSERT INTO customers (name, cpf, birthday, tel, image, company_id, email) VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [name, cpf, birthday || null, tel, imageUrl, company_id, email]
        );
    },
    update: async function (company_id, customer_id, name, cpf, birthday, tel, image, email) {
        const [current] = await functions.executeSql(`SELECT id FROM customers WHERE id = ? AND company_id = ?`, [customer_id, company_id]);
        if (!current) throw new HttpError(404, "Cliente não encontrado");
        const imageUrl = await saveImage(company_id, image);
        await functions.executeSql(
            `UPDATE customers SET name = ?, cpf = ?, birthday = ?, tel = ?, image = ?, email = ? WHERE id = ? AND company_id = ?`,
            [name, cpf, birthday || null, tel, imageUrl, email, customer_id, company_id]
        );
    },
    get: async function (customer_id, company_id) {
        const [customer] = await functions.executeSql(`SELECT * FROM customers WHERE id = ? AND company_id = ?`, [customer_id, company_id]);
        if (!customer) throw new HttpError(404, "Cliente não encontrado");
        return customer;
    },
    // Cliente anonimizado (LGPD) some das listas e buscas; as vendas dele continuam nos relatórios.
    // Último = atendimento mais recente que aconteceu; próximo = o mais perto a partir de agora.
    getAllByCompany: async function (company_id) {
        const customers = await functions.executeSql(
            `SELECT c.*,
                    (SELECT DATE_FORMAT(MAX(a.date), '%Y-%m-%d %H:%i:%s') FROM appointments a
                      WHERE a.customer_id = c.id AND a.canceled = 0 AND a.checkin IS NOT NULL) AS last_appointment,
                    (SELECT DATE_FORMAT(MIN(a.date), '%Y-%m-%d %H:%i:%s') FROM appointments a
                      WHERE a.customer_id = c.id AND a.canceled = 0 AND a.checkin IS NULL AND a.date >= NOW()) AS next_appointment
               FROM customers c
              WHERE c.company_id = ? AND c.anonymized_at IS NULL`,
            [company_id], true
        );
        return customers.map((customer) => ({
            ...listItem(customer),
            last_appointment: customer.last_appointment || "",
            next_appointment: customer.next_appointment || ""
        }));
    },
    // "***" lista todos (contrato antigo do painel).
    find: async function (company_id, search_string) {
        const all = search_string === "***";
        const term = `%${escapeLike(search_string ?? "")}%`;
        const customers = await functions.executeSql(
            `SELECT * FROM customers WHERE company_id = ? AND anonymized_at IS NULL${all ? "" : " AND (name LIKE ? OR CAST(id AS CHAR) LIKE ?)"}`,
            all ? [company_id] : [company_id, term, term]
        );
        return customers.map(listItem);
    }
};

module.exports = customersService;
