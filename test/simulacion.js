// Simula todo el flujo sin WhatsApp ni Shopify reales
const fs = require('fs');
const path = require('path');
const os = require('os');
const assert = require('assert');
process.env.DRY_RUN = 'true';
process.env.DATA_FILE = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'bot-')), 'db.json');
process.env.OWNER_PHONE = '51900000000';
process.env.YAPE_NUMERO = '987654321';
process.env.YAPE_WEBHOOK_SECRET = 'clave123';
process.env.WA_TEMPLATE_AVISO = 'aviso_pedido';
process.env.PUBLIC_URL = 'https://bot.ejemplo.com';

const app = require('../src/index');
const { enviados } = require('../src/whatsapp');
const { leerNotificacionYape } = require('../src/yape');

const srv = app.listen(0);
const base = `http://localhost:${srv.address().port}`;
const post = (url, body, headers = {}) =>
  fetch(base + url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, body: await r.text() }));
const waMsg = (from, texto, type = 'text') => post('/whatsapp', { entry: [{ changes: [{ value: { messages: [{ from, type, text: { body: texto } }] } }] }] });
const espera = () => new Promise((r) => setTimeout(r, 50));
const ultimo = (to) => [...enviados].reverse().find((m) => m.to === to);
const ok = (msg) => console.log('✔', msg);

(async () => {
  // 1. Lector de notificaciones Yape
  assert.deepStrictEqual(leerNotificacionYape('Yape! JUAN PEREZ te envió un pago por S/ 50. El cód. de seguridad es: 123'), { nombre: 'JUAN PEREZ', monto: 50, codigo: '123' });
  assert.strictEqual(leerNotificacionYape('Confirmación de Pago Maria L. te envió un pago por S/ 1,250.50').monto, 1250.5);
  assert.strictEqual(leerNotificacionYape('Yapeaste S/ 20 a Pedro'), null);
  ok('Lee bien las notificaciones de Yape y no confunde pagos que tú haces');

  // 2. Pedido de Shopify
  await post('/shopify/pedido', { id: 1, order_number: 1001, total_price: '89.90', financial_status: 'pending', phone: '+51 912 345 678', shipping_address: { first_name: 'Ana', last_name: 'Torres' }, line_items: [{ quantity: 1, title: 'Crema facial' }] });
  await post('/shopify/pedido', { id: 2, order_number: 1002, total_price: '50.00', financial_status: 'pending', phone: '922222222', shipping_address: { first_name: 'Luis', last_name: 'Rojas' } });
  await post('/shopify/pedido', { id: 3, order_number: 1003, total_price: '50.00', financial_status: 'pending', phone: '933333333', shipping_address: { first_name: 'Carla', last_name: 'Diaz' } });
  await espera();
  ok('Guarda los pedidos de Shopify');

  // 3. Cliente escribe por WhatsApp → recibe instrucciones de pago
  await waMsg('51912345678', 'Hola, hice el pedido #1001');
  await espera();
  const msgs = enviados.filter((x) => x.to === '51912345678');
  assert.match(msgs[0].text.body, /89\.90[\s\S]*987654321/);
  assert.strictEqual(msgs[1].image.link, 'https://bot.ejemplo.com/qr.png');
  const qr = await fetch(base + '/qr.png');
  assert.strictEqual(qr.headers.get('content-type'), 'image/png');
  ok('El cliente recibe el monto, el número de Yape y la imagen del QR');

  // 4. Cliente manda captura → el bot NO confía en la captura
  await waMsg('51912345678', '', 'image');
  await espera();
  assert.match(ultimo('51912345678').text.body, /verificando/);
  ok('Una captura no confirma el pago: espera la notificación real');

  // 5. Llega la notificación real de Yape
  let r = await post('/yape', { texto: 'Yape! ANA TORRES te envió un pago por S/ 89.90' }, { 'x-clave': 'clave123' });
  assert.strictEqual(JSON.parse(r.body).resultado, 'confirmado');
  assert.match(ultimo('51912345678').text.body, /Recibimos tu Yape/);
  ok('Yape real → pedido #1001 confirmado y cliente avisado');

  // 6. Clave equivocada
  r = await post('/yape', { texto: 'Yape! X te envió un pago por S/ 10' }, { 'x-clave': 'mala' });
  assert.strictEqual(r.status, 401);
  ok('Nadie sin la clave puede inventar pagos');

  // 7. Dos pedidos con el mismo monto → decide por el nombre
  r = await post('/yape', { texto: 'Yape! Carla D. te envió un pago por S/ 50' }, { 'x-clave': 'clave123' });
  assert.deepStrictEqual(JSON.parse(r.body), { resultado: 'confirmado', pedido: '1003' });
  ok('Mismo monto en 2 pedidos → acierta por el nombre (#1003)');

  // 8. Yape que no coincide → avisa al dueño, y el dueño lo asigna
  r = await post('/yape', { texto: 'Yape! Pepe Lucho te envió un pago por S/ 49' }, { 'x-clave': 'clave123' });
  assert.strictEqual(JSON.parse(r.body).resultado, 'sin_pedido');
  assert.match(ultimo('51900000000').text.body, /no coincide/);
  await waMsg('51900000000', 'asignar 1 1002');
  await espera();
  assert.match(ultimo('51922222222').template ? 'template' : ultimo('51922222222').text.body, /template|Recibimos/);
  ok('Yape raro → te avisa a ti, y con "asignar" lo confirmas');

  // 9. Tracking de Shalom enviado por el dueño
  await waMsg('51900000000', 'shalom 1001 SH123456 4567');
  await espera();
  assert.match(ultimo('51912345678').text.body, /Shalom[\s\S]*SH123456[\s\S]*4567/);
  ok('Comando "shalom" → el cliente recibe código y clave');

  // 10. Tracking automático desde Shopify (Aliclik)
  await post('/shopify/envio', { order_id: 3, name: '#1003.1', tracking_company: 'Aliclik', tracking_number: 'ALK999', tracking_url: 'https://ejemplo.com/t/ALK999' });
  await espera();
  const m = ultimo('51933333333');
  assert.ok(m.template || /ALK999/.test(m.text.body));
  ok('Envío marcado en Shopify (Aliclik) → tracking al cliente (con plantilla porque no escribió en 24 h)');

  // 11. Notificación REAL de Yape (formato de tu captura) con monto repetido S/ 92
  assert.deepStrictEqual(leerNotificacionYape('Confirmación de Pago Yape! ELVIS VALENCIA te envió un pago por S/ 92'), { nombre: 'ELVIS VALENCIA', monto: 92, codigo: null });
  await post('/shopify/pedido', { id: 4, order_number: 1004, total_price: '92.00', financial_status: 'pending', phone: '944444444', shipping_address: { first_name: 'Rosa', last_name: 'Vega' } });
  await post('/shopify/pedido', { id: 5, order_number: 1005, total_price: '92.00', financial_status: 'pending', phone: '955555555', shipping_address: { first_name: 'Carla', last_name: 'Diaz' } });
  await waMsg('51944444444', 'hola, pedido 1004');
  await waMsg('51944444444', 'ya pagué');
  await espera();
  r = await post('/yape', { titulo: 'Confirmación de Pago', texto: 'Yape! ELVIS VALENCIA te envió un pago por S/ 92' }, { 'x-clave': 'clave123' });
  assert.strictEqual(JSON.parse(r.body).resultado, 'ambiguo');
  assert.match(ultimo('51944444444').text.body, /nombre del titular/);
  await waMsg('51944444444', 'Elvis Valencia');
  await espera();
  assert.match(ultimo('51944444444').text.body, /Recibimos tu Yape/);
  assert.strictEqual(require('../src/db').pedido('1004').estado, 'pagado');
  ok('Notificación real "ELVIS VALENCIA ... S/ 92" con 2 pedidos de S/ 92 → pide el titular y confirma el correcto');

  // 12. El nombre del Yape coincide con el cliente → confirma directo
  r = await post('/yape', { titulo: 'Confirmación de Pago', texto: 'Yape! CARLA DIAZ te envió un pago por S/ 92' }, { 'x-clave': 'clave123' });
  assert.deepStrictEqual(JSON.parse(r.body), { resultado: 'confirmado', pedido: '1005' });
  ok('Titular del Yape = nombre del pedido → confirma sin preguntar');

  // 12b. Nombre que no cuadra → no confirma y avisa al dueño
  await post('/shopify/pedido', { id: 6, order_number: 1006, total_price: '122.00', financial_status: 'pending', phone: '966666666', shipping_address: { first_name: 'Juan', last_name: 'Paz' } });
  await post('/shopify/pedido', { id: 7, order_number: 1007, total_price: '122.00', financial_status: 'pending', phone: '977777777', shipping_address: { first_name: 'Luz', last_name: 'Mar' } });
  await post('/yape', { texto: 'Yape! MARIO RUIZ te envió un pago por S/ 122' }, { 'x-clave': 'clave123' });
  await post('/yape', { texto: 'Yape! PEDRO SOTO te envió un pago por S/ 122' }, { 'x-clave': 'clave123' });
  await waMsg('51966666666', 'pedido 1006');
  await waMsg('51966666666', 'ya yapeé');
  await espera();
  assert.match(ultimo('51966666666').text.body, /nombre del titular/);
  await waMsg('51966666666', 'Ana Falsa');
  await espera();
  assert.match(ultimo('51966666666').text.body, /asesor/);
  assert.strictEqual(require('../src/db').pedido('1006').estado, 'pendiente_pago');
  await waMsg('51966666666', 'perdón, es Pedro Soto');
  await espera();
  assert.match(ultimo('51966666666').text.body, /Recibimos tu Yape/);
  ok('Nombre falso → no confirma y te avisa; nombre real → confirma');

  // 13. Otros avisos (Plin / banco)
  const o = leerNotificacionYape('Recibiste S/ 122.00 de Maria Lopez por Plin');
  assert.strictEqual(o.monto, 122); assert.strictEqual(o.nombre, 'Maria Lopez');
  assert.strictEqual(leerNotificacionYape('Transferiste S/ 50 a Pedro'), null);
  ok('Entiende avisos tipo "Recibiste S/ 122 de ..." (Plin o banco)');

  console.log('\nTodas las pruebas pasaron ✅');
  srv.close();
})().catch((e) => { console.error(e); srv.close(); process.exit(1); });
