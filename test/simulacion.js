// Simula todo el flujo de ZÖE-PET sin WhatsApp ni Shopify reales
const fs = require('fs');
const path = require('path');
const os = require('os');
const assert = require('assert');
// Hoja de Google falsa para comprobar lo que el bot le manda
const http = require('http');
const hoja = [];
const hojaSrv = http.createServer((req, res) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => { hoja.push(JSON.parse(b)); res.end('{"ok":true}'); }); }).listen(4999);
process.env.SHEETS_WEBHOOK_URL = 'http://localhost:4999/exec?clave=x';
// Claude falso: "lee" una guía Shalom con TOTAL S/ 12.00
const lecturas = [];
let codigoCaptura = null; // lo que "se lee" en la captura de Yape
const claudeSrv = http.createServer((req, res) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => {
  const pide = JSON.parse(b);
  if (/CÓDIGO DE SEGURIDAD/.test(JSON.stringify(pide))) {
    res.setHeader('content-type', 'application/json');
    return res.end(JSON.stringify({ id: 'm', type: 'message', role: 'assistant', model: 'x', stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 },
      content: [{ type: 'text', text: JSON.stringify({ codigo: codigoCaptura, legible: Boolean(codigoCaptura) }) }] }));
  }
  lecturas.push(pide);
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify({ id: 'msg_test', type: 'message', role: 'assistant', model: 'claude-opus-5-5', stop_reason: 'end_turn', stop_sequence: null,
    usage: { input_tokens: 1, output_tokens: 1 },
    content: [{ type: 'text', text: '{"flete": 12, "orden": "08070184", "codigo": "KCMD", "destino": "IQUITOS JR PABLO ROSSEL - AEREO", "legible": true}' }] }));
}); }).listen(4998);
process.env.ANTHROPIC_API_KEY = 'test';
process.env.ANTHROPIC_BASE_URL = 'http://127.0.0.1:4998';
Object.assign(process.env, {
  DRY_RUN: 'true', DATA_FILE: path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'bot-')), 'db.json'),
  OWNER_PHONE: '51900000000', EQUIPO_TELEFONOS: '51900000099', YAPE_NUMERO: '904880076', YAPE_WEBHOOK_SECRET: 'clave123',
  WA_TEMPLATE_AVISO: 'aviso_pedido', PUBLIC_URL: 'https://bot.ejemplo.com', PANEL_CLAVE: 'panel123',
  COBERTURA_CONTRAENTREGA: 'Lima,Callao', ADELANTO: '20', DESCUENTO_SHALOM: '8',
});
const app = require('../src/index');
const wa = require('../src/whatsapp');
const { enviados } = wa;
const { leerNotificacionYape } = require('../src/yape');
const db = require('../src/db');

const srv = app.listen(0);
const base = `http://localhost:${srv.address().port}`;
const post = (url, body, headers = {}) =>
  fetch(base + url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, body: await r.text() }));
const waMsg = (from, texto, extra = {}) => post('/whatsapp', { entry: [{ changes: [{ value: { messages: [{ from, type: extra.image ? 'image' : extra.video ? 'video' : 'text', text: { body: texto }, ...(extra.image ? { image: { id: 'MEDIA1', caption: texto } } : {}) }] } }] }] });
const yape = (texto) => post('/yape', { titulo: 'Confirmación de Pago', texto }, { 'x-clave': 'clave123' }).then((r) => JSON.parse(r.body));
// Paga con Yape: llega la notificación real con su código y el cliente manda ese mismo código
let codPrueba = 200;
const paga = async (tel, quien, monto) => {
  const cod = String(codPrueba++);
  const r = await yape(`Yape! ${quien} te envió un pago por S/ ${monto}. El cód. de seguridad es: ${cod}`);
  assert.ok(!['confirmado', 'parcial'].includes(r.resultado), 'sin el código del cliente no se confirma');
  await waMsg(tel, `mi código es ${cod}`); await espera();
};
const espera = () => new Promise((r) => setTimeout(r, 40));
const msgs = (to) => enviados.filter((m) => m.to === to);
// último mensaje con texto (ignora fotos sin descripción, como la ficha técnica)
const ultimo = (to) => { const m = msgs(to).filter((x) => x.text?.body || x.image?.caption).at(-1); return m?.text?.body || m?.image?.caption || ''; };
const pedido = (n, total, tel, nombre, apellido, ciudad, prov) => post('/shopify/pedido', {
  id: n, order_number: n, total_price: String(total), financial_status: 'pending', phone: tel,
  shipping_address: { first_name: nombre, last_name: apellido, address1: 'Av. Siempre Viva 123', city: ciudad, province: prov },
  line_items: [{ quantity: 1, title: 'Zöe-PeT Skin Treatment Spray', variant_title: total === 120 ? '2 unidades' : total === 150 ? '3 unidades' : '1 unidad' }],
});
const reciente = (to, re) => msgs(to).slice(-6).some((x) => re.test(x.text?.body || x.interactive?.body?.text || x.image?.caption || ''));
const ok = (msg) => console.log('✔', msg);

(async () => {
  // Lector
  assert.deepStrictEqual(leerNotificacionYape('Confirmación de Pago Yape! ELVIS VALENCIA te envió un pago por S/ 92'), { nombre: 'ELVIS VALENCIA', monto: 92, codigo: null });
  assert.strictEqual(leerNotificacionYape('Yapeaste S/ 20 a Pedro'), null);
  assert.deepStrictEqual(leerNotificacionYape('Confirmación de Pago Christian Car* te envió un pago por S/ 20. El cód. de seguridad es: 629'), { nombre: 'Christian Car*', monto: 20, codigo: '629' });
  ok('Lee la notificación real de Yape (también "Christian Car*" con código de seguridad)');

  // ===== CONTRAENTREGA (Lima) =====
  await pedido(1001, 120, '912345678', 'Ana', 'Torres', 'Miraflores', 'Lima');
  await waMsg('51912345678', 'Hola, mi pedido #1001 de la promo de 2');
  await espera();
  let m = msgs('51912345678');
  assert.match(m[0].image.caption, /2 unidades[\s\S]*Total: \*S\/ 120\.00[\s\S]*domicilio[\s\S]*Separas tu pedido con \*S\/ 20\.00[\s\S]*S\/ 100\.00\*, lo pagas al courier/);
  assert.strictEqual(m[0].image.link, 'https://bot.ejemplo.com/qr.png'); assert.strictEqual(m.length, 1, 'resumen y QR en un solo mensaje');
  ok('Lima → contraentrega: pide adelanto S/ 20 y explica que paga S/ 100 al courier');

  assert.strictEqual((await yape('Yape! PEDRO GOMEZ te envió un pago por S/ 20')).resultado, 'ambiguo');
  assert.strictEqual(db.pedido('1001').estado === 'por_subir_aliclik', false);
  db.get().pagosSinPedido.length = 0;
  ok('Yape de OTRA persona con el mismo monto → NO confirma el pedido (avisa al equipo para verificar)');
  assert.strictEqual((await yape('Yape! ANA TORRES te envió un pago por S/ 20')).resultado, 'ambiguo');
  assert.strictEqual(db.pedido('1001').estado, 'pendiente_adelanto');
  db.get().pagosSinPedido.length = 0;
  ok('Mismo nombre y monto pero sin código de seguridad → tampoco confirma solo');
  await paga('51912345678', 'PEDRO GOMEZ', 20);
  assert.ok(reciente('51912345678', /Recibimos tu adelanto[\s\S]*Al recibirlo pagas \*S\/ 100\.00\*/));
  assert.strictEqual(db.pedido('1001').estado, 'por_subir_aliclik');
  ok('Adelanto real → pasa a "Por subir a Aliclik"');

  const csv = await (await fetch(base + '/api/aliclik.csv', { headers: { 'x-clave': 'panel123' } })).text();
  assert.match(csv, /1001.*Ana Torres.*51912345678.*Miraflores.*100\.00/);
  ok('Excel para Aliclik con dirección y monto a cobrar');

  await waMsg('51900000000', 'subido 1001');
  await espera();
  assert.match(ultimo('51912345678'), /programado para envío[\s\S]*24 horas[\s\S]*pagas \*S\/ 100\.00\*/);
  const bot = require('../src/bot');
  const enviadosAntes = msgs('51912345678').length;
  await bot.recordatoriosReparto(Date.now());
  assert.ok(!msgs('51912345678').slice(enviadosAntes).some((m) => /motorizado/.test(m.text?.body || '')));
  const manana10 = Date.parse(new Date(Date.now() + 19 * 3600e3).toISOString().slice(0, 10) + 'T15:00:00Z'); // 10 am Lima del día siguiente
  await bot.recordatoriosReparto(manana10);
  assert.match(ultimo('51912345678'), /motorizado autorizado[\s\S]*11:00 am y 6:00 pm[\s\S]*WhatsApp[\s\S]*S\/ 100\.00/);
  const n0 = msgs('51912345678').length;
  await bot.recordatoriosReparto(manana10);
  assert.strictEqual(msgs('51912345678').length, n0);
  ok('Al día siguiente (10 am) le recuerda: motorizado entre 11 am y 6 pm, te escribirá por WhatsApp (una sola vez)');
  ok('"subido 1001" → cliente avisado (sin guía, Aliclik se encarga)');

  // ===== SHALOM (provincia sin cobertura) =====
  await pedido(1002, 120, '987651234', 'Luis', 'Rojas', 'Juliaca', 'Puno');
  await waMsg('51987651234', 'pedido 1002');
  await espera();
  assert.match((msgs('51987651234')[0].image?.caption || msgs('51987651234').map((x) => x.text?.body).join()), /Shalom a tu agencia más cercana[\s\S]*courier no llega[\s\S]*S\/ 100\.00[\s\S]*descontamos el envío de Shalom[\s\S]*S\/ 92\.00[\s\S]*2 a 3 días/);
  assert.strictEqual(db.pedido('1002').tipoEnvio, 'shalom');
  ok('Puno (fuera de Lima) → Shalom automático: "el courier no llega", seña y flete (S/ 8 a 12)');

  await waMsg('51987651234', '', { image: true });
  await espera();
  assert.strictEqual(db.pedido('1002').comprobantes.length, 1);
  assert.match(ultimo('51987651234'), /verificando/);
  ok('Captura del cliente → se guarda como comprobante, pero NO confirma el pago');

  await paga('51987651234', 'LUIS ROJAS', 20);
  assert.strictEqual(db.pedido('1002').estado, 'por_enviar_shalom');
  assert.ok(reciente('51987651234', /courier contraentrega no tiene llegada[\s\S]*cuál es la agencia Shalom más cercana/));
  assert.ok(!/Google Maps/.test(JSON.stringify(msgs('51987651234'))), 'ya no pide la ubicación');
  await waMsg('51987651234', 'Shalom Plaza Vea Juliaca');
  await espera();
  assert.strictEqual(db.pedido('1002').agenciaShalom, 'Shalom Plaza Vea Juliaca');
  ok('Seña pagada → pide la agencia Shalom más cercana, sin pedir ubicación');

  await waMsg('51900000000', '1002 10', { image: true });
  await espera();
  m = msgs('51987651234').slice(-1);
  assert.match(m[0].image.link, /\/guias\/[a-f0-9]{24}\.jpg$/);
  assert.match(m[0].image.caption, /enviado por Shalom[\s\S]*Total de tu pedido: S\/ 120\.00\nMenos tu adelanto: − S\/ 20\.00\nMenos el envío que pagas en Shalom \(total de tu guía\): − S\/ 10\.00\n👉 \*Saldo por pagar: S\/ 90\.00\*[\s\S]*esté en la agencia de destino[\s\S]*Muchas gracias/);
  assert.doesNotMatch(m[0].image.caption, /1234/);
  assert.strictEqual(db.pedido('1002').guia.clave, '1234');
  assert.strictEqual(db.pedido('1002').flete, 10);
  ok('Foto de la guía con "1002 10" → flete S/ 10, cliente recibe un solo mensaje: guía, aviso y gracias (clave aún no)');

  await paga('51987651234', 'LUIS ROJAS', 90);
  assert.match(ultimo('51987651234'), /clave para recoger en Shalom es: \*1234\*/);
  assert.strictEqual(db.pedido('1002').pagos.length, 2);
  ok('Saldo S/ 90 real → envía la clave = 4 últimos dígitos del cliente (1234)');

  // ===== Montos repetidos: dos adelantos de S/ 20 =====
  await pedido(1003, 100, '944444444', 'Rosa', 'Vega', 'Lima', 'Lima');
  await pedido(1004, 150, '955555555', 'Carla', 'Diaz', 'Callao', 'Callao');
  await waMsg('51944444444', 'pedido 1003');
  await waMsg('51944444444', 'ya yapeé');
  await espera();
  assert.match(ultimo('51944444444'), /código de seguridad/);
  assert.strictEqual((await yape('Yape! ELVIS VALENCIA te envió un pago por S/ 20. El cód. de seguridad es: 731')).resultado, 'ambiguo');
  await waMsg('51944444444', 'Elvis Valencia');
  await espera();
  assert.strictEqual(db.pedido('1003').estado, 'pendiente_adelanto', 'el nombre no confirma');
  await waMsg('51944444444', '731');
  await espera();
  assert.ok(reciente('51944444444', /Recibimos tu adelanto/));
  assert.strictEqual(db.pedido('1004').estado, 'pendiente_adelanto');
  ok('Dos pedidos esperando S/ 20 y paga otra persona → solo el código confirma, y confirma el correcto');

  await waMsg('51955555555', 'pedido 1004'); await espera();
  await waMsg('51955555555', 'mi código es 732'); await espera();
  assert.match(ultimo('51955555555'), /verificando[\s\S]*732/);
  assert.deepStrictEqual(await yape('Yape! JUAN OTRO te envió un pago por S/ 20. El cód. de seguridad es: 732'), { resultado: 'confirmado', pedido: '1004' });
  ok('El cliente manda el código antes que llegue el Yape → se confirma apenas llega');

  // ===== Sin cobertura configurada: decides tú =====
  process.env.X = '';
  // ===== Panel =====
  assert.strictEqual((await fetch(base + '/api/panel')).status, 401);
  const panel = await (await fetch(base + '/api/panel', { headers: { 'x-clave': 'panel123' } })).json();
  assert.strictEqual(panel.pedidos.length, 4);
  assert.strictEqual((await fetch(base + '/panel?clave=panel123')).status, 200);
  ok('Panel protegido con clave y muestra los pedidos');

  await pedido(1005, 120, '966666666', 'Juan', 'Paz', 'Cusco', 'Cusco');
  await waMsg('51966666666', 'pedido 1005');
  await espera();
  await paga('51966666666', 'JUAN PAZ', 20);
  const r = await post('/api/guia', { numero: '1005', foto: 'data:image/png;base64,iVBORw0KGgo=' }, { 'x-clave': 'panel123' });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(db.pedido('1005').estado, 'esperando_saldo');
  assert.strictEqual(db.pedido('1005').guia.clave, '6666');
  assert.strictEqual(lecturas.length, 1);
  assert.strictEqual(lecturas[0].messages[0].content[0].type, 'image');
  assert.strictEqual(db.pedido('1005').flete, 12);
  assert.strictEqual(db.pedido('1005').guia.orden, '08070184');
  assert.strictEqual(db.pedido('1005').guia.codigo, 'KCMD');
  assert.ok(reciente('51966666666', /Nro\. de orden: \*08070184\*\nCódigo: \*KCMD\*/));
  assert.match(JSON.parse(r.body).mensaje, /Leí la guía: flete \*S\/ 12\.00\*/);
  ok('Subir guía sin escribir flete → el bot lee la foto (TOTAL S/ 12) y cobra S/ 88');

  await waMsg('51900000000', 'flete 1005 10');
  await espera();
  assert.strictEqual(db.pedido('1005').flete, 10);
  assert.match(msgs('51966666666').at(-1).text.body, /Total S\/ 120\.00 − S\/ 20\.00 de adelanto − S\/ 10\.00 de envío = \*S\/ 90\.00\*[\s\S]*cuando te avisemos/);
  assert.match(msgs('51900000000').at(-1).text.body, /Ya le corregí la cuenta/);
  ok('"flete 1005 10" → corrige el flete y la cuenta que el cliente recibió con la guía');

  // Hoja de Google y resumen
  await espera();
  const f1001 = hoja.filter((x) => x.fila.pedido === '1001').at(-1).fila;
  assert.strictEqual(f1001.canal, 'Contraentrega Lima'); assert.strictEqual(f1001.flete, 10); assert.strictEqual(f1001.promo, 'X2'); assert.strictEqual(f1001.unidades, 2);
  assert.strictEqual(f1001.estado, 'Cargado'); assert.strictEqual(f1001.saldo, 100); assert.match(f1001.fecha, /^\d{4}-\d{2}-\d{2}$/);
  const f1002 = hoja.filter((x) => x.fila.pedido === '1002').at(-1).fila;
  assert.strictEqual(f1002.canal, 'Shalom Provincia'); assert.strictEqual(f1002.flete, 10); assert.strictEqual(f1002.estado, 'Saldo pagado'); assert.strictEqual(f1002.clave, '1234');
  assert.ok(!hoja.some((x) => x.fila.pedido === '1006'));
  ok('Hoja de Google: canal (Contraentrega Lima / Shalom), costo de envío, promo X2, estado y clave correctos');

  await waMsg('51900000000', 'hoy');
  await espera();
  assert.match(ultimo('51900000000'), /5 adelantos[\s\S]*Contraentrega \(programar con el courier\): 3[\s\S]*Shalom \(por enviar\): 2/);
  ok('"hoy" → resumen: 5 adelantos, 3 contraentrega y 2 Shalom');

  // Información del producto
  await waMsg('51988888888', 'Hola, mi perrito se rasca mucho, ¿cómo se usa el spray?');
  await espera();
  let im = msgs('51988888888');
  assert.match(im[0].text.body, /creado justamente para el \*cuidado de la piel/);
  assert.ok(im.some((x) => /Modo de uso/.test(x.interactive?.body.text)));
  assert.ok(im.some((x) => /bot\.ejemplo\.com\/contenido\/modo-de-uso\.jpg/.test(x.interactive?.header?.image.link)));
  await waMsg('51988888888', 'me pasas la ficha técnica');
  await espera();
  assert.ok(msgs('51988888888').some((x) => /Ficha técnica/.test(x.interactive?.body.text) && x.interactive.header));
  await waMsg('51988888888', 'precio?');
  await espera();
  assert.match(msgs('51988888888').pop().interactive.body.text, /Cuál promoción deseas separar/);
  { const b = msgs('51988888888').filter((x) => x.interactive?.type === 'button').pop();
    assert.ok(b && b.interactive.action.buttons.some((x) => x.reply.title === '3 sprays · S/ 150')); }
  await waMsg('51988888888', 'Hacer mi pedido');
  await espera();
  assert.match(msgs('51988888888').pop().interactive.body.text, /Cuál promoción deseas separar/);
  assert.ok(!db.get().pausas?.['51988888888']); // ya no se confunde con "cómo va mi pedido"
  assert.ok(!msgs('51988888888').some((x) => /myshopify/.test(JSON.stringify(x))));
  ok('Cliente pregunta → síntomas, modo de uso con imagen, ficha técnica y precios');

  // Durante un pago, preguntar info no rompe el flujo
  await pedido(1010, 120, '977777777', 'Ana', 'Paz', 'Lima', 'Lima');
  await waMsg('51977777777', 'pedido 1010');
  await waMsg('51977777777', 'y cómo se usa?');
  await espera();
  assert.ok(msgs('51977777777').some((x) => /Modo de uso/.test(x.image?.caption)));
  assert.strictEqual(db.pedido('1010').estado, 'pendiente_adelanto');
  ok('Preguntar "cómo se usa" a mitad del pedido responde y mantiene el pedido');

  // Pedido que llega desde la página como mensaje de WhatsApp (formato real)
  await waMsg('51900011133', `Hola ZÖE-PET, quiero hacer este pedido:

1 x Pack 2 unidades: S/ 120
Total: S/ 120 (envío gratis, pago contra entrega)

Nombre: Juan Carlos
Celular: 900011133
Dirección: Calle Inventada 100
Distrito: San Isidro
Provincia: Lima
Departamento: Lima
Referencia: Parque ejemplo`);
  await espera();
  // Faltan 2 apellidos y DNI → el bot los pide antes de cobrar
  assert.match(msgs('51900011133')[0].text.body, /me faltan estos datos[\s\S]*Nombres y apellidos completos[\s\S]*DNI/);
  assert.doesNotMatch(msgs('51900011133')[0].text.body, /Dirección/);
  await waMsg('51900011133', 'Nombre: Juan Carlos\nDNI: 45678912'); // 2 palabras no bastan; con 3 sí
  await espera();
  assert.match(ultimo('51900011133'), /Nombres y apellidos completos/);
  assert.doesNotMatch(ultimo('51900011133'), /DNI\*/);
  await waMsg('51900011133', 'Juan Carlos Ficticio Prueba');
  await espera();
  const pw = db.pedidosPorTelefono('51900011133')[0];
  assert.strictEqual(pw.dni, '45678912'); assert.strictEqual(pw.nombre, 'Juan Carlos Ficticio Prueba');
  assert.strictEqual(pw.numero, '5001'); assert.strictEqual(pw.total, 120); assert.strictEqual(pw.unidades, 2);
  assert.strictEqual(pw.tipoEnvio, 'aliclik'); assert.strictEqual(pw.referencia, 'Parque ejemplo');
  assert.ok(!msgs('51900011133').some((x) => x.text && /Google Maps/.test(x.text.body)));
  assert.match(msgs('51900011133').find((x) => /RESUMEN DE TU PEDIDO/.test(x.image?.caption || '')).image.caption, /24 horas/);
  assert.match(msgs('51900011133').find((x) => /RESUMEN DE TU PEDIDO/.test(x.image?.caption || '')).image.caption, /#5001[\s\S]*Pack 2 unidades[\s\S]*Calle Inventada 100, San Isidro, Lima[\s\S]*S\/ 100\.00\*, lo pagas al courier/);
  assert.match(ultimo('51900000000'), /Pedido nuevo #5001/);
  await paga('51900011133', 'JUAN CARLOS FICTICIO', 20);
  assert.ok(!/Google Maps/.test(JSON.stringify(msgs('51900011133'))), 'ya no pide la ubicación');
  await post('/whatsapp', { entry: [{ changes: [{ value: { messages: [{ from: '51900011133', type: 'location', location: { latitude: -12.0977, longitude: -77.0365 } }] } }] }] });
  await espera();
  assert.strictEqual(db.pedido('5001').ubicacion, 'https://maps.google.com/?q=-12.0977,-77.0365');
  assert.strictEqual(db.pedido('5001').estado, 'por_subir_aliclik');
  const tras = msgs('51900011133').filter((x) => /Recibimos tu adelanto/.test(x.interactive?.body.text || ''));
  assert.strictEqual(tras.length, 1); assert.match(tras[0].interactive.header.image.link, /ficha-y-uso\.jpg/); assert.match(JSON.stringify(tras[0].interactive.action), /Síguenos en Facebook/);
  const csv2 = await (await fetch(base + '/api/aliclik.csv', { headers: { 'x-clave': 'panel123' } })).text();
  assert.match(csv2, /5001.*45678912.*maps\.google\.com/);
  ok('Pedido de la web → pide nombres completos y DNI, luego seña + QR; al pagar, confirmación con ficha, modo de uso y Facebook en un mensaje; Excel con DNI y ubicación');

  // Otro formato de mensaje (con emojis, DNI, Producto/Cantidad)
  const { leerPedidoWhatsapp } = require('../src/pedidoWhatsapp');
  const w2 = leerPedidoWhatsapp(`Hola 👋 Soy Juan Carlos. Acabo de realizar una compra y deseo confirmar mi pedido.

🛍️ Producto: Game Stick M15 Pro 4K  + 2 Mandos
🔢 Cantidad: 1 Game Stick M15 Pro 4K  + 2 Mandos
💰 Total: S/. 129.00

👤 Nombre: Juan Carlos
🪪 DNI / C.E.: 11112222
📱 WhatsApp: +51900011133

📍 Provincia: Lima (provincia)
📍 Distrito: Lurigancho
🏠 Dirección: Lurigancho chosica el encanto de Ñaña departamento 103 torre 8

✅ Deseo confirmar mi pedido.`);
  assert.strictEqual(w2.total, 129); assert.strictEqual(w2.dni, '11112222'); assert.strictEqual(w2.celularDeclarado, '51900011133');
  assert.strictEqual(w2.provincia, 'Lima'); assert.strictEqual(w2.distrito, 'Lurigancho');
  assert.match(w2.direccion, /Ñaña departamento 103 torre 8/); assert.deepStrictEqual(w2.productos, ['1 x Game Stick M15 Pro 4K + 2 Mandos']);
  assert.strictEqual(w2.nombre, 'Juan Carlos');
  ok('Entiende el otro formato (emojis, DNI / C.E., Producto/Cantidad, "Lima (provincia)")');

  // Formato nuevo de la página (con emojis y DNI)
  const w3 = leerPedidoWhatsapp(['🐶 ¡Hola ZÖE-PET! Quiero hacer este pedido 🐾', '', '🛍️ 1 x Pack 2 unidades: S/\u00a0120', '🛍️ 1 x Pack 1 unidad: S/\u00a0100', '💰 Total: S/\u00a0220',
    '🚚 Envío gratis · separo mi pedido con S/ 20 y el resto lo pago al recibir', '', '👤 Nombre: Ana María Torres Paz', '🪪 DNI / C.E.: 45678912', '📱 Celular: 912345678',
    '🏠 Dirección: Av. Lima 123', '📍 Distrito: Miraflores', '📍 Provincia: Lima', '📍 Departamento: Lima', '📌 Referencia: frente al parque', '', '✅ Deseo confirmar mi pedido 💜'].join('\n'));
  assert.strictEqual(w3.total, 220); assert.strictEqual(w3.unidades, 3); assert.strictEqual(w3.dni, '45678912');
  assert.strictEqual(w3.nombre, 'Ana María Torres Paz'); assert.strictEqual(w3.referencia, 'frente al parque'); assert.strictEqual(w3.productos.length, 2);
  ok('Entiende el mensaje nuevo de la página (emojis + DNI)');

  // Distrito de Lima que no está en el tarifario → tu personal elige el canal en la hoja
  await pedido(1020, 120, '911122233', 'Rosa', 'Quispe', 'Mi Peru', 'Callao');
  await waMsg('51911122233', 'pedido 1020');
  await espera(); await paga('51911122233', 'ROSA QUISPE', 20);
  assert.strictEqual(db.pedido('1020').estado, 'por_definir_envio');
  let rh = await post('/api/hoja', { pedido: '1020', canal: 'Shalom Lima', estado: 'Confirmado' }, { 'x-clave': 'panel123' });
  assert.strictEqual(JSON.parse(rh.body).estado, 'por_enviar_shalom');
  assert.ok(reciente('51911122233', /courier contraentrega no tiene llegada[\s\S]*cuál es la agencia Shalom más cercana/));
  await post('/api/hoja', { pedido: '1020', canal: 'Shalom', estado: 'Confirmado', flete: 8 }, { 'x-clave': 'panel123' });
  assert.strictEqual(db.pedido('1020').flete, 8);
  assert.strictEqual(require('../src/bot').saldoShalom(db.pedido('1020')), 92);
  await pedido(1021, 100, '911122244', 'Juan', 'Rios', 'Mi Peru', 'Callao');
  await waMsg('51911122244', 'pedido 1021');
  await espera();
  await paga('51911122244', 'JUAN RIOS', 20);
  await post('/api/hoja', { pedido: '1021', canal: 'Contraentrega Lima', estado: 'Confirmado' }, { 'x-clave': 'panel123' });
  rh = await post('/api/hoja', { pedido: '1021', canal: 'Contraentrega Lima', estado: 'Cargado' }, { 'x-clave': 'panel123' });
  assert.strictEqual(JSON.parse(rh.body).estado, 'en_aliclik');
  assert.ok(reciente('51911122244', /programado para envío[\s\S]*24 horas/));
  assert.ok(db.pedido('1021').aliclik.recordarEl);
  assert.match(msgs('51911122244').find((x) => /RESUMEN/.test(x.image?.caption || '')).image.caption, /solo falta tu seña de S\/ 20\.00:\*[\s\S]*programo tu envío/);
  ok('Tu personal cambia Canal/Estado/Flete en la hoja → el bot avisa al cliente (Shalom o courier)');

  // ===== Seguimiento automático =====
  const DIA = 24 * 3600e3;
  const en = (dias, horaLimaN = 10) => Date.parse(new Date(Date.now() + dias * DIA - 5 * 3600e3).toISOString().slice(0, 10) + 'T00:00:00Z') + (horaLimaN + 5) * 3600e3;
  await pedido(1030, 100, '933300011', 'Pedro', 'Luna', 'Lima', 'Lima');
  await waMsg('51933300011', 'pedido 1030');
  await espera();
  const antesSena = msgs('51933300011').length;
  await bot.recordatoriosReparto(Math.max(Date.now() + 4 * 3600e3, en(0, 12)) < en(0, 20) ? Math.max(Date.now() + 4 * 3600e3, en(0, 12)) : en(1, 10));
  await bot.recordatoriosReparto(en(2, 10));
  assert.strictEqual(msgs('51933300011').length, antesSena);
  ok('Seña pendiente y el cliente no responde → no se le vuelve a escribir');

  for (const x of Object.values(db.get().pedidos)) delete x.recojoAvisado; enviados.splice(0, enviados.length, ...enviados.filter((x) => !/Ya les toca recoger/.test(x.text?.body || '')));
  const antesCliente = msgs('51966666666').length, avisosRecojo = () => msgs('51900000000').filter((x) => /Ya les toca recoger/.test(x.text?.body || ''));
  require('../src/db').registrarMensajeEntrante('51900000000');
  await bot.recordatoriosReparto(en(1)); assert.ok(!avisosRecojo().some((x) => /#1005/.test(x.text.body)));
  await bot.recordatoriosReparto(en(2)); await bot.recordatoriosReparto(en(3));
  assert.strictEqual(avisosRecojo().filter((x) => /#1005/.test(x.text.body)).length, 1);
  assert.match(avisosRecojo().at(-1).text.body, /#1005[\s\S]*📱 966666666[\s\S]*Orden \*08070184\* · Código \*KCMD\*[\s\S]*Clave \*6666\*/);
  await bot.recordatoriosReparto(en(4)); await bot.recordatoriosReparto(en(6));
  assert.strictEqual(avisosRecojo().filter((x) => /#1005[^\n]*/.test(x.text.body)).length, 2); assert.match(avisosRecojo().at(-1).text.body, /segundo aviso/);
  assert.strictEqual(msgs('51966666666').length, antesCliente, 'al cliente no se le escribe solo');
  ok('Shalom: al cliente nada después de la guía; al dueño, a quién le toca recoger con sus códigos (2 avisos)');

  await bot.recordatoriosReparto(en(1));
  await waMsg('51900000099', 'flete 1005 12');
  await espera();
  assert.strictEqual(db.pedido('1005').flete, 12);
  assert.match(ultimo('51900000099'), /Flete de #1005 = S\/ 12\.00/);
  ok('Un celular del equipo también puede mandar guías y comandos (la respuesta le llega a él)');
  const { tipoEnvioPorDireccion: tipo } = require('../src/bot');
  const t = (distrito, provincia) => { const x = { distrito, provincia }; return [tipo(x), x.tarifaCourier]; };
  assert.deepStrictEqual(t('Surco', 'Lima'), ['aliclik', 10]);
  assert.deepStrictEqual(t('San Juan de Lurigancho', 'Lima'), ['aliclik', 10]);
  assert.deepStrictEqual(t('Pachacamac', 'Lima'), ['aliclik', 19]);
  assert.deepStrictEqual(t('Chosica', 'Lima'), ['shalom', 22]);
  assert.deepStrictEqual(t('Pucusana', 'Lima'), ['shalom', 28]);
  const h = (distrito, provincia, departamento) => { const x = { distrito, provincia, departamento }; return [tipo(x), x.horasCourier]; };
  assert.deepStrictEqual(h('Wanchaq', 'Cusco', 'Cusco'), ['aliclik', 72]);
  assert.deepStrictEqual(h('Cayma', 'Arequipa', 'Arequipa'), ['aliclik', 72]);
  assert.deepStrictEqual(h('Miraflores', 'Arequipa', 'Arequipa'), ['aliclik', 72]);
  assert.deepStrictEqual(h('Huanuco', 'Huanuco', 'Huanuco'), ['aliclik', 24]);
  assert.deepStrictEqual(h('Tarapoto', 'San Martin', 'San Martin'), ['aliclik', 48]);
  assert.deepStrictEqual(h('Santa Eulalia', 'Huarochiri', 'Lima')[0], 'shalom'); // en Lima manda el tarifario (más de S/ 20)
  assert.deepStrictEqual(h('Juanjui', 'Mariscal Caceres', 'San Martin'), ['shalom', undefined]);
  assert.deepStrictEqual(h('Yura', 'Arequipa', 'Arequipa'), ['shalom', undefined]);
  assert.deepStrictEqual(h('Pucallpa', '', ''), ['aliclik', 48]);
  ok('Cobertura courier en provincias (AliDriver): Cusco/Arequipa 72 h, Huánuco 24 h, Tarapoto 48 h; fuera de la lista → Shalom');
  assert.deepStrictEqual(t('Distrito raro', 'Lima'), [null, undefined]);
  ok('Tarifario: hasta S/ 20 → contraentrega (Surco 10, Pachacámac 19); más de S/ 20 o provincia → Shalom; desconocido → lo decides tú');

  // ===== Postventa y cliente que vuelve =====
  // Pedido 5001 (Juan Carlos, Lima, contraentrega) → subido a Aliclik → el cliente avisa que le llegó
  await waMsg('51900000000', 'subido 5001');
  await espera();
  await waMsg('51900011133', 'Ya me llegó, gracias');
  await espera();
  assert.strictEqual(db.pedido('5001').estado, 'entregado');
  assert.ok(reciente('51900011133', /2 rociadas[\s\S]*Mañana y tarde[\s\S]*4 semanas[\s\S]*video[\s\S]*captura/));
  assert.ok(msgs('51900011133').slice(-2).some((m) => m.interactive?.header?.image));
  assert.ok(msgs('51900011133').slice(-2).some((m) => m.interactive?.type === 'cta_url' && /facebook\.com\/share\/1GGZi7fqHF/.test(m.interactive.action.parameters.url)));
  assert.match(ultimo('51900000000'), /confirmó que recibió/);
  ok('"Ya me llegó" → entregado + guía de uso en un solo mensaje + pide video y captura de Facebook');

  await waMsg('51900011133', '', { video: true });
  await espera();
  assert.match(ultimo('51900011133'), /falta la \*captura\*/);
  await waMsg('51900011133', '', { image: true });
  await espera();
  assert.match(ultimo('51900011133'), /cliente recurrente ZÖE\*[\s\S]*ZOE-[0-9A-F]+/);
  ok('Video del perrito + captura de Facebook → cliente recurrente con código');
  await waMsg('51900000000', 'descuento 15');
  await espera();
  assert.match(ultimo('51900000000'), /S\/ 15\.00 de descuento/);

  await waMsg('51900011133', ['🐶 ¡Hola ZÖE-PET! Quiero hacer este pedido 🐾', '', '🛍️ 1 x Pack 2 unidades: S/ 120', '💰 Total: S/ 120', '', '👤 Nombre: Juan Carlos Ficticio Paz',
    '🪪 DNI / C.E.: 45678912', '📱 Celular: 900011133', '🏠 Dirección: Calle Inventada 100', '📍 Distrito: San Isidro', '📍 Provincia: Lima', '📍 Departamento: Lima', '📌 Referencia: Óvalo'].join('\n'));
  await espera();
  const p2 = db.todos().find((x) => x.telefono === '51900011133' && x.numero !== '5001');
  assert.strictEqual(p2.descuento, 15);
  assert.ok(reciente('51900011133', /gusto tenerte de vuelta[\s\S]*−S\/ 15\.00/));
  assert.ok(reciente('51900011133', /Descuento cliente ZÖE: \*−S\/ 15\.00\*[\s\S]*S\/ 85\.00\*, lo pagas al courier/));
  assert.match(require('../src/bot').filaAliclik(p2).cobrar, /^85\.00$/);
  ok('Campaña "descuento 15" → vuelve a comprar, lo reconoce, aplica −S/ 15 y el courier cobra S/ 85');

  await waMsg('51900000000', `pagado ${p2.numero}`);
  await espera();
  assert.strictEqual(db.pedido(p2.numero).estado, 'por_subir_aliclik');
  await waMsg('51900000000', `sin cobertura ${p2.numero}`);
  await espera();
  assert.strictEqual(db.pedido(p2.numero).estado, 'por_enviar_shalom');
  assert.ok(reciente('51900011133', /no tiene llegada[\s\S]*agencia Shalom más cercana/));
  ok('"sin cobertura 500X" → pasa a Shalom y Zöe le explica al cliente y le pide su agencia');
  { const q = db.pedido(p2.numero); q.estado = 'esperando_saldo'; q.guia = { enviada: new Date().toISOString() }; db.guardarPedido(q); }
  await waMsg('51900000000', `${p2.numero} agencia`);
  await espera();
  assert.ok(reciente('51900011133', /llegó a tu agencia Shalom[\s\S]*Monto restante[\s\S]*requerimos que realices el \*YAPE\*/));
  assert.match(ultimo('51900000000'), /Le avisé al cliente/);
  ok('"agencia 500X" → Zöe avisa que llegó a la agencia y pide el monto restante');

  await pedido(1040, 120, '944400011', 'Rosa', 'Valdez', 'Cusco', 'Cusco');
  await waMsg('51944400011', 'pedido 1040');
  await espera();
  await paga('51944400011', 'ROSA VALDEZ', 15);
  assert.ok(reciente('51944400011', /Te falta \*S\/ 5\.00\*/));
  assert.strictEqual(db.pedido('1040').estado, 'pendiente_adelanto');
  await paga('51944400011', 'OTRA PERSONA', 5);
  assert.notStrictEqual(db.pedido('1040').estado, 'pendiente_adelanto');
  ok('Pago en partes (15 + 5), cada una con su código → avisa lo que falta y confirma al completar');

  await pedido(1041, 120, '944400022', 'Christian Nicolas', 'Cardenas Cornejo', 'Ate', 'Lima');
  await waMsg('51944400022', 'pedido 1041');
  await espera();
  // El bot LEE el código en la captura y lo compara con el de la notificación
  codigoCaptura = '629';
  await waMsg('51944400022', '', { image: true }); await espera(); await espera();
  assert.strictEqual(db.pedido('1041').codigosPago?.[0]?.codigo, '629');
  assert.strictEqual(db.pedido('1041').estado, 'pendiente_adelanto', 'la captura sola no confirma');
  assert.strictEqual((await yape('Juan Sar* te envió un pago por S/ 20. El cód. de seguridad es: 629')).resultado, 'confirmado');
  ok('Captura con código 629 + Yape real 629 de otro nombre → confirma');

  // El mismo comprobante mandado por otro cliente no vuelve a pagar
  await pedido(1043, 120, '944400044', 'Pepe', 'Vivo', 'Ate', 'Lima');
  await waMsg('51944400044', 'pedido 1043'); await espera();
  await waMsg('51944400044', '', { image: true }); await espera(); await espera();
  assert.strictEqual(db.pedido('1043').estado, 'pendiente_adelanto');
  assert.match(ultimo('51900000000'), /ya pagó el pedido #1041/);
  db.pedido('1043').estado = 'cancelado'; codigoCaptura = null;
  ok('Comprobante ya usado en otro pedido → no confirma y avisa al dueño');

  await pedido(1042, 120, '944400033', 'Lucia', 'Paredes', 'Ate', 'Lima');
  await waMsg('51944400033', 'pedido 1042');
  await espera();
  assert.strictEqual((await yape('Marco Sol* te envió un pago por S/ 20. El cód. de seguridad es: 418')).resultado !== 'confirmado', true);
  await waMsg('51944400033', 'mi código es 418');
  await espera();
  assert.notStrictEqual(db.pedido('1042').estado, 'pendiente_adelanto');
  ok('Pagó con el Yape de otra persona → escribe el código de seguridad (418) y se confirma');

  {
    const antes = wa.enviados.length;
    await wa.enviarTexto('PE.13491208655302741918', 'Hola 🐾');
    const b = wa.enviados[antes];
    assert.ok(b && b.recipient === 'PE.13491208655302741918' && !b.to, 'a un cliente con usuario (sin teléfono) se le escribe por "recipient"');
    await wa.enviarTexto('51999888777', 'Hola');
    assert.strictEqual(wa.enviados[antes + 1].to, '51999888777');
  }
  ok('Cliente con usuario de WhatsApp (sin teléfono) → Zöe igual le responde');

  {
    const bot = require('../src/bot');
    const antes = enviados.length;
    await bot.mensajeCliente('51911222333', { texto: 'Me tenían que mandar dos unidades y solo veo una' });
    const nuevos = enviados.slice(antes);
    assert.ok(nuevos.some((b) => b.to === '51911222333' && /una persona te escribe/.test(b.text?.body || '')), 'Zöe responde al reclamo');
    assert.ok(nuevos.some((b) => b.to === '51900000000' && /Reclamo/.test(b.text?.body || '')), 'avisa al dueño');
    assert.ok(Date.parse(require('../src/db').get().pausas['51911222333']) > Date.now(), 'Zöe se pausa en ese chat');
  }
  ok('Reclamo ("solo me llegó una") → Zöe se disculpa, avisa al dueño y deja que una persona atienda');

  {
    const bot = require('../src/bot');
    let antes = enviados.length;
    await bot.mensajeCliente('51911222444', { texto: 'Aún no me manda mi clave' });
    let nuevos = enviados.slice(antes);
    assert.ok(nuevos.some((b) => b.to === '51911222444' && /una persona te responde/.test(b.text?.body || '')), 'pedido manual: responde');
    assert.ok(nuevos.some((b) => b.to === '51900000000' && /Consulta de pedido/.test(b.text?.body || '')), 'pedido manual: avisa al dueño');
    antes = enviados.length;
    await bot.mensajeCliente('51911222555', { esAudio: true });
    await bot.mensajeCliente('51911222555', { esAudio: true });
    nuevos = enviados.slice(antes).filter((b) => b.to === '51911222555');
    assert.strictEqual(nuevos.length, 1, 'audio: pide que escriban una sola vez');
    assert.ok(/no puedo escucharlos/.test(nuevos[0].text.body));
    assert.ok(require('../src/info').detectar('Informe').some((t) => t.id === 'info'), '"Informe" = información');
  }
  ok('Pedido manual ("aún no me manda mi clave") → avisa al dueño; audios → pide escribir; "Informe" → información');

  {
    const bot = require('../src/bot');
    const antes = enviados.length;
    await bot.mensajeCliente('51911222666', { texto: 'Podría pasarme nro de cuenta para hacer el depósito' });
    const b = enviados.slice(antes).find((x) => x.to === '51911222666' && x.type === 'interactive');
    assert.ok(b && /Elige tu promoción[\s\S]*Cuál promoción deseas separar/.test(b.interactive.body.text), 'sin pedido: primero elige su promo, por chat');
    assert.ok(!/200-3008/.test(JSON.stringify(enviados.slice(antes))), 'no manda la cuenta sin pedido');
  }
  ok('Sin pedido pide "nro de cuenta" → primero elige su promoción, por chat');

  console.log('\nTodas las pruebas pasaron ✅');
  srv.close(); hojaSrv.close(); claudeSrv.close();
})().catch((e) => { console.error(e); srv.close(); hojaSrv.close(); claudeSrv.close(); process.exit(1); });
