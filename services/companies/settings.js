const functions = require("../../utils/functions");
const { HttpError } = require("../../middleware/errorHandler");

// Configurações da empresa: horário de funcionamento e preferências de aviso.
module.exports = {
  insertCompanyDefaultPreferences: function (company_id) {
    return Promise.all([
      ['notificate_scheduling', 1], ['notificate_in_app_payment', 1],
      ['notificate_scheduling_cancelation', 1], ['accept_custom_location', 0],
      ['require_payment_on_booking', 0], ['auto_finish_appointments', 0],
    ].map(([code, active]) => functions.insertCompanyPreference(company_id, code, active)));
  },  returnCompanyConfigurations: async function (company_id) {
    const [preferences, hours] = await Promise.all([
      functions.executeSql(
        `SELECT p.id, p.code, p.name, ccp.active
           FROM preferences p INNER JOIN config_companies_preferences ccp ON ccp.preference_id = p.id
          WHERE ccp.company_id = ?`,
        [company_id], true, 60,
      ),
      functions.executeSql(`SELECT * FROM config_companies_schedule WHERE company_id = ? ORDER BY day`, [company_id], true, 60),
    ]);
    return {
      notifications: preferences.map(({ id, code, name, active }) => ({ id, code, name, active: active == 1 })),
      opening_hours: [1, 2, 3, 4, 5, 6, 7].map((day) => ({
        day,
        hours: hours.filter((item) => item.day == day).map(({ initial_date, final_date }) => ({ initial_date, final_date })),
      })),
    };
  },
  editCompanyConfigurations: async function (company_id, configurations) {
    // Horários já validados por Joi (HH:mm); ainda assim tudo vai por placeholder.
    const rows = [];
    for (const currentDay of configurations?.opening_hours || []) {
      for (const currentHour of currentDay.hours || []) {
        rows.push([company_id, currentDay.day, currentHour.initial_date, currentHour.final_date]);
      }
    }
    await functions.executeTransaction(async (query) => {
      await query(`DELETE FROM config_companies_schedule WHERE company_id = ?`, [company_id]);
      if (rows.length > 0) {
        await query(`INSERT INTO config_companies_schedule (company_id, day, initial_date, final_date) VALUES ?`, [rows]);
      }
    });
  },  getPreferences: function (company_id) {
    return functions.executeSql(
      `SELECT *, (SELECT active FROM config_companies_preferences ccp WHERE ccp.preference_id = p.id AND ccp.company_id = ?) AS active
         FROM preferences p`,
      [company_id], true,
    );
  },
  setPreferences: async function (company_id, preferences) {
    if (!Array.isArray(preferences) || preferences.some((p) => !p || typeof p.code !== "string")) {
      throw new HttpError(400, "Preferências inválidas");
    }
    for (const { code, active } of preferences) await functions.insertCompanyPreference(company_id, code, active ? 1 : 0);
  },
};
