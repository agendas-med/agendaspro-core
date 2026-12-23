process.env.NODE_ENV = 'test';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const mysql = require('mysql');
const { promisify } = require('node:util');

// Preço congelado no agendamento, venda de agendamento cancelado, cobrança Pix, sessão e e-mail.
const secret = () => crypto.randomBytes(32).toString('base64url');

test('consistência: preços, vendas, sessão e e-mail', { skip: !process.env.MYSQL_ROOT_PASSWORD, timeout: 180000 }, async t => {
  const database = `agendaspro_consistency_${process.pid}`;
  const admin = mysql.createConnection({ host: process.env.MYSQL_HOST, port: process.env.MYSQL_PORT, user: 'root', password: process.env.MYSQL_ROOT_PASSWORD });
  const adminQuery = promisify(admin.query).bind(admin);
  const mail = require('../config/sendEmail');
  const originalSend = mail.sendEmail;
  let server, pool;
  try {
    await adminQuery('CREATE DATABASE ?? CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci', [database]);
    Object.assign(process.env, {
      MYSQL_DATABASE: database, MYSQL_USER: 'root', MYSQL_PASSWORD: process.env.MYSQL_ROOT_PASSWORD,
      ENABLE_INPROCESS_CRON: 'false', ASAAS_API_KEY: '', JWT_SECRET: secret(), URL_SITE: 'https://painel.exemplo.test',
      APP_ENCRYPTION_KEY: crypto.randomBytes(32).toString('base64'), JOBS_TICK_TOKEN: secret(), ASAAS_WEBHOOK_TOKEN: secret(),
    });
    await require('../scripts/migrate')({ log: () => {} });
    const functions = require('../utils/functions');
    pool = require('../mysql').pool;
    const sql = functions.executeSql.bind(functions);
    server = require('../app').listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const call = async (method, url, { body, auth, company } = {}) => {
      const response = await fetch(base + url, {
        method, signal: AbortSignal.timeout(15000),
        headers: { 'Content-Type': 'application/json', ...(auth ? { Authorization: `Bearer ${auth}` } : {}), ...(company ? { 'Selected-company': String(company) } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const raw = await response.text();
      let data; try { data = JSON.parse(raw); } catch { data = raw; }
      return { status: response.status, data, raw };
    };
    const expect = async (status, ...args) => {
      const result = await call(...args);
      assert.equal(result.status, status, `${args[0]} ${args[1]}: ${result.raw}`);
      return result.data;
    };
    const user = async label => {
      const email = `${label}-${process.pid}@agendaspro.test`;
      const password = `senha-${secret()}`;
      await expect(200, 'POST', '/users/register', { body: { accept_terms: true, name: `Pessoa ${label}`, email, password } });
      const login = async () => (await expect(200, 'POST', '/users/login', { body: { email, password } })).returnObj;
      return { email, password, login, ...(await login()) };
    };

    const owner = await user('dona');
    const [business] = await sql('SELECT id FROM business_types LIMIT 1');
    const companyId = (await expect(200, 'POST', '/companies/create_company', { auth: owner.jwtToken, body: {
      name: 'Studio Teste', address: 'Rua de Testes', zip_code: '01310-100', city: 'São Paulo', state: 'SP', business_type: business.id, email: 'studio@exemplo.test',
      phone: '11999999999', document: '52998224725', address_number: '10', complement: '', birthDate: '1990-01-01', incomeValue: 5000 } })).returnObj.id;
    const as = (method, url, body, status = 200) => expect(status, method, url, { body, auth: owner.jwtToken, company: companyId });
    await as('POST', '/customers', { name: 'Cliente Um', cpf: '39053344705', birthday: null, tel: '11988887777', image: '', email: '' });
    const customer = (await as('GET', '/customers')).returnObj[0];
    const addService = async (name, value) => {
      const { insertId } = await sql('INSERT INTO services (name, duration, value, cost, company_id, requires_location, accepts_quantity) VALUES (?, 30, ?, 10, ?, 0, 0)', [name, value, companyId]);
      return insertId;
    };
    const corte = await addService('Corte', 40);
    const barba = await addService('Barba', 25.1);
    const row = async id => (await as('GET', '/companies/services')).returnObj.find(service => service.id === id);
    const booking = async (date, ids, status = 'agendado') => ({ customer_id: customer.id, customer_name: customer.name, date, duration: 30, observations: '', services: await Promise.all(ids.map(row)), status });
    const book = async (...args) => {
      await as('POST', '/appointments', await booking(...args));
      const [appointment] = await sql('SELECT id FROM appointments ORDER BY id DESC LIMIT 1');
      const [sale] = await sql('SELECT id FROM sales WHERE appointment_id = ?', [appointment.id]);
      return { id: appointment.id, saleId: sale.id };
    };
    const total = async saleId => (await as('GET', `/sales/${saleId}`)).returnObj.total;

    await t.test('mudar o preço do serviço não altera venda nem relatório antigos', async () => {
      const visit = await book('2027-03-10 10:00:00', [corte, barba]);
      assert.equal(await total(visit.saleId), 65.1, 'soma exata em centavos');
      await sql('UPDATE services SET value = 90, cost = 50 WHERE id = ?', [corte]);
      assert.equal(await total(visit.saleId), 65.1);
      assert.equal((await as('GET', '/sales')).returnObj.find(sale => sale.id === visit.saleId).total, 65.1, 'lista igual ao detalhe');
      const services = (await as('GET', `/appointments/${visit.id}`)).returnObj.services;
      assert.equal(services.find(service => service.id === corte).value, 40);
      // Remarcar mantém o combinado; serviço incluído depois entra pelo preço atual.
      await sql('UPDATE services SET value = 30 WHERE id = ?', [barba]);
      const hidratacao = await addService('Hidratação', 70);
      await as('PATCH', `/appointments/${visit.id}`, await booking('2027-03-11 10:00:00', [corte, barba, hidratacao]));
      assert.equal(await total(visit.saleId), 135.1);
      await as('POST', `/appointments/init/${visit.id}`);
      await as('POST', `/appointments/stop/${visit.id}`);
      const report = (await as('POST', '/reports/invoicing', { type: 'anual', date: '2027' })).returnObj;
      assert.deepEqual([report.datasets[0].data[2], report.datasets[1].data[2]], [135.1, 30], 'receita e custo do dia da reserva');
    });

    await t.test('migração 023: preenche linhas antigas uma vez e pode rodar de novo', async () => {
      const visit = await book('2027-04-01 10:00:00', [barba]);
      const [{ insertId: legacy }] = [await sql('INSERT INTO appointments (company_id, customer_id, customer_name, date, duration) VALUES (?, ?, ?, ?, 30)', [companyId, customer.id, customer.name, '2027-04-02 10:00:00'])];
      await sql('INSERT INTO appointment_services (service_id, appointment_id, quantity) VALUES (?, ?, 1)', [corte, legacy]);
      await sql('UPDATE services SET value = 33 WHERE id = ?', [barba]);
      const statements = fs.readFileSync(path.join(__dirname, '../sql/migrations/023_appointment_service_price.sql'), 'utf8').replace(/^--.*$/gm, '').split(';').map(s => s.trim()).filter(Boolean);
      for (let round = 0; round < 2; round++) for (const statement of statements) await sql(statement);
      const prices = await sql('SELECT appointment_id, unit_price FROM appointment_services WHERE appointment_id IN (?) ORDER BY appointment_id', [[visit.id, legacy]]);
      assert.deepEqual(prices.map(item => item.unit_price), [30, 90], 'só a linha vazia recebe o preço atual');
    });

    await t.test('venda de agendamento cancelado não reabre nem recebe pagamento', async () => {
      const visit = await book('2027-05-01 10:00:00', [corte]);
      await as('POST', `/appointments/cancel/${visit.id}`);
      const sale = { company_id: companyId, customer_id: customer.id, appointment_id: visit.id, products: [], status: 'em_aberto' };
      await as('PATCH', `/sales/${visit.saleId}`, sale, 400);
      await as('PATCH', `/sales/${visit.saleId}?finish=true`, sale, 400);
      await sql("UPDATE sales SET status = 'em_aberto' WHERE id = ?", [visit.saleId]); // estado incoerente herdado
      await as('POST', '/sales/insert_payment', { sale_id: visit.saleId, customer_id: customer.id, amount: 90, payment_type: 'dinheiro' }, 400);
      assert.equal((await sql('SELECT COUNT(*) AS n FROM payments WHERE sale_id = ?', [visit.saleId]))[0].n, 0);
      await as('PATCH', `/sales/${visit.saleId}`, { ...sale, status: 'cancelada' });
    });

    await t.test('cancelar o Pix cancela a comissão da cobrança', async () => {
      const asaas = require('../services/asaasService');
      const original = { getOrCreateCustomer: asaas.getOrCreateCustomer, createPixCharge: asaas.createPixCharge, cancelCharge: asaas.cancelCharge };
      const canceled = [];
      try {
        asaas.cancelCharge = async id => { canceled.push(id); };
        asaas.getOrCreateCustomer = async () => 'cus_teste';
        asaas.createPixCharge = async () => ({ paymentId: 'pay_cancelado', payload: 'pix', encodedImage: 'img', expirationDate: '2027-06-03 23:59:59' });
        await sql("UPDATE companies SET asaas_api_key = 'fake-key', asaas_status = 'APPROVED' WHERE id = ?", [companyId]);
        const visit = await book('2027-06-01 10:00:00', [corte]);
        await as('POST', '/sales/insert_payment', { sale_id: visit.saleId, customer_id: customer.id, amount: 90, payment_type: 'pix_asaas' });
        await as('POST', '/sales/cancel_pix', { sale_id: visit.saleId });
        assert.deepEqual(canceled, ['pay_cancelado']);
        assert.equal((await sql("SELECT status FROM sale_commissions WHERE provider_payment_id = 'pay_cancelado'"))[0].status, 'canceled');
      } finally { Object.assign(asaas, original); }
    });

    await t.test('datas inválidas são 400, não erro interno', async () => {
      for (const date of ['2027-02-31 10:00:00', 'amanhã às 10h', '2027-13-01']) await as('POST', '/appointments', { ...await booking('2027-07-01 10:00:00', [corte]), date }, 400);
      await as('POST', '/reports/appointments', { type: 'semanal', date: 'abc' }, 400);
      await as('POST', '/reports/appointments', { type: 'mensal', date: '2027' }, 400);
    });

    await t.test('cliente: último e próximo atendimento seguem a data, não a ordem de cadastro', async () => {
      await as('POST', '/customers', { name: 'Cliente Dois', cpf: '', birthday: null, tel: '11977776666', image: '', email: '' });
      const other = (await as('GET', '/customers')).returnObj.find(item => item.name === 'Cliente Dois');
      const add = (offset, checkin) => sql(`INSERT INTO appointments (company_id, customer_id, customer_name, date, duration, checkin) VALUES (?, ?, 'x', DATE_FORMAT(NOW() + INTERVAL ? DAY, '%Y-%m-%d 10:00:00'), 30, IF(?, NOW(), NULL))`, [companyId, other.id, offset, checkin]);
      for (const [offset, checkin] of [[3, 0], [9, 0], [-2, 1], [-20, 1]]) await add(offset, checkin);
      const seen = (await as('GET', '/customers')).returnObj.find(item => item.id === other.id);
      const [days] = await sql(`SELECT DATE_FORMAT(NOW() + INTERVAL 3 DAY, '%Y-%m-%d 10:00:00') AS next, DATE_FORMAT(NOW() - INTERVAL 2 DAY, '%Y-%m-%d 10:00:00') AS last`);
      assert.deepEqual([seen.next_appointment, seen.last_appointment], [days.next, days.last]);
    });

    await t.test('lead: consentimento registrado só quando foi dado', async () => {
      const leads = require('../services/leadsService');
      const lead = { name: 'Lead', whatsapp: '11988887777', segment: 'salao', source: 'site' };
      await assert.rejects(leads.createLead({ ...lead, consent: false }), { code: 'consent_required' });
      await leads.createLead({ ...lead, consent: true });
      await leads.createLead(lead);
      assert.deepEqual((await sql('SELECT consent_at IS NOT NULL AS given FROM leads ORDER BY id')).map(item => item.given), [1, 0]);
    });

    await t.test('serviço com agendamentos não é excluído (409 com explicação)', async () => {
      const { message } = await as('DELETE', `/companies/services/${corte}`, undefined, 409);
      assert.match(message, /agendamentos/);
      const livre = await addService('Sem uso', 10);
      await as('DELETE', `/companies/services/${livre}`);
      await as('DELETE', `/companies/services/${livre}`, undefined, 404);
    });

    await t.test('sair encerra o access token e o check_jwt na hora; outra sessão continua', async () => {
      const [first, second] = [await owner.login(), await owner.login()];
      const me = (token, status) => expect(status, 'GET', '/users', { auth: token, company: companyId });
      await me(first.jwtToken, 200);
      const renewed = (await expect(200, 'POST', '/users/check_jwt', { body: { token: `Bearer ${first.jwtToken}` } })).returnObj.newToken;
      const rotated = (await expect(200, 'POST', '/users/refresh', { body: { refresh_token: first.refreshToken } })).returnObj;
      await me(first.jwtToken, 200); // rotação não derruba requisições em andamento
      await expect(200, 'POST', '/users/logout', { auth: rotated.jwtToken, body: { refresh_token: rotated.refreshToken } });
      for (const token of [first.jwtToken, renewed, rotated.jwtToken]) await me(token, 401);
      await expect(401, 'POST', '/users/check_jwt', { body: { token: `Bearer ${renewed}` } });
      await me(second.jwtToken, 200);
    });

    await t.test('reset de senha: 200 mesmo se o e-mail falhar; link funciona uma vez e derruba sessões', async () => {
      const person = await user('reset');
      const sent = [];
      mail.sendEmail = async () => { throw new Error('smtp fora'); };
      await expect(200, 'POST', '/users/request-reset-password', { body: { email: person.email } });
      await expect(200, 'POST', '/users/request-reset-password', { body: { email: 'ninguem@agendaspro.test' } });
      mail.sendEmail = async message => { sent.push(message); };
      await expect(200, 'POST', '/users/request-reset-password', { body: { email: person.email } });
      assert.equal(sent[0].to, person.email);
      const token = /token=([\w-]+)/.exec(sent[0].text)[1];
      await expect(200, 'POST', '/users/reset-password', { body: { token, password: `nova-${secret()}` } });
      await expect(400, 'POST', '/users/reset-password', { body: { token, password: `nova-${secret()}` } });
      await expect(401, 'GET', '/users', { auth: person.jwtToken });
    });

    await t.test('convite: se o e-mail falha dá para tentar de novo; nome com HTML vira texto', async () => {
      const [role] = await sql('SELECT id FROM config_company_roles WHERE company_id = ? AND permission = 1', [companyId]);
      const invite = { name: '<b>Ana</b> $&', email: `ana-${process.pid}@agendaspro.test`, role: role.id };
      mail.sendEmail = async () => { throw new Error('smtp fora'); };
      assert.match((await as('POST', '/companies/invite_user', invite, 502)).message, /Tente novamente/);
      assert.equal((await sql('SELECT COUNT(*) AS n FROM company_invitations WHERE company_id = ?', [companyId]))[0].n, 0);
      let message;
      mail.sendEmail = async input => { message = input; };
      await as('POST', '/companies/invite_user', invite);
      assert.ok(message.html.includes('&lt;b&gt;Ana&lt;/b&gt; $&amp;') && !message.html.includes('<b>Ana'));
    });

    await t.test('a empresa nunca fica sem administrador', async () => {
      const [gerente] = await sql('SELECT id, name FROM config_company_roles WHERE company_id = ? AND permission = 1', [companyId]);
      await as('POST', '/companies/roles', { name: 'Recepção', permission: 0 });
      const recepcao = (await as('GET', '/companies/roles')).returnObj.find(role => role.name === 'Recepção');
      await as('POST', '/companies/change_user_role', { id: owner.id, name: 'Pessoa dona', email: owner.email, role: recepcao.id }, 409);
      await as('POST', `/companies/roles/${gerente.id}`, { id: gerente.id, name: gerente.name, permission: 0 }, 409);
      await as('GET', '/companies/return_users'); // continua administradora
    });
  } finally {
    mail.sendEmail = originalSend;
    if (server) await new Promise(resolve => server.close(resolve));
    if (pool) await promisify(pool.end).call(pool);
    await adminQuery('DROP DATABASE IF EXISTS ??', [database]).catch(() => {});
    admin.destroy();
  }
});
