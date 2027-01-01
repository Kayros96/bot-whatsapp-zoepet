// Conversaciones completas de venta por chat (sin WhatsApp real)
const fs = require('fs'), path = require('path'), os = require('os'), assert = require('assert');
Object.assign(process.env, {
  DRY_RUN: 'true', DATA_FILE: path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'venta-')), 'db.json'), OWNER_PHONE: '51900000000',
  YAPE_NUMERO: '904880076', YAPE_TITULAR: 'Titular Prueba', DATOS_TRANSFERENCIA: 'BANCO PRUEBA 000-111', YAPE_WEBHOOK_SECRET: 'clave123',
  PUBLIC_URL: 'https://bot.ejemplo.com', PANEL_CLAVE: 'panel123', ESPERA_DATOS_MS: process.env.ESPERA_DATOS_MS || '0', SHEETS_WEBHOOK_URL: '',
});
const ver = process.argv.includes('--ver');
const log = console.log; console.log = (...a) => { if (!/^\[/.test(String(a[0]))) log(...a); };
const bot = require('../src/bot'), wa = require('../src/whatsapp'), db = require('../src/db'), venta = require('../src/venta');
const { leerNotificacionYape } = require('../src/yape');
const cuerpo = (m) => m.text?.body || m.interactive?.body?.text || (m.image ? `[FOTO ${m.image.link.split('/').pop()}] ${m.image.caption || ''}` : '');
const foto = (m) => m.image?.link || m.interactive?.header?.image?.link || '';
const opciones = (m) => m.interactive?.action?.sections?.[0].rows || [];
const casillas = (m) => (m.interactive?.action?.buttons || []).map((b) => b.reply.title);
async function di(tel, texto, extra = {}) {
  const n = wa.enviados.length;
  await bot.mensajeCliente(tel, { texto, ...extra });
  const r = wa.enviados.slice(n).filter((m) => (m.to || m.recipient) === tel);
  if (ver) { log(`\n🧑 ${extra.esImagen ? '[foto] ' : ''}${texto}`); r.forEach((m) => log(`🤖 ${cuerpo(m)}${casillas(m).length ? `\n   [ ${casillas(m).join(' | ')} ]` : ''}`)); }
  for (const m of r) { // límites de WhatsApp
    assert.ok(opciones(m).length <= 10); assert.strictEqual(new Set(opciones(m).map((f) => f.id)).size, opciones(m).length); opciones(m).forEach((f) => assert.ok(f.title.length <= 24 && f.description.length <= 72, f.title));
    casillas(m).forEach((t) => assert.ok(t.length <= 20, t)); assert.ok(cuerpo(m).length <= (m.interactive ? 1024 : 4096));
    assert.doesNotMatch(JSON.stringify(m), /myshopify/, 'no se manda el link de la web');
    assert.doesNotMatch(JSON.stringify(m), /undefined|null|NaN|\{\w+\}/);
  }
  return Object.assign(r, { txt: r.map(cuerpo).join('\n---\n') });
}
const yape = (t) => bot.pagoYapeRecibido(leerNotificacionYape(t));
const dueno = () => cuerpo(wa.enviados.filter((m) => m.to === '51900000000').at(-1));
const pedido = (tel) => db.pedidosPorTelefono(tel)[0];
const ok = (m) => log('✔', m);

(async () => {
  let r, T = '51911000001';
  // 1. Provincia: QR de la caja → precio → foto → promo → datos → agencia → seña → comprobante → plazo
  r = await di(T, 'Hola'); assert.match(r.txt, /Bienvenid@ a \*ZÖE-PET\*[\s\S]*ver las \*promociones/); assert.strictEqual(r.length, 1); assert.match(foto(r[0]), /presentacion\.jpg/); assert.deepStrictEqual(casillas(r[0]), ['🔥 Ver promociones']);
  r = await di('51911000301', 'Informacion'); assert.strictEqual(r.length, 1); assert.match(r.txt, /asesora personal/); r = await di('51911000301', 'información'); assert.doesNotMatch(r.txt, /asesora personal/);
  r = await di(T, '🔥 Ver promociones'); assert.strictEqual(r.length, 1, 'foto, texto y botones en un solo mensaje'); assert.match(foto(r[0]), /promociones\.jpg/); assert.match(r.txt, /Cuál promoción deseas separar/); assert.strictEqual(casillas(r[0]).length, 3);
  r = await di(T, '2 sprays · S/ 120'); assert.strictEqual(r.length, 1); assert.match(r.txt, /Excelente elección[\s\S]*para Lima o para provincia/); assert.deepStrictEqual(casillas(r[0]), ['Lima o Callao', 'Provincia']);
  r = await di(T, 'Provincia'); assert.match(r.txt, /por \*Shalom\*[\s\S]*DNI \(8 dígitos\):\n📍 Distrito:\n📍 Provincia:\n📍 Departamento \(ej\. Lima, Puno\):\n🏪 Agencia Shalom más cercana:\n📱 Celular/); assert.doesNotMatch(r.txt, /Dirección:|Excelente/);
  r = await di(T, 'Rosa Elena Quispe Mamani\n45678912\n987 654 321\nJr. Lima 123\nJuliaca\nSan Román'); assert.match(r.txt, /qué agencia Shalom quieres/); assert.doesNotMatch(r.txt, /Google Maps/);
  r = await di(T, 'Shalom Av. Circunvalación, Juliaca'); assert.match(r.txt, /casi listo, Rosa[\s\S]*S\/ 120\.00[\s\S]*Circunvalación[\s\S]*seña de S\/ 20\.00[\s\S]*904880076 \(Titular Prueba\)[\s\S]*Escríbeme \*cuenta\*[\s\S]*captura de tu comprobante/); assert.match(foto(r.at(-1)), /qr\.png/);
  let p = pedido(T); assert.deepStrictEqual([p.nombre, p.dni, p.celularDeclarado, p.direccion, p.distrito, p.provincia, p.tipoEnvio, p.total, p.unidades], ['Rosa Elena Quispe Mamani', '45678912', '51987654321', 'Jr. Lima 123', 'Juliaca', 'San Román', 'shalom', 120, 2]);
  assert.match(dueno(), /Pedido nuevo #5001 \*por chat\*/);
  r = await di(T, '', { esImagen: true, mediaId: 'X' }); assert.match(r.txt, /verificando tu pago/); assert.strictEqual(p.estado, 'pendiente_adelanto'); assert.match(dueno(), /mandó su comprobante[\s\S]*pagado 5001/);
  let n = wa.enviados.length; await bot.mensajeCliente('51900000000', { texto: 'pagado 5001' });
  let t = wa.enviados.slice(n).filter((m) => m.to === T).map(cuerpo).join('\n'); if (ver) log('🤖 ' + t);
  assert.match(t, /Pago recibido[\s\S]*Circunvalación[\s\S]*2 a 3 días/); assert.doesNotMatch(t, /cuál es la agencia/); assert.doesNotMatch(t, /Google Maps|broche de oro/); { const q = wa.enviados.slice(n).filter((m) => m.to === T); assert.strictEqual(q.length, 1, 'pago, ficha, uso y Facebook en un mensaje'); assert.match(foto(q[0]), /ficha-y-uso\.jpg/); assert.match(JSON.stringify(q[0].interactive.action), /Síguenos en Facebook/); }
  r = await di(T, 'https://maps.app.goo.gl/AbC12345'); assert.match(r.txt, /ubicación de tu agencia/); assert.strictEqual(r.length, 1); assert.strictEqual(p.ubicacion, 'https://maps.app.goo.gl/AbC12345'); assert.match(dueno(), /Ubicación de #5001[\s\S]*AbC12345/); assert.strictEqual(p.estado, 'por_enviar_shalom');
  ok('Provincia: promo → datos → agencia → seña → comprobante → pago confirmado y plazo');

  // 2. Lima, todo en un mensaje con etiquetas, en varios pasos y con una duda en medio
  T = '51911000002';
  r = await di(T, 'Hola precio'); assert.match(r.txt, /bienvenida a \*ZÖE-PET[\s\S]*Cuál promoción/i);
  r = await di(T, 'la de 3 porfa'); assert.match(r.txt, /3 sprays por S\/ 150/);
  r = await di(T, 'es para Lima'); assert.match(r.txt, /a tu puerta/); assert.doesNotMatch(r.txt, /Provincia:/);
  r = await di(T, '¿y en cuántos días veo mejoras?'); assert.match(r.txt, /4 semanas[\s\S]*me falta/);
  r = await di(T, '👤 Nombres y apellidos: Juan Paz\n🪪 DNI: 12345678\n📱 Celular:\n🏠 Dirección: Av. Brasil 5001, dpto 302\n📍 Distrito: Jesús María\n📌 Referencia: frente al parque'); assert.match(r.txt, /Solo me falta:[\s\S]*Nombres y apellidos[\s\S]*Celular con WhatsApp[\s\S]*confirmar la entrega/); assert.doesNotMatch(r.txt, /DNI:/);
  r = await di(T, 'Juan Paz Soldán'); assert.match(r.txt, /Celular con WhatsApp/); assert.doesNotMatch(r.txt, /apellidos:/);
  r = await di(T, 'es este mismo número'); p = pedido(T); assert.strictEqual(p.celularDeclarado, T);
  assert.deepStrictEqual([p.nombre, p.direccion, p.distrito, p.provincia, p.tipoEnvio, p.total], ['Juan Paz Soldán', 'Av. Brasil 5001, dpto 302', 'Jesús María', 'Lima', 'aliclik', 150]);
  assert.match(r.txt, /S\/ 130\.00\*, lo pagas \*cuando lo tengas en tus manos/); assert.strictEqual(db.pedido('5001').telefono, '51911000001');
  assert.strictEqual((await yape('Yape! JUAN PAZ te envió un pago por S/ 20')).resultado, 'confirmado');
  assert.match(wa.enviados.filter((m) => m.to === T).map(cuerpo).join('\n'), /24 horas/);
  ok('Lima: duda a mitad del pedido, nombre corto se vuelve a pedir, Yape automático y 24 horas; "Av. 5001" no toca el pedido #5001');

  // 3. Distrito de Lima sin motorizado → Shalom, y no conoce su agencia
  T = '51911000003';
  await di(T, 'quiero 2 frascos para Lima'); assert.strictEqual(venta.venta(T).paso, 'datos');
  r = await di(T, 'Ana Torres Ruiz, 87654321, 999888777, Mz B Lt 4, Pucusana'); assert.match(r.txt, /Pucusana\* todavía no llega nuestro motorizado[\s\S]*agencia/);
  r = await di(T, 'no sé cuál es'); assert.match(r.txt, /casi listo[\s\S]*más cercana a \*Pucusana/); assert.match(dueno(), /No conoce su agencia/);
  r = await di(T, 'mejor quiero 3 sprays'); assert.match(r.txt, /S\/ 150\.00/); assert.strictEqual(pedido(T).total, 150); assert.strictEqual(db.pedidosPorTelefono(T).length, 1);
  ok('Pucusana → Shalom; "no sé" la agencia → avisa al equipo; cambia de promo sin duplicar el pedido');

  // 4. "Hacer mi pedido", pide cuenta, y cliente que vuelve por el QR de la caja
  T = '51911000004'; r = await di(T, '🛒 Hacer mi pedido'); assert.match(r.txt, /Cuál promoción/); assert.ok(!(db.get().pausas || {})[T]);
  T = '51911000005'; r = await di(T, 'Podría pasarme nro de cuenta para hacer el depósito'); assert.match(r.txt, /Elige tu promoción[\s\S]*Cuál promoción/);
  T = '51911000001'; p = pedido(T); p.estado = 'entregado'; p.postventa = 'x'; db.guardarPedido(p);
  r = await di(T, 'hola, quiero ver las promociones'); assert.match(r.txt, /Cuál promoción/);
  await di(T, '1 spray · S/ 100'); await di(T, 'Trujillo'); r = await di(T, 'Nombre: Rosa Elena Quispe Mamani\nDNI: 45678912\nCelular con WhatsApp: el mismo\nDistrito: Trujillo\nProvincia: Trujillo\nAgencia: Shalom Óvalo Papal'); assert.match(r.txt, /casi listo[\s\S]*OVALO PAPAL/);
  assert.strictEqual(db.pedidosPorTelefono(T).length, 2); assert.strictEqual(pedido(T).tipoEnvio, 'shalom');
  ok('"Hacer mi pedido" ya no llama a una persona; pide cuenta → promos; cliente que vuelve compra otra vez');

  // 5. Dudas reales de clientes
  const dudas = { 'Eso mata al hongo o solo alivia?': /ayuda a cuidar la piel/, 'Le aplico por todo el cuerpo': /Solo en la zona afectada/, 'Y como se le aplica': /Modo de uso[\s\S]*frota suavemente/, 'luego volvió el problema': /algo que la activa/,
    'el yape a nombre de quién está?': /904880076\* a nombre de \*Titular Prueba/, 'Si fuera para provincia incluye envío ?': /ya lo incluye[\s\S]*Shalom/, 'es para mi gatita, es seguro?': /En gatos, consulta/, 'mi perro no se deja echar': /es normal/i, 'cuántos frascos necesito?': /Depende del tamaño/, 'Es efectivo, cierto?': /No es una cura/ };
  let i = 10; for (const [q, re] of Object.entries(dudas)) { r = await di('519110000' + i++, q); assert.match(r.txt, re, q); assert.ok(r.some((m) => casillas(m).includes('🔥 Ver promociones')), q); }
  r = await di('51911000030', 'tienen tienda física en Miraflores?'); assert.match(r.txt, /persona del equipo/); assert.match(dueno(), /no sé responder/);
  r = await di('51911000031', '', { esImagen: true, mediaId: 'X' }); assert.match(r.txt, /Gracias por la foto/);
  r = await di('51911000032', 'quiero 10 sprays'); assert.match(r.txt, /10 sprays/); assert.match(dueno(), /quiere \*10 sprays/);
  r = await di('51911000033', 'Hola ZÖE-PET, mi engreído se rasca mucho y quiero más información (P1)'); assert.match(r.txt, /bienvenida/i);
  r = await di('51911000034', 'tengo 2 perros y se rascan'); assert.ok(!venta.venta('51911000034'));
  ok('Dudas reales de los chats, foto sin pedido, venta por mayor y anuncios');

  // Corte de Shalom: antes de las 5 PM (Lima) sale hoy; desde las 5 PM, mañana a primera hora
  for (const [hora, promesa, salida] of [['21:59', /antes de las \*5 PM\*[\s\S]*sale hoy mismo/, /sale hoy mismo/], ['22:00', /seña de hoy[\s\S]*sale mañana a primera hora/, /sale mañana a primera hora/], ['04:30', /seña de hoy/, /sale mañana a primera hora/], ['13:00', /antes de las/, /sale hoy mismo/]]) {
    const RealDate = Date, fijo = Date.parse(`2027-01-05T${hora}:00Z`);
    global.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [fijo])); } static now() { return fijo; } };
    T = '519110001' + hora.replace(':', '').slice(0, 2);
    await di(T, 'quiero 1 spray para provincia'); await di(T, 'Rosa Elena Quispe Mamani, 45678912, 987654321, Juliaca, San Román'); r = await di(T, 'Shalom Juliaca centro'); assert.match(r.txt, promesa, hora);
    n = wa.enviados.length; await bot.mensajeCliente('51900000000', { texto: `pagado ${pedido(T).numero}` });
    t = wa.enviados.slice(n).filter((m) => m.to === T).map(cuerpo).join('\n'); assert.match(t, salida, hora); assert.ok(!(/sale hoy/.test(t) && /Tu pedido \*sale mañana/.test(t)));
    global.Date = RealDate;
  }
  ok('Shalom: seña antes de las 5 PM → sale hoy; desde las 5 PM → sale mañana a primera hora');

  // Fin de semana y feriados (horas en UTC; Lima = UTC-5). 2027-01-09 es sábado
  let k = 0;
  for (const [cuando, promesa, salida, feriados] of [
    ['2027-01-08T23:00', /sale mañana a primera hora/, /agendado[\s\S]*sale mañana a primera hora/], // viernes 6 PM → sábado
    ['2027-01-09T21:00', /sale hoy mismo[\s\S]*sale el lunes a primera hora/, /sale hoy mismo/], // sábado 4 PM
    ['2027-01-10T01:00', /separado(?: y agendado)?\*[\s\S]*sale el lunes a primera hora/, /separado(?: y agendado)?\*[\s\S]*sale el lunes a primera hora/], // sábado 8 PM
    ['2027-01-10T15:00', /sale mañana lunes a primera hora/, /separado(?: y agendado)?\*[\s\S]*sale mañana lunes a primera hora/], // domingo 10 AM
    ['2027-01-11T01:00', /sale mañana lunes/, /sale mañana lunes a primera hora/], // domingo 8 PM
    ['2027-01-11T15:00', /sale hoy mismo/, /sale hoy mismo/], // lunes 10 AM
    ['2026-12-31T23:00', /sale el sábado/, /sale el sábado a primera hora/, ['2027-01-01']], // feriado
  ]) {
    const RealDate = Date, fijo = Date.parse(`${cuando}:00Z`), fer = require('../src/config'); fer.shalomFeriados = feriados || [];
    global.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [fijo])); } static now() { return fijo; } };
    T = '5191100020' + k++;
    await di(T, 'quiero 1 spray para provincia'); await di(T, 'Rosa Elena Quispe Mamani, 45678912, 987654321, Juliaca, San Román'); r = await di(T, 'Shalom Juliaca centro'); assert.match(r.txt, promesa, cuando);
    n = wa.enviados.length; await bot.mensajeCliente('51900000000', { texto: `pagado ${pedido(T).numero}` });
    t = wa.enviados.slice(n).filter((m) => m.to === T).map(cuerpo).join('\n'); assert.match(t, salida, cuando); assert.match(t, /comprobante de envío/);
    global.Date = RealDate; fer.shalomFeriados = [];
  }
  ok('Shalom: viernes noche → sábado; sábado noche y domingo → lunes, separado y agendado; feriados');

  // Ubicación de Google Maps dentro del pedido: Shalom con nombre del lugar, link con texto y quien no conoce su agencia
  T = '51911000050'; await di(T, 'quiero 1 spray para provincia'); await di(T, 'Rosa Elena Quispe Mamani, 45678912, 987654321, Juliaca, San Román');
  r = await di(T, '', { ubicacion: { latitude: -15.5, longitude: -70.1, name: 'Shalom Juliaca', address: 'Jr. Loreto 100' } }); assert.match(r.txt, /Agencia: \*Shalom Juliaca, Jr\. Loreto 100/);
  assert.match(pedido(T).ubicacion, /-15\.5,-70\.1/); n = wa.enviados.length; await bot.mensajeCliente('51900000000', { texto: `pagado ${pedido(T).numero}` });
  assert.ok(!wa.enviados.slice(n).some((m) => m.to === T && /broche de oro/.test(cuerpo(m))), 'no la vuelve a pedir');
  T = '51911000051'; await di(T, 'quiero 1 spray para provincia'); await di(T, 'Rosa Elena Quispe Mamani, 45678912, 987654321, Juliaca, San Román'); await di(T, 'no sé');
  await bot.mensajeCliente('51900000000', { texto: `pagado ${pedido(T).numero}` }); assert.match(cuerpo(wa.enviados.filter((m) => m.to === T).at(-1)), /más cercana a[\s\S]*te la confirmamos/);
  r = await di(T, '', { ubicacion: { latitude: -15.4, longitude: -70.2 } }); assert.match(r.txt, /te confirmamos por aquí la agencia/);
  T = '51911000052'; await di(T, 'quiero 1 spray para provincia'); await di(T, 'Rosa Elena Quispe Mamani, 45678912, 987654321, Juliaca, San Román');
  r = await di(T, 'Shalom Jr. Loreto https://maps.app.goo.gl/XyZ5001'); assert.strictEqual(pedido(T).agenciaShalom, 'Shalom Jr. Loreto'); assert.match(pedido(T).ubicacion, /XyZ5001/);
  T = '51911000053'; await di(T, 'quiero 1 spray para Lima'); r = await di(T, '', { ubicacion: { latitude: -12, longitude: -77 } }); assert.match(r.txt, /guardé tu ubicación[\s\S]*me falta/);
  ok('Google Maps: agencia compartida, link con texto, sin agencia conocida y ubicación a mitad del pedido');

  // Pedido que llega desde la web: directo a la seña, con la cuenta clara para 1, 2 y 3 unidades
  k = 60;
  for (const [u, total, resto, shalom] of [[1, 100, '80.00', '72.00'], [2, 120, '100.00', '92.00'], [3, 150, '130.00', '122.00']]) for (const lima of [true, false]) {
    T = '519110000' + k++;
    r = await di(T, `🐶 ¡Hola ZÖE-PET! Quiero hacer este pedido 🐾\n\n🛍️ 1 x Pack ${u} ${u > 1 ? 'unidades' : 'unidad'}: S/\u00a0${total}\n💰 Total: S/\u00a0${total}\n🚚 Envío gratis\n\n👤 Nombre: Rosa Quispe Mamani\n🪪 DNI / C.E.: 100000${k}\n📱 Celular: 987654321\n🏠 Dirección: Av. Lima 123\n📍 Distrito: ${lima ? 'Miraflores' : 'Yunguyo'}\n📍 Provincia: ${lima ? 'Lima' : 'Yunguyo'}\n📍 Departamento: ${lima ? 'Lima' : 'Puno'}\n\n✅ Deseo confirmar mi pedido 💜`);
    p = pedido(T); assert.strictEqual(p.unidades, u); assert.strictEqual(r.length, 1, `${cuerpo(r.at(-1)).length} letras`); assert.match(cuerpo(r[0]), /🐶 ¡Hola Rosa! Soy \*Zöe\*/); assert.match(r.txt, /seña de S\/ 20\.00/); assert.ok(r.txt.includes(`S/ ${resto}`));
    if (lima) { assert.match(r.txt, /envío incluido[\s\S]*ya incluido en el precio/); assert.doesNotMatch(r.txt, /Shalom/); } else if (p.tipoEnvio === 'shalom') assert.ok(r.txt.includes(`envío cuesta S/ 8.00, nos depositas *S/ ${shalom}*`), r.txt); else assert.fail('Yunguyo debería ir por Shalom: ' + p.tipoEnvio);
  }
  ok('Web: presentación corta y seña; Lima con envío incluido; Shalom 80→72, 100→92, 130→122');

  // Cuentas por escrito solo si las pide, y video para quien no sabe escanear el QR
  const cfg = require('../src/config'); const antes = [cfg.yape.otrosDatos, cfg.publicUrl]; cfg.yape.otrosDatos = '*BBVA* CCI 000-111'; cfg.publicUrl = 'https://bot.test';
  T = '51911000070'; await di(T, 'quiero 1 spray para provincia'); await di(T, 'Rosa Elena Quispe Mamani, 45678912, 987654321, Juliaca, San Román'); r = await di(T, 'Shalom Juliaca centro');
  assert.doesNotMatch(r.txt, /000-111/); assert.match(r.txt, /Escríbeme \*cuenta\*/);
  for (const x of ['cuenta', '¿a qué cuenta deposito?', 'me lo pasas por escrito', 'tienes interbank?']) { r = await di(T, x); assert.match(r.txt, /pagar S\/ 20\.00[\s\S]*000-111/, x); }
  const qrAntes = cfg.qrImagen; cfg.qrImagen = 'https://cdn.test/pago.jpg'; n = wa.enviados.length; await di(T, 'quiero 2 sprays'); assert.ok(wa.enviados.slice(n).some((m) => foto(m) === 'https://bot.test/pago.jpg')); cfg.qrImagen = qrAntes;
  for (const x of ['cómo escaneo', 'no sé cómo usar el QR', 'no me lee el qr']) { r = await di(T, x); assert.match(JSON.stringify(r), /como-escanear-qr\.mp4/, x); }
  r = await di(T, 'ya pagué con el qr, no se si llegó'); assert.doesNotMatch(JSON.stringify(r), /mp4/); r = await di('51911000071', 'escaneé el QR de la caja, cómo se usa?'); assert.doesNotMatch(JSON.stringify(r), /mp4/);
  [cfg.yape.otrosDatos, cfg.publicUrl] = antes;
  ok('Cuentas por escrito cuando las pide y video de cómo escanear el QR');

  // Vale de antiguo cliente: apagado no hace nada; encendido baja S/ 10, una sola vez y hasta su fecha
  const vc = cfg.vale, tocar = (t) => di(t, 'Sí, usar mi vale', { boton: 'VALE_SI' }); T = '51911000080'; cfg.publicUrl = 'https://bot.test';
  r = await tocar(T); assert.match(r.txt, /2 sprays: \*S\/ 120\*/); assert.doesNotMatch(r.txt, /110|ZOE10/);
  vc.activo = true; const V = require('../src/vale'); assert.strictEqual(vc.hasta, '');
  assert.deepStrictEqual(['2027-01-15T12:00:00Z', '2027-01-31T12:00:00Z', '2027-02-01T03:00:00Z', '2026-12-20T12:00:00Z'].map(V.unMes), ['2027-02-15', '2027-02-28', '2027-02-28', '2027-01-20']);
  r = await di('51911000081', 'promociones'); assert.doesNotMatch(r.txt, /ZOE10|S\/ 110/); // quien no tiene vale ve el precio normal
  r = await tocar(T); assert.ok(r.txt.includes(`hasta el ${V.unMes(new Date().toISOString()).split('-').reverse().join('/')}`), 'dura 1 mes'); assert.match(foto(r[0]), /promociones-con-vale\.jpg/); assert.match(r.txt, /~S\/ 120~ \*S\/ 110\*/); assert.match(r.txt, /desde este mismo número/); assert.strictEqual(r.length, 1); assert.deepStrictEqual(casillas(r[0]), ['1 spray · S/ 90', '2 sprays · S/ 110', '3 sprays · S/ 140']);
  r = await di(T, '2 sprays · S/ 110'); assert.match(r.txt, /2 sprays por S\/ 110/);
  await di(T, 'Provincia'); await di(T, 'Rosa Elena Quispe Mamani, 45678999, 987654321, Juliaca, San Román'); r = await di(T, 'Shalom Juliaca centro');
  p = pedido(T); assert.deepStrictEqual([p.total, p.descuento, p.codigoDescuento], [120, 10, 'ZOE10']); assert.match(r.txt, /−S\/ 10\.00[\s\S]*El resto, \*S\/ 90\.00\*[\s\S]*depositas \*S\/ 82\.00\*/);
  await bot.mensajeCliente('51900000000', { texto: `pagado ${p.numero}` });
  r = await tocar(T); assert.match(r.txt, /Ya usaste tu vale/); assert.match(r.txt, /2 sprays: \*S\/ 120\*/);
  // Tenía un pedido sin pagar: el vale va a ese pedido
  T = '51911000082'; await di(T, 'quiero 1 spray para provincia'); await di(T, 'Rosa Elena Quispe Mamani, 45678998, 987654321, Juliaca, San Román'); await di(T, 'Shalom Juliaca centro');
  await tocar(T); r = await di(T, '3 sprays · S/ 140'); assert.strictEqual(db.pedidosPorTelefono(T).length, 1); assert.deepStrictEqual([pedido(T).total, pedido(T).descuento], [150, 10]);
  await bot.mensajeCliente('51900000000', { texto: 'vale 911000083' }); r = await di('51911000083', 'promociones'); assert.match(r.txt, /S\/ 110/);
  r = await di('51911000085', 'No recibir promociones', { boton: 'NO_PROMOS' }); assert.match(r.txt, /No te enviaremos más promociones/); assert.doesNotMatch(r.txt, /S\/ 1/); assert.ok(db.get().sinPromociones['51911000085']);
  cfg.preguntaPromos = true;
  // Después de la compra: confirmación con Facebook → permiso para promociones → gracias
  for (const [k2, b, resp] of [[86, 'permiso_si', /Gracias[\s\S]*Te avisaremos/], [87, 'permiso_no', /No te enviaremos promociones/]]) {
    T = `519110000${k2}`; await tocar(T); await di(T, '1 spray · S/ 90'); await di(T, 'Provincia'); await di(T, `Rosa Elena Quispe Mamani, 456780${k2}, 987654321, Juliaca, San Román`); await di(T, 'Shalom Juliaca centro');
    n = wa.enviados.length; await bot.mensajeCliente('51900000000', { texto: `pagado ${pedido(T).numero}` });
    r = wa.enviados.slice(n).filter((m) => m.to === T); assert.strictEqual(r.length, 2); assert.match(JSON.stringify(r[0]), /cta_url[\s\S]*facebook/); assert.match(cuerpo(r[1]), /Quieres recibir nuestras promociones/); assert.deepStrictEqual(casillas(r.at(-1)), ['Sí, acepto 🎁', 'Por ahora no']);
    r = await di(T, casillas(r.at(-1))[b === 'permiso_si' ? 0 : 1], { boton: b }); assert.match(r.txt, resp); assert.strictEqual(r.length, 1, 'Facebook ya se mandó');
    assert.strictEqual(db.get().permisos[T].acepta, b === 'permiso_si'); assert.strictEqual(Boolean(db.get().sinPromociones[T]), b === 'permiso_no');
    r = await di(T, '', { ubicacion: { latitude: -15.5, longitude: -70.1 } }); assert.doesNotMatch(r.txt, /Quieres recibir/, 'se pregunta una vez');
  }
  T = '51911000086'; r = await di(T, 'Ya no quiero promociones'); assert.match(r.txt, /No te enviaremos más promociones/); assert.strictEqual(db.get().permisos[T].acepta, false);
  // También a quien compra sin vale; con el interruptor apagado, a nadie
  for (const [num, encendido] of [[88, true], [89, false]]) { cfg.preguntaPromos = encendido;
  T = `519110000${num}`; await di(T, 'quiero 1 spray para provincia'); await di(T, `Rosa Elena Quispe Mamani, 456780${num}, 987654321, Juliaca, San Román`); await di(T, 'Shalom Juliaca centro');
  n = wa.enviados.length; await bot.mensajeCliente('51900000000', { texto: `pagado ${pedido(T).numero}` }); assert.strictEqual(wa.enviados.slice(n).some((m) => m.to === T && /Quieres recibir/.test(cuerpo(m))), encendido); }
  // Cliente nuevo: al confirmar que recibió, su vale para otra compra (aunque la campaña esté apagada o vencida)
  vc.activo = false; vc.nuevos = true; cfg.preguntaPromos = false; T = '51911000090';
  await di(T, 'quiero 1 spray para provincia'); await di(T, 'Rosa Elena Quispe Mamani, 45678090, 987654321, Juliaca, San Román'); await di(T, 'Shalom Juliaca centro');
  await bot.mensajeCliente('51900000000', { texto: `pagado ${pedido(T).numero}` }); r = await di(T, 'promociones'); assert.doesNotMatch(r.txt, /ZOE10/, 'antes de recibir no hay vale');
  n = wa.enviados.length; await bot.marcarEntregado(pedido(T)); let env = wa.enviados.slice(n).filter((m) => m.to === T);
  assert.match(cuerpo(env.at(-1)), /Úsalo \*cuando quieras/); assert.doesNotMatch(cuerpo(env.at(-1)), /Vence/); assert.match(cuerpo(env.at(-1)), /Cómo aplicarlo[\s\S]*2 rociadas[\s\S]*Tu cupón para tu próxima compra[\s\S]*ZOE10/); assert.strictEqual(env.length, 1, 'uso, cupón y Facebook en un solo mensaje'); assert.match(JSON.stringify(env[0].interactive.action), /facebook/); assert.match(foto(env.at(-1)), /vale-proxima-compra/);
  assert.match(cuerpo(env.at(-1)), /desde este mismo número/); assert.ok(!JSON.stringify(env).includes('proximos-sorteos'), 'sin permiso no hay aviso de sorteos');
  r = await di(T, 'promociones'); assert.match(JSON.stringify(r[0]), /promociones-con-vale-guardado/); assert.ok(r.txt.includes('*S/ 110*') && /cuando quieras/.test(r.txt));
  await di(T, '2 sprays · S/ 110'); await di(T, 'Provincia'); await di(T, 'Rosa Elena Quispe Mamani, 45678090, 987654321, Juliaca, San Román'); await di(T, 'Shalom Juliaca centro');
  p = pedido(T); assert.deepStrictEqual([p.total, p.descuento], [120, 10]); await bot.mensajeCliente('51900000000', { texto: `pagado ${p.numero}` });
  n = wa.enviados.length; await bot.marcarEntregado(db.pedido(p.numero)); assert.ok(!wa.enviados.slice(n).some((m) => /Tu cupón/i.test(cuerpo(m))), 'uno por cliente');
  // Aceptó promociones antes de recibir: su cupón en un solo mensaje
  T = '51911000093'; await di(T, 'quiero 1 spray para provincia'); await di(T, 'Rosa Elena Quispe Mamani, 45678093, 987654321, Juliaca, San Román'); await di(T, 'Shalom Juliaca centro');
  await bot.mensajeCliente('51900000000', { texto: `pagado ${pedido(T).numero}` }); r = await di(T, 'Sí, acepto 🎁', { boton: 'permiso_si' }); assert.doesNotMatch(r.txt, /ZOE10/, 'todavía no tiene vale');
  n = wa.enviados.length; await bot.marcarEntregado(pedido(T)); env = wa.enviados.slice(n).filter((m) => m.to === T);
  assert.strictEqual(env.length, 1); assert.match(cuerpo(env[0]), /este mismo número/); assert.strictEqual(env[0].interactive.type, 'cta_url');
  // Lo marcaron entregado días después: el vale le llega cuando vuelve a escribir
  T = '51911000091'; await di(T, 'quiero 1 spray para provincia'); await di(T, 'Rosa Elena Quispe Mamani, 45678091, 987654321, Juliaca, San Román'); await di(T, 'Shalom Juliaca centro');
  await bot.mensajeCliente('51900000000', { texto: `pagado ${pedido(T).numero}` }); db.get().ultimoMensaje[T] = '2020-01-01T00:00:00Z'; await bot.marcarEntregado(pedido(T));
  r = await di(T, 'gracias'); assert.match(r.txt, /Tu cupón[\s\S]*ZOE10/); r = await di(T, 'gracias'); assert.doesNotMatch(r.txt, /Tu cupón/);
  // Con el vale encendido ya no se ofrece otro descuento por el video
  env = wa.enviados.filter((m) => m.to === '51911000090').map(cuerpo).join('\n'); assert.match(env, /Nos compartes un \*video\*/); assert.doesNotMatch(env, /cliente recurrente/);
  T = '51911000091'; r = await di(T, '', { esVideo: true }); assert.match(r.txt, /Qué lindo/); assert.doesNotMatch(r.txt, /captura|descuento/);
  // Excel de clientes: una fila por cliente
  const filas = require('../src/clientes').filas(), f90 = filas.filter((f) => f[0] === '51911000090');
  assert.strictEqual(f90.length, 1); assert.deepStrictEqual([f90[0][4], f90[0][6], f90[0][7], f90[0][8], f90[0][11]], [2, 210, 'Chat o QR', 'Entregado', 'Usado']);
  assert.strictEqual(filas.find((f) => f[0] === '51911000091')[11], 'Disponible'); assert.strictEqual(filas.find((f) => f[0] === '51911000087')[12], 'No');
  const f85 = filas.find((f) => f[0] === '51911000085'); assert.deepStrictEqual([f85[4], f85[12], f85.length], [0, 'No', 18], 'tocó "No recibir promociones" sin comprar');
  pedido(T).nombre = '=HYPERLINK("x")'; assert.ok(require('../src/clientes').csv().includes(`"'=HYPERLINK(""x"")"`));
  vc.activo = true; vc.nuevos = false;
  V.dar('51911000084'); db.get().vales['51911000084'].hasta = '2020-01-31'; r = await tocar('51911000084'); assert.match(r.txt, /ya venció/); assert.match(r.txt, /\*S\/ 120\*/);
  Object.assign(vc, { activo: false }); cfg.publicUrl = antes[1];
  ok('Vale S/ 10: apagado, encendido, un solo uso, pedido pendiente, dado por el equipo y vencido');

  // Cada respuesta con imagen sale en un solo mensaje: foto + texto + casillas
  { const url = cfg.publicUrl; cfg.publicUrl = 'https://bot.test'; const X = '51911000097'; await di(X, 'hola');
    for (const [q, img] of [['información', 'presentacion'], ['modo de uso', 'modo-de-uso'], ['ficha técnica', 'ficha-tecnica'], ['promociones', 'promociones'], ['¿son la tienda original?', 'ficha-tecnica'], ['Página oficial', 'ficha-tecnica'], ['envíos', ''], ['¿por qué le da malassezia?', '']]) {
      const x = await di(X, q); assert.strictEqual(x.length, 1, `${q}: ${x.txt}`); assert.ok(foto(x[0]).includes(img), q); assert.strictEqual(casillas(x[0]).length, 3, q);
    }
    assert.match((await di('51911000098', '¿por qué le da malassezia?')).txt, /Bienvenid|bienvenida/); // con la presentación también cabe
    const largo = wa.enviados.length; await wa.enviarJunto(X, 'a'.repeat(1100), { foto: 'https://x/y.jpg', botones: [['a', 'A']] });
    assert.deepStrictEqual(wa.enviados.slice(largo).map((m) => m.type), ['image', 'text', 'interactive'], 'si no cabe, no se corta el texto');
    cfg.publicUrl = url; ok('Foto, texto y botones en un solo mensaje por respuesta'); }
  // Sorteo: apagado no cambia nada; encendido, foto → ¿nos sigues? → cupón numerado, uno por cliente
  const so = cfg.sorteo, h0 = so.hasta; so.hasta = '2099-12-31'; const url0 = cfg.publicUrl; cfg.publicUrl = 'https://bot.test'; T = '51911000091';
  r = await di(T, 'quiero participar en el sorteo'); assert.doesNotMatch(r.txt, /Participa en nuestro sorteo/);
  so.activo = true; pedido(T).nombre = 'Rosa Elena Quispe Mamani';
  r = await di('51911000095', 'sorteo'); assert.match(r.txt, /para clientes que ya recibieron/);
  r = await di(T, 'sorteo'); assert.match(foto(r[0]), /\/sorteo\.jpg/); assert.match(r.txt, /50 premios[\s\S]*foto de tu engreído[\s\S]*25 de febrero[\s\S]*hasta el \*31\/12\/2099/); assert.match(JSON.stringify(r[0]), /cta_url[\s\S]*facebook/); assert.doesNotMatch(r.txt, /iphone|apple/i);
  r = await di(T, '', { esImagen: true }); assert.match(r.txt, /ya nos sigues/); assert.deepStrictEqual(casillas(r.at(-1)), ['Sí, ya los sigo']); assert.doesNotMatch(r.txt, /ZP-/);
  r = await di(T, 'Sí, ya los sigo', { boton: 'sorteo_sigo' }); assert.deepStrictEqual(casillas(r.at(-1)), ['¡Sí, que sea famoso!', 'Prefiero que no']); assert.match(r.txt, /hasta 2 premios[\s\S]*participas igual[\s\S]*1 premio/); assert.doesNotMatch(r.txt, /ZP-/);
  r = await di(T, '¡Sí, que sea famoso!', { boton: 'sorteo_foto_si' }); assert.match(r.txt, /familia ZÖE-PET[\s\S]*hasta 2 premios/); assert.match(dueno(), /✅ Autoriza/); const cup = r.txt.match(/ZP-[2-9A-HJKMNP-Z]{6}/)[0]; assert.match(r.txt, /\.png[\s\S]*Rosa Elena Quispe Mamani[\s\S]*vinculado a tu número de teléfono registrado/); assert.ok(dueno().includes(cup));
  const png = fs.readFileSync(path.join(cfg.guiasDir, r.find((m) => m.image).image.link.split('/').pop())); assert.strictEqual(png.subarray(1, 4).toString(), 'PNG');
  const tal = () => require('../src/clientes').filas().filter((f) => f[13]); assert.deepStrictEqual(tal().map((f) => [f[0], f[13], f[14], f[16], f[17]]), [[T, cup, 'Rosa Elena Quispe Mamani', 'Sí', 2]]);
  r = await di(T, 'Sí, ya los sigo', { boton: 'sorteo_sigo' }); assert.ok(r.txt.includes(cup), 'el mismo cupón');
  so.hasta = '2020-01-01'; r = await di(T, 'Por favor no publiquen mi foto'); assert.match(r.txt, /No publicaremos[\s\S]*ganar \*1 premio\*/); assert.deepStrictEqual(tal()[0].slice(16), ['No', 1]); assert.match(dueno(), /cambió de opinión[\s\S]*1 premio/);
  r = await di(T, 'mi cupón'); assert.ok(r.txt.includes(cup)); assert.match(r.txt, /25 de febrero/); so.hasta = '2099-12-31';
  await bot.mensajeCliente('51900000000', { texto: 'sorteo' }); assert.match(dueno(), /abierto: 1 cupón/);
  await bot.mensajeCliente('51900000000', { texto: `sorteo anular ${cup.toLowerCase()}` }); assert.match(dueno(), /anulado/); assert.strictEqual(tal().length, 0);
  // Antiguo cliente de la campaña, sin pedidos en el bot: se le pide el nombre
  const A = '51911000096'; db.get().vales[A] = { origen: 'campaña', desde: new Date().toISOString() }; await di(A, 'sorteo'); await di(A, '', { esImagen: true });
  r = await di(A, 'Sí, ya los sigo', { boton: 'sorteo_sigo' }); assert.match(r.txt, /nombre y apellido/); assert.doesNotMatch(r.txt, /ZP-/);
  r = await di(A, 'quiero ver promociones'); assert.doesNotMatch(r.txt, /ZP-/); r = await di(A, 'María Ñahui'); assert.match(r.txt, /permiso para compartir/); r = await di(A, 'Prefiero que no', { boton: 'sorteo_foto_no' }); assert.match(r.txt, /No publicaremos/); assert.strictEqual(tal()[0][16], 'No'); assert.match(dueno(), /NO autoriza/); assert.match(r.txt, /María Ñahui, este es tu cupón: ZP-/); assert.notStrictEqual(r.txt.match(/ZP-\w{6}/)[0], cup);
  r = await di(T, 'sorteo'); await di(T, 'quiero 1 spray para provincia'); await di(T, 'Rosa Elena Quispe Mamani, 45678091, 987654321, Juliaca, San Román'); await di(T, 'Shalom Juliaca centro');
  r = await di(T, '', { esImagen: true }); assert.doesNotMatch(r.txt, /ya nos sigues/, 'con una seña pendiente, la foto es su comprobante');
  so.hasta = '2020-01-01'; assert.ok(!require('../src/sorteo').abierto()); Object.assign(so, { activo: false, hasta: h0 }); cfg.publicUrl = url0;
  ok('Sorteo: apagado, requisitos, foto, Facebook, cupón único y anulado');

  // Si el cliente no responde, Zöe no le vuelve a escribir: ni sin promoción, ni con el formulario a medias, ni con la seña pendiente
  { const dia = Date.parse(new Date(Date.now() - 5 * 3600e3).toISOString().slice(0, 10) + 'T19:00:00Z'), R = (i) => '5191100070' + i; // 2 PM de Lima
    await di(R(1), 'precio'); await di(R(2), 'quiero ver las promociones'); await di(R(3), 'quiero 2 sprays para Lima');
    await di(R(4), 'quiero 1 spray para Lima'); await di(R(4), 'Rosa Prueba Ficticia, 11112222, 900011133, Calle Uno 1, Ate'); assert.strictEqual(pedido(R(4)).estado, 'pendiente_adelanto');
    n = wa.enviados.length; for (const h of [5, 23, 30, 48, 96]) await bot.recordatoriosReparto(dia + h * 3600e3); for (const d of [1, 2, 5]) await bot.recordatoriosReparto(dia + d * 86400e3);
    assert.deepStrictEqual(wa.enviados.slice(n).filter((m) => /^5191100070/.test(m.to)).map(cuerpo), []);
    r = await di(R(2), 'No, gracias', { boton: 'retomar_no' }); assert.match(r.txt, /No hay problema/); assert.strictEqual(r.length, 1);
    await bot.mensajeCliente('51900000000', { texto: `pagado ${pedido(R(4)).numero}` }); assert.notStrictEqual(pedido(R(4)).estado, 'pendiente_adelanto', 'si paga después, sigue normal'); }
  ok('Si el cliente no responde, no se le vuelve a escribir');

  // Celular con un dígito de más y referencia suelta: no se vuelve a pedir y se corrige si escribe otro
  T = '51900011122'; await di(T, 'quiero 2 sprays para Lima'); r = await di(T, 'Pedro luis prueba Ficticio\n11112222\nCalle Inventada 100\n san isidro\nParque ejemplo\n9000111222');
  assert.strictEqual(r.length, 1, 'resumen y QR juntos, sin volver a pedir nada'); assert.match(r.txt, /casi listo, Pedro[\s\S]*900011122\* \(este WhatsApp\)[\s\S]*9 dígitos/);
  p = pedido(T); assert.deepStrictEqual([p.celularDeclarado, p.distrito, p.provincia, p.referencia, p.tipoEnvio], ['51900011122', 'san isidro', 'Lima', 'Parque ejemplo', 'aliclik']);
  r = await di(T, '987 111 222'); assert.match(r.txt, /987111222/); assert.strictEqual(pedido(T).celularDeclarado, '51987111222');
  n = wa.enviados.length; await bot.mensajeCliente('51900000000', { texto: `pagado ${p.numero}` }); assert.match(wa.enviados.slice(n).filter((m) => m.to === T).map(cuerpo).join(), /24 horas/);
  // El mismo caso cuando WhatsApp oculta el número del cliente: se le explica qué está mal
  T = 'PE.1111111111110001'; await di(T, 'quiero 2 sprays para Lima'); r = await di(T, 'Pedro luis prueba Ficticio\n11112222\nCalle Inventada 100\n san isidro\nParque ejemplo\n9000111222');
  assert.match(r.txt, /9000111222\*\) tiene 10 dígitos/); assert.doesNotMatch(r.txt, /el mismo/); r = await di(T, '900011122'); assert.match(r.txt, /casi listo/); assert.doesNotMatch(r.txt, /este WhatsApp/); assert.strictEqual(r.length, 1);
  // "borrar prueba": solo pedidos sin pago real; el chat queda como nuevo
  p = pedido(T); cfg.preguntaPromos = true; await bot.mensajeCliente('51900000000', { texto: `pagado ${p.numero}` }); await di(T, 'Sí, acepto 🎁', { boton: 'permiso_si' });
  cfg.preguntaPromos = false;  await bot.mensajeCliente('51900000000', { texto: `borrar prueba ${p.numero}` }); assert.match(dueno(), /Borré el pedido de prueba/); assert.ok(!db.pedido(p.numero)); assert.ok(!JSON.stringify(db.get()).includes(T), 'no queda nada de ese chat');
  r = await di(T, 'información'); assert.match(r.txt, /Bienvenid@/);
  p = { ...p, numero: '9001', telefono: '51911000099', pagos: [{ monto: 20, como: 'automático' }] }; db.guardarPedido(p); await bot.mensajeCliente('51900000000', { texto: 'borrar prueba 9001' }); assert.match(dueno(), /no lo borro/); assert.ok(db.pedido('9001')); delete db.get().pedidos['9001'];
  ok('Celular mal escrito: no lo vuelve a pedir; referencia suelta no se toma como provincia');

  // DNI de 9 dígitos sin etiqueta: se explica cuál está mal y el celular va al final del formulario
  T = '51911000161'; await di(T, 'quiero 2 sprays'); r = await di(T, 'Lima o Callao'); assert.match(r.txt, /DNI \(8 dígitos\):[\s\S]*Referencia:\n📱 Celular con WhatsApp \(9 dígitos\):/);
  r = await di(T, 'Pedro luis prueba Ficticio\n111122223\n900011122\nCalle Inventada 100\nSan isidro\nParque ejemplo'); assert.strictEqual(r.length, 1); assert.match(r.txt, /DNI que me pusiste \(\*111122223\*\) tiene 9 dígitos y deben ser \*8\*/); assert.doesNotMatch(r.txt, /Celular con/);
  r = await di(T, 'Ya te lo envie'); assert.match(r.txt, /tiene 9 dígitos/);
  r = await di(T, '11 112 222'); assert.match(r.txt, /casi listo, Pedro/); p = pedido(T); assert.deepStrictEqual([p.dni, p.celularDeclarado, p.referencia], ['11112222', '51900011122', 'Parque ejemplo']);
  for (const [x, dni, cel, mal] of [['CE 123456789', '123456789'], ['900011122', undefined, '51900011122'], ['98765432', '98765432'], ['DNI (8 dígitos): 11112222', '11112222'], ['Celular con WhatsApp (9 dígitos): 900 011 122', undefined, '51900011122'], ['1111222', undefined, undefined, '1111222']]) {
    const d = venta.leerDatos(x, {}, () => false, () => true); assert.deepStrictEqual([d.dni, d.celular, d.dniMalo], [dni, cel, mal], x); }
  ok('DNI de 8 y celular de 9 dígitos: no se confunden y se explica cuál está mal');

  // El cupón va arriba de la pregunta de promociones, es suyo aunque diga que no y no vence
  cfg.preguntaPromos = true; vc.nuevos = true; vc.activo = false; n = wa.enviados.length; await bot.mensajeCliente('51900000000', { texto: `pagado ${p.numero}` });
  r = wa.enviados.slice(n).filter((m) => m.to === T); assert.strictEqual(r.length, 2); assert.match(foto(r[1]), /vale-proxima-compra/); assert.match(cuerpo(r[1]), /cupón de S\/ 10 es tuyo[\s\S]*ZOE10[\s\S]*cuando quieras[\s\S]*Quieres recibir/); assert.deepStrictEqual(casillas(r[1]), ['Sí, acepto 🎁', 'Por ahora no']);
  r = await di(T, 'Por ahora no', { boton: 'permiso_no' }); assert.strictEqual(r.length, 1); assert.match(db.get().permisos[T].texto, /cupón de S\/ 10/);
  r = await di(T, 'Gracias mi cupon de descuento para mi proxima compra ?'); assert.strictEqual(r.length, 1); assert.match(r.txt, /ZOE10/); assert.match(foto(r[0]), /vale-proxima-compra/);
  db.get().vales[T].desde = '2020-01-01T00:00:00Z'; r = await di(T, 'promociones'); assert.match(r.txt, /S\/ 110\*/, 'no vence');
  n = wa.enviados.length; await bot.marcarEntregado(pedido(T)); r = wa.enviados.slice(n).filter((m) => m.to === T); assert.strictEqual(r.length, 1); assert.match(foto(r[0]), /modo-de-uso/); assert.match(cuerpo(r[0]), /2 rociadas[\s\S]*Tu cupón/);
  await bot.mensajeCliente('51900000000', { texto: `borrar prueba ${p.numero}` }); assert.match(dueno(), /Borré/); assert.ok(!db.get().vales[T] && !db.get().permisos[T]);
  cfg.preguntaPromos = false; ok('Cupón arriba de la pregunta de promociones, sin vencimiento, y respuesta a "mi cupón"');

  // Lima o provincia sale de la dirección del formulario; solo se pregunta cuando el distrito existe en los dos lados
  const form = (dir, dis, prov = '', dep = '') => `👤 Nombres y apellidos: Rosa Prueba Ficticia\n🪪 DNI (8 dígitos): 11112222\n🏠 Dirección: ${dir}\n📍 Distrito: ${dis}\n📍 Provincia: ${prov}\n📍 Departamento (ej. Lima, Puno): ${dep}\n📌 Referencia: frente al parque\n📱 Celular con WhatsApp (9 dígitos): 900011122`;
  let k3 = 400; const llena = async (...a) => { T = `51911000${k3++}`; await di(T, 'quiero 2 sprays'); return di(T, form(...a)); };
  for (const a of [['Calle Uno 1', 'Ate'], ['Calle Uno 1', 'San Martín de Porres', '', 'Lima'], ['Calle Uno 1', 'Santa Anita', 'Lima', 'Lima'], ['Av. Arequipa 100', 'Miraflores', 'Lima', 'Lima'], ['Av. Arequipa 100', 'Miraflores', '', 'Lima'], ['Calle Uno 1', 'Bellavista', 'Callao', 'Callao'], ['Calle Uno 1, Surco, Lima', '']]) {
    r = await llena(...a); assert.match(r.txt, /casi listo, Rosa/, a.join()); assert.strictEqual(pedido(T).tipoEnvio, 'aliclik', a.join()); assert.match(pedido(T).departamento, /Lima|Callao/); }
  for (const a of [['Calle Uno 1', 'Miraflores', 'Arequipa', 'Arequipa'], ['Calle Uno 1', 'Miraflores', '', 'Arequipa'], ['Calle Uno 1', 'Santa Rosa', 'Chiclayo', 'Lambayeque'], ['Calle Uno 1', 'Imperial', 'Cañete', 'Lima'], ['Calle Uno 1', 'Huacho', '', 'Lima'], ['Calle Uno 1', 'Talavera', 'Andahuaylas', 'Apurímac'], ['Jr. Lima 1', 'Trujillo']]) {
    r = await llena(...a); assert.match(r.txt, /qué agencia Shalom quieres/, a.join()); }
  await llena('Calle Uno 1', 'Miraflores', '', 'Arequipa'); await di(T, 'Shalom Centro'); assert.strictEqual(pedido(T).provincia, 'Arequipa');
  r = await llena('Calle Uno 1', 'Imperial', '', 'Lima'); assert.match(r.txt, /me falta:\n\n📍 Provincia:$/); r = await di(T, 'Cañete'); assert.match(r.txt, /qué agencia Shalom quieres/);
  r = await llena('Calle Uno 1', 'Miraflores'); assert.strictEqual(r.length, 1); assert.match(r.txt, /Hay un \*Miraflores\* en Lima y también en provincia/); assert.deepStrictEqual(casillas(r[0]), ['Lima o Callao', 'Provincia']);
  r = await di(T, 'Lima o Callao'); assert.match(r.txt, /casi listo, Rosa/); assert.strictEqual(pedido(T).provincia, 'Lima');
  await llena('Calle Uno 1', 'Miraflores'); r = await di(T, 'Provincia'); assert.match(r.txt, /Provincia:/); r = await di(T, 'Arequipa'); assert.match(r.txt, /qué agencia Shalom quieres/);
  r = await llena('Calle Uno 1', 'Talavera'); assert.match(r.txt, /me falta:\n\n📍 Departamento \(ej\. Lima, Puno\):$/); r = await di(T, 'Apurímac'); assert.match(r.txt, /qué agencia Shalom quieres/);
  r = await llena('Calle Uno 1', 'Ate', '', '302'); assert.match(r.txt, /casi listo/); assert.strictEqual(pedido(T).direccion, 'Calle Uno 1, dpto 302'); assert.strictEqual(pedido(T).departamento, 'Lima');
  T = '51911000399'; await di(T, 'quiero 2 sprays'); r = await di(T, 'soy de Trujillo'); assert.match(r.txt, /A provincia te lo enviamos/);
  // Formulario de provincia: la agencia que escribe se vincula con la base de Shalom; la lista sale solo si hay dudas
  const toca = (re) => { const f = opciones(r[0]).find((x) => re.test(x.title)); assert.ok(f, String(re)); return di(T, f.title, { opcion: f.id }); };
  const prov = (ag) => `👤 Nombres y apellidos: Rosa Prueba Ficticia\n🪪 DNI (8 dígitos): 11112222\n📍 Distrito: Sunampe\n📍 Provincia: Chincha\n📍 Departamento (ej. Lima, Puno): Ica\n🏪 Agencia Shalom más cercana: ${ag}\n📱 Celular con WhatsApp (9 dígitos): 900011122`;
  for (const [x, ag] of [[prov('Shalom Sunampe'), /^SUNAMPE CO \(Sunampe, Chincha\): CARR/], [prov('pueblo nuevo'), /^CHINCHA PUEBLO NUEVO \(/], [prov('Luis Masaro'), /^PROLONG LUIS MASSARO/], ['Rosa Prueba Ficticia\n11112222\nTalavera\nAndahuaylas\nApurímac\nAndahuaylas\n900011122', /^ANDAHUAYLAS \(/], [prov('Shalom Centro').replace('Chincha', 'Abcde').replace('Sunampe', 'Xyz').replace(': Ica', ': '), /^Shalom Centro$/]]) {
    T = `51911000${k3++}`; await di(T, 'quiero 2 sprays'); await di(T, 'Provincia'); r = await di(T, x); assert.strictEqual(r.length, 1, x); assert.match(r.txt, /casi listo, Rosa/, x); assert.match(pedido(T).agenciaShalom, ag); assert.strictEqual(/confírmala antes/.test(dueno()), /Centro/.test(pedido(T).agenciaShalom)); }
  for (const [x, dice, primera] of [[prov('Chincha Alta'), /varias parecidas a \*Chincha Alta/, /^Chincha Alta/], [prov('Av. Grau 120'), /No ubico \*Av\. Grau 120\*/, /^Sunampe/], [prov('no sé'), /las de \*Sunampe\* primero/, /^Sunampe/], [prov(''), /las de \*Sunampe/, /^Sunampe/]]) {
    T = `51911000${k3++}`; await di(T, 'quiero 2 sprays'); await di(T, 'Provincia'); r = await di(T, x); assert.strictEqual(r.length, 1, x); assert.match(r.txt, dice); assert.match(opciones(r[0])[0].description, primera); assert.ok(!pedido(T));
    r = await di(T, 'X', { opcion: opciones(r[0])[1].id }); assert.match(r.txt, /casi listo, Rosa/); assert.ok(require('../src/agencias').vinculada(pedido(T).agenciaShalom)); assert.strictEqual(r.length, 1); }
  T = `51911000${k3++}`; await di(T, 'quiero 2 sprays'); await di(T, 'Provincia'); await di(T, prov('Av. Grau 120')); r = await di(T, 'Av. Grau 120'); assert.match(r.txt, /casi listo/, 'insiste: se anota y avisa'); assert.match(dueno(), /Av\. Grau 120\. ⚠️ No la encontré/);
  T = `51911000${k3++}`; await di(T, 'quiero 2 sprays'); r = await di(T, 'Provincia'); { const datos = ['Rosa Prueba Ficticia', '11112222', 'Sunampe', 'Chincha', 'Ica', 'Shalom Sunampe', '900011122']; let i = 0;
    r = await di(T, r.txt.split('\n').map((l) => (/:$/.test(l) && !/completar:$/.test(l) ? `${l} ${datos[i++]}` : l)).join('\n')); assert.match(r.txt, /casi listo, Rosa/, 'copió el mensaje entero'); assert.deepStrictEqual([pedido(T).nombre, pedido(T).provincia, pedido(T).agenciaShalom], ['Rosa Prueba Ficticia', 'Chincha', pedido(T).agenciaShalom.match(/^SUNAMPE CO \(Sunampe, Chincha\): .+/)[0]]); }
  T = `51911000${k3++}`; await di(T, 'quiero 2 sprays'); await di(T, 'Provincia'); r = await di(T, prov('')); assert.match(r.txt, /qué agencia Shalom quieres/); r = await di(T, 'Shalom Sunampe'); assert.match(r.txt, /casi listo/);
  assert.deepStrictEqual(casillas(r[0]), ['🏪 Cambiar agencia']); assert.match(foto(r[0]), /qr|pago/); r = await di(T, '🏪 Cambiar agencia', { boton: 'cambiar_agencia' }); assert.match(r.txt, /las de \*Sunampe\* primero/); r = await toca(/No veo/); assert.match(r.txt, /qué \*agencia Shalom/);
  r = await di(T, 'gracias'); assert.match(pedido(T).agenciaShalom, /^SUNAMPE CO/); r = await di(T, 'pueblo nuevo'); assert.match(r.txt, /irá a \*CHINCHA PUEBLO NUEVO \(.*\*[\s\S]*Solo falta tu seña/); assert.match(pedido(T).agenciaShalom, /^CHINCHA PUEBLO/); assert.match(dueno(), /cambió su agencia/);
  // Lista de agencias: las de su distrito primero, más páginas, cambiarla, y quien no la ve
  const pide = async (dis, pr, dep) => { T = `51911000${k3++}`; await di(T, 'quiero 2 sprays'); await di(T, 'Provincia'); r = await di(T, `Nombre: Rosa Prueba Ficticia\nDNI: 11112222\nDistrito: ${dis}\nProvincia: ${pr}\nDepartamento: ${dep}\nCelular: 900011122`); assert.strictEqual(r.length, 1); return r; };
  await pide('Cerro Colorado', 'Arequipa', 'Arequipa'); { const vistas = []; let pag = 0; // recorre todas las páginas
    for (;;) { vistas.push(...opciones(r[0]).filter((f) => /^ag:\d+$/.test(f.id)).map((f) => f.id)); if (!opciones(r[0]).some((f) => /Ver más/.test(f.title))) break; r = await toca(/Ver más/); pag++; }
    const todas = require('../src/agencias').TODAS.filter((a) => a.provincia === 'Arequipa').length; assert.strictEqual(vistas.length, todas); assert.strictEqual(new Set(vistas).size, todas); assert.ok(pag >= 2); }
  r = await toca(/No veo/); assert.match(r.txt, /nombre o la dirección/); r = await di(T, 'no sé'); assert.match(r.txt, /casi listo/); assert.strictEqual(pedido(T).agenciaShalom, 'Por confirmar');
  r = await di(T, '🏪 Cambiar agencia', { boton: 'cambiar_agencia' }); r = await di(T, 'X', { opcion: opciones(r[0])[1].id }); assert.match(r.txt, /irá a \*.*Cerro Colorado, Arequipa/); assert.match(dueno(), /cambió su agencia/); assert.strictEqual(pedido(T).cambiaAgencia, false); assert.strictEqual(db.pedidosPorTelefono(T).length, 1);
  await pide('Cangallo', 'Cangallo', 'Ayacucho'); assert.match(r.txt, /No veo una en \*Cangallo\*.*las del departamento de \*Ayacucho/); assert.match(opciones(r[0])[0].description, /^Ayacucho, Huamanga/);
  await pide('Talavera', 'Andahuaylas', 'Apurimac'); r = await toca(/ANDAHUAYLAS/); assert.match(r.txt, /casi listo[\s\S]*Agencia: \*ANDAHUAYLAS \(/); assert.match(dueno(), /agencia: ANDAHUAYLAS/); r = await di(T, 'X', { opcion: 'ag:mas:999' }); assert.match(r.txt, /quieres recogerlo/);
  await pide('Xyz', 'Abcde', ''); assert.match(r.txt, /agencia Shalom más cercana a ti/); assert.strictEqual(opciones(r[0]).length, 0);
  // Una agencia de otra provincia nunca se da por segura
  { const ag = require('../src/agencias'), hu = { distrito: 'Huacho', provincia: 'Huaura', departamento: 'Lima' }, asc = { distrito: 'Ascope', provincia: 'Ascope', departamento: 'La Libertad' };
    for (const [x, d] of [['Salaverry', hu], ['AV SALAVERRY', { distrito: 'Hualmay', provincia: 'LIMA', departamento: 'HUAURA' }], ['Óvalo Papal', asc]]) assert.strictEqual(ag.vincular(x, d).una, null, x);
    assert.match(ag.vincular('Óvalo Papal, Trujillo', asc).una.nombre, /OVALO PAPAL/); assert.match(ag.vincular('Salaverry, Jesús María', hu).una.nombre, /SALAVERRY/); assert.strictEqual(ag.buscar({ distrito: 'Hualmay', provincia: 'LIMA', departamento: 'HUAURA' }).nombre, 'Huaura');
    for (const a of ag.TODAS) { const u = ag.vincular(a.nombre, a).una; assert.ok(!u || u === a, a.nombre); }
    for (const a of ag.TODAS) for (const z of [hu, asc]) { const u = ag.vincular(a.nombre, z)?.una; assert.ok(!u || u.provincia === z.provincia || ag.vincular(a.nombre, z).una === a, a.nombre); } }
  T = `51911000${k3++}`; await di(T, 'quiero 2 sprays'); await di(T, 'Provincia'); r = await di(T, 'Nombre: Rosa Prueba Ficticia\nDNI: 11112222\nDistrito: Huacho\nProvincia: Huaura\nDepartamento: Lima\nAgencia: Salaverry\nCelular: 900011122'); assert.match(r.txt, /No ubico \*Salaverry\* entre las agencias de la provincia de \*Huaura/); assert.match(opciones(r[0])[0].description, /^Huacho/); assert.ok(opciones(r[0]).some((f) => /^Jesus Maria, Lima/.test(f.description)));
  T = '51911000398'; r = await di(T, 'SUNAMPE CO', { opcion: 'ag:3' }); assert.match(r.txt, /quedó a medias[\s\S]*Cuál promoción/);
  ok('Agencias Shalom: lista por zona, más páginas, cambiarla y lugares sin agencia');
  T = `51911000${k3++}`; await di(T, 'quiero 2 sprays'); r = await di(T, 'Lima o Callao'); assert.match(r.txt, /Dirección:\n📍 Distrito:\n📌 Referencia:\n📱/); assert.doesNotMatch(r.txt, /Agencia|Departamento|Excelente/);
  ok('Lima o provincia: se deduce del formulario y solo pregunta si el distrito existe en los dos lados');

  // El dueño confirma el pago con sus palabras; una negación o una pregunta no confirma
  const dueño = (t) => bot.mensajeCliente('51900000000', { texto: t });
  for (const [i, t] of ['Pago N', 'pagó N', '#N pagado', 'Confirmar pago del pedido N', 'Pagado N.', 'pagado #N'].entries()) {
    await llena(`Calle Dos ${i}`, 'Ate'); p = pedido(T); const num = p.numero;
    for (const no of ['no pagó N', '¿pagó N?', 'N no pagado', 'falta pago N']) { await dueño(no.replace('N', num)); assert.strictEqual(db.pedido(num).estado, 'pendiente_adelanto', no); }
    await dueño(t.replace('N', num)); assert.notStrictEqual(db.pedido(num).estado, 'pendiente_adelanto', t);
  }
  await dueño('Borrar pedido 5006'); assert.match(dueno(), /borrar prueba 5006/);
  ok('Pago confirmado a mano: "pago 5007", "5007 pagado"... y nunca con una negación o pregunta');

  // Con el pago confirmado: "gracias" no se contesta y las dudas le llegan al dueño, sin escribirle al cliente
  { await llena('Calle Tres 1', 'Ate'); p = pedido(T); await dueño(`pagado ${p.numero}`);
    const avisos = () => wa.enviados.filter((m) => m.to === '51900000000').length, libre = () => { delete db.get().marcas.dudaPagado?.[T]; };
    for (const x of ['Gracias', 'ok, muchas gracias 🙏', '👍', 'Listo gracias señorita', 'Perfecto, quedo atenta', '']) { const a = avisos(); r = await di(T, x); assert.strictEqual(r.length, 0, x); assert.strictEqual(avisos(), a, x); }
    for (const x of ['¿A qué hora llega?', '¿Cómo se usa?', 'Gracias, pero cambié de dirección', 'hola', 'gracias ¿y mi boleta?']) { libre(); r = await di(T, x); assert.strictEqual(r.length, 0, x); assert.ok(dueno().includes(`#${p.numero}`) && dueno().includes(x), x); }
    { const a = avisos(); r = await di(T, 'es urgente porfa'); assert.strictEqual(r.length, 0); assert.strictEqual(avisos(), a, 'varios seguidos, un aviso'); }
    libre(); r = await di(T, '', { esAudio: true }); assert.strictEqual(r.length, 0); assert.match(dueno(), /audio/);
    libre(); r = await di(T, '', { esImagen: true }); assert.strictEqual(r.length, 0); assert.match(dueno(), /foto/);
    r = await di(T, 'quiero ver las promociones'); assert.match(r.txt, /Cuál promoción/); venta.terminar(T);
    r = await di(T, 'me llegó roto'); assert.match(r.txt, /Lamentamos/); delete db.get().pausas[T];
    p.estado = 'esperando_saldo'; p.tipoEnvio = 'shalom'; db.guardarPedido(p); // guía enviada, todavía en camino
    for (const x of ['gracias', 'listo']) { r = await di(T, x); assert.strictEqual(r.length, 0, x); }
    libre(); r = await di(T, '¿cuándo llega?'); assert.strictEqual(r.length, 0); assert.match(dueno(), /cuándo llega/);
    for (const x of ['ya llegó a la agencia', '¿a qué cuenta pago?']) { libre(); r = await di(T, x); assert.strictEqual(r.length, 0, x); assert.ok(dueno().includes(x)); }
    for (const x of [['ya pagué'], ['', { esImagen: true, mediaId: 'X' }]]) { r = await di(T, ...x); assert.strictEqual(r.length, 0); assert.match(dueno(), /Le falta pagar[\s\S]*respóndeme: pagado/); }
    p.enAgencia = new Date().toISOString(); db.guardarPedido(p); r = await di(T, 'gracias'); assert.strictEqual(r.length, 0); r = await di(T, 'listo'); assert.match(r.txt, /esperando un Yape/); p.tipoEnvio = 'aliclik';
    p.estado = 'en_aliclik'; db.guardarPedido(p); r = await di(T, 'ya me llegó'); assert.strictEqual(p.estado, 'entregado'); assert.ok(r.length); r = await di(T, 'gracias'); assert.strictEqual(r.length, 0); r = await di(T, 'modo de uso'); assert.match(r.txt, /rociadas/);
    ok('Pedido pagado: "gracias" sin respuesta, dudas al dueño, y siguen reclamo, promociones, saldo y "ya me llegó"'); }

  // Cliente de antes de Zöe: S/ 10 menos desde su primer pedido por aquí; uno nuevo paga completo
  { const val = require('../src/vale'); Object.assign(vc, { nuevos: true, sal: 'prueba', antiguos: new Set(['911000501', '911000503', '911000599'].map((x) => val.huella(x, 'prueba'))) });
    T = '51911000501'; await di(T, 'hola'); r = await di(T, 'promociones'); assert.match(r.txt, /vale ZOE10 está activo[\s\S]*~S\/ 120~ \*S\/ 110\*/); await di(T, '2 sprays · S/ 110'); r = await di(T, form('Calle Uno 1', 'Ate')); assert.strictEqual(pedido(T).descuento, 10); assert.match(r.txt, /S\/ 90\.00/);
    await dueño(`pagado ${pedido(T).numero}`); r = await di(T, 'promociones'); assert.match(r.txt, /2 sprays: \*S\/ 120\*/, 'un solo uso');
    T = '51911000502'; await di(T, 'hola'); r = await di(T, 'promociones'); assert.match(r.txt, /2 sprays: \*S\/ 120\*/); assert.doesNotMatch(r.txt, /vale/); await di(T, '2 sprays · S/ 120'); await di(T, form('Calle Uno 1', 'Ate')); assert.ok(!pedido(T).descuento);
    T = 'PE.5550001'; await di(T, 'quiero 2 sprays'); r = await di(T, form('Calle Uno 1', 'Ate').replace('900011122', '911000503')); assert.strictEqual(pedido(T).descuento, 10, 'número oculto: por el celular del formulario'); assert.match(r.txt, /Descuento cliente ZÖE/);
    T = '51911000503'; await di(T, 'hola'); r = await di(T, 'promociones'); assert.doesNotMatch(r.txt, /vale/, 'no lo usa dos veces desde otro chat');
    vc.antiguos = new Set(); vc.nuevos = false; ok('Vale de clientes antiguos: por su número o el del formulario, un solo uso; los nuevos pagan completo'); }

  // Guía: 110 con vale − seña 20 = 90; envío 8 (total de la guía) → transfiere 82. El envío se descuenta una sola vez
  for (const [i, cap] of ['8', '', ''].entries()) { T = '5191100060' + (i + 1); await di(T, 'quiero 2 sprays para provincia'); await di(T, 'Rosa Prueba Ficticia, 11112222, 900011144, Sunampe, Chincha'); await di(T, 'Shalom Sunampe'); p = pedido(T); p.descuento = 10; db.guardarPedido(p);
    await bot.mensajeCliente('51900000000', { texto: `pagado ${p.numero}` }); n = wa.enviados.length; await bot.mensajeCliente('51900000000', { texto: `${p.numero} ${cap}`.trim(), esImagen: true, mediaId: 'X' });
    const suyos = () => wa.enviados.slice(n).filter((m) => m.to === T);
    if (i) { assert.strictEqual(suyos().length, 0, 'sin el monto, la guía espera'); assert.match(dueno(), /todavía no se la mandé/); assert.strictEqual(pedido(T).estado, 'por_enviar_shalom'); await bot.mensajeCliente('51900000000', { texto: i === 1 ? `${p.numero} 8` : 'S/ 8' }); }
    { r = suyos(); assert.strictEqual(r.length, 1); assert.ok(r[0].image.caption.length <= 1024); assert.match(cuerpo(r[0]), /clave de recojo\*, ese saldo tiene que estar \*pagado\*[\s\S]*voucher[\s\S]*904880076[\s\S]*BANCO PRUEBA/); assert.doesNotMatch(JSON.stringify(r), /qr\.png|pago\.jpg/); assert.ok(!pedido(T).guiaPendiente); assert.match(cuerpo(r[0]), /Total de tu pedido: S\/ 110\.00\nMenos tu adelanto: − S\/ 20\.00\n[^\n]*− S\/ 8\.00[\s\S]*Saldo por pagar: S\/ 82\.00\*/); assert.match(dueno(), /S\/ 110\.00 − S\/ 20\.00 de adelanto − S\/ 8\.00 de envío = \*S\/ 82\.00\*/); assert.strictEqual(bot.montoEsperado(pedido(T)), 82); } }
  ok('Guía: la cuenta del restante menos el envío, para el cliente y para el dueño');

  // Libro de regalo: apagado no se nombra; encendido, solo con el total pagado y la foto o video de su mascota
  { const li = cfg.libro, duenoN = '51900000000', doc = (m) => m.type === 'document'; cfg.publicUrl = 'https://bot.ejemplo.com';
    const manda = async (t, x = {}) => { const a = wa.enviados.length; await bot.mensajeCliente(duenoN, { texto: t, ...x }); return wa.enviados.slice(a).filter((m) => m.to === T); };
    const shalom = async (tel) => { T = tel; await di(T, 'quiero 2 sprays para provincia'); await di(T, 'Rosa Prueba Ficticia, 11112222, 900011155, Sunampe, Chincha'); await di(T, 'Shalom Sunampe'); p = pedido(T); await manda(`pagado ${p.numero}`); const g = await manda(`${p.numero} 8`, { esImagen: true, mediaId: 'X' }); assert.doesNotMatch(cuerpo(g[0]), /libro/); return manda(`pagado ${p.numero}`); };
    r = await shalom('51911000801'); assert.doesNotMatch(r.map(cuerpo).join(), /libro/); await manda(`libro ${p.numero}`); assert.match(dueno(), /apagado/);
    li.activo = true; li.clave = ''; assert.ok(!require('../src/libro').activo(), 'sin la clave no se ofrece');
    const original = [li.archivo, li.clave], prueba = path.join(os.tmpdir(), `libro-${process.pid}`); li.clave = 'ab'.repeat(32); fs.writeFileSync(prueba, require('../src/libro').cifrar(Buffer.from('%PDF prueba'), li.clave)); li.archivo = path.relative('contenido', prueba);
    assert.strictEqual(require('../src/libro').archivo().toString(), '%PDF prueba'); assert.ok(!fs.readFileSync(prueba).includes('%PDF')); assert.ok(!fs.readdirSync('contenido').some((f) => f.endsWith('.pdf')), 'el libro no va abierto en el repositorio público');
    r = await di('51911000802', 'promociones'); assert.match(r.txt, /De regalo con tu compra.*gatos\* \*GRATIS\*\n📸 Cuando recibas/); assert.match(JSON.stringify(wa.enviados.at(-1)), /promociones-libro\.jpg/); for (const f of ['', '-con-vale', '-con-vale-guardado']) assert.ok(fs.existsSync(`contenido/promociones${f}-libro.jpg`)); assert.strictEqual(r.length, 1); li.precio = 70; r = await di('51911000802', 'promociones'); assert.match(r.txt, /gatos\* ~S\/ 70~ \*GRATIS\*/); assert.strictEqual(r.length, 1); li.precio = 0;
    r = await di('51911000801', '', { esVideo: true }); assert.ok(!r.some(doc), 'no se le ofreció: no lo recibe solo');
    r = await shalom('51911000803'); assert.match(r.map(cuerpo).join(), /Clave|clave/); assert.match(cuerpo(r[0]), /Cuando recojas tu producto, mándame.*foto o video/);
    // De día solo se juntan: ni el cliente ni el dueño reciben nada
    const lib = require('../src/libro'), foto = { esImagen: true, mediaId: 'X' }, num = {}, calla = async (x) => { n = wa.enviados.length; await bot.mensajeCliente(T, { texto: '', ...x }); assert.strictEqual(wa.enviados.length, n); };
    const noche = Date.parse(new Date(Date.now() - 5 * 3600e3).toISOString().slice(0, 10) + 'T20:05:00-05:00'); num.voucher = p.numero;
    await calla(foto); assert.ok(db.pedido(num.voucher).libroRecibido.dudosa, 'recién pagó: puede ser su voucher');
    await shalom('51911000804'); num.video = pedido(T).numero; await calla({ esVideo: true }); assert.ok(!pedido(T).libroRecibido.dudosa);
    await shalom('51911000805'); num.foto = pedido(T).numero; p = pedido(T); p.saldoPagado = new Date(Date.now() - 13 * 3600e3).toISOString(); db.guardarPedido(p); for (let k = 0; k < 4; k++) await calla(foto); p = pedido(T); assert.strictEqual(p.libroRecibido.fotos.length, 3); assert.ok(!p.libroRecibido.dudosa);
    assert.ok(fs.existsSync(path.join(lib.carpeta(), p.libroRecibido.fotos[0]))); assert.ok(!lib.carpeta().startsWith(cfg.guiasDir), 'las fotos no quedan en un enlace'); const guardadas = p.libroRecibido.fotos;
    // Contra entrega: puede mandarla antes de que se marque entregado
    T = '51911000806'; await di(T, 'quiero 1 spray para Lima'); await di(T, 'Rosa Prueba Ficticia, 11112222, 900011166, Calle Uno 1, Ate'); p = pedido(T); num.lima = p.numero; await manda(`pagado ${p.numero}`); await manda(`libro ${p.numero}`); assert.match(dueno(), /todavía no está pagado/);
    p = pedido(T); p.estado = 'en_aliclik'; db.guardarPedido(p); await calla(foto);
    await di(T, 'mira a mi perrito', foto); assert.match(dueno(), /con este texto: "mira a mi perrito"/);
    await shalom('51911000807'); num.sin = pedido(T).numero; await shalom('51911000808'); num.tarde = pedido(T).numero; await calla({ esVideo: true }); db.get().ultimoMensaje[T] = new Date(Date.now() - 25 * 3600e3).toISOString();
    // El resumen: desde las 8 p. m., una vez al día y solo si hay algo nuevo
    n = wa.enviados.length; assert.strictEqual(await lib.revisar(noche - 600e3), 0); db.get().ultimoMensaje[duenoN] = new Date().toISOString(); assert.strictEqual(await lib.revisar(noche), 5); assert.strictEqual(await lib.revisar(noche + 600e3), 0);
    assert.strictEqual(wa.enviados.length, n + 1); m = wa.enviados.at(-1); assert.ok(doc(m)); assert.ok(m.document.id && !m.document.link, 'sin enlace público'); assert.match(m.document.caption, /5 clientes mandaron[\s\S]*2 por revisar/); const ej = m.document.caption.match(/ejemplo: \*([\d ]+)\*/)[1]; assert.ok(ej.endsWith(' 00') && ej.includes(num.foto) && !ej.includes(num.voucher) && !ej.includes(num.lima));
    db.get().libroResumen = ''; assert.strictEqual(await lib.revisar(noche + 86400e3), 0, 'sin nada nuevo no insiste'); await manda('libros'); assert.ok(doc(wa.enviados.at(-1)));
    const hoja = await lib.pdf(lib.pendientes(), noche); assert.strictEqual(hoja.subarray(0, 4).toString(), '%PDF'); if (process.env.VER_PDF) fs.writeFileSync(process.env.VER_PDF, hoja);
    // Su lista: sin el 00 no sale nada; con 00 le llega a cada uno, una sola vez
    const lista = async (t) => { const a = wa.enviados.length; await bot.mensajeCliente(duenoN, { texto: t }); return wa.enviados.slice(a).filter(doc); };
    assert.strictEqual((await lista(`${num.video} ${num.foto}`)).length, 0); assert.match(dueno(), /Repite la lista con \*00\*/);
    r = await lista(`${num.video}, ${num.foto}\n#${num.lima} ${num.sin} ${num.tarde} 9999 00`); assert.deepStrictEqual(r.map((m) => m.to), ['51911000804', '51911000805']); assert.match(r[0].document.caption, /Gracias por compartir[\s\S]*libro digital[\s\S]*sin pedirte permiso/); assert.ok(r[0].document.id && !r[0].document.link);
    assert.match(dueno(), new RegExp(`enviado a 2:\\* #${num.video}, #${num.foto}\n.*24 h.*#${num.tarde}\n.*entregados.*#${num.lima}\n.*No tengo su foto.*#${num.sin}\\.[^\n]*\n.*No encuentro: #9999`));
    assert.ok(!guardadas.some((f) => fs.existsSync(path.join(lib.carpeta(), f))), 'al entregar se borran sus fotos');
    r = await lista(`${num.foto} 00`); assert.strictEqual(r.length, 0); assert.match(dueno(), /Ya lo tenían/);
    T = '51911000805'; r = await di(T, '', foto); assert.strictEqual(r.length, 0, 'después del libro no se le responde más');
    T = '51911000808'; r = await di(T, 'hola'); assert.strictEqual(r.filter(doc).length, 1, 'sale cuando vuelve a escribir'); r = await di(T, 'gracias'); assert.ok(!r.some(doc));
    T = '51911000806'; r = await manda(`entregado ${num.lima}`); assert.strictEqual(r.length, 1); assert.ok(cuerpo(r[0]).length <= 1024); r = await lista(`${num.lima} 00`); assert.strictEqual(r.length, 1); r = await di(T, '', foto); assert.strictEqual(r.length, 0);
    await manda(`libro ${num.sin}`); assert.match(dueno(), /Libro enviado/);
    // El libro solo, a S/ 70: no es un pedido de sprays, no pide foto de la mascota y sale cuando el dueño confirma
    li.precio = 70; const pide = '¡Hola ZÖE-PET! Quiero comprar el libro digital "Manual de primeros auxilios para perros y gatos" a S/ 70.';
    T = '51911000810'; r = await di(T, pide); assert.strictEqual(r.length, 1); assert.match(r.txt, /Libro digital en PDF: \*S\/ 70\*[\s\S]*Yape o Plin[\s\S]*captura[\s\S]*gratis/); assert.deepStrictEqual(casillas(r[0]), ['🔥 Ver promociones']); assert.ok(!pedido(T));
    r = await di(T, '', foto); assert.match(r.txt, /Apenas confirmemos tu pago/); assert.ok(!r.some(doc)); assert.match(dueno(), /\*L1\*: 51911000810 mandó su pago[\s\S]*\*libro L1\*/); r = await di(T, '', foto); assert.strictEqual(r.length, 0);
    db.get().pagosSinPedido.push({ monto: 70, nombre: 'Prueba Ficticia', recibido: new Date().toISOString() }); n = db.get().pagosSinPedido.length; r = await manda('libro L1'); assert.strictEqual(r.length, 1); assert.ok(doc(r[0]) && r[0].document.id); assert.match(r[0].document.caption, /Gracias por tu compra/); assert.strictEqual(db.get().pagosSinPedido.length, n - 1);
    r = await manda('libro l1'); assert.strictEqual(r.length, 0); assert.match(dueno(), /ya tenía su libro/); r = await di(T, 'muchas gracias'); assert.strictEqual(r.length, 0); r = await di(T, 'promociones'); assert.match(r.txt, /nuestras promociones/);
    T = '51911000811'; r = await di(T, '¿cuánto cuesta el libro?'); assert.match(r.txt, /S\/ 70/); r = await di(T, '🔥 Ver promociones', { boton: 'precios' }); assert.match(r.txt, /nuestras promociones/); await di(T, 'quiero 1 spray para Lima'); r = await di(T, 'Rosa Prueba Ficticia, 11112222, 900011177, Calle Uno 1, Ate'); assert.ok(pedido(T)); await di(T, '', foto); assert.doesNotMatch(dueno(), /\*L2\*/, 'su comprobante es el del pedido');
    for (const x of ['quiero comprar el spray y el libro', '¿el libro es gratis?', 'quiero mi libro', 'el manual de regalo cuánto cuesta', 'quiero comprar 2 sprays']) assert.ok(!lib.quiereComprar(x), x);
    li.precio = 0; assert.ok(!lib.quiereComprar(pide));
    li.activo = false; [li.archivo, li.clave] = original; fs.rmSync(prueba); }
  ok('Libro de regalo: apagado, resumen de la noche, lista con 00, una sola vez, Shalom y contra entrega');

  // 6. Varios mensajes seguidos: una sola respuesta
  require('../src/config').esperaDatosMs = 60; T = '51911000040';
  await di(T, 'quiero 1 spray para provincia'); n = wa.enviados.length;
  for (const x of ['Maria Angela Salas Vasquez', '70362620', '987111222', 'Chincha Alta', 'Chincha']) await bot.mensajeCliente(T, { texto: x });
  assert.strictEqual(wa.enviados.length, n); await new Promise((s) => setTimeout(s, 120));
  assert.strictEqual(wa.enviados.length, n + 1); assert.match(cuerpo(wa.enviados.at(-1)), /qué agencia Shalom quieres/);
  ok('Datos en 5 mensajes seguidos → una sola respuesta');
  log('\nVenta por chat: todas las pruebas pasaron ✅'); process.exit(0);
})().catch((e) => { log('✖', e); process.exit(1); });
