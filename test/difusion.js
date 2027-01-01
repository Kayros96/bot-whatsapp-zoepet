// Campaña a clientes antiguos, con celulares inventados y sin WhatsApp real
const fs = require('fs'), path = require('path'), os = require('os'), assert = require('assert'), crypto = require('crypto');
const sal = 'sal-de-prueba', h = (c) => crypto.createHmac('sha256', sal).update(c).digest('hex').slice(0, 10);
const tels = Array.from({ length: 230 }, (_, i) => `519110${String(i).padStart(5, '0')}`);
Object.assign(process.env, { DRY_RUN: 'true', DATA_FILE: path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dif-')), 'db.json'), OWNER_PHONE: '51900000000', PUBLIC_URL: 'https://bot.ejemplo.com',
  PANEL_CLAVE: 'x', VALE_NUEVOS: 'true', VALE_ACTIVO: 'true', VALE_ANTIGUOS: tels.map((t) => h(t.slice(-9))).join(''), VALE_ANTIGUOS_SAL: sal, DIFUSION_CLAVE: 'c'.repeat(30), SHEETS_WEBHOOK_URL: '' });
const log = console.log; console.log = (...a) => { if (!/^\[/.test(String(a[0]))) log(...a); };
const wa = require('../src/whatsapp'), db = require('../src/db'), dif = require('../src/difusion'), bot = require('../src/bot'), app = require('../src/index');
const plantillas = () => wa.enviados.filter((m) => m.type === 'template');
const lima = (dia, hora) => Date.parse(`2027-01-${dia}T${hora}:00-05:00`);
const ok = (m) => log('✔', m);
(async () => {
  const srv = app.listen(0), url = `http://127.0.0.1:${srv.address().port}`;
  const post = (ruta, body, clave) => fetch(url + ruta, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(clave ? { 'x-clave': clave } : {}) }, body: JSON.stringify(body) });
  const clientes = tels.map((tel, i) => ({ tel, nombre: 'Rosa', bloque: Math.floor(i / 100) + 1 }));
  assert.strictEqual((await post('/api/difusion/lista', { clientes })).status, 404);
  assert.deepStrictEqual(await (await post('/api/difusion/lista', { clientes: [...clientes, clientes[0], { tel: '123', nombre: 'X', bloque: 1 }] }, 'c'.repeat(30))).json(), { cargados: 230 });
  ok('La lista solo se carga con su clave; descarta repetidos y números malos');

  assert.strictEqual(await dif.revisar(lima('04', '11:00')), 0); assert.match(await dif.comando(['bloque', '1']), /Primero haz la prueba/);
  ok('Apagada no envía nada, y no se enciende sin una prueba');

  const d = db.get(); d.difusion.probada = 'x'; wa.cuentaWaba = async () => 'W'; wa.graph = async () => ({ data: [{ name: dif.PLANTILLA, status: 'APPROVED' }] });
  d.sinPromociones = { [tels[0]]: 'x' }; d.pedidos['5001'] = { numero: '5001', telefono: 'PE.1', celularDeclarado: tels[1], estado: 'por_enviar_shalom', creado: '2027-01-01' };
  d.ultimoMensaje[tels[2]] = new Date(lima('04', '09:00')).toISOString();
  for (const x of [['bloque'], ['bloque', '9'], ['bloque', 'todos'], ['bloque', '1', '2'], ['iniciar']]) { await dif.comando(x); assert.strictEqual(d.difusion.activa, false, x.join(' ')); }
  assert.match(await dif.comando(['bloque', '1']), /Autorizaste el \*bloque 1/); assert.match(await dif.comando(['bloque', '2']), /Todavía está saliendo el bloque 1/);
  assert.strictEqual(await dif.revisar(lima('04', '08:00')), 0); assert.strictEqual(await dif.revisar(lima('04', '20:30')), 0);
  assert.strictEqual(await dif.revisar(lima('04', '10:05')), 97); assert.strictEqual(d.difusion.activa, false); assert.match(wa.enviados.at(-1).text.body, /Terminó el \*bloque 1[\s\S]*salté a 3[\s\S]*campaña bloque 2/);
  for (const dia of ['04', '05', '06', '07']) assert.strictEqual(await dif.revisar(lima(dia, '11:00')), 0);
  assert.ok(plantillas().every((m) => tels.indexOf(m.to) < 100 && tels.indexOf(m.to) > 2));
  ok('Un comando = un solo bloque: al terminar se apaga y los días siguientes no sale nada');
  await dif.comando(['bloque', '2']); assert.strictEqual(await dif.revisar(lima('04', '12:00')), 3); assert.strictEqual(d.difusion.activa, true); assert.strictEqual(await dif.revisar(lima('05', '10:05')), 97); assert.strictEqual(d.difusion.activa, false);
  await dif.comando(['bloque', '3']); assert.strictEqual(await dif.revisar(lima('06', '10:05')), 30); assert.match(wa.enviados.at(-1).text.body, /último bloque/);
  { const t17 = '51977000017'; d.difusion.clientes.push({ tel: t17, nombre: 'Luz', bloque: 17 }); const k = wa.enviados.length; assert.match(await dif.comando(['bloque', '17']), /falta aprobar su mensaje/); assert.strictEqual(d.difusion.activa, false);
    Object.assign(d.difusion, { activa: true, bloque: 17 }); assert.strictEqual(await dif.revisar(lima('07', '11:00')), 0); assert.strictEqual(wa.enviados.length, k); d.difusion.activa = false; d.difusion.clientes.pop(); ok('Los bloques 17 en adelante no se pueden enviar todavía'); }
  d.ultimoMensaje[tels[2]] = '2026-12-01T00:00:00Z'; // ya no está conversando
  await dif.comando(['bloque', '1']); assert.strictEqual(await dif.revisar(lima('08', '10:05')), 1, 'solo quien estaba conversando');
  assert.strictEqual(new Set(plantillas().map((m) => m.to)).size, plantillas().length); assert.match(await dif.comando(['bloque', '3']), /no queda nadie/);
  ok('Máximo 100 por día aunque autorice dos bloques; una sola vez a cada uno');

  const c = plantillas()[0].template.components; assert.match(c[0].parameters[0].image.link, /contenido\/vale-descuento\.jpg/); assert.strictEqual((await fetch(url + '/contenido/vale-descuento.jpg')).status, 200); assert.strictEqual(c[1].parameters[0].text, 'Rosa'); assert.deepStrictEqual(c.slice(2).map((b) => b.parameters[0].payload), [dif.SI, dif.NO]);
  const toca = async (from, payload, id) => { const n = wa.enviados.length; const r = await post('/whatsapp', { entry: [{ changes: [{ value: { messages: [{ from, type: 'button', button: { payload, text: 'x' }, context: { id } }] } }] }] }); assert.strictEqual(r.status, 200); await new Promise((s) => setTimeout(s, 50)); return wa.enviados.slice(n).filter((m) => (m.to || m.recipient) === from); };
  let r = await toca(tels[5], dif.SI); assert.strictEqual(r.length, 1); assert.match(r[0].interactive.body.text, /de vuelta, Rosa!/); assert.match(JSON.stringify(r[0].interactive.action), /S\/ 90.*S\/ 110.*S\/ 140/); assert.ok(!d.permisos?.[tels[5]], 'usar el vale no es aceptar promociones');
  r = await toca(tels[6], dif.NO); assert.strictEqual(r.length, 1); assert.match(r[0].text.body, /No te enviaremos más/); assert.ok(d.sinPromociones[tels[6]]);
  d.difusion.enviados[tels[7]].id = 'wamid.7';
  r = await toca('PE.777', dif.SI, 'wamid.7'); assert.match(JSON.stringify(r[0].interactive.action), /S\/ 90/); assert.strictEqual(d.difusion.enviados[tels[7]].respuesta, 'si');
  assert.match(r[0].interactive.body.text, /hasta el \d\d\/\d\d\/2027/); assert.match(r[0].interactive.header.image.link, /promociones-con-vale\.jpg/); assert.strictEqual(d.vales['PE.777'].hasta, d.vales[tels[7]].hasta);
  d.vales[tels[8]].hasta = '2026-12-31'; r = await toca(tels[8], dif.SI); assert.match(r[0].interactive.body.text, /ya venció/); assert.match(JSON.stringify(r[0].interactive.action), /S\/ 100/);
  const V = require('../src/vale'); V.reconocer('PE.888', tels[8]); assert.strictEqual(V.monto('PE.888'), 0); assert.strictEqual(V.monto(tels[0]), 0); V.reconocer(tels[0]); assert.strictEqual(V.de(tels[0]).hasta, undefined);
  ok('El vale dura 1 mes desde el envío, también con número oculto; vencido → precio normal');
  ok('Sí → un mensaje con su precio de cliente, también con número oculto; No → queda anotado');

  await dif.alEstado({ id: 'wamid.7', status: 'read' }); await dif.alEstado({ id: 'wamid.7', status: 'delivered' }); assert.strictEqual(d.difusion.enviados[tels[7]].estado, 'leido');
  d.difusion.activa = true; await dif.alEstado({ id: 'wamid.7', status: 'failed', errors: [{ code: 131042, title: 'pago' }] }); assert.strictEqual(d.difusion.activa, false);
  const real = wa.enviarPlantilla; dif.cargar([{ tel: '51922000001', nombre: 'Ana', bloque: 1, agencia: 77 }, { tel: '51922000002', nombre: 'Eva', bloque: 1 }]); d.difusion.activa = true; d.difusion.bloque = 1;
  assert.deepStrictEqual(['51922000001', '922000001', '51922000002', 'PE.1', ''].map(dif.agenciaDe), [77, 77, 0, 0, 0]);
  wa.enviarPlantilla = async () => ({ error: { code: 131042, message: 'pago' } }); await dif.revisar(lima('07', '11:00')); assert.strictEqual(d.difusion.activa, false); assert.ok(!d.vales['51922000001']); assert.ok(!d.difusion.enviados['51922000001'] && !d.difusion.enviados['51922000002']);
  wa.enviarPlantilla = real;
  ok('Si Meta avisa un problema de pago o de límite, se frena sola y no pierde clientes');

  const nf = require('../src/noFunciono'), cliente = tels[20], nuevo = '51944000001';
  for (const t of ['Ya compré y no me funcionó', 'no le hizo nada', 'No le sirvió a mi perrita', 'sigue igual', 'no vi ningún cambio', 'No funciona', 'no me a funcionado', 'mi perro sigue rascándose', 'plata botada']) assert.ok(nf.loDice(cliente, t), t);
  for (const t of ['no me funciona el QR', 'el link no funciona', '¿y si no le funciona?', 'he probado otras cremas y no le funcionó', 'no me sirve esa agencia', 'sí, le funcionó muy bien', 'hola']) assert.ok(!nf.loDice(cliente, t), t);
  for (const t of ['no le funciona nada', 'sigue rascándose', 'el veterinario no le sirvió']) assert.ok(!nf.loDice(nuevo, t), t);
  assert.ok(nf.loDice(nuevo, 'ya les compré y no funcionó'));
  const dice = async (from, body, id) => { const n = wa.enviados.length; await post('/whatsapp', { entry: [{ changes: [{ value: { messages: [{ from, type: 'text', text: { body }, context: { id } }] } }] }] }); await new Promise((s) => setTimeout(s, 50)); return wa.enviados.slice(n); };
  let z = await dice(cliente, 'Hola, ya compré y no me funcionó'); assert.strictEqual(z.length, 2); assert.match(z[0].text.body, /No te enviaremos más promociones/); assert.match(z[1].text.body, /No le funcionó[\s\S]*en rojo/); assert.ok(d.sinPromociones[cliente]);
  const fila = () => require('../src/clientes').filas().find((f) => f[0] === cliente)[12]; assert.strictEqual(fila(), 'No: no le funcionó');
  assert.strictEqual((await dice(cliente, 'no me funcionó')).length, 0);
  d.difusion.enviados[tels[21]].id = 'wamid.21'; z = await dice('PE.21', 'no le hizo nada, ya lo usé', 'wamid.21'); assert.ok(nf.marcado(tels[21])); assert.strictEqual(d.difusion.enviados[tels[21]].respuesta, 'no le funcionó');
  assert.strictEqual(dif.excluido('51922000001', Date.now()), ''); await bot.mensajeCliente('51900000000', { texto: 'No funcionó 922000001' }); assert.match(wa.enviados.at(-1).text.body, /en rojo/); assert.strictEqual(dif.excluido('51922000001', Date.now()), 'ya respondió');
  ok('"No me funcionó": una respuesta, aviso al dueño, sin más promociones y marcado para la hoja; no se confunde con el QR, otras cremas o dudas');

  const P = '51933000001'; d.pedidos['5008'] = { numero: '5008', telefono: P, nombre: 'Juan Prueba', estado: 'por_enviar_shalom', creado: '2027-01-01' }; d.vales[P] = { desde: '2027-01-01', origen: 'entrega', pedido: '5008' };
  db.registrarMensajeEntrante(P); const k = wa.enviados.length; await bot.mensajeCliente('51900000000', { texto: 'Campaña prueba 5008' });
  const q = wa.enviados.slice(k); assert.strictEqual(q.length, 2); assert.strictEqual(q[0].to, P); assert.match(q[0].interactive.body.text, /Hola, Juan[\s\S]*1 mes/); assert.match(q[0].interactive.header.image.link, /vale-descuento/); assert.match(q[1].text.body, /Prueba enviada al celular del #5008/);
  r = await toca(P, q[0].interactive.action.buttons[0].reply.id); assert.match(r[0].interactive.body.text, /de vuelta, Juan[\s\S]*hasta el/); assert.match(JSON.stringify(r[0].interactive.action), /S\/ 90/); assert.ok(!d.difusion.enviados[P]); assert.strictEqual(d.difusion.activa, false);
  ok('"campaña prueba 5008": solo a ese celular, con el mismo mensaje, sin encender la campaña');

  const n = wa.enviados.length; await bot.mensajeCliente('51900000000', { texto: 'Campaña parar' }); assert.match(wa.enviados.at(-1).text.body, /Campaña parada/); assert.strictEqual(wa.enviados.length, n + 1);
  ok('"campaña parar" desde el número del dueño');
  srv.close(); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
