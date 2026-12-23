const functions = require("../utils/functions");
const _usersService = require("./usersService");
const _asaasService = require("./asaasService");
const { encrypt, decrypt } = require("../utils/crypto");
const { decryptKey } = require("./asaasKeys");
const { HttpError } = require("../middleware/errorHandler");

// Empresa: cadastro, conta de recebimentos e exclusão. Equipe, catálogo e configurações ficam em
// services/companies/ e são combinados aqui (mesma interface para as rotas).
const companiesService = {
  ...require("./companies/team"),
  ...require("./companies/catalog"),
  ...require("./companies/settings"),
  returnCompany: async function (company_id, user_id) {
    const [[company], configurations, roles, services, products] = await Promise.all([
      functions.executeSql(
        `SELECT c.id, c.name, c.address, c.zip_code, c.business_type, c.city, c.state, c.asaas_status
           FROM companies c INNER JOIN company_members cm ON cm.company_id = c.id
          WHERE c.id = ? AND cm.user_id = ?`,
        [company_id, user_id], true, 60,
      ),
      this.returnCompanyConfigurations(company_id),
      this.returnCompanyRoles(company_id),
      this.returnCompanyServices(company_id),
      this.returnCompanyProducts(company_id),
    ]);
    if (!company) throw "Empresa não encontrada";
    return {
      id: company.id,
      name: company.name || "",
      address: company.address || "",
      zip_code: company.zip_code || "",
      business_type: company.business_type || "",
      city: company.city || "",
      state: company.state || "",
      asaas_status: company.asaas_status || "UNCONFIGURED",
      configurations, roles, services, products,
    };
  },
  returnBusinessTypes: function () {
    return functions.executeSql(`SELECT * FROM business_types`, [], true, 120);
  },
  createCompany: async function (user_id, data) {
    const cleanDocument = String(data.document || "").replace(/\D/g, "");
    let apiKey = null, walletId = null, asaasStatus = 'UNCONFIGURED';
    try {
      const walletInfo = await functions.executeSql(
        `SELECT asaas_api_key, asaas_wallet_id, asaas_status, owner_user_id FROM asaas_wallets WHERE document = ?`,
        [cleanDocument],
      );

      if (walletInfo.length > 0 || process.env.ASAAS_API_KEY) {
        // Uma subconta Asaas (carteira + apiKey) nunca é compartilhada entre empresas ativas,
        // e só o usuário que a criou pode reaproveitá-la.
        const linked = await functions.executeSql(`SELECT id FROM companies WHERE document = ? LIMIT 1`, [cleanDocument]);
        if (linked.length > 0) {
          throw new HttpError(409, "Este CPF/CNPJ já está vinculado a outra empresa ativa. Use outro documento ou fale com o suporte.");
        }
      }

      if (walletInfo.length > 0) {
        if (Number(walletInfo[0].owner_user_id) !== Number(user_id)) {
          throw new HttpError(409, "Este CPF/CNPJ já possui uma conta de recebimentos vinculada a outro usuário. Fale com o suporte.");
        }
        apiKey = decrypt(walletInfo[0].asaas_api_key);
        walletId = walletInfo[0].asaas_wallet_id;
        asaasStatus = walletInfo[0].asaas_status || "PENDING";
      } else if (process.env.ASAAS_API_KEY) {
        const asaasAccount = await _asaasService.createSubaccount({
          name: data.name,
          email: data.email,
          cnpj_cpf: data.document,
          phone: data.phone,
          cep: data.zip_code,
          address_number: data.address_number,
          complement: data.complement,
          birthDate: data.birthDate,
          companyType: data.companyType,
          incomeValue: data.incomeValue,
        });

        apiKey = asaasAccount.apiKey;
        walletId = asaasAccount.walletId;
        asaasStatus = "PENDING";

        await functions.executeSql(
          `INSERT INTO asaas_wallets (document, asaas_api_key, asaas_wallet_id, asaas_status, owner_user_id) VALUES (?, ?, ?, ?, ?)`,
          [cleanDocument, encrypt(apiKey), walletId, asaasStatus, user_id],
        );
        await _asaasService.createWebhook(apiKey).catch(() => console.warn("[Asaas] Falha ao registrar webhook na subconta"));
      }
    } catch (error) {
      if (error instanceof HttpError) throw error;
      // Mensagem de negócio do Asaas (sanitizada) ou genérica; nunca o objeto do Axios.
      const description = error?.response?.data?.errors?.[0]?.description;
      console.error("[Asaas] Falha ao criar subconta:", error?.response?.status || error?.code || "erro");
      throw new HttpError(400, typeof description === "string" ? description.slice(0, 300) : "Falha ao processar a conta de recebimentos.");
    }

    const results = await functions.executeSql(
      `
                        INSERT INTO
                            companies
                            (name, address, zip_code, city, state, business_type, document, phone, email, address_number, complement, asaas_wallet_id, asaas_api_key, asaas_status)
                        VALUES
                            (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    `,
      [
        data.name,
        data.address,
        data.zip_code,
        data.city,
        data.state,
        data.business_type,
        cleanDocument,
        data.phone,
        data.email,
        data.address_number,
        data.complement,
        walletId,
        apiKey ? encrypt(apiKey) : null,
        asaasStatus,
      ],
    );

    await Promise.all([
      _usersService.enterCompany(user_id, results.insertId),
      this.createRole(results.insertId, "Gerente", 1, true).then((roleId) => _usersService.insertRole(user_id, roleId)),
      this.insertCompanyDefaultPreferences(results.insertId),
    ]);
    // F3: endereço da página pública (página nasce desabilitada; a empresa publica quando quiser).
    await this.assignSlug(results.insertId, data.name).catch(() => console.error('[companies] slug não atribuído'));
    return results.insertId;
  },  assignSlug: async function (companyId, name) {
    const { slugify, withSuffix } = require("../utils/slug");
    const base = slugify(name);
    for (const candidate of [base, withSuffix(base), withSuffix(base), withSuffix(base)]) {
      try {
        const result = await functions.executeSql("UPDATE companies SET slug = ? WHERE id = ? AND slug IS NULL", [candidate, companyId]);
        return result.affectedRows ? candidate : null;
      } catch (error) {
        if (error?.code !== "ER_DUP_ENTRY") throw error;
      }
    }
    return null;
  },  editCompany: async function (company_id, { name, address, city, state, business_type, zip_code, configurations }) {
    const results = await functions.executeSql(
      `UPDATE companies SET name = ?, address = ?, city = ?, state = ?, business_type = ?, zip_code = ? WHERE id = ?`,
      [name, address, city, state, business_type, zip_code, company_id],
    );
    if (!results.affectedRows) throw new HttpError(404, "Empresa não encontrada");
    await this.editCompanyConfigurations(company_id, configurations);
  },
  deleteCompany: async function (user_id, company_id) {
    // Permissão pelo id do cargo (permission = 1), não pelo nome; tudo em uma transação.
    const checkAdmin = await functions.executeSql(
      `SELECT r.id FROM config_users_roles ur
         INNER JOIN config_company_roles r ON ur.role_id = r.id
         INNER JOIN company_members cm ON cm.user_id = ur.user_id AND cm.company_id = r.company_id
       WHERE ur.user_id = ? AND r.company_id = ? AND r.permission = 1`,
      [user_id, company_id],
    );
    if (checkAdmin.length === 0) {
      throw "Acesso negado. Apenas o Administrador pode excluir a empresa.";
    }
    try {
      await functions.executeTransaction(async (query) => {
        const steps = [
          `DELETE FROM appointment_services WHERE appointment_id IN (SELECT id FROM appointments WHERE company_id = ?)`,
          `DELETE FROM sales_products WHERE sale_id IN (SELECT id FROM sales WHERE company_id = ?)`,
          `DELETE FROM payments WHERE company_id = ?`,
          `DELETE FROM accounts_receivable WHERE customer_id IN (SELECT id FROM customers WHERE company_id = ?)`,
          `DELETE FROM stock_movements WHERE product_id IN (SELECT id FROM products WHERE company_id = ?)`,
          `DELETE FROM sales WHERE company_id = ?`,
          `DELETE FROM appointments WHERE company_id = ?`,
          `DELETE FROM products WHERE company_id = ?`,
          `DELETE FROM services WHERE company_id = ?`,
          `DELETE FROM consents WHERE company_id = ?`,
          `DELETE FROM customers WHERE company_id = ?`,
          `DELETE FROM company_invitations WHERE company_id = ?`,
          `DELETE FROM company_members WHERE company_id = ?`,
          `DELETE FROM config_companies_preferences WHERE company_id = ?`,
          `DELETE FROM config_companies_schedule WHERE company_id = ?`,
          `DELETE FROM config_users_roles WHERE role_id IN (SELECT id FROM config_company_roles WHERE company_id = ?)`,
          `DELETE FROM config_company_roles WHERE company_id = ?`,
          `DELETE FROM config_notifications WHERE company = ?`,
          `DELETE FROM config_opening_hours WHERE company = ?`,
          `DELETE FROM companies WHERE id = ?`,
        ];
        for (const sql of steps) await query(sql, [company_id]);
      });
    } catch (error) {
      console.error("[Erro ao excluir empresa]", error?.code || "erro");
      throw "Não foi possível excluir a empresa devido a um bloqueio no banco de dados.";
    }
  },  checkAsaasStatus: async function (company_id) {
    const companyData = await functions.executeSql(
      `SELECT asaas_api_key, asaas_status, asaas_wallet_id, document FROM companies WHERE id = ?`,
      [company_id],
    );
    if (!companyData[0]) throw new Error('Empresa não encontrada.');
    if (!companyData[0].asaas_api_key) return { status: 'UNCONFIGURED', onboardingUrl: null };

    const asaasData = await _asaasService.getAccountStatus(decryptKey(companyData[0].asaas_api_key));
    const newStatus = asaasData.status || "PENDING";

    if (newStatus !== companyData[0].asaas_status) {
      await functions.executeSql(`UPDATE companies SET asaas_status = ? WHERE id = ?`, [newStatus, company_id]);
      // A chave cifrada muda a cada gravação (IV aleatório): casa pela carteira/documento.
      await functions.executeSql(
        `UPDATE asaas_wallets SET asaas_status = ? WHERE asaas_wallet_id = ? OR document = ?`,
        [newStatus, companyData[0].asaas_wallet_id, companyData[0].document],
      );
    }

    // Só campos de status vão para o cliente.
    return { status: newStatus, onboardingUrl: asaasData.onboardingUrl || null };
  },};

module.exports = companiesService;
