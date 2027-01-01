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
  // ---- Reglas del código de seguridad ----
  const wa = require('../src/whatsapp'), d = db.get();
  const cod = async (nombre, monto, c) => bot.pagoYapeRecibido({ nombre, monto, codigo: c });
  const nuevo = async (numero, tel) => { d.pagosSinPedido.length = 0; await bot.nuevoPedido({ numero, telefono: tel, nombre: 'Cliente Prueba', total: 120, tipoEnvio: 'aliclik', distrito: 'Ate' }); return db.pedido(numero); };
  const di = (tel, texto) => bot.mensajeCliente(tel, { texto });
  const dueno = () => wa.enviados.filter((m) => m.to === '51900000000').at(-1)?.text?.body || '';
  let p = await nuevo('7001', '51911100001');
  await di('51911100001', 'ya pagué 120 soles'); assert.ok(!p.codigosPago?.length, 'un monto no es un código');
  await cod('X', 20, '120'); assert.strictEqual(p.estado, 'pendiente_adelanto');
  await di('51911100001', '0 4 7'); await cod('X', 20, '047'); assert.strictEqual(p.estado, 'por_subir_aliclik');
  assert.ok(!d.pagosSinPedido.some((x) => x.codigo === '047'), 'el Yape usado sale de la lista');
  // dos clientes mandan el mismo código
  p = await nuevo('7002', '51911100002'); const q = await nuevo('7003', '51911100003');
  await di('51911100002', 'código 555'); await di('51911100003', 'código 555'); await cod('X', 20, '555');
  assert.deepStrictEqual([p.estado, q.estado], ['pendiente_adelanto', 'pendiente_adelanto']);
  assert.ok(wa.enviados.some((m) => /también lo mandó/.test(m.text?.body || '')));
  p.estado = q.estado = 'cancelado';
  // no se adivina a la suerte
  p = await nuevo('7004', '51911100004'); d.pagosSinPedido.push({ nombre: 'Y', monto: 20, codigo: '999', recibido: new Date().toISOString() });
  for (const c of ['101', '102', '103', '104', '105', '999']) await di('51911100004', `código ${c}`);
  assert.strictEqual(p.estado, 'pendiente_adelanto'); assert.match(dueno(), /códigos distintos/); p.estado = 'cancelado';
  // un Yape viejo no sirve, y uno de mayor monto lo decide el dueño
  p = await nuevo('7005', '51911100005'); d.pagosSinPedido.push({ nombre: 'Y', monto: 20, codigo: '301', recibido: new Date(Date.now() - 80 * 3600e3).toISOString() });
  await di('51911100005', 'código 301'); assert.strictEqual(p.estado, 'pendiente_adelanto');
  await di('51911100005', 'código 302'); await cod('X', 120, '302'); assert.strictEqual(p.estado, 'pendiente_adelanto'); assert.ok(wa.enviados.some((m) => /pero debía/.test(m.text?.body || ''))); p.estado = 'cancelado';
  // confirmado a mano antes que llegue el Yape: ese Yape no queda libre
  p = await nuevo('7006', '51911100006'); await di('51911100006', 'código 401'); await bot.confirmarAMano(p, 'manual');
  assert.strictEqual((await cod('X', 20, '401')).resultado, 'confirmado'); assert.strictEqual(d.pagosSinPedido.length, 0); assert.strictEqual(p.pagos.length, 1);
  const { interpretarComprobante: ic } = require('../src/leerComprobante');
  assert.deepStrictEqual([ic('{"codigo":"0 4 7","legible":true}').codigo, ic('{"codigo":"123","legible":false}').codigo, ic('{"codigo":"12345678","legible":true}').codigo, ic('nada')], ['047', null, null, null]);
  console.log('✔ Solo el código de seguridad confirma un pago, y cada Yape paga una sola vez');
  console.log('✔ Un Yape avisado dos veces se cuenta una sola vez');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
