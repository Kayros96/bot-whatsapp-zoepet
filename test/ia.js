// IA para preguntas libres, con un Claude de mentira (no gasta ni escribe a nadie)
const fs = require('fs'), path = require('path'), os = require('os'), assert = require('assert'), http = require('http');
Object.assign(process.env, {
  DRY_RUN: 'true', DATA_FILE: path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ia-')), 'db.json'), OWNER_PHONE: '51900000000',
  YAPE_NUMERO: '904880076', YAPE_TITULAR: 'Titular Prueba', PUBLIC_URL: 'https://bot.ejemplo.com', ESPERA_DATOS_MS: '0', SHEETS_WEBHOOK_URL: '',
  IA_ACTIVA: '', IA_API_KEY: 'prueba', IA_ESPERA_MS: '20', ANTHROPIC_BASE_URL: 'http://127.0.0.1:4997',
});
const pedidos = []; let sale = {}, estado = 200, stop = 'end_turn';
const srv = http.createServer((req, res) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => {
  pedidos.push(JSON.parse(b)); res.writeHead(estado, { 'content-type': 'application/json' });
  res.end(JSON.stringify(estado !== 200 ? { type: 'error', error: { type: 'authentication_error', message: 'x' } } : { id: 'm', type: 'message', role: 'assistant', model: 'x', stop_reason: stop,
    content: [{ type: 'thinking', thinking: '', signature: 's' }, { type: 'text', text: JSON.stringify(sale) }], usage: { input_tokens: 200, output_tokens: 300, cache_read_input_tokens: 4000, cache_creation_input_tokens: 0 } }));
}); }).listen(4997);
const log = console.log; for (const k of ['log', 'warn', 'error']) console[k] = () => {};
const cfg = require('../src/config'), bot = require('../src/bot'), wa = require('../src/whatsapp'), db = require('../src/db'), ia = require('../src/ia');
const cuerpo = (m) => m.text?.body || m.interactive?.body?.text || m.image?.caption || '';
const botones = (m) => (m.interactive?.action?.buttons || []).map((b) => b.reply.title);
async function di(tel, texto) {
  const n = wa.enviados.length; await bot.mensajeCliente(tel, { texto });
  const t = wa.enviados.slice(n); return { suyos: t.filter((m) => m.to === tel), dueno: t.filter((m) => m.to === '51900000000').map(cuerpo).join('\n') };
}
const responde = (respuesta) => { sale = { accion: 'responder', respuesta }; };
const ok = (m) => log('✔', m);
(async () => {
  let r; const P = '¿lo puedo usar si mi perrita se baña mañana?', BUENA = 'Claro 🐾 Báñala primero, sécala bien y luego aplica las 2 rociadas.';
  responde(BUENA);
  r = await di('51922000001', P); assert.strictEqual(pedidos.length, 0); assert.match(r.dueno, /no sé responder/); assert.ok(r.suyos.some((m) => /se la pasé a una persona/.test(cuerpo(m))));
  ok('Apagada: no consulta y Zöe hace lo de siempre');

  cfg.ia.activa = true; const T = '51922000002';
  r = await di(T, P + ' mi dni es 45678912 y mi cel 987 654 321'); assert.strictEqual(r.suyos.length, 1); assert.ok(cuerpo(r.suyos[0]).includes(BUENA)); assert.match(cuerpo(r.suyos[0]), /Zöe/); assert.strictEqual(botones(r.suyos[0]).length, 3); assert.strictEqual(r.dueno, '');
  let q = pedidos.at(-1); assert.strictEqual(q.model, 'claude-haiku-5-5'); assert.strictEqual(q.system[0].cache_control.type, 'ephemeral'); assert.match(q.system[0].text, /2 rociadas[\s\S]*No diga|No digas/);
  assert.doesNotMatch(JSON.stringify(q.messages), /45678912|987 654 321|51922000002/, 'los datos personales no salen'); assert.match(q.messages.at(-1).content, /1 spray S\/ 100, 2 sprays S\/ 120, 3 sprays S\/ 150/);
  ok('Encendida: una sola respuesta con botones y sin datos personales');

  r = await di(T, 'y luego puede salir al patio?'); assert.doesNotMatch(cuerpo(r.suyos[0]), /Soy \*?Zöe/); assert.deepStrictEqual(pedidos.at(-1).messages.map((m) => m.role), ['user', 'assistant', 'user', 'system']); assert.strictEqual(pedidos.at(-1).system[0].text, q.system[0].text);
  ok('Recuerda la conversación y el texto fijo no cambia (caché)');

  let n = pedidos.length; const m0 = wa.enviados.length;
  await Promise.all(['mi perrita es viejita', 'tiene 14 años', 'la puedo bañar igual?'].map((x) => bot.mensajeCliente('51922000003', { texto: x })));
  assert.strictEqual(pedidos.length, n + 1); assert.match(pedidos.at(-1).messages[0].content, /viejita\ntiene 14 años\nla puedo/); assert.strictEqual(wa.enviados.slice(m0).filter((m) => m.to === '51922000003').length, 1);
  ok('Tres mensajes seguidos: una consulta y una respuesta');

  n = pedidos.length; await di(T, 'promociones'); await di(T, 'modo de uso'); await di(T, 'Hola'); assert.strictEqual(pedidos.length, n);
  ok('Botones, temas preparados y saludos no gastan IA');

  const H = '51922000004'; n = wa.enviados.length; const espera = bot.mensajeCliente(H, { texto: P }); (db.get().pausas ||= {})[H] = new Date(Date.now() + 3600e3).toISOString(); await espera;
  assert.strictEqual(wa.enviados.length, n); ok('Si una persona contesta mientras la IA piensa, Zöe calla');

  let i = 10; const nuevo = () => `519220000${++i}`;
  for (const mala of ['Te lo dejo en S/ 89 🐾', 'Cuesta 70 soles', 'Entra a https://otra.com', 'Yapea al 999 888 777', 'Con esto se cura, la cura seguro', 'Tienes 20% de descuento', 'x'.repeat(900), '']) {
    responde(mala); r = await di(nuevo(), P); assert.match(r.dueno, /no sé responder/, mala); assert.ok(!r.suyos.some((m) => mala && cuerpo(m).includes(mala)), mala);
  }
  for (const buena of ['Son 2 frascos por S/ 120 💜', 'No te puedo asegurar que se cure, pero ayuda a calmarla 💜']) assert.ok(ia.revisar(buena, [100, 120, 150]), buena);
  ok('Precios inventados, enlaces, cuentas y promesas de cura no salen');

  sale = { accion: 'persona', respuesta: '' }; r = await di(nuevo(), 'quisiera distribuirlo en mi veterinaria'); assert.match(r.dueno, /distribuirlo/); assert.ok(r.suyos.some((m) => /a una persona/.test(cuerpo(m))));
  sale = { accion: 'promociones', respuesta: '' }; r = await di(nuevo(), 'me animo, como hago'); assert.strictEqual(r.suyos.length, 1); assert.match(cuerpo(r.suyos[0]), /promoci/i);
  ok('Pasa a una persona o muestra las promociones');

  responde(BUENA); estado = 401; r = await di(nuevo(), P); assert.match(r.dueno, /no sé responder/); estado = 200;
  stop = 'refusal'; r = await di(nuevo(), P); assert.match(r.dueno, /no sé responder/); stop = 'end_turn';
  ok('Si la IA falla, Zöe sigue como siempre');

  const V = '51922000040'; await di(V, 'quiero 2 sprays para provincia'); r = await di(V, P); assert.ok(cuerpo(r.suyos[0]).includes(BUENA)); assert.ok(r.suyos.length >= 2); assert.match(pedidos.at(-1).messages.at(-1).content, /haciendo su pedido/); assert.strictEqual(r.dueno, '');
  ok('En medio de un pedido: responde y retoma el dato que faltaba');

  cfg.ia.maxPorCliente = 1; const L = nuevo(); await di(L, P); n = pedidos.length; await di(L, P + ' otra vez'); assert.strictEqual(pedidos.length, n); cfg.ia.maxPorCliente = 10;
  assert.ok(Math.abs(ia.costo({ input_tokens: 200, output_tokens: 300, cache_read_input_tokens: 4000 }) - 0.00021) < 1e-9);
  db.get().ia.gasto = { [Object.keys(db.get().ia.gasto)[0]]: { usd: cfg.ia.topeUsd, respuestas: 9 } }; n = pedidos.length;
  r = await di(nuevo(), P); assert.match(r.dueno, /llegó a su tope/); r = await di(nuevo(), P); assert.doesNotMatch(r.dueno, /llegó a su tope/); assert.strictEqual(pedidos.length, n);
  ok('Tope por cliente y tope de gasto del mes, con un solo aviso');

  db.get().ia.gasto = {}; await bot.mensajeCliente('51900000000', { texto: 'ia apagar' }); assert.match(cuerpo(wa.enviados.at(-1)), /IA apagada/); n = pedidos.length; await di(nuevo(), P); assert.strictEqual(pedidos.length, n);
  await bot.mensajeCliente('51900000000', { texto: 'ia encender' }); assert.match(cuerpo(wa.enviados.at(-1)), /encendida/); await di(nuevo(), P); assert.strictEqual(pedidos.length, n + 1);
  ok('La dueña o el dueño la apaga y enciende por WhatsApp');
  log('\nIA: todas las pruebas pasaron ✅'); process.exit(0);
})().catch((e) => { log('✖', e); process.exit(1); });
