const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');

// Processo próprio: app.js lê CORS e o limite no carregamento.
function run(script) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['-e', script], {
      cwd: path.join(__dirname, '../..'),
      env: {
        ...process.env, NODE_ENV: 'test', GLOBAL_RATE_LIMIT_PER_MIN: '2', JWT_KEY: 'x'.repeat(48),
        CORS_ORIGINS: 'https://painel.test', PUBLIC_CORS_ORIGINS: 'https://site.test',
      },
    });
    let out = ''; let err = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('close', () => {
      const line = out.split('\n').find((l) => l.startsWith('RESULT '));
      if (line) resolve(JSON.parse(line.slice(7))); else reject(new Error(err || out));
    });
  });
}

test('429 do limite global chega com CORS e a consulta prévia não gasta a cota', async () => {
  const result = await run(`
    const app = require('./app');
    const server = app.listen(0, async () => {
      const base = 'http://127.0.0.1:' + server.address().port;
      const ask = async (path, origin, method = 'GET') => {
        const r = await fetch(base + path, { method, headers: { origin, 'access-control-request-method': 'GET' } });
        return [r.status, r.headers.get('access-control-allow-origin'), r.headers.get('retry-after') !== null];
      };
      const out = {};
      out.preflights = [];
      for (let i = 0; i < 5; i++) out.preflights.push((await ask('/nada', 'https://painel.test', 'OPTIONS'))[0]);
      out.first = await ask('/nada', 'https://painel.test');
      await ask('/nada', 'https://painel.test');
      out.panel = await ask('/nada', 'https://painel.test');
      out.site = await ask('/public/nada', 'https://site.test');
      out.panelOnPublic = await ask('/public/nada', 'https://painel.test');
      out.stranger = await ask('/nada', 'https://outro.test');
      console.log('RESULT ' + JSON.stringify(out));
      process.exit(0);
    });
  `);
  assert.deepEqual(result.preflights, [204, 204, 204, 204, 204]);
  assert.equal(result.first[0], 404);
  assert.deepEqual(result.panel, [429, 'https://painel.test', true]);
  assert.deepEqual(result.site, [429, 'https://site.test', true]);
  assert.equal(result.panelOnPublic[1], null);
  assert.equal(result.stranger[1], null);
});
