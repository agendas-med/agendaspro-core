// Ambiente de demonstração local e isolado: banco próprio (Docker), segredos gerados na hora e
// integrações externas desligadas (nada de cobrança, WhatsApp ou e-mail reais). Nunca lê o .env.
//   npm run demo:setup   prepara .env.demo, banco, migrations e dados de exemplo
//   npm run demo         prepara (se preciso) e sobe a API em http://localhost:3001
//   --serve-only         só sobe a API (ambiente já preparado)
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const root = path.join(__dirname, '..');
const envFile = path.join(root, '.env.demo');
const secret = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');

function writeEnv() {
  const values = {
    NODE_ENV: 'development',
    PORT: 3001,
    PUBLIC_API_URL: 'http://localhost:3001',
    URL_SITE: 'http://localhost:8080',
    CORS_ORIGINS: 'http://localhost:8080,http://127.0.0.1:8080',
    PUBLIC_CORS_ORIGINS: 'http://localhost:5174,http://127.0.0.1:5174',
    PUBLIC_SITE_URL: 'http://localhost:5174',
    MYSQL_HOST: '127.0.0.1',
    MYSQL_PORT: 3310,
    MYSQL_DATABASE: 'agendaspro_demo',
    MYSQL_USER: 'agendaspro',
    MYSQL_PASSWORD: secret(18),
    MYSQL_ROOT_PASSWORD: secret(18),
    JWT_SECRET: secret(48),
    APP_ENCRYPTION_KEY: crypto.randomBytes(32).toString('base64'),
    ADMIN_TOKEN: secret(),
    JOBS_TICK_TOKEN: secret(),
    PUBLIC_BOOKING_TOKEN_SECRET: secret(),
    ASSISTANT_TOKEN_SECRET: secret(),
    OAUTH_STATE_SECRET: secret(),
    DEMO_PASSWORD: secret(12),
    ENABLE_INPROCESS_CRON: 'true',
    ASSISTANT_ENABLED: 'true',
    PUBLIC_CHAT_ENABLED: 'true',
    TURNSTILE_ENABLED: 'false',
    TURNSTILE_DEV_BYPASS: 'true',
    EMAIL_PREVIEW_DIR: 'logs/emails',
    WHATSAPP_CLOUD_ENABLED: 'false',
    ASAAS_SUBSCRIPTIONS_ENABLED: 'false',
    // Opcional: com as duas chaves preenchidas, o botão "Entrar com o Google" aparece no painel da demo.
    GOOGLE_CLIENT_ID: '',
    GOOGLE_CLIENT_SECRET: '',
  };
  const body = Object.entries(values).map(([key, value]) => `${key}=${value}`).join('\n');
  fs.writeFileSync(envFile, `# Gerado por scripts/demo.js. Só para a demonstração local; apague para gerar outro.\n${body}\n`, { mode: 0o600 });
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: root, stdio: 'inherit', env: { ...process.env, ENV_FILE: '.env.demo' }, ...options });
  if (result.status !== 0) {
    console.error(`[demo] falhou: ${command} ${args.join(' ')}`);
    process.exit(result.status || 1);
  }
}

function serve() {
  process.chdir(root);
  process.env.ENV_FILE = '.env.demo';
  require('../server.js');
}

if (process.argv.includes('--serve-only')) {
  if (!fs.existsSync(envFile)) throw new Error('Rode antes: npm run demo:setup');
  serve();
} else {
  if (!fs.existsSync(envFile)) writeEnv();
  run('docker', ['compose', '-p', 'agendaspro-demo', '--env-file', '.env.demo', 'up', '-d', '--wait']);
  run(process.execPath, ['scripts/migrate.js']);
  run(process.execPath, ['scripts/seed-demo.js']);
  if (!process.argv.includes('--setup-only')) serve();
}
