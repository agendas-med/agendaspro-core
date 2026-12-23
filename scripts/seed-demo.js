// Dados de demonstração para desenvolvimento local (nunca em produção). Idempotente: se a conta
// demo já existe, só regrava .local-access.md. Não chama nenhum serviço externo.
require('../config/env');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const functions = require('../utils/functions');
const users = require('../services/usersService');
const companies = require('../services/companiesService');
const { wallClock } = require('../utils/time');
const { pool } = require('../mysql');

const ADMIN_EMAIL = 'demo@agendaspro.test';
const STAFF_EMAIL = 'equipe@agendaspro.test';
const sql = functions.executeSql.bind(functions);

// Sequência determinística: a mesma demonstração em qualquer máquina.
let seedState = 42;
const random = () => {
  seedState = (seedState * 1103515245 + 12345) % 2147483648;
  return seedState / 2147483648;
};
const pick = list => list[Math.floor(random() * list.length)];

const SERVICES = [
  ['Corte feminino', 60, 120, 25], ['Corte masculino', 30, 60, 10], ['Coloração completa', 120, 280, 90],
  ['Hidratação profunda', 45, 95, 22], ['Manicure e pedicure', 60, 75, 15], ['Design de sobrancelhas', 30, 45, 5],
];
const PROFESSIONALS = [
  ['Marina Alves', '#2563eb', [0, 1, 2, 3]], ['Rafael Souza', '#0d9488', [0, 1]], ['Beatriz Lima', '#c026d3', [3, 4, 5]],
];
const PRODUCTS = [['Shampoo reparador 300 ml', 59.9, 28, 24], ['Máscara capilar 250 g', 89.9, 41, 12], ['Óleo finalizador 60 ml', 72, 33, 3], ['Esmalte hipoalergênico', 18.5, 7, 0]];
const CUSTOMERS = ['Ana Beatriz Rocha', 'Bruno Carvalho', 'Camila Ferreira', 'Daniel Moreira', 'Eduarda Nunes', 'Felipe Castro', 'Gabriela Martins', 'Henrique Dias',
  'Isabela Ramos', 'João Pedro Teixeira', 'Karina Lopes', 'Lucas Almeida', 'Mariana Pinto', 'Nicolas Barros', 'Olívia Cardoso', 'Paulo Henrique Reis'];

function addDays(day, amount) {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + amount)).toISOString().slice(0, 10);
}
const weekday = day => new Date(`${day}T12:00:00Z`).getUTCDay();
const clock = minutes => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

async function createCompany(userId) {
  const [business] = await sql('SELECT id FROM business_types LIMIT 1');
  const { insertId: companyId } = await sql(
    `INSERT INTO companies (name, address, address_number, city, state, zip_code, phone, email, business_type, asaas_status, slug, public_page_enabled,
      public_description, public_hours, theme_primary_color)
     VALUES ('Studio Aurora', 'Rua das Acácias', '120', 'Curitiba', 'PR', '80000-000', '41999990000', 'contato@studioaurora.test', ?, 'UNCONFIGURED',
      'studio-aurora', 1, 'Cabelo, unhas e sobrancelhas com hora marcada, no centro de Curitiba.', 'Segunda a sábado, das 9h às 19h', '#64b451')`, [business.id]);
  await users.enterCompany(userId, companyId);
  const adminRole = await companies.createRole(companyId, 'Gerente', 1, true);
  await users.insertRole(userId, adminRole);
  await companies.insertCompanyDefaultPreferences(companyId);
  // Dias 2 a 7 = segunda a sábado (1 = domingo).
  await companies.editCompanyConfigurations(companyId, {
    opening_hours: [2, 3, 4, 5, 6, 7].map((day) => ({ day, hours: [{ initial_date: '09:00', final_date: '19:00' }] })),
  });
  return companyId;
}

async function createCatalog(companyId) {
  const services = [];
  for (const [name, duration, value, cost] of SERVICES) {
    const { insertId } = await sql('INSERT INTO services (name, duration, value, cost, company_id, accepts_quantity, online_booking) VALUES (?, ?, ?, ?, ?, 0, 1)', [name, duration, value, cost, companyId]);
    services.push({ id: insertId, name, duration, value });
  }
  const [unit] = await sql("SELECT id FROM units_of_measurement WHERE abbreviation = 'un' LIMIT 1");
  const products = [];
  for (const [name, value, cost, stock] of PRODUCTS) {
    const { insertId } = await sql('INSERT INTO products (name, value, cost, company_id, unit_of_measure, current_stock, description) VALUES (?, ?, ?, ?, ?, ?, ?)', [name, value, cost, companyId, unit.id, stock, '']);
    products.push({ id: insertId, value, stock });
  }
  const professionals = [];
  for (const [name, color, offered] of PROFESSIONALS) {
    const { insertId } = await sql('INSERT INTO professionals (company_id, name, color, active) VALUES (?, ?, ?, 1)', [companyId, name, color]);
    const own = offered.map(index => services[index]);
    await sql('INSERT INTO professional_services (company_id, professional_id, service_id) VALUES ?', [own.map(s => [companyId, insertId, s.id])]);
    const rules = [];
    for (let day = 1; day <= 6; day++) rules.push([companyId, insertId, day, '09:00', '12:00'], [companyId, insertId, day, '13:00', '19:00']);
    await sql('INSERT INTO availability_rules (company_id, professional_id, weekday, start_time, end_time) VALUES ?', [rules]);
    professionals.push({ id: insertId, services: own });
  }
  const customers = [];
  for (const [index, name] of CUSTOMERS.entries()) {
    const { insertId } = await sql('INSERT INTO customers (company_id, name, birthday, tel, email) VALUES (?, ?, ?, ?, ?)',
      [companyId, name, `19${80 + (index % 19)}-0${1 + (index % 9)}-1${index % 9}`, `4199999${String(1000 + index)}`, `cliente${index + 1}@example.com`]);
    customers.push({ id: insertId, name });
  }
  return { services, products, professionals, customers };
}

// Sorteia tudo antes de gravar: o resultado não depende da ordem em que o banco responde.
function planHistory({ products, professionals, customers }) {
  const now = wallClock(new Date());
  const today = now.slice(0, 10);
  const inStock = products.filter(item => item.stock > 0);
  const visits = [];
  for (let offset = -45; offset <= 14; offset++) {
    const day = addDays(today, offset);
    if (weekday(day) === 0) continue;
    for (const professional of professionals) {
      let minute = 9 * 60 + 30 * Math.floor(random() * 3);
      while (minute < 18 * 60) {
        const service = pick(professional.services);
        const end = minute + service.duration;
        if (minute < 13 * 60 && end > 12 * 60) { minute = 13 * 60; continue; }
        if (end > 19 * 60) break;
        if (random() < (offset > 3 ? 0.3 : 0.55)) {
          const past = `${day} ${clock(end)}:00` < now;
          const canceled = random() < 0.08 ? 1 : 0;
          const paid = past && !canceled && random() < 0.92;
          visits.push({
            day, start: `${day} ${clock(minute)}:00`, end: `${day} ${clock(end)}:00`, attended: past && !canceled, canceled, paid,
            service, professional, customer: pick(customers), product: paid && random() < 0.18 ? pick(inStock) : null,
            paymentType: pick(['pix', 'pix', 'cartao_credito', 'cartao_debito', 'dinheiro']),
          });
        }
        minute = end + 30 * Math.floor(random() * 3);
      }
    }
  }
  return visits;
}

async function createVisit(companyId, { day, start, end, attended, canceled, paid, service, professional, customer, product, paymentType }) {
  const { insertId: appointmentId } = await sql(
    `INSERT INTO appointments (company_id, customer_id, customer_name, date, duration, observations, checkin, checkout, canceled, payment_status, professional_id)
     VALUES (?, ?, ?, ?, ?, '', ?, ?, ?, 'isento', ?)`,
    [companyId, customer.id, customer.name, start, service.duration, attended ? start : null, attended ? end : null, canceled, professional.id]);
  await sql('INSERT INTO appointment_services (service_id, appointment_id, quantity, unit_price, unit_cost) SELECT id, ?, 1, value, cost FROM services WHERE id = ?', [appointmentId, service.id]);
  const { insertId: saleId } = await sql('INSERT INTO sales (company_id, customer_id, appointment_id, create_date, status) VALUES (?, ?, ?, ?, ?)',
    [companyId, customer.id, appointmentId, day, canceled ? 'cancelada' : paid ? 'realizada' : 'em_aberto']);
  if (product) {
    await sql('INSERT INTO sales_products (sale_id, product_id, quantity, unit_price) VALUES (?, ?, 1, ?)', [saleId, product.id, product.value]);
    await sql("INSERT INTO stock_movements (product_id, quantity, type, movement_date) VALUES (?, 1, 'remove', ?)", [product.id, end]);
  }
  if (paid) await sql('INSERT INTO payments (company_id, sale_id, amount, customer_id, payment_type, create_date) VALUES (?, ?, ?, ?, ?, ?)',
    [companyId, saleId, service.value + (product ? product.value : 0), customer.id, paymentType, end]);
}

async function createHistory(companyId, catalog) {
  const visits = planHistory(catalog);
  const batch = 8; // abaixo do limite de conexões do pool
  for (let i = 0; i < visits.length; i += batch) await Promise.all(visits.slice(i, i + batch).map(visit => createVisit(companyId, visit)));
}

async function seed() {
  if (!['localhost', '127.0.0.1'].includes(process.env.MYSQL_HOST) || process.env.NODE_ENV === 'production') throw new Error('Dados de demonstração disponíveis apenas no ambiente local.');
  let password = process.env.DEMO_PASSWORD;
  if (!password) {
    password = crypto.randomBytes(18).toString('base64url');
    fs.appendFileSync(path.join(__dirname, '..', process.env.ENV_FILE || '.env'), `\nDEMO_PASSWORD=${password}\n`);
  }
  const existing = await sql('SELECT id FROM users WHERE email = ?', [ADMIN_EMAIL]);
  if (!existing.length) {
    const admin = await users.register('Demonstração Local', ADMIN_EMAIL, password);
    const companyId = await createCompany(admin.id);
    // Segundo usuário sem papel de gerente: serve para testar permissões no painel.
    const staff = await users.register('Equipe Studio', STAFF_EMAIL, password);
    await users.enterCompany(staff.id, companyId);
    await users.insertRole(staff.id, await companies.createRole(companyId, 'Atendente', 0, false));
    await createHistory(companyId, await createCatalog(companyId));
  }
  fs.writeFileSync(path.join(__dirname, '../.local-access.md'), [
    '# Acesso local', '', 'Painel: http://localhost:8080/entrar', '',
    `Gerente: ${ADMIN_EMAIL}`, '', `Atendente (sem permissão de gerente): ${STAFF_EMAIL}`, '', `Senha (as duas contas): ${password}`, '',
    'Página pública de agendamento: http://localhost:5174/b/studio-aurora', '', 'E-mails do sistema ficam em logs/emails (nada é enviado).', '',
    'Contas de demonstração criadas apenas neste banco local.', ''].join('\n'));
  console.log('Demonstração pronta. Consulte .local-access.md para acessar.');
}
seed().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(() => pool.end());
