process.env.NODE_ENV = 'test';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const mysql = require('mysql');
const { promisify } = require('node:util');

// Regressões de permissão e perda de dados: exclusão de cliente com histórico, 403 para membro,
// imagem de cliente (URL/base64 e chave do S3 sem nome), assistente (financial_summary só admin),
// receita do Instagram só para admin, responsável da conversa do WhatsApp.
// Nada externo é chamado: o upload S3 é substituído em memória antes de carregar o app.
const secret = () => crypto.randomBytes(32).toString('base64url');

test('Permissões: exclusão, 403, imagem, assistente, Instagram e responsável WhatsApp', { skip: !process.env.MYSQL_ROOT_PASSWORD, timeout: 240000 }, async t => {
  const database = `agendaspro_perm_${process.pid}`;
  const admin = mysql.createConnection({ host: process.env.MYSQL_HOST, port: process.env.MYSQL_PORT, user: 'root', password: process.env.MYSQL_ROOT_PASSWORD });
  const adminQuery = promisify(admin.query).bind(admin);
  let server, pool;
  try {
    await adminQuery('CREATE DATABASE ?? CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci', [database]);
    Object.assign(process.env, {
      MYSQL_DATABASE: database, MYSQL_USER: 'root', MYSQL_PASSWORD: process.env.MYSQL_ROOT_PASSWORD,
      ENABLE_INPROCESS_CRON: 'false', ASAAS_API_KEY: '', JWT_SECRET: secret(),
      APP_ENCRYPTION_KEY: crypto.randomBytes(32).toString('base64'),
      ADMIN_TOKEN: secret(), JOBS_TICK_TOKEN: secret(), ASAAS_WEBHOOK_TOKEN: secret(),
      WHATSAPP_INBOUND_TOKEN: secret(), WHATSAPP_OUTBOUND_TOKEN: secret(),
      ASAAS_SUBSCRIPTIONS_ENABLED: 'false', WHATSAPP_CLOUD_ENABLED: 'false', PUBLIC_API_URL: '',
      ASSISTANT_ENABLED: 'true', ASSISTANT_TOKEN_SECRET: secret(),
    });
    delete process.env.JWT_KEY;
    delete process.env.APP_TIMEZONE;

    await require('../scripts/migrate')({ log: () => {} });
    const functions = require('../utils/functions');
    pool = require('../mysql').pool;
    const sql = functions.executeSql.bind(functions);

    // Upload S3 falso: registra a pasta recebida (chave do objeto) sem tocar em disco nem rede.
    const s3 = require('../config/s3');
    const uploads = [];
    s3.uploadImageToS3 = async (image, pathFolder) => {
      uploads.push({ image, pathFolder });
      return image && String(image).startsWith('data:') ? `https://cdn.example.test/${pathFolder}/${crypto.randomBytes(16).toString('hex')}.png` : image;
    };

    const app = require('../app');
    server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;

    async function call(method, path, { body, auth, company } = {}) {
      const response = await fetch(base + path, {
        method,
        headers: { 'Content-Type': 'application/json', ...(auth ? { Authorization: `Bearer ${auth}` } : {}), ...(company !== undefined ? { 'Selected-company': String(company) } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(15000),
      });
      const raw = await response.text();
      let data;
      try { data = JSON.parse(raw); } catch { data = raw; }
      return { status: response.status, data, raw };
    }
    const expect = async (expected, ...args) => {
      const result = await call(...args);
      assert.equal(result.status, expected, `${args[0]} ${args[1]}: ${result.raw.slice(0, 300)}`);
      return result.data;
    };
    const [business] = await sql('SELECT id FROM business_types LIMIT 1');

    async function user(label) {
      const email = `${label}-${process.pid}@agendaspro.test`;
      const password = `senha-${label}-${secret()}`;
      await expect(200, 'POST', '/users/register', { body: { accept_terms: true, name: `Pessoa ${label}`, email, password } });
      const login = (await expect(200, 'POST', '/users/login', { body: { email, password } })).returnObj;
      return { email, userId: login.id, token: login.jwtToken };
    }
    async function tenant(label, document) {
      const owner = await user(label);
      const companyId = (await expect(200, 'POST', '/companies/create_company', {
        auth: owner.token,
        body: { name: `Empresa ${label}`, address: 'Rua de Testes', zip_code: '01310-100', city: 'São Paulo', state: 'SP', business_type: business.id, email: `empresa-${label}@example.test`, phone: '11999999999', document, address_number: '10', complement: '', birthDate: '1990-01-01', incomeValue: 5000 },
      })).returnObj.id;
      const ctx = { ...owner, companyId };
      ctx.as = (method, path, body, expected = 200) => expect(expected, method, path, { body, auth: ctx.token, company: ctx.companyId });
      // Membro comum (sem papel de admin) da empresa.
      ctx.member = async memberLabel => {
        const m = await user(memberLabel);
        await sql('INSERT INTO company_members (company_id, user_id) VALUES (?, ?)', [companyId, m.userId]);
        m.as = (method, path, body, expected = 200) => expect(expected, method, path, { body, auth: m.token, company: companyId });
        return m;
      };
      return ctx;
    }
    // Plano Premium (feature instagram), como nos demais testes de integração.
    const premium = async companyId => {
      const [p] = await sql("SELECT id, price_cents FROM plans WHERE code = 'premium'");
      const sub = (await sql("INSERT INTO company_subscriptions (company_id, plan_id, price_cents, status) VALUES (?, ?, ?, 'active')", [companyId, p.id, p.price_cents])).insertId;
      await sql("INSERT INTO subscription_invoices (company_id, subscription_id, plan_id, provider_payment_id, amount_cents, status, due_date, period_start, period_end) VALUES (?, ?, ?, ?, ?, 'paid', CURDATE(), NOW() - INTERVAL 1 DAY, NOW() + INTERVAL 29 DAY)", [companyId, sub, p.id, `pay_perm_${companyId}`, p.price_cents]);
    };

    const A = await tenant('a', '52998224725');
    const other = await tenant('b', '11144477735');
    const memberA = await A.member('a-membro');
    await premium(A.companyId);

    const customerIdByName = async (companyId, name) => (await sql('SELECT id FROM customers WHERE company_id = ? AND name = ?', [companyId, name]))[0]?.id;

    await t.test('item 2: membro recebe 403 (não 401) em criar, editar e excluir cliente', async () => {
      await A.as('POST', '/customers', { name: 'Cliente Base', tel: '11911110000', image: '', email: '' }, 200);
      const id = await customerIdByName(A.companyId, 'Cliente Base');
      await memberA.as('POST', '/customers', { name: 'Membro Tenta', tel: '11911110001', image: '', email: '' }, 403);
      await memberA.as('PATCH', `/customers/${id}`, { name: 'Cliente Base', tel: '11911110000', image: '', email: '' }, 403);
      await memberA.as('DELETE', `/customers/${id}`, undefined, 403);
      assert.ok(await customerIdByName(A.companyId, 'Cliente Base'), 'cliente não pode ter sido removido pelo membro');
    });

    await t.test('item 1: exclusão com histórico financeiro vira 409; sem histórico apaga; inexistente 404', async () => {
      await A.as('POST', '/customers', { name: 'Cliente Historico', tel: '11922220000', image: '', email: '' }, 200);
      const withHistory = await customerIdByName(A.companyId, 'Cliente Historico');
      const [sale] = [await sql("INSERT INTO sales (company_id, customer_id, create_date, status) VALUES (?, ?, CURDATE(), 'realizada')", [A.companyId, withHistory])];
      await sql("INSERT INTO payments (company_id, sale_id, amount, customer_id, payment_type, create_date) VALUES (?, ?, 10, ?, 'dinheiro', NOW())", [A.companyId, sale.insertId, withHistory]);

      const blocked = await call('DELETE', `/customers/${withHistory}`, { auth: A.token, company: A.companyId });
      assert.equal(blocked.status, 409, blocked.raw);
      assert.equal(blocked.data.message, 'Este cliente tem vendas registradas e não pode ser excluído. Remova os dados pessoais dele (anonimização).');
      assert.ok(await customerIdByName(A.companyId, 'Cliente Historico'), 'cliente com histórico não pode ser apagado');
      const [{ total }] = await sql('SELECT COUNT(*) AS total FROM payments WHERE customer_id = ?', [withHistory]);
      assert.equal(Number(total), 1, 'pagamentos preservados');

      // Saída da LGPD: apaga os dados pessoais, some das listas e mantém a venda e o pagamento.
      await memberA.as('POST', `/privacy/customers/${withHistory}/anonymize`, {}, 403);
      await A.as('POST', `/privacy/customers/${withHistory}/anonymize`, {}, 200);
      const listed = JSON.stringify([(await A.as('GET', '/customers')), (await A.as('POST', '/customers/find', { search_string: '***' }))]);
      assert.doesNotMatch(listed, /Cliente Historico|11922220000|anonimizado/i);
      const [kept] = await sql('SELECT c.tel, (SELECT COUNT(*) FROM payments p WHERE p.customer_id = c.id) AS payments FROM customers c WHERE c.id = ?', [withHistory]);
      assert.equal(kept.tel, null);
      assert.equal(Number(kept.payments), 1);

      await A.as('POST', '/customers', { name: 'Cliente Sem Historico', tel: '11933330000', image: '', email: '' }, 200);
      const clean = await customerIdByName(A.companyId, 'Cliente Sem Historico');
      await A.as('DELETE', `/customers/${clean}`, undefined, 200);
      assert.equal(await customerIdByName(A.companyId, 'Cliente Sem Historico'), undefined);

      const missing = await call('DELETE', '/customers/999999', { auth: A.token, company: A.companyId });
      assert.equal(missing.status, 404, missing.raw);
      // "1abc" não pode virar o id 1 (parseInt/CAST): precisa ser 404 mesmo que exista um cliente de id 1.
      const notNumeric = await call('DELETE', '/customers/1abc', { auth: A.token, company: A.companyId });
      assert.equal(notNumeric.status, 404, notNumeric.raw);
    });

    await t.test('item 3: imagem só URL http(s) ou data URI PNG/JPEG/WebP; chave S3 sem o nome', async () => {
      for (const image of ['foto-solta', 'javascript:alert(1)', 'data:image/gif;base64,R0lGOD']) {
        await A.as('POST', '/customers', { name: 'Imagem Ruim', tel: '11944440000', image, email: '' }, 400);
      }
      await A.as('POST', '/customers', { name: 'Imagem Url', tel: '11944440001', image: 'https://cdn.example.test/a.png', email: '' }, 200);
      const before = uploads.length;
      await A.as('POST', '/customers', { name: 'Maria Nome Sensivel', tel: '11944440002', image: 'data:image/png;base64,iVBORw0KGgo=', email: '' }, 200);
      const upload = uploads[before];
      assert.equal(upload.pathFolder, `companies/${A.companyId}/clientes`);
      assert.ok(!upload.pathFolder.toLowerCase().includes('maria'), 'nome do cliente fora da chave');
      const [row] = await sql("SELECT image FROM customers WHERE name = 'Maria Nome Sensivel' AND company_id = ?", [A.companyId]);
      assert.match(row.image, new RegExp(`^https://cdn\\.example\\.test/companies/${A.companyId}/clientes/[a-f0-9]{32}\\.png$`));
    });

    await t.test('item 4: financial_summary é só admin (lista e execução)', async () => {
      const assistant = require('../services/assistant/assistantService');
      const tools = require('../services/assistant/tools');
      assert.equal(tools.get('financial_summary').admin, true);
      assert.ok(!tools.summary({ isAdmin: false }).includes('financial_summary'), 'modelo não recebe a ferramenta para membro');
      assert.ok(tools.summary({ isAdmin: true }).includes('financial_summary'));

      const memberStatus = await assistant.status({ companyId: A.companyId, userId: memberA.userId });
      assert.ok(!memberStatus.read_tools.includes('financial_summary'));
      const adminStatus = await assistant.status({ companyId: A.companyId, userId: A.userId });
      assert.ok(adminStatus.read_tools.includes('financial_summary'));

      const injection = { flagged: false, reasons: [] };
      await assert.rejects(
        () => assistant._answer({ companyId: A.companyId, userId: memberA.userId }, 'resumo financeiro do mês', [], null, injection),
        error => error.status === 403 && error.code === 'assistant_forbidden',
      );
      const adminReply = await assistant._answer({ companyId: A.companyId, userId: A.userId }, 'resumo financeiro do mês', [], null, injection);
      assert.equal(adminReply.tool, 'financial_summary');
    });

    await t.test('item 5: receita do Instagram só para admin (membro recebe contagens)', async () => {
      const adminConv = (await A.as('GET', '/integrations/instagram/conversion')).data;
      assert.ok('revenue_estimated_cents' in adminConv.totals, 'admin vê receita');
      const memberConv = (await memberA.as('GET', '/integrations/instagram/conversion')).data;
      assert.ok(!Object.keys(memberConv.totals).some(k => k.startsWith('revenue_')), 'membro sem campos de valor');
      assert.ok(memberConv.by_campaign.every(c => !('revenue_estimated_cents' in c)), 'membro sem valor por campanha');
      assert.ok('visits' in memberConv.totals && 'bookings' in memberConv.totals, 'contagens presentes');
    });

    await t.test('Google Agenda e assinatura: e-mail da conta, ids de calendário e link da fatura só para admin', async () => {
      const [sub] = await sql("SELECT id, plan_id, price_cents FROM company_subscriptions WHERE company_id = ? AND status <> 'canceled'", [A.companyId]);
      await sql(`INSERT INTO subscription_invoices (company_id, subscription_id, plan_id, provider_payment_id, amount_cents, status, due_date, period_start, period_end, invoice_url)
        VALUES (?, ?, ?, 'pay_perm_fatura', ?, 'pending', CURDATE(), NOW(), NOW() + INTERVAL 1 MONTH, 'https://sandbox.asaas.com/i/perm')`, [A.companyId, sub.id, sub.plan_id, sub.price_cents]);
      const account = (await sql("INSERT INTO google_calendar_accounts (company_id, account_email, refresh_token_enc, status, connected_by_user_id) VALUES (?, 'dona@example.com', 'x', 'active', ?)", [A.companyId, A.userId])).insertId;
      await sql("INSERT INTO google_calendar_links (company_id, account_id, role, calendar_id, calendar_summary) VALUES (?, ?, 'push', 'dona@example.com', 'dona@example.com')", [A.companyId, account]);

      const seen = async who => JSON.stringify([
        (await who.as('GET', '/integrations/google-calendar/status')).data,
        (await who.as('GET', '/integrations/google-calendar/links')).data,
        (await who.as('GET', '/billing/subscription')).data,
      ]);
      const forAdmin = await seen(A);
      assert.match(forAdmin, /dona@example\.com/);
      assert.match(forAdmin, /sandbox\.asaas\.com/);
      const forMember = await seen(memberA);
      assert.doesNotMatch(forMember, /dona@example\.com|sandbox\.asaas\.com/);
      assert.match(forMember, /"connected":true/);

      await sql('DELETE FROM google_calendar_links WHERE company_id = ?', [A.companyId]);
      await sql('DELETE FROM google_calendar_accounts WHERE company_id = ?', [A.companyId]);
      await sql("DELETE FROM subscription_invoices WHERE provider_payment_id = 'pay_perm_fatura'");
    });

    await t.test('item 6: responsável da conversa WhatsApp (release e envio do atendente)', async () => {
      const inbox = require('../services/whatsapp/inbox');
      const outbound = require('../services/whatsapp/outbound');
      const [account] = [await sql("INSERT INTO whatsapp_accounts (phone_number_id, status) VALUES ('pnid-perm-1', 'active')")];
      const [contact] = [await sql("INSERT INTO whatsapp_contacts (wa_id, profile_name) VALUES ('5511999990001', 'Cliente Wa')")];
      const assigned = (await sql("INSERT INTO whatsapp_conversations (account_id, contact_id, company_id, mode, state, assigned_user_id) VALUES (?, ?, ?, 'human', 'menu', ?)", [account.insertId, contact.insertId, A.companyId, A.userId])).insertId;
      // uq_wa_conv é (conta, contato): a conversa livre precisa de outro contato.
      const [contact2] = [await sql("INSERT INTO whatsapp_contacts (wa_id, profile_name) VALUES ('5511999990002', 'Outro Wa')")];
      const free = (await sql("INSERT INTO whatsapp_conversations (account_id, contact_id, company_id, mode, state) VALUES (?, ?, ?, 'human', 'menu')", [account.insertId, contact2.insertId, A.companyId])).insertId;

      await assert.rejects(() => inbox.release(A.companyId, assigned, memberA.userId), error => error.status === 409 && error.code === 'conversation_assigned');
      const viaHttp = await call('POST', `/whatsapp/conversations/${assigned}/release`, { auth: memberA.token, company: A.companyId });
      assert.equal(viaHttp.status, 409, viaHttp.raw);
      assert.equal(viaHttp.data.error.code, 'conversation_assigned');

      await inbox.release(A.companyId, free, memberA.userId); // sem responsável: comportamento anterior
      await inbox.release(A.companyId, assigned, A.userId); // responsável é o próprio usuário

      await sql('UPDATE whatsapp_conversations SET assigned_user_id = ? WHERE id = ?', [A.userId, assigned]);
      process.env.WHATSAPP_CLOUD_ENABLED = 'true';
      process.env.META_PHONE_NUMBER_ID = '100000000000001';
      try {
        await assert.rejects(
          () => outbound.agentSend({ companyId: A.companyId, conversationId: assigned, userId: memberA.userId, text: 'oi', template: null }),
          error => error.status === 409 && error.code === 'conversation_assigned',
        );
      } finally {
        process.env.WHATSAPP_CLOUD_ENABLED = 'false';
        delete process.env.META_PHONE_NUMBER_ID;
      }
    });
  } finally {
    if (server) await new Promise(resolve => server.close(resolve));
    if (pool) await new Promise(resolve => pool.end(resolve));
    await adminQuery('DROP DATABASE IF EXISTS ??', [database]).catch(() => {});
    admin.end();
  }
});
