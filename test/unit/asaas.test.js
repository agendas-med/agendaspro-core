process.env.NODE_ENV = 'test';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const axios = require('axios');

// O serviço cria a própria instância: o adaptador falso entra antes do require.
const requests = [];
let answer = () => ({});
const create = axios.create.bind(axios);
axios.create = config => create({ ...config, adapter: async request => {
  requests.push(`${request.method} ${new URL(request.url).pathname.replace(/^.*\/v3/, '')}`);
  const body = request.data ? JSON.parse(request.data) : null;
  const { status = 200, data = {} } = answer(request, body);
  const response = { status, data, headers: {}, config: request };
  if (status >= 400) throw Object.assign(new Error(`HTTP ${status}`), { isAxiosError: true, response });
  return response;
} });
const asaas = require('../../services/asaasService');
axios.create = create;
const charge = { customerAsaasId: 'cus_1', value: 50, description: 'Venda', externalReference: 'SALE_1' };
const quiet = async fn => { const { error } = console; console.error = () => {}; try { await fn(); } finally { console.error = error; } };

test('Pix: se o QR Code falha ou vem vazio, a cobrança criada é cancelada e o erro original sobe', () => quiet(async () => {
  for (const qr of [{ status: 500 }, { data: { encodedImage: '', payload: '' } }]) {
    requests.length = 0;
    answer = request => request.url.endsWith('/pixQrCode') ? qr : { data: { id: 'pay_1', status: 'PENDING' } };
    await assert.rejects(asaas.createPixCharge(charge, 'chave-ficticia'), /HTTP 500|QR Code não foi gerado/);
    assert.deepEqual(requests, ['post /payments', 'get /payments/pay_1/pixQrCode', 'get /payments/pay_1', 'delete /payments/pay_1']);
  }
}));

test('Pix: se a cobrança nem foi criada, não há o que cancelar', () => quiet(async () => {
  requests.length = 0;
  answer = () => ({ status: 400 });
  await assert.rejects(asaas.createPixCharge(charge, 'chave-ficticia'));
  assert.deepEqual(requests, ['post /payments']);
}));

test('Pix: vencimento usa o dia no fuso da plataforma, não em UTC', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2027-01-11T01:30:00Z') }); // 22h30 do dia 10 em São Paulo
  let dueDate;
  answer = (request, body) => { if (body?.dueDate) dueDate = body.dueDate; return { data: { id: 'pay_2', encodedImage: 'img', payload: 'pix' } }; };
  await asaas.createPixCharge(charge, 'chave-ficticia');
  assert.equal(dueDate, '2027-01-10');
});
