process.env.NODE_ENV = 'test';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const templates = require('../../templates/emailTemplates');
const mailer = require('../../config/sendEmail');

const EVIL = `<img src=x onerror="alert(1)"> $& $1 'aspas'`;

test('e-mail: valores variáveis são escapados e $ não é interpretado', () => {
  const link = 'https://app.exemplo.test/empresa_entrar?token=abc&email=a%40b.test';
  for (const message of [
    templates.inviteUser({ name: EVIL, company: EVIL, link }),
    templates.resetPassword({ name: EVIL, email: EVIL, link, minutes: 15 }),
    templates.bookingConfirmation({ name: EVIL, company: EVIL, day: '01/02', time: '10:00', link }),
    templates.newLead({ name: EVIL, whatsapp: '11', segment: EVIL, source: 'site', message: `linha 1\n${EVIL}` }),
  ]) {
    assert.ok(!message.html.includes('<img'), 'sem HTML injetado');
    assert.ok(message.html.includes('&lt;img src=x'), 'conteúdo aparece como texto');
    assert.ok(message.html.includes('$&amp; $1'), 'sequências $ preservadas');
    assert.match(message.html, /^<!DOCTYPE html>/);
    assert.ok(message.text.length > 20, 'tem versão em texto');
    assert.ok(!/[\r\n]/.test(message.subject), 'assunto em uma linha');
  }
});

test('e-mail: link só http(s); quebra de linha não injeta cabeçalho no assunto', () => {
  const bad = templates.inviteUser({ name: 'Ana', company: 'Studio\r\nBcc: x@y.test', link: 'javascript:alert(1)' });
  assert.ok(!bad.html.includes('href="javascript'));
  assert.equal(bad.subject, 'Convite para entrar na Studio Bcc: x@y.test');
});

test('e-mail: EMAIL_PREVIEW_DIR grava arquivo; sem credenciais o envio é rejeitado', async () => {
  const saved = Object.fromEntries(['EMAIL_PREVIEW_DIR', 'USER_EMAIL', 'CLIENT_ID', 'CLIENT_SECRET', 'REFRESH_TOKEN'].map(k => [k, process.env[k]]));
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'agendaspro-mail-'));
  try {
    for (const key of Object.keys(saved)) delete process.env[key];
    const message = { to: 'ana@exemplo.test', subject: 'Oi', html: '<p>oi</p>', text: 'oi' };
    await assert.rejects(mailer.sendEmail(message), { code: 'EMAIL_NOT_CONFIGURED' });
    process.env.EMAIL_PREVIEW_DIR = dir;
    assert.equal(await mailer.sendEmail(message), true);
    const files = (await fs.readdir(dir)).map(name => path.extname(name)).sort();
    assert.deepEqual(files, ['.html', '.txt']);
  } finally {
    for (const [key, value] of Object.entries(saved)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
    await fs.rm(dir, { recursive: true, force: true });
  }
});
