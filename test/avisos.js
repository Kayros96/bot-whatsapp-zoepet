// Un mismo Yape avisado dos veces se cuenta una sola vez
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
Object.assign(process.env, { DRY_RUN: 'true', DATA_FILE: path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'bot-')), 'db.json'), OWNER_PHONE: '51900000000', YAPE_WEBHOOK_SECRET: 'clave123', PANEL_CLAVE: 'x' });
const app = require('../src/index'), db = require('../src/db'), bot = require('../src/bot');
const srv = app.listen(0);
const yape = (body, clave = 'clave123') => fetch(`http://localhost:${srv.address().port}/yape`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-clave': clave }, body: JSON.stringify(body) });
const T = (n, cod) => `${n} te envió un pago por S/ 33.${cod ? ` El cód. de seguridad es: ${cod}` : ''}`;
(async () => {
  const r = async (b) => (await (await yape(b)).json()).resultado;
  const n = () => db.get().pagosSinPedido.length;
  assert.strictEqual((await yape({ texto: 'x' }, 'mala')).status, 401);
  assert.strictEqual((await yape({ texto: 'Prueba' })).headers.get('x-sin-duplicados'), '1');
  assert.strictEqual(await r({ id: 'a', texto: T('ANA RUIZ', '629') }), 'sin_pedido');
  assert.strictEqual(await r({ id: 'a', texto: T('ANA RUIZ', '629') }), 'duplicado'); // reintento de la app
  assert.strictEqual(await r({ texto: T('ANA RUIZ', '629') }), 'duplicado'); // MacroDroid a la vez
  assert.strictEqual(n(), 1);
  assert.strictEqual(await r({ id: 'b', texto: T('ANA RUIZ', '630') }), 'sin_pedido'); // otro pago igual, otro código
  assert.strictEqual(await r({ texto: T('LUIS PAZ') }), 'sin_pedido');
  assert.strictEqual(await r({ texto: T('LUIS PAZ') }), 'sin_pedido'); // sin id ni código no se descarta nada
  assert.strictEqual(n(), 4);
  const real = bot.pagoYapeRecibido; bot.pagoYapeRecibido = async () => { throw new Error('falla simulada'); };
  assert.strictEqual(await r({ id: 'c', texto: T('EVA SOL', '111') }), 'error');
  bot.pagoYapeRecibido = real;
  assert.strictEqual(await r({ id: 'c', texto: T('EVA SOL', '111') }), 'duplicado');
  console.log('✔ Un Yape avisado dos veces se cuenta una sola vez');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
