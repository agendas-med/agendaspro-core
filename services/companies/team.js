const functions = require("../../utils/functions");
const mailer = require("../../config/sendEmail");
const emailTemplates = require("../../templates/emailTemplates");
const _usersService = require("../usersService");
const { sha256, randomToken } = require("../../utils/crypto");
const { HttpError } = require("../../middleware/errorHandler");
const _plansService = () => require("../plansService"); // tardio: evita ciclo de require

// Serializa operações de equipe da empresa (quota max_team_users, último administrador).
async function lockCompanyRow(query, companyId) {
  const [row] = await query(`SELECT id FROM companies WHERE id = ? FOR UPDATE`, [companyId]);
  if (!row) throw "Empresa não encontrada";
}

// Equipe da empresa: cargos, permissão de administrador, convites e membros.
// Os métodos são combinados em services/companiesService.js; `this` é o serviço completo.
module.exports = {
  // Admin = membro da empresa com cargo (desta empresa) de permission = 1.
  checkCompanyPermission: async function (user_id, company_id) {
    const userId = Number(user_id);
    const companyId = Number(company_id);
    if (!Number.isSafeInteger(userId) || !/^\d{1,10}$/.test(String(company_id ?? "").trim()) || companyId <= 0) {
      throw "Você não tem permissão de administrador";
    }
    const results = await functions.executeSql(
      `SELECT 1 FROM company_members cm
         INNER JOIN config_users_roles cur ON cur.user_id = cm.user_id
         INNER JOIN config_company_roles ccr ON ccr.id = cur.role_id AND ccr.company_id = cm.company_id
        WHERE cm.user_id = ? AND cm.company_id = ? AND ccr.permission = 1
        LIMIT 1`,
      [userId, companyId],
      true,
      60,
    );
    if (results.length == 0) throw "Você não tem permissão de administrador";
  },  // Garante que o cargo pertence à empresa (impede atribuir cargo de outro tenant).
  assertRoleInCompany: async function (role_id, company_id, query = functions.executeSql) {
    const rows = await query(
      `SELECT id, permission FROM config_company_roles WHERE id = ? AND company_id = ?`,
      [role_id, company_id],
    );
    if (!rows.length) throw "Cargo inválido para esta empresa";
    return rows[0];
  },  // Roda dentro da transação que mudou cargos: se ninguém sobrou como administrador, desfaz tudo.
  assertAdminRemains: async function (company_id, query) {
    const admins = await query(
      `SELECT 1 FROM company_members cm
         INNER JOIN config_users_roles cur ON cur.user_id = cm.user_id
         INNER JOIN config_company_roles ccr ON ccr.id = cur.role_id AND ccr.company_id = cm.company_id
        WHERE cm.company_id = ? AND ccr.permission = 1 LIMIT 1`,
      [company_id],
    );
    if (!admins.length) throw new HttpError(409, "A empresa precisa de pelo menos um administrador.");
  },  createRole: async function (company_id, name, permission, default_role = false) {
    const result = await functions.executeSql(
      `INSERT INTO config_company_roles (company_id, name, permission, default_role) VALUES (?, ?, ?, ?)`,
      [company_id, name, permission, default_role ? 1 : 0],
    );
    return result.insertId;
  },
  editRole: async function (company_id, role_id, name, permission) {
    await functions.executeTransaction(async (query) => {
      await lockCompanyRow(query, company_id);
      await this.assertRoleInCompany(role_id, company_id, query);
      await query(`UPDATE config_company_roles SET name = ?, permission = ? WHERE id = ? AND company_id = ?`, [name, permission, role_id, company_id]);
      await this.assertAdminRemains(company_id, query);
    });
  },  excludeRole: async function (company_id, role_id) {
    // O cargo precisa ser desta empresa antes de qualquer consulta/remoção.
    await this.assertRoleInCompany(role_id, company_id);
    const assigned = await functions.executeSql(`SELECT 1 FROM config_users_roles WHERE role_id = ? LIMIT 1`, [role_id]);
    if (assigned.length > 0) throw "Você não pode excluir um cargo que ja está atribuído a alguém";
    const results = await functions.executeSql(
      `DELETE FROM config_company_roles WHERE id = ? AND company_id = ? AND default_role = 0`,
      [role_id, company_id],
    );
    if (results.affectedRows == 0) throw "Você não pode excluir o cargo padrão da empresa";
  },  returnCompanyRoles: function (company_id) {
    return functions.executeSql(`SELECT * FROM config_company_roles WHERE company_id = ?`, [company_id], true, 60);
  },
  returnCompanyUsers: function (company_id) {
    return functions.executeSql(
      `
                    SELECT
                        u.id,
                        u.name,
                        u.email,
                        ccr.id AS role,
                        ccr.name AS roleName,
                        ccr.permission AS rolePermission,
                        "Membro" AS status
                    FROM
                        company_members cm
                    INNER JOIN
                        users u ON u.id = cm.user_id
                    INNER JOIN
                        config_users_roles cur ON cur.user_id = u.id
                    INNER JOIN
                        config_company_roles ccr ON ccr.id = cur.role_id AND ccr.company_id = ?
                    WHERE
                        cm.company_id = ?

                    UNION

                    SELECT
                        NULL AS id,
                        invited_user AS name,
                        "" AS email,
                        "" AS role,
                        "" AS roleName,
                        0 AS rolePermission,
                        "Convite pendente" AS status
                    FROM
                        company_invitations ci
                    WHERE
                        ci.company_id = ? AND ci.status = "pending" AND ci.used_at IS NULL
                        AND (ci.expires_at IS NULL OR ci.expires_at > NOW())

                    ORDER BY id IS NULL, name
                `,
      [company_id, company_id, company_id],
      true,
      60,
    );
  },  changeUserRole: async function (role_id, user_id, company_id) {
    // Cargo e usuário precisam pertencer à empresa; só o vínculo desta empresa é alterado.
    await functions.executeTransaction(async (query) => {
      await lockCompanyRow(query, company_id);
      await this.assertRoleInCompany(role_id, company_id, query);
      const member = await query(
        `SELECT 1 FROM company_members WHERE company_id = ? AND user_id = ?`,
        [company_id, user_id],
      );
      if (!member.length) throw "Usuário não pertence a esta empresa";
      const result = await query(
        `UPDATE config_users_roles SET role_id = ?
          WHERE user_id = ? AND role_id IN (SELECT id FROM config_company_roles WHERE company_id = ?)`,
        [role_id, user_id, company_id],
      );
      if (!result.affectedRows) {
        await query(`INSERT INTO config_users_roles (role_id, user_id) VALUES (?, ?)`, [role_id, user_id]);
      }
      await this.assertAdminRemains(company_id, query);
    });
  },  removeUserFromCompany: async function (company_id, exclude_user_id, connected_user_id) {
    if (Number(exclude_user_id) === Number(connected_user_id)) {
      throw "Você não pode se auto remover da empresa";
    }
    const members = await functions.executeSql(`SELECT user_id FROM company_members WHERE company_id = ?`, [company_id]);
    if (members.length == 0) throw "Ocorreu um erro ao verificar os membros da empresa";
    if (members.length == 1) throw "Você não pode sair de uma empresa cujo o único membro é você";
    if (!members.some((m) => Number(m.user_id) === Number(exclude_user_id))) throw "Ocorreu um erro ao remover o usuário";

    await functions.executeTransaction(async (query) => {
      await lockCompanyRow(query, company_id);
      await query(`DELETE FROM company_members WHERE company_id = ? AND user_id = ?`, [company_id, exclude_user_id]);
      // Profissional continua existindo; só perde o vínculo com quem saiu.
      await query(`UPDATE professionals SET user_id = NULL WHERE company_id = ? AND user_id = ?`, [company_id, exclude_user_id]);
      await query(
        `DELETE FROM company_invitations WHERE company_id = ? AND invited_user = (SELECT email FROM users WHERE id = ?)`,
        [company_id, exclude_user_id],
      );
      await query(
        `DELETE FROM config_users_roles WHERE user_id = ? AND role_id IN (SELECT id FROM config_company_roles WHERE company_id = ?)`,
        [exclude_user_id, company_id],
      );
      await this.assertAdminRemains(company_id, query);
    });
  },  checkIfExistInvite: function (company_id, email, query = functions.executeSql.bind(functions)) {
    return query(
      `SELECT id FROM company_invitations
        WHERE company_id = ? AND invited_user = ? AND status = 'pending' AND used_at IS NULL
          AND (expires_at IS NULL OR expires_at > NOW())`,
      [company_id, email],
    );
  },  inviteUser: async function (
    company_id,
    requested_user_name,
    requested_user_id,
    requested_user_email,
    request_user,
    role_id,
  ) {
    const email = String(requested_user_email || "").trim().toLowerCase();
    // Token de 32 bytes; só o hash é persistido. Expira em 7 dias e é de uso único.
    const token = randomToken(32);

    // Follow-up 1: checagem de quota (membros + convites pendentes) e INSERT na mesma transação,
    // com a linha da empresa travada; convites simultâneos não passam do limite do plano.
    await functions.executeTransaction(async (query) => {
      await lockCompanyRow(query, company_id);
      await this.assertRoleInCompany(role_id, company_id, query);

      const member = await query(
        `SELECT 1 FROM company_members cm INNER JOIN users u ON u.id = cm.user_id
          WHERE cm.company_id = ? AND (u.email = ? OR u.id = ?)`,
        [company_id, email, Number(requested_user_id) || 0],
      );
      if (member.length > 0) throw "Este usuário já faz parte desta empresa";

      const existing = await this.checkIfExistInvite(company_id, email, query);
      if (existing.length > 0) throw "Este usuário já foi convidado para esta empresa";

      await _plansService().assertQuota(company_id, 'max_team_users', { query });

      // Convites vencidos e não usados deixam de bloquear um novo convite.
      await query(
        `UPDATE company_invitations SET status = 'declined'
          WHERE company_id = ? AND invited_user = ? AND status = 'pending'`,
        [company_id, email],
      );
      await query(
        `INSERT INTO company_invitations (invited_user, company_id, invited_by, token, token_hash, expires_at, role_id)
         VALUES (?, ?, ?, NULL, ?, NOW() + INTERVAL 7 DAY, ?)`,
        [email, company_id, request_user, sha256(token), role_id],
      );
    });

    const company = await functions.executeSql(`SELECT name FROM companies WHERE id = ?`, [company_id]);
    const link_convite = `${process.env.URL_SITE}/empresa_entrar?token=${encodeURIComponent(token)}&email=${encodeURIComponent(email)}`;
    try {
      await mailer.sendEmail({ to: email, ...emailTemplates.inviteUser({ name: requested_user_name, company: company[0]?.name || "", link: link_convite }) });
    } catch (error) {
      // Sem o e-mail ninguém tem o link: o convite é desfeito para poder ser refeito (senão bloqueia por 7 dias).
      await functions.executeSql(`DELETE FROM company_invitations WHERE token_hash = ? AND used_at IS NULL`, [sha256(token)]);
      console.error("[email] convite não enviado:", error?.code || error?.message);
      throw new HttpError(502, "Não foi possível enviar o e-mail do convite. Tente novamente em instantes.");
    }
    return token;
  },  // Busca convite válido (pendente, não usado, não expirado) pelo hash do token.
  findValidInvite: async function (token, query = functions.executeSql, forUpdate = false) {
    if (typeof token !== "string" || token.length < 16 || token.length > 200) return null;
    const rows = await query(
      `SELECT id, company_id, invited_user, role_id FROM company_invitations
        WHERE token_hash = ? AND status = 'pending' AND used_at IS NULL
          AND expires_at IS NOT NULL AND expires_at > NOW()${forUpdate ? " FOR UPDATE" : ""}`,
      [sha256(token)],
    );
    return rows[0] || null;
  },  checkTokenValidity: async function (token, user_email) {
    const invite = await this.findValidInvite(token);
    if (!invite) throw "Token inválido ou expirado.";
    if (String(invite.invited_user).toLowerCase() !== String(user_email || "").trim().toLowerCase()) {
      throw "E-mail inválido para o convite";
    }
    return invite.invited_user;
  },  findUserByToken: async function (token, user_email) {
    const email = await this.checkTokenValidity(token, user_email);
    const results = await _usersService.checkIfUserExists(email);
    return !!results.exist;
  },  // Aceite do convite: transação única, uso único, cargo revalidado contra a empresa.
  enterCompany: async function (token, user_email) {
    // Trava a empresa antes do convite (mesma ordem de inviteUser: sem deadlock).
    const preview = await this.findValidInvite(token);
    if (!preview) throw "Token inválido ou expirado.";
    const result = await functions.executeTransaction(async (query) => {
      await lockCompanyRow(query, preview.company_id);
      const invite = await this.findValidInvite(token, query, true);
      if (!invite || invite.company_id !== preview.company_id) throw "Token inválido ou expirado.";
      if (String(invite.invited_user).toLowerCase() !== String(user_email || "").trim().toLowerCase()) {
        throw "E-mail inválido para o convite";
      }
      const users = await query(`SELECT id FROM users WHERE email = ?`, [invite.invited_user]);
      if (!users.length) throw "Email inválido para o convite";
      const userId = users[0].id;
      await this.assertRoleInCompany(invite.role_id, invite.company_id, query);

      const member = await query(`SELECT 1 FROM company_members WHERE user_id = ? AND company_id = ?`, [userId, invite.company_id]);
      if (!member.length) {
        // O convite já conta no uso (membros + pendentes): aceitar só falha se o plano caiu abaixo do total.
        await _plansService().assertQuota(invite.company_id, 'max_team_users', { query, amount: 0 });
        await query(`INSERT INTO company_members (user_id, company_id) VALUES (?, ?)`, [userId, invite.company_id]);
      }
      await query(
        `DELETE FROM config_users_roles WHERE user_id = ? AND role_id IN (SELECT id FROM config_company_roles WHERE company_id = ?)`,
        [userId, invite.company_id],
      );
      await query(`INSERT INTO config_users_roles (role_id, user_id) VALUES (?, ?)`, [invite.role_id, userId]);
      const used = await query(
        `UPDATE company_invitations SET status = 'accepted', used_at = NOW() WHERE id = ? AND used_at IS NULL`,
        [invite.id],
      );
      if (used.affectedRows !== 1) throw "Token inválido ou expirado.";
      return { userId, companyId: invite.company_id };
    });
  },};
