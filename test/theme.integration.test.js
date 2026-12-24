process.env.NODE_ENV = 'test';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const mysql = require('mysql');
const { promisify } = require('node:util');

// Preferência de tema no MariaDB isolado: PUT /users/theme e GET /users (campo theme).
test('tema do painel: gravar, ler, validar e isolar por usuário', { skip: !process.env.MYSQL_ROOT_PASSWORD, timeout: 90000 }, async t => {
  const database = `agendaspro_theme_${process.pid}`;
  const admin = mysql.createConnection({ host: process.env.MYSQL_HOST, port: process.env.MYSQL_PORT, user: 'root', password: process.env.MYSQL_ROOT_PASSWORD, multipleStatements: true });
  const adminQuery = promisify(admin.query).bind(admin);
  let server, pool;
  try {
    await adminQuery('CREATE DATABASE ?? CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci', [database]);
    Object.assign(process.env, {
      MYSQL_DATABASE: database, MYSQL_USER: 'root', MYSQL_PASSWORD: process.env.MYSQL_ROOT_PASSWORD,
      ENABLE_REMINDERS: 'false', ENABLE_INPROCESS_CRON: 'false', ASAAS_API_KEY: '',
      JWT_KEY: 'integration-only-key-theme-32-chars!!', ASAAS_WEBHOOK_TOKEN: 'integration-webhook-token-32-characters',
    });
    const migrate = require('../scripts/migrate');
    await migrate();
    const functions = require('../utils/functions');
    pool = require('../mysql').pool;
    const sql = functions.executeSql.bind(functions);
    const app = require('../app');
    server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;

    async function call(method, route, token, body, expected) {
      const response = await fetch(base + route, {
        method,
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(15000),
      });
      const raw = await response.text();
      if (expected !== undefined) assert.equal(response.status, expected, `${method} ${route}: ${raw}`);
      let data;
      try { data = JSON.parse(raw); } catch { data = raw; }
      return { status: response.status, data };
    }

    const password = 'integration-password';
    await call('POST', '/users/register', undefined, { name: 'Tema Ana', email: 'tema-ana@agendaspro.test', password, accept_terms: true }, 200);
    await call('POST', '/users/register', undefined, { name: 'Tema Bruno', email: 'tema-bruno@agendaspro.test', password, accept_terms: true }, 200);
    const ana = (await call('POST', '/users/login', undefined, { email: 'tema-ana@agendaspro.test', password }, 200)).data.returnObj.jwtToken;
    const bruno = (await call('POST', '/users/login', undefined, { email: 'tema-bruno@agendaspro.test', password }, 200)).data.returnObj.jwtToken;

    await t.test('migração 025: roda duas vezes sem erro e cria a coluna nula', async () => {
      const statements = fs.readFileSync(path.join(__dirname, '../sql/migrations/025_users_theme.sql'), 'utf8').replace(/^--.*$/gm, '').split(';').map(s => s.trim()).filter(Boolean);
      for (let round = 0; round < 2; round++) for (const statement of statements) await sql(statement);
      const [column] = await sql("SELECT DATA_TYPE, CHARACTER_MAXIMUM_LENGTH, IS_NULLABLE, COLUMN_DEFAULT FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'users' AND COLUMN_NAME = 'theme'", [database]);
      assert.deepEqual([column.DATA_TYPE, Number(column.CHARACTER_MAXIMUM_LENGTH), column.IS_NULLABLE, column.COLUMN_DEFAULT], ['varchar', 10, 'YES', 'NULL']);
    });

    await t.test('GET /users devolve theme null antes de escolher', async () => {
      const me = await call('GET', '/users', ana, undefined, 200);
      assert.equal(me.data.returnObj.theme, null);
    });

    await t.test('PUT grava e GET devolve o mesmo valor; valor inválido, extra e sem corpo dão 400', async () => {
      const saved = await call('PUT', '/users/theme', ana, { theme: 'dark' }, 200);
      assert.deepEqual(saved.data.returnObj, { theme: 'dark' });
      assert.equal((await call('GET', '/users', ana, undefined, 200)).data.returnObj.theme, 'dark');
      await call('PUT', '/users/theme', ana, { theme: 'blue' }, 400);
      await call('PUT', '/users/theme', ana, { theme: 'dark', email: 'x@x.test' }, 400);
      await call('PUT', '/users/theme', ana, undefined, 400);
      assert.equal((await call('GET', '/users', ana, undefined, 200)).data.returnObj.theme, 'dark', 'valor inválido não altera o tema');
    });

    await t.test('sem token 401', async () => {
      await call('PUT', '/users/theme', undefined, { theme: 'light' }, 401);
    });

    await t.test('um usuário não altera o tema do outro e o id do corpo é recusado', async () => {
      const brunoId = (await call('GET', '/users', bruno, undefined, 200)).data.returnObj.id;
      await call('PUT', '/users/theme', bruno, { theme: 'light', id: 1 }, 400);
      await call('PUT', '/users/theme', bruno, { theme: 'system' }, 200);
      assert.equal((await call('GET', '/users', ana, undefined, 200)).data.returnObj.theme, 'dark');
      assert.equal((await call('GET', '/users', bruno, undefined, 200)).data.returnObj.theme, 'system');
      const [row] = await sql('SELECT theme FROM users WHERE id = ?', [brunoId]);
      assert.equal(row.theme, 'system');
    });
  } finally {
    if (server) await new Promise(resolve => server.close(resolve));
    if (pool) await new Promise(resolve => pool.end(resolve));
    await adminQuery('DROP DATABASE IF EXISTS ??', [database]).catch(() => {});
    admin.end();
  }
});
