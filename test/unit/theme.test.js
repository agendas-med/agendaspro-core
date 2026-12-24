process.env.NODE_ENV = 'test';
process.env.JWT_KEY ||= 'unit-test-only-jwt-key-with-32-chars!!';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const jwt = require('jsonwebtoken');
const functions = require('../../utils/functions');
const schemas = require('../../schemas/users');
const usersRouter = require('../../routes/users');
const { getJwtSecret } = require('../../config/jwt');

// Preferência de tema (PUT /users/theme): sem banco. Stub próprio, porque o SELECT do middleware login
// também menciona refresh_tokens e o stub de terms.test.js o confundiria.
function stubDb() {
  const calls = [];
  const original = functions.executeSql;
  functions.executeSql = async (sql, params) => {
    calls.push({ sql, params });
    if (/FROM users u WHERE u.id/.test(sql)) return [{ changed: null, active: 1 }];
    return { affectedRows: 1 };
  };
  return { calls, restore: () => { functions.executeSql = original; } };
}

function listen() {
  const app = express();
  app.use(express.json());
  app.use('/users', usersRouter);
  return new Promise(resolve => {
    const server = app.listen(0, '127.0.0.1', () => resolve(server));
  });
}

function put(server, path, body, token) {
  return fetch(`http://127.0.0.1:${server.address().port}${path}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

test('schema theme: aceita light, dark e system; rejeita outros valores, ausência de corpo e campos extras', () => {
  for (const theme of ['light', 'dark', 'system']) {
    assert.equal(schemas.theme.validate({ theme }).error, undefined, theme);
  }
  for (const body of [{ theme: 'blue' }, { theme: 'DARK' }, { theme: null }, { theme: 1 }, {}, { theme: 'dark', id: 2 }, undefined]) {
    assert.ok(schemas.theme.validate(body).error, `aceitou ${JSON.stringify(body)}`);
  }
});

test('PUT /users/theme: sem token 401; corpo inválido 400 sem gravar; válido grava só o id do token', async () => {
  const db = stubDb();
  const server = await listen();
  const token = jwt.sign({ id: 7 }, getJwtSecret(), { algorithm: 'HS256' });
  try {
    assert.equal((await put(server, '/users/theme', { theme: 'dark' })).status, 401);

    for (const body of [{ theme: 'blue' }, {}, { theme: 'dark', id: 99 }, undefined]) {
      const response = await put(server, '/users/theme', body, token);
      assert.equal(response.status, 400, `corpo ${JSON.stringify(body)}`);
    }
    assert.equal(db.calls.filter(c => /UPDATE users SET theme/.test(c.sql)).length, 0);

    const accepted = await put(server, '/users/theme', { theme: 'dark' }, token);
    assert.equal(accepted.status, 200);
    assert.equal((await accepted.json()).returnObj.theme, 'dark');
    const update = db.calls.find(c => /UPDATE users SET theme/.test(c.sql));
    assert.deepEqual(update.params, ['dark', 7]);
  } finally {
    server.closeAllConnections();
    server.close();
    db.restore();
  }
});
