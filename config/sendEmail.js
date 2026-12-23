require('./env');
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const email = require('./email');

// Único ponto de envio de e-mail. Nunca registra destinatário, assunto ou conteúdo em log.
// Fora de produção, EMAIL_PREVIEW_DIR grava a mensagem em arquivo em vez de enviar.
async function savePreview({ to, subject, html, text }) {
  const dir = path.resolve(__dirname, '..', process.env.EMAIL_PREVIEW_DIR);
  await fs.mkdir(dir, { recursive: true });
  const name = `${new Date().toISOString().replace(/[:.]/g, '-')}-${crypto.randomBytes(3).toString('hex')}`;
  await fs.writeFile(path.join(dir, `${name}.txt`), `Para: ${to}\nAssunto: ${subject}\n\n${text || ''}\n`);
  if (html) await fs.writeFile(path.join(dir, `${name}.html`), html);
}

const mailer = {
  // Quem não recebe e-mail fica sabendo: rejeita quando o envio falha ou não está configurado.
  async sendEmail({ to, subject, html, text }) {
    if (!to) throw new Error('E-mail sem destinatário.');
    if (process.env.EMAIL_PREVIEW_DIR && process.env.NODE_ENV !== 'production') {
      await savePreview({ to, subject, html, text });
      return true;
    }
    if (!email.isConfigured()) throw Object.assign(new Error('Envio de e-mail não configurado.'), { code: 'EMAIL_NOT_CONFIGURED' });
    await email.getTransport().sendMail({
      from: { name: 'AgendasPRO', address: process.env.USER_EMAIL },
      to, subject, html, text,
    });
    return true;
  },
};

module.exports = mailer;
