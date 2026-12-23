require('./env');
const nodemailer = require('nodemailer');

// Gmail via OAuth2. O transporte só nasce no primeiro envio e só com as credenciais completas:
// sem elas, `isConfigured()` é falso e quem envia decide o que fazer (ver config/sendEmail.js).
const REQUIRED = ['USER_EMAIL', 'CLIENT_ID', 'CLIENT_SECRET', 'REFRESH_TOKEN'];
let transport = null;

const isConfigured = () => REQUIRED.every(name => String(process.env[name] || '').trim());

function getTransport() {
  if (!transport) {
    transport = nodemailer.createTransport({
      service: 'gmail',
      auth: {
        type: 'OAuth2',
        user: process.env.USER_EMAIL,
        clientId: process.env.CLIENT_ID,
        clientSecret: process.env.CLIENT_SECRET,
        refreshToken: process.env.REFRESH_TOKEN,
      },
      // O padrão da biblioteca passa de 2 minutos: um SMTP travado prenderia o convite e a fila.
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 20000,
    });
  }
  return transport;
}

module.exports = { getTransport, isConfigured };
