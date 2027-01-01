// Lógica principal del bot de ZÖE-PET
//
// Flujo de un pedido:
//   1. pendiente_adelanto  → el cliente yapea S/ 20 de adelanto (se descuenta del total)
//   2a. CONTRAENTREGA (Aliclik, zonas con cobertura):
//        por_subir_aliclik → en_aliclik → entregado   (el cliente paga el resto al courier)
//   2b. SHALOM (zonas sin cobertura):
//        por_enviar_shalom → esperando_saldo (guía enviada) → saldo_pagado (clave enviada) → entregado
//        saldo = total − adelanto − descuento Shalom (S/ 8, porque el cliente paga el flete)
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const config = require('./config');
const db = require('./db');
const wa = require('./whatsapp');
const shopify = require('./shopify');
const info = require('./info');
const venta = require('./venta');
const agencias = require('./agencias');
const libro = require('./libro');
const vale = require('./vale');
const permiso = require('./permiso');
const sorteo = require('./sorteo');
const difusion = require('./difusion');
const noFunciono = require('./noFunciono');
const { leerPedidoWhatsapp, faltantes, pedirDatos, completarDatos, MAPS } = require('./pedidoWhatsapp');
const { soles, normalizarTelefono } = require('./util');
const { leerGuia } = require('./leerGuia');
const { leerComprobante } = require('./leerComprobante');

const ahora = () => new Date().toISOString();
const ADELANTO = () => config.adelanto;

const ESTADOS = {
  pendiente_adelanto: 'Esperando adelanto',
  por_definir_envio: 'Adelanto pagado · elegir envío',
  por_subir_aliclik: 'Por subir a Aliclik',
  en_aliclik: 'En camino (Aliclik)',
  por_enviar_shalom: 'Por enviar por Shalom',
  esperando_saldo: 'Guía enviada · esperando saldo',
  saldo_pagado: 'Saldo pagado · listo para recoger',
  entregado: 'Entregado',
  devuelto: 'Devuelto',
  cancelado: 'Cancelado',
};

// Flete Shalom: el de la guía de ese pedido (S/ 8, 10…). Mientras no hay guía, se usa el estimado DESCUENTO_SHALOM.
const fleteShalom = (p) => (Number(p.flete) > 0 ? Number(p.flete) : config.descuentoShalom);
const descuentoDe = (p) => Number(p.descuento) || 0;
const saldoShalom = (p) => Math.max(0, p.total - ADELANTO() - descuentoDe(p) - fleteShalom(p));
const saldoContraentrega = (p) => Math.max(0, p.total - ADELANTO() - descuentoDe(p));

// Cuánto esperamos que nos yapee el cliente ahora mismo (o null si no esperamos pago)
function montoEsperado(p) {
  if (p.estado === 'pendiente_adelanto') return ADELANTO();
  if (p.estado === 'esperando_saldo') return saldoShalom(p);
  return null;
}
// Lo que falta pagar, descontando Yapes parciales del mismo cliente (ej. yapeó 90 y luego 2 para un saldo de 92)
const pagadoParcial = (p) => (p.parciales || []).filter((x) => x.etapa === p.estado).reduce((s, x) => s + Number(x.monto || 0), 0);
const faltaPagar = (p) => (montoEsperado(p) === null ? null : Math.round((montoEsperado(p) - pagadoParcial(p)) * 100) / 100);
function esperandoPago() {
  const limite = Date.now() - config.yape.horasPendiente * 3600e3;
  return db.todos().filter((p) => montoEsperado(p) !== null && Date.parse(p.esperaDesde || p.creado) > limite);
}

// ¿La dirección tiene contraentrega? null = no sabemos (decides tú)
// Cobertura: tarifario del courier por distrito (contenido/tarifas-lima.json).
// Lima/Callao con tarifa ≤ límite → contraentrega a domicilio. Tarifa mayor o fuera de Lima/Callao → agencia Shalom.
// Distrito de Lima que no está en la lista → lo decides tú (Canal en el Drive).
// Marca y consulta "ya le mandé X a este cliente hace menos de N horas". hace() devuelve true si toca mandarlo (y lo marca).
function hace(tel, que, horas) {
  const d = db.get(); d.marcas ||= {}; d.marcas[que] ||= {};
  const t = d.marcas[que][tel];
  if (t && Date.now() - Date.parse(t) < horas * 3600e3) return false;
  d.marcas[que][tel] = new Date().toISOString(); db.guardar();
  return true;
}
const PIE_FB = 'Página oficial y verificada de ZÖE-PET';
// Después de la compra: invitación a seguirnos en Facebook (botón que abre la página)
const botonFacebook = (tel, intro = '') => wa.enviarBotonUrl(tel,
  `${intro}📣 *¡Síguenos en Facebook!* Ahí compartimos nuestras *promociones*, *recomendaciones* para el cuidado de la piel de tu engreído y testimonios de otras familias 🐶🐱💜`,
  'Seguir en Facebook', config.facebookUrl, PIE_FB);
const OPCIONES = [
  ['precios', '🔥 Ver promociones', '1 por S/ 100 · 2 por S/ 120 · 3 por S/ 150'],
  ['pedido', '🛒 Hacer mi pedido', 'Elige tu promo y te lo separo por aquí'],
  ['info', 'Información', 'Qué es y para qué sirve'],
  ['uso', 'Modo de uso', 'Cómo y cuántas veces aplicarlo'],
  ['ficha', 'Ficha técnica', 'Ingredientes y beneficios'],
  ['envio', 'Envíos', 'Lima a domicilio · Provincia por Shalom'],
  ['oficial', 'Página oficial', 'Facebook verificado · producto original'],
];
const menu = (tel, texto) => wa.enviarLista(tel, texto, 'Ver opciones', OPCIONES);
// Las casillas que salen debajo de la bienvenida
const CASILLAS = [['precios', '🔥 Ver promociones'], ['uso', 'Modo de uso'], ['mas', 'Más opciones']];
// Saludo o primera pregunta de información: presentación completa en un solo mensaje (contenido/producto.json → bienvenida)
const bienvenida = (tel) => { info.presentacion(tel); const b = info.bienvenida(); return wa.enviarJunto(tel, b.texto, { foto: b.foto, botones: [['precios', '🔥 Ver promociones']] }); };
// Guarda lo que Zöe no supo responder, para mejorar sus respuestas (se ve en /panel/preguntas)
// Ej.: "solo me enviaron uno", "me tenían que mandar dos y solo veo una", "llegó roto", "no me llegó", "me falta un frasco"
const RE_RECLAMO = /\b(solo|solamente)\s+(me\s+)?(han\s+|ha\s+)?(enviad|mandad|lleg|veo|recib|vino|vinieron)|\btenian\s+que\s+(mandar|enviar|llegar)|\b(me\s+)?falta(n|ba)?\s+(un|una|uno|dos|el|la|mi|\d)|\b(lleg[oó]|vino|esta|est[aá])\s+(roto|rota|da[nñ]ad|abiert|vaci|derramad|incomplet)|\bincomplet|\breclamo\b|\bno\s+(es|era)\s+lo\s+que\s+ped|\bme\s+(enviaron|mandaron|lleg[oó])\s+(otro|otra|mal)\b|\bnunca\s+(me\s+)?lleg/i;
// Ej.: "aún no me mandan mi clave", "sigo esperando", "dónde está mi pedido", "mi guía" (solo si el pedido NO está en Zöe)
const RE_CONSULTA_PEDIDO = /\b(mi|la)\s+(clave|guia|pedido|encomienda|paquete)\b|\bsigo\s+esperando|\bno\s+me\s+(responden|contestan|escriben)|\bdonde\s+esta\s+mi\b/i;
// Ej.: "pásame el nro de cuenta para el depósito", "¿a dónde transfiero?", "¿cómo pago?"
const RE_HACER_PEDIDO = /\b(hacer|realizar|registrar|empezar)\s+(mi|un|el)?\s*pedido|\bquiero\s+(un|mi)\s+pedido|\bcomo\s+(hago|pido|compro)|\b(quiero|deseo|quisiera)\s+(comprar|pedir|separar|adquirir)|\botro\s+pedido/i;
const RE_PROMOS = /\b(promo|promos|promocion|promociones|ofertas?|precios?)\b/i;
const RE_PIDE_CUENTA = /\b(n(u|ú)?m(ero)?|nro|n°)\.?\s*de\s+cuenta|\bcuenta\s+(bancaria|para|del|de\s+banco)|\bdeposit|\btransfer|\b(a\s+)?donde\s+(yapeo|pago|deposito)|\bcomo\s+(pago|puedo\s+pagar)|\bmedios?\s+de\s+pago/i;
// Con un pedido por pagar: pide los datos por escrito
const RE_CUENTA_ESCRITA = /\bcuentas?\b|\bcci\b|\b(bbva|interbank|bcp|scotiabank)\b|\bpor\s+escrito\b/i;
// "¿cómo escaneo el QR?", "no me lee el qr". El QR de la caja es otro tema.
const pideAyudaQR = (t) => /\bescan|\bqr\b/i.test(t) && /\bcomo\b|\bno\s+(se|puedo|me|lo|la|lee|funciona|abre|entiendo|carga)\b|\bayuda|\bvideo\b/i.test(t) && !/\bcaja\b/i.test(t);
function anotarPregunta(tel, texto) {
  if (!texto || texto.length < 3) return;
  const d = db.get(); d.preguntas ||= [];
  d.preguntas.push({ fecha: new Date().toISOString(), tel: String(tel).slice(-4), texto: String(texto).slice(0, 300) });
  if (d.preguntas.length > 300) d.preguntas.splice(0, d.preguntas.length - 300);
  db.guardar();
}
const RE_AGRADECE = new RegExp('^[\\s¡!.]*(?:(?:ok(?:ey|i|a)?|oki|listo|perfecto|genial|excelente|buen[ií]simo|bac[aá]n|ch[eé]vere|s[uú]per|gracias|muchas|mil|entendido|ya|vale|de acuerdo|bien|muy)[\\s,!.¡😊🥰👍🙏🐾💜❤️]*)+$', 'iu');
const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[-–,.]/g, ' ').replace(/\s+/g, ' ').trim();
let tarifasCache = null;
function tarifas() {
  if (tarifasCache) return tarifasCache;
  try {
    const t = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'contenido', 'tarifas-lima.json'), 'utf8'));
    const mapa = {};
    for (const [d, precio] of Object.entries(t.distritos || {})) mapa[norm(d)] = { distrito: d, precio };
    for (const [alias, d] of Object.entries(t.otros_nombres || {})) if (mapa[norm(d)]) mapa[norm(alias)] = mapa[norm(d)];
    tarifasCache = { limite: Number(t.limite_contraentrega || 20), mapa };
  } catch (e) { console.error('tarifas-lima.json:', e.message); tarifasCache = { limite: 20, mapa: {} }; }
  return tarifasCache;
}
const enLimaCallao = (p) => [p.provincia, p.departamento].map(norm).some((z) => /\b(lima|callao)\b/.test(z));
function tarifaDistrito(p) {
  const { mapa } = tarifas();
  const d = norm(p.distrito);
  if (mapa[d]) return mapa[d];
  // "Miraflores, Lima" / "Ate - Salamanca": buscamos el nombre más largo contenido en lo que escribió
  const k = Object.keys(mapa).filter((x) => x.length > 3 && (` ${d} `).includes(` ${x} `)).sort((a, b) => b.length - a.length)[0];
  return k ? mapa[k] : null;
}
// Cobertura del courier en provincias (contenido/cobertura-courier.json): provincia → horas + distritos.
let coberturaCache = null;
function coberturaCourier() {
  if (coberturaCache) return coberturaCache;
  try {
    const c = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'contenido', 'cobertura-courier.json'), 'utf8'));
    coberturaCache = Object.entries(c.provincias || {}).map(([prov, v]) => ({ provincia: prov, horas: v.horas, distritos: v.distritos.map((d) => ({ nombre: d, n: norm(d) })) }));
  } catch (e) { console.error('cobertura-courier.json:', e.message); coberturaCache = []; }
  return coberturaCache;
}
// { provincia, distrito, horas } si el courier entrega ahí; null si no.
function coberturaDe(p) {
  const d = norm(p.distrito), lista = coberturaCourier();
  const zonas = [p.provincia, p.departamento].map(norm).filter(Boolean);
  const prov = lista.find((x) => zonas.includes(norm(x.provincia)));
  if (prov) {
    const hit = d ? prov.distritos.find((x) => x.n === d || (` ${d} `).includes(` ${x.n} `)) : prov.distritos.find((x) => x.n === norm(prov.provincia));
    return hit ? { provincia: prov.provincia, distrito: hit.nombre, horas: prov.horas } : null;
  }
  if (!d) return null;
  // Sin provincia reconocida: el distrito solo vale si su nombre es único en la lista
  const hits = lista.flatMap((x) => x.distritos.filter((y) => y.n === d).map((y) => ({ provincia: x.provincia, distrito: y.nombre, horas: x.horas })));
  return hits.length === 1 ? hits[0] : null;
}

function tipoEnvioPorDireccion(p) {
  if (!p.distrito && !p.provincia && !p.departamento) return null;
  if (!enLimaCallao(p)) {
    const c = coberturaDe(p);
    if (c) { p.horasCourier = c.horas; p.sinCobertura = false; return 'aliclik'; }
    p.sinCobertura = true; return 'shalom';
  }
  const t = tarifaDistrito(p);
  if (!t) {
    const c = coberturaDe(p);
    if (c && norm(c.provincia) !== 'lima' && norm(c.provincia) !== 'callao') { p.horasCourier = c.horas; return 'aliclik'; }
    return null;
  }
  p.tarifaCourier = t.precio;
  if (t.precio <= tarifas().limite) return 'aliclik';
  p.sinCobertura = true;
  return 'shalom';
}

const LINEA = '┈┈┈┈┈┈┈┈┈┈┈┈┈┈';
const esLima = (p) => enLimaCallao(p);
const plazo = (p) => (p.tipoEnvio === 'shalom'
  ? (esLima(p) ? '⏱️ Llega a tu agencia Shalom en *1 a 2 días* desde que sale' : '⏱️ Llega a tu agencia Shalom en *2 a 3 días* desde que sale, según la distancia')
  : esLima(p) && !p.horasCourier ? '⏱️ Entrega en *24 horas* (al día siguiente de tu pago)' : `⏱️ Entrega en aprox. *${horasTxt(p)}* desde el despacho`);
// Shalom: con la seña confirmada antes de las 5 PM sale el mismo día; después, el siguiente día de envío.
// Los domingos no hay envíos: sábado después de las 5 PM y todo el domingo salen el lunes. SHALOM_FERIADOS agrega otras fechas.
const corteTxt = () => `${config.shalomCorteHora % 12 || 12} ${config.shalomCorteHora >= 12 ? 'PM' : 'AM'}`;
const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const DIA_MS = 24 * 3600e3;
const enLima = (iso) => (iso ? Date.parse(iso) : Date.now()) - 5 * 3600e3;
const sinEnvio = (ms) => new Date(ms).getUTCDay() === 0 || config.shalomFeriados.includes(new Date(ms).toISOString().slice(0, 10));
// Día (hora de Lima, a medianoche) en que sale lo confirmado en ese momento; `tras` fuerza "después del corte"
function diaSalida(iso, tras = false) {
  const t = enLima(iso);
  let d = Math.floor(t / DIA_MS) * DIA_MS;
  if (tras || new Date(t).getUTCHours() >= config.shalomCorteHora) d += DIA_MS;
  while (sinEnvio(d)) d += DIA_MS;
  return d;
}
function cuandoSale(d) {
  const n = Math.round((d - Math.floor(enLima() / DIA_MS) * DIA_MS) / DIA_MS);
  const dia = DIAS[new Date(d).getUTCDay()];
  if (n <= 0) return 'hoy mismo';
  if (n > 1) return `el ${dia} a primera hora`;
  return dia === 'lunes' ? 'mañana lunes a primera hora' : 'mañana a primera hora';
}
// Si la seña es de otro día y el pedido recién se programa, cuenta desde ahora
const salidaDe = (p) => Math.max(diaSalida((p.pagos || []).find((x) => x.etapa === 'pendiente_adelanto')?.confirmado), diaSalida());
const saleHoy = (d) => cuandoSale(d) === 'hoy mismo';
const salidaShalom = (p) => {
  const d = salidaDe(p);
  return saleHoy(d) ? '📦 Tu pedido *sale hoy mismo* por Shalom 🚀'
    : `✅ Tu producto ya está *separado y agendado*\n📦 Tu pedido *sale ${cuandoSale(d)}* por Shalom 🚀`;
};
// "de hoy", "de mañana", "del lunes": el día en que sale es el día en que le llega su guía
const diaGuia = (p) => `de ${cuandoSale(salidaDe(p)).replace(' a primera hora', '').replace('hoy mismo', 'hoy')}`.replace('de el ', 'del ');
const promesaShalom = () => (saleHoy(diaSalida())
  ? `📦 Si confirmamos tu seña antes de las *${corteTxt()}*, *sale hoy mismo*. Después, sale ${cuandoSale(diaSalida(null, true))} 🚀`
  : `📦 Con tu seña de hoy queda *separado* y *sale ${cuandoSale(diaSalida())}* 🚀`);
const horasTxt = (p) => (p.horasCourier ? `${p.horasCourier} horas` : '2 a 3 días');

// Shalom: el cliente paga el envío en la agencia y se lo descontamos del saldo (S/ 100 − S/ 8 = S/ 92)
const cuentaShalom = (p) => {
  const saldo = saldoContraentrega(p), f = fleteShalom(p);
  return `💵 El resto, *${soles(saldo)}*, lo pagas *cuando llegue a tu agencia*, y te descontamos el envío de Shalom.\n🧮 *Ejemplo:* si el envío cuesta ${soles(f)}, nos depositas *${soles(Math.max(0, saldo - f))}* y te damos tu *clave de recojo* 🔑`;
};
// La cuenta completa con el flete de su guía: S/ 110 − S/ 20 − S/ 8 = S/ 82. El flete lo paga en la agencia, por eso se descuenta una sola vez
const totalCon = (p) => p.total - descuentoDe(p);
const sumaRestante = (p) => `${soles(totalCon(p))} − ${soles(ADELANTO())} de adelanto − ${soles(fleteShalom(p))} de envío = *${soles(saldoShalom(p))}*`;
const cuentaGuia = (p) => [
  '💵 *Lo que te falta pagar:*',
  `Total de tu pedido: ${soles(totalCon(p))}`,
  `Menos tu adelanto: − ${soles(ADELANTO())}`,
  `Menos el envío que pagas en Shalom (total de tu guía): − ${soles(fleteShalom(p))}`,
  `👉 *Saldo por pagar: ${soles(saldoShalom(p))}*`,
  '',
  '🔑 Para darte tu *clave de recojo*, ese saldo tiene que estar *pagado*. Envíame por aquí la foto de tu *voucher*.',
  `💜 *Yape o Plin:* ${config.yape.numero}${config.yape.titular ? ` (${config.yape.titular})` : ''}`,
];
function explicarEnvio(p) {
  if (p.tipoEnvio === 'aliclik') {
    return `🛵 *Envío a tu domicilio, ya incluido en el precio*\n🐾 Separas tu pedido con *${soles(ADELANTO())}*\n💵 El resto, *${soles(saldoContraentrega(p))}*, lo pagas al courier cuando lo recibas. No pagas nada más\n${plazo(p)}`;
  }
  if (p.tipoEnvio === 'shalom') {
    return `🏪 *Envío por Shalom a tu agencia más cercana*${p.sinCobertura ? '\n📍 Nuestro courier no llega a tu zona: va a la agencia que elijas.' : ''}\n🐾 Separas tu pedido con *${soles(ADELANTO())}*\n${cuentaShalom(p)}\n${promesaShalom()}\n${plazo(p)}`;
  }
  return `🚚 *Envío GRATIS*\n🐾 Separas tu pedido con *${soles(ADELANTO())}* (se descuenta del total)\n🏠 Con cobertura (Lima y principales ciudades): te llega a casa y pagas *${soles(saldoContraentrega(p))}* al courier\n🏪 Sin cobertura: va a la agencia Shalom más cercana y te descontamos el flete (S/ 8 a 12)\n⏱️ Lima: 24 horas · Provincias con courier: 24 a 72 horas · Shalom: 1 a 3 días`;
}

// Pedido que llega ya listo desde la web: presentación corta y directo a la seña
function instruccionesPago(p) {
  const dir = [p.direccion, p.distrito, p.provincia].filter(Boolean).join(', ');
  return [
    `🐶 ¡Hola${p.nombre ? ' ' + p.nombre.split(' ')[0] : ''}! Soy *${config.asesora}*, de *${config.tienda}* 💜 Ya tengo tu pedido 🐾`,
    '',
    `🧾 *RESUMEN DE TU PEDIDO #${p.numero}*`,
    ...(p.productos || []).map((x) => `🛍️ ${x}`),
    `💰 Total: *${soles(p.total)}*${p.tipoEnvio === 'shalom' ? '' : ' (envío incluido)'}`,
    ...(descuentoDe(p) ? [`🎁 Descuento cliente ZÖE: *−${soles(descuentoDe(p))}*`] : []),
    dir ? `📍 ${dir}` : '',
    LINEA,
    // Por Shalom el texto es más largo: sin lo repetido cabe en un solo mensaje con el QR
    p.tipoEnvio === 'shalom' ? explicarEnvio(p).replace(/\n🐾 Separas tu pedido con [^\n]*/, '').replace(', según la distancia', '') : explicarEnvio(p),
    LINEA,
    `✨ *Para programar tu envío, solo falta tu seña de ${soles(ADELANTO())}:*`,
    `💜 *Yape o Plin:* ${config.yape.numero}${config.yape.titular ? ` (${config.yape.titular})` : ''}`,
    config.yape.otrosDatos ? '🏦 *¿Transferencia?* Escríbeme *cuenta* y te paso los números' : '',
    config.qrImagen ? '🔳 *QR:* está en la imagen. ¿Dudas? Escríbeme *cómo escaneo*' : '',
    '',
    '📸 *Envíame la captura de tu comprobante*, que se vea el *código de seguridad*, y programo tu envío 🚀',
  ].filter((x, i, arr) => x !== '' || arr[i - 1] !== '').join('\n');
}

const agenciaTxt = (p) => (p.agenciaShalom === 'Por confirmar' ? `la agencia más cercana a *${p.distrito}* (te la confirmamos por aquí)` : `*${p.agenciaShalom}*`);
// Resumen y seña de un pedido hecho por chat
function separarPorChat(p) {
  const dir = [p.direccion, p.distrito, p.provincia].filter(Boolean).join(', ');
  const saldo = soles(saldoContraentrega(p));
  return [
    `🎉 *¡Tu pedido #${p.numero} está casi listo, ${p.nombre.split(' ')[0]}!* 🐶💜`,
    '',
    `🧴 *${venta.PROMOS[p.unidades].nombre}*: ${soles(p.total)}`,
    descuentoDe(p) ? `🎁 Descuento cliente ZÖE: *−${soles(descuentoDe(p))}*` : '',
    `👤 ${p.nombre} · DNI ${p.dni}`,
    p.celularMalo ? `📱 Te contactamos al *${p.celularDeclarado.slice(-9)}* (este WhatsApp): el número que pusiste no tiene 9 dígitos. Si es otro, escríbemelo.` : `📱 ${p.celularDeclarado.slice(-9)}`,
    p.tipoEnvio === 'shalom' ? `🏪 Agencia: ${agenciaTxt(p)}` : `📍 ${dir}`,
    '🚚 Envío: *GRATIS*',
    LINEA,
    `🐾 *Solo falta un pasito: tu seña de ${soles(ADELANTO())}*`,
    'Con ella separamos tu pedido. Se descuenta de tu total 😉',
    '',
    `💜 *Yape o Plin:* ${config.yape.numero}${config.yape.titular ? ` (${config.yape.titular})` : ''}`,
    config.yape.otrosDatos ? '🏦 *¿Transferencia?* Escríbeme *cuenta* y te paso los números' : '',
    config.qrImagen ? '🔳 *QR:* está en la imagen. ¿Dudas? Escríbeme *cómo escaneo*' : '',
    '',
    p.tipoEnvio === 'shalom'
      ? cuentaShalom(p)
      : p.tipoEnvio === 'aliclik' ? `💵 El resto, *${saldo}*, lo pagas *cuando lo tengas en tus manos*.` : `💵 El resto, *${saldo}*, lo pagas al recibirlo.`,
    p.tipoEnvio === 'shalom' ? promesaShalom() : '',
    '',
    '📸 *Envíame la captura de tu comprobante*, que se vea el *código de seguridad*, y te confirmo cuándo llega 🚀',
  ].filter((x, i, a) => x !== '' || a[i - 1] !== '').join('\n');
}

const fotoQR = () => (config.qrImagen && config.publicUrl ? `${config.publicUrl}/${/^https:/.test(config.qrImagen) ? 'pago.jpg' : 'qr.png'}` : null);
async function enviarQR(tel, monto) {
  if (fotoQR()) await wa.enviarImagen(tel, fotoQR(), `Escanea este QR con Yape, Plin o tu banco para pagar ${soles(monto)}\n\n¿No sabes cómo? Escríbeme *cómo escaneo* y te mando un video 🎥`);
}
// Resumen del pedido y QR en un solo mensaje
const enviarSena = (tel, texto, botones = []) => wa.enviarJunto(tel, texto, { foto: fotoQR(), botones });
const CAMBIAR_AGENCIA = 'cambiar_agencia';
// Números de cuenta por escrito, solo cuando el cliente los pide
function cuentasPorEscrito(monto) {
  return [
    `🏦 *Datos para pagar ${soles(monto)}*`,
    '',
    `💜 *Yape o Plin:* ${config.yape.numero}${config.yape.titular ? ` (${config.yape.titular})` : ''}`,
    ...(config.yape.otrosDatos ? ['', config.yape.otrosDatos] : []),
    '',
    '📸 Al pagar, *envíame la captura de tu comprobante*, que se vea el *código de seguridad*, por aquí 🐾',
  ].join('\n');
}
// "¿Cómo escaneo el QR?" → pasos y video
async function explicarQR(tel) {
  const pasos = '📲 *Cómo pagar con el QR desde tu celular*\n\n1️⃣ Guarda la imagen del QR en tus fotos\n2️⃣ Abre *Yape* y toca *Escanear QR*\n3️⃣ Toca *Subir una imagen con QR* y elige la imagen\n4️⃣ Verifica que diga *Kayros Global Holding*, pon el monto y toca *Yapear*\n\n📸 Luego envíame la captura por aquí 🐾';
  if (config.publicUrl) return wa.enviarVideo(tel, `${config.publicUrl}/contenido/como-escanear-qr.mp4`, pasos);
  return wa.enviarTexto(tel, pasos);
}

// ---------- Google Sheets (opcional) ----------
// Cada cambio importante se manda a la hoja: pestañas "Contraentrega" y "Shalom"
const ESTADO_HOJA = {
  por_definir_envio: 'Confirmado', por_subir_aliclik: 'Confirmado', por_enviar_shalom: 'Confirmado',
  en_aliclik: 'Cargado', esperando_saldo: 'Enviado', saldo_pagado: 'Saldo pagado', entregado: 'Recogido', devuelto: 'Devuelto', cancelado: 'Cancelado',
};
function canal(p) {
  if (p.tipoEnvio === 'shalom') return esLima(p) ? 'Shalom Lima' : 'Shalom Provincia';
  if (p.tipoEnvio !== 'aliclik') return 'Por definir';
  return esLima(p) ? 'Contraentrega Lima' : 'Contraentrega Provincia';
}

async function aHoja(p) {
  if (!config.sheetsUrl) return;
  const adel = (p.pagos || []).find((x) => x.etapa === 'pendiente_adelanto');
  if (!adel) return; // solo pedidos con adelanto pagado
  const lima = new Date(Date.parse(adel.confirmado) - 5 * 3600e3).toISOString();
  const fila = {
    fecha: lima.slice(0, 10), hora: lima.slice(11, 16), pedido: p.numero, cliente: p.nombre, celular: p.celularDeclarado || p.telefono,
    canal: canal(p), promo: p.unidades >= 1 && p.unidades <= 3 ? 'X' + p.unidades : '', unidades: p.unidades || '',
    total: p.total, adelanto: adel.monto, saldo: p.tipoEnvio === 'shalom' ? saldoShalom(p) : saldoContraentrega(p),
    dni: p.dni || '', ubicacion: p.ubicacion || '', descuento: descuentoDe(p) || '', flete: p.tipoEnvio === 'shalom' ? (p.flete || '') : (p.tarifaCourier || tarifaDistrito(p)?.precio || ''), referencia: p.referencia || '',
    direccion: p.direccion || '', zona: [p.distrito, p.provincia, p.departamento].filter(Boolean).join(' / '),
    agencia: p.agenciaShalom || '', estado: ESTADO_HOJA[p.estado] || 'Confirmado', clave: p.guia?.clave || '', titular: adel.nombre || '',
  };
  try {
    await fetch(config.sheetsUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fila }) });
  } catch (e) { console.error('No pude escribir en la hoja:', e.message); }
}

const horaLima = (iso) => new Date(iso).toLocaleString('es-PE', { timeZone: 'America/Lima', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });

// ---------- Resumen ----------
function resumen(desde) {
  const l = db.todos().filter((p) => (p.pagos || []).some((x) => x.etapa === 'pendiente_adelanto' && x.confirmado > desde));
  const desdeTxt = horaLima(desde);
  if (!l.length) return `Sin adelantos nuevos desde ${desdeTxt}.`;
  const grupo = (t) => l.filter((p) => p.tipoEnvio === t);
  const lineas = (arr) => arr.map((p) => `  • #${p.numero} ${p.nombre} – ${p.distrito || p.provincia || ''}`).join('\n');
  const ali = grupo('aliclik'), sha = grupo('shalom'), def = l.filter((p) => !p.tipoEnvio);
  return [`📊 Desde ${desdeTxt}: *${l.length} adelantos* confirmados.`,
    ali.length ? `\n🚚 Contraentrega (programar con el courier): ${ali.length}\n${lineas(ali)}` : '',
    sha.length ? `\n📦 Shalom (por enviar): ${sha.length}\n${lineas(sha)}` : '',
    def.length ? `\n❓ Falta elegir envío: ${def.length}\n${lineas(def)}` : '',
    `\nPanel: ${config.publicUrl}/panel`].filter(Boolean).join('\n');
}

// Resumen automático a las horas de RESUMEN_HORAS (hora de Lima)
function iniciarResumenAutomatico() {
  setInterval(() => recordatoriosReparto().catch((e) => console.error('recordatorios:', e.message)), 10 * 60e3).unref();
  setInterval(() => libro.revisar().catch((e) => console.error('libro:', e.message)), 10 * 60e3).unref();
  setInterval(() => difusion.revisar().catch((e) => console.error('campaña:', e.message)), 10 * 60e3).unref();
  if (!config.resumenHoras.length) return;
  setInterval(async () => {
    const lima = new Date(Date.now() - 5 * 3600e3);
    const clave = lima.toISOString().slice(0, 13);
    const d = db.get();
    if (!config.resumenHoras.includes(lima.getUTCHours()) || d.ultimoResumen?.clave === clave) return;
    const desde = d.ultimoResumen?.hora || new Date(Date.now() - 24 * 3600e3).toISOString();
    d.ultimoResumen = { clave, hora: new Date().toISOString() };
    db.guardar();
    await wa.avisarDueno(resumen(desde));
  }, 60e3).unref();
}

// ---------- PDF de pedidos a cargar (hoy se cargan, mañana se entregan) ----------
const POR_CARGAR = ['por_definir_envio', 'por_subir_aliclik', 'por_enviar_shalom'];
function filasCarga() {
  return db.todos().filter((p) => POR_CARGAR.includes(p.estado)).reverse().map((p) => ({
    numero: p.numero, nombre: p.nombre, telefono: p.celularDeclarado || p.telefono,
    zona: [p.distrito, p.provincia, p.departamento].filter(Boolean).join(' / '),
    canal: canal(p), esLima: esLima(p), agencia: p.agenciaShalom || '',
    promo: p.unidades >= 1 && p.unidades <= 3 ? 'X' + p.unidades : '', unidades: p.unidades || 0, total: p.total,
    cobrar: p.tipoEnvio === 'shalom' ? `${soles(saldoShalom(p))} (saldo Shalom)` : p.tipoEnvio === 'aliclik' ? `${soles(saldoContraentrega(p))} al entregar` : 'Por definir',
  }));
}
async function enviarCarga(tel) {
  const filas = filasCarga();
  const fecha = new Date().toLocaleString('es-PE', { timeZone: 'America/Lima', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  // Corte 11 PM: lo que entra hasta las 11 PM sale al día siguiente (Shalom: con seña antes de las 5 PM sale el mismo día)
  const limaAhora = new Date(Date.now() - 5 * 3600e3);
  const diaDespacho = new Date(limaAhora.getTime() + (limaAhora.getUTCHours() >= 14 ? 24 * 3600e3 : 0));
  const despacho = diaDespacho.toISOString().slice(0, 10).split('-').reverse().join('/');
  const pdf = await require('./cargaPdf').generar(filas, { tienda: config.tienda, fecha, despacho });
  const nombre = guardarFoto(pdf, 'pdf');
  const n = (f) => filas.filter(f).length;
  const u = (x) => filas.filter((f) => f.promo === x).length;
  const texto = `📄 Despacho ${despacho} (Lima 8 AM · Shalom a primera hora) · Pedidos: ${filas.length} (Lima ${n((f) => f.esLima)} · Provincia ${n((f) => !f.esLima)}) · X1: ${u('X1')} · X2: ${u('X2')} · X3: ${u('X3')}`;
  if (!config.publicUrl) return wa.enviarTexto(tel, texto + '\n(Falta PUBLIC_URL para mandar el PDF)');
  const dia = new Date(Date.now() - 5 * 3600e3).toISOString().slice(0, 10);
  return wa.enviarDocumento(tel, `${config.publicUrl}/guias/${nombre}`, `Pedidos-a-cargar-${dia}.pdf`, texto);
}
// Todos los días a la hora CARGA_HORA (Lima, por defecto 21 h: 2 h antes del corte de las 11 PM, para registrar en Aliclik) el PDF le llega al dueño
function iniciarCargaAutomatica() {
  if (config.cargaHora < 0) return;
  setInterval(async () => {
    const lima = new Date(Date.now() - 5 * 3600e3);
    const dia = lima.toISOString().slice(0, 10);
    const d = db.get();
    if (lima.getUTCHours() !== config.cargaHora || d.ultimaCarga === dia || !config.ownerPhone) return;
    d.ultimaCarga = dia; db.guardar();
    await enviarCarga(config.ownerPhone).catch((e) => console.error('carga pdf:', e.message));
  }, 60e3).unref();
}

// ---------- Pedidos ----------
async function nuevoPedido(datos) {
  if (db.pedido(datos.numero)) return db.pedido(datos.numero);
  const p = { ...datos, estado: 'pendiente_adelanto', creado: ahora(), esperaDesde: ahora(), pagos: [] };
  p.tipoEnvio = datos.tipoEnvio || tipoEnvioPorDireccion(p); // el pedido por chat ya trae su envío
  db.guardarPedido(p);
  if (libro.activo()) { p.libroOfrecido = ahora(); db.guardarPedido(p); } // lo vio en las promociones
  if (p.tipoEnvio) shopify.etiquetar(p.shopifyId, p.tipoEnvio).catch(() => {});
  await buscarPagoSuelto(p);
  return p;
}

async function elegirEnvioInterno(p, tipo) {
  p.tipoEnvio = tipo;
  shopify.etiquetar(p.shopifyId, tipo).catch(() => {});
  // También si estaba para contraentrega y el equipo vio en Aliclik que no hay cobertura → pasa a Shalom y se avisa al cliente
  if (p.estado === 'por_definir_envio' || (p.estado === 'por_subir_aliclik' && tipo === 'shalom')) {
    if (tipo === 'shalom') p.sinCobertura = true;
    p.estado = tipo === 'aliclik' ? 'por_subir_aliclik' : 'por_enviar_shalom';
    db.guardarPedido(p);
    if (p.telefono) await wa.avisar(p.telefono, mensajeTrasAdelanto(p));
    if (tipo === 'shalom') p.pideAgencia = true;
  }
  db.guardarPedido(p);
}

function mensajeTrasAdelanto(p) {
  const base = `🎉 *¡Pago recibido!* Recibimos tu adelanto de *${soles(ADELANTO())}* ✅\n🐾 Tu pedido *#${p.numero}* ya está separado y en preparación.`;
  if (p.tipoEnvio === 'aliclik') {
    return `${base}\n\n🚚 *Te lo llevamos a:*\n📍 ${[p.direccion, p.distrito, p.provincia].filter(Boolean).join(', ')}\n\n💵 Al recibirlo pagas *${soles(saldoContraentrega(p))}* al courier.\n${plazo(p)}\n📦 Te avisaremos cuando salga. ¡Tu engreído pronto tendrá su ZÖE-PET! 🐶💜`;
  }
  if (p.tipoEnvio === 'shalom' && p.agenciaShalom) { // ya eligió su agencia al pedir por chat
    return `${base}\n\n🏪 *Va por Shalom. Tu agencia:* ${agenciaTxt(p)}\n${salidaShalom(p)}\n${plazo(p)}\n\n📄 En el transcurso ${diaGuia(p)} te enviaremos tu *comprobante de envío* de Shalom.\n${cuentaShalom(p)}\n\n¡Tu engreído pronto tendrá su ZÖE-PET! 🐶💜`;
  }
  if (p.tipoEnvio === 'shalom') {
    const intro = p.sinCobertura
      ? `🐾 Revisamos tu zona y el servicio de *courier contraentrega no tiene llegada* a ese destino 😔\nPero no te preocupes: *te lo enviamos a la agencia Shalom más cercana* 🏪`
      : '🏪 Tu pedido va por *Shalom*.';
    return `${p.sinCobertura ? '' : base + '\n\n'}${intro}\n\n📍 ¿Nos confirmas *cuál es la agencia Shalom más cercana* a ti? (distrito y agencia, ej: "Shalom Av. Arequipa, Lince")\n\n💜 Tu seña de ${soles(ADELANTO())} ya se descontó del total.\n${cuentaShalom(p)}\n${salidaShalom(p)}\n📄 En el transcurso ${diaGuia(p)} te enviaremos tu *comprobante de envío* de Shalom.\n${plazo(p)}`;
  }
  return `${base}\n\n🚚 Estamos revisando la cobertura de tu zona: si llega contraentrega te lo llevamos a casa, si no, a la agencia Shalom más cercana. Te confirmamos hoy mismo 🐶💜`;
}

// Ficha técnica y modo de uso en una sola imagen, el texto y el botón de Facebook: todo en un mensaje. Luego, si quiere recibir promociones
async function conFichaYFacebook(p, texto) {
  if (p.facebookEnviado || !wa.puedeTextoLibre(p.telefono)) await wa.avisar(p.telefono, texto);
  else {
    p.facebookEnviado = true; db.guardarPedido(p);
    await wa.enviarJunto(p.telefono, `${texto}\n\n📋 Arriba tienes su *ficha técnica* y *cómo se usa*.`, { foto: info.urlImagen('ficha-y-uso.jpg'), enlace: ['Síguenos en Facebook', config.facebookUrl], pie: PIE_FB });
  }
  await permiso.preguntar(p);
}

// Un pago REAL (leído de la notificación de Yape) se asigna a un pedido
async function confirmarPagoInterno(p, pago, como) {
  const etapa = p.estado;
  p.pagos = [...(p.pagos || []), { ...pago, etapa, confirmado: ahora(), como }];
  p.pideCodigo = false;
  if (etapa === 'pendiente_adelanto') {
    p.estado = p.tipoEnvio === 'aliclik' ? 'por_subir_aliclik' : p.tipoEnvio === 'shalom' ? 'por_enviar_shalom' : 'por_definir_envio';
    if (p.tipoEnvio === 'shalom' && !p.agenciaShalom) p.pideAgencia = true;
    db.guardarPedido(p);
    shopify.etiquetar(p.shopifyId, 'adelanto-pagado').catch(() => {});
    if (p.telefono) {
      if (p.pideAgencia) await wa.avisar(p.telefono, mensajeTrasAdelanto(p)); // primero que diga su agencia: lo demás va con su respuesta
      else await conFichaYFacebook(p, mensajeTrasAdelanto(p));
    }
    await wa.avisarDueno(`Adelanto recibido: pedido #${p.numero} – ${soles(pago.monto)} de ${pago.nombre || '¿?'} (${como}).` +
      (p.tipoEnvio === 'shalom' ? (saleHoy(diaSalida()) ? `\n🚀 *Shalom: envíalo HOY* (seña antes de las ${corteTxt()}).` : `\n🌅 *Shalom: envíalo ${cuandoSale(diaSalida())}.*`) : '') +
      (p.estado === 'por_definir_envio' ? `\n¿Cómo lo enviamos? Responde "contraentrega ${p.numero}" o "shalom ${p.numero}".` : `\nEnvío: ${p.tipoEnvio}.`));
  } else if (etapa === 'esperando_saldo') {
    p.estado = 'saldo_pagado';
    p.saldoPagado = ahora();
    db.guardarPedido(p);
    shopify.marcarPagado(p.shopifyId).catch(() => {});
    if (p.telefono) {
      const regalo = libro.ofrecer(p, false);
      await wa.avisar(p.telefono, (p.guia?.clave
        ? `✅ ¡Recibimos tu saldo de ${soles(pago.monto)}!\n\n🔑 Tu clave para recoger en Shalom es: *${p.guia.clave}*${p.guia.orden ? `\nNro. de orden: *${p.guia.orden}*` : ''}${p.guia.codigo ? `\nCódigo: *${p.guia.codigo}*` : ''}\n\n🏪 Presenta tu DNI y la clave en la agencia, y paga ahí el ticket de Shalom (${soles(fleteShalom(p))}).\n\n💜 *¡Gracias por tu compra y por tu confianza en ZÖE-PET!*\n\n🧴 *Cómo aplicarlo:*\n• *2 veces al día* (mañana y tarde)\n• Da *2 rociadas* y *frota suavemente*. Si son *varias zonas*, 2 en cada una\n• Por *4 semanas*, aunque lo veas mejor antes 🐾\n\n⚠️ *Solo para uso externo:* evita ojos y boca. Si notas irritación, suspende su uso.`
        : `✅ ¡Recibimos tu saldo de ${soles(pago.monto)}! En unos minutos te enviamos la clave para recoger en Shalom 🔑`) + (regalo ? `\n\n${regalo}` : ''));
    }
    // Si aún no le preguntamos por las promociones, va ahora (el botón de Facebook sale con su respuesta)
    if (p.telefono && !(await permiso.preguntar(p)) && !p.facebookEnviado) await botonFacebook(p.telefono).catch(() => {});
    await wa.avisarDueno(`Saldo Shalom recibido: pedido #${p.numero} – ${soles(pago.monto)}.${p.guia?.clave ? ' Clave enviada al cliente.' : ' ⚠️ No tengo la clave: envíala con "clave ' + p.numero + ' XXXX".'}`);
  } else {
    db.guardarPedido(p);
    await wa.avisarDueno(`Pago de ${soles(pago.monto)} asignado al pedido #${p.numero} (estado: ${ESTADOS[p.estado]}).`);
  }
}

// ---------- Confirmar por código de seguridad ----------
// Lo que identifica un pago es su código de seguridad: el de la notificación REAL de Yape debe ser el mismo del
// comprobante del cliente. El nombre no decide (puede pagar otra persona) y el monto solo, tampoco.
const MAX_CODIGOS = 5; // códigos distintos que puede probar un cliente por cobro: son 3 cifras, no se adivinan a la suerte
const enPlazo = (fecha) => Date.now() - Date.parse(fecha) < config.yape.horasPendiente * 3600e3;
const codigosDe = (p) => (p.codigosPago || []).filter((c) => c.etapa === p.estado && enPlazo(c.recibido)).map((c) => c.codigo);
const cabeEnDeuda = (p, pago) => faltaPagar(p) !== null && pago.monto <= faltaPagar(p) + 0.01;

// Anota el código que mandó el cliente. false = ya probó demasiados
function anotarCodigo(p, codigo, via) {
  const actuales = (p.codigosPago || []).filter((c) => c.etapa === p.estado);
  if (actuales.some((c) => c.codigo === codigo)) return true;
  if (actuales.length >= MAX_CODIGOS) return false;
  p.codigosPago = [...(p.codigosPago || []), { codigo, via, etapa: p.estado, recibido: ahora() }];
  db.guardarPedido(p);
  return true;
}
// Código escrito por el cliente: "418", "4 1 8", "mi código es 418". Nunca un monto ("pagué 120 soles")
function codigoEscrito(texto, loEspera) {
  const t = String(texto || '').trim();
  if (/S\/|\bsoles?\b/i.test(t)) return null;
  const suelto = t.match(/^\D{0,3}(\d)[\s.-]?(\d)[\s.-]?(\d)\D{0,3}$/);
  if (suelto) return suelto.slice(1).join('');
  const m = t.match(/^\D{0,40}(\d{3})\D{0,20}$/);
  return m && (loEspera || /c[oó]d/i.test(t)) ? m[1] : null;
}
// ¿Ese código ya se usó para pagar otro pedido?
const codigoUsado = (p, codigo) => db.todos().find((o) => o.numero !== p.numero
  && [...(o.pagos || []), ...(o.parciales || [])].some((x) => x.codigo === codigo && enPlazo(x.recibido || x.confirmado)));

// Saca de la lista el Yape con ese código. Un Yape sale una sola vez: no puede pagar dos pedidos
function tomarPago(p, sirve = () => true) {
  const d = db.get(), codigos = codigosDe(p);
  const l = d.pagosSinPedido.filter((x) => x.codigo && codigos.includes(x.codigo) && enPlazo(x.recibido) && sirve(x));
  if (l.length !== 1) return null;
  d.pagosSinPedido.splice(d.pagosSinPedido.indexOf(l[0]), 1);
  db.guardar();
  return l[0];
}

// Busca entre los Yapes recibidos el que tiene el código que mandó el cliente.
// true = se confirmó o se sumó como parte · 'pedir_codigo' = hay un Yape de ese monto y falta su código · false = no hay nada
async function buscarPagoSuelto(p) {
  const falta = faltaPagar(p);
  if (falta === null) return false;
  const d = db.get(), codigos = codigosDe(p);
  const suyos = d.pagosSinPedido.filter((x) => x.codigo && codigos.includes(x.codigo) && enPlazo(x.recibido));
  const deMas = suyos.filter((x) => !cabeEnDeuda(p, x));
  for (const x of deMas.filter((y) => !y.avisadoDeMas)) {
    x.avisadoDeMas = true; db.guardar();
    await wa.avisarDueno(`⚠️ El pedido #${p.numero} (${p.nombre}) mandó el código ${x.codigo} y coincide con un Yape de ${soles(x.monto)}, pero debía ${soles(falta)}. No lo confirmé: si es correcto, "asignar ${d.pagosSinPedido.indexOf(x) + 1} ${p.numero}".`);
  }
  const validos = suyos.filter((x) => cabeEnDeuda(p, x));
  if (!validos.length) return !codigos.length && d.pagosSinPedido.some((x) => x.codigo && enPlazo(x.recibido) && Math.abs(x.monto - falta) < 0.01) ? 'pedir_codigo' : false;
  // El mismo código en dos pedidos (o dos Yapes con ese código): lo decide una persona
  const otros = esperandoPago().filter((o) => o.numero !== p.numero && validos.some((x) => codigosDe(o).includes(x.codigo) && cabeEnDeuda(o, x)));
  if (otros.length || validos.length > 1) {
    await wa.avisarDueno(`⚠️ No confirmé el pago del pedido #${p.numero}: el código ${validos[0].codigo} ${otros.length ? `también lo mandó el pedido ${otros.map((o) => '#' + o.numero).join(', ')}` : 'aparece en más de un Yape'}. Revisa los comprobantes y usa "pagos" y "asignar".`);
    return false;
  }
  const pago = tomarPago(p, (x) => x === validos[0]);
  await aplicarPago(p, pago);
  return true;
}

// Aplica un Yape ya identificado por su código: completo, o en partes (yapea 90 y luego 2 para un saldo de 92)
async function aplicarPago(p, pago) {
  if (!pagadoParcial(p) && Math.abs(faltaPagar(p) - pago.monto) < 0.01) return confirmarPago(p, pago, 'código de seguridad');
  p.parciales = [...(p.parciales || []), { ...pago, etapa: p.estado }];
  p.pideCodigo = false;
  const falta = faltaPagar(p);
  db.guardarPedido(p);
  if (falta <= 0.01) {
    const total = p.parciales.filter((x) => x.etapa === p.estado);
    const suma = total.reduce((s, x) => s + Number(x.monto || 0), 0);
    return confirmarPago(p, { ...pago, monto: suma, partes: total.map((x) => x.monto) }, 'código de seguridad (en partes)');
  }
  if (p.telefono) await wa.enviarTexto(p.telefono, `✅ Recibimos tu Yape de *${soles(pago.monto)}* 🙌\nTe falta *${soles(falta)}* para completar tu ${p.estado === 'pendiente_adelanto' ? 'adelanto' : 'saldo'} de *${soles(montoEsperado(p))}*. Apenas lo yapees, envíame la captura y te confirmo 🐾`);
  await wa.avisarDueno(`Yape parcial de ${soles(pago.monto)} de ${pago.nombre} para el pedido #${p.numero}. Falta ${soles(falta)}.`);
}

const PIDE_CODIGO = (monto) => `Gracias 🙌 Estoy verificando tu pago de ${soles(monto)}. Para confirmarlo, escríbeme el *código de seguridad* de 3 dígitos que sale en tu comprobante de Yape 🔢\n\n_Si pagaste por Plin o transferencia, no lleva código: una persona del equipo lo revisa._`;

// "pagado 1005": si su Yape ya está en la lista, se usa ese para que no quede libre y pague otro pedido
function confirmarAMano(p, como) {
  const monto = montoEsperado(p);
  const pago = tomarPago(p, (x) => Math.abs(x.monto - faltaPagar(p)) < 0.01);
  return confirmarPago(p, { nombre: 'confirmado a mano', ...pago, monto }, como);
}

// ---------- Yape ----------
async function pagoYapeRecibido(pago) {
  pago = { ...pago, recibido: ahora() };
  const d = db.get();

  // El dueño ya lo había confirmado a mano con "pagado": se anota ahí para que ese Yape no pague otro pedido
  for (const p of pago.codigo ? db.todos() : []) {
    const x = (p.pagos || []).find((y) => !y.codigo && /^manual/.test(y.como || '') && enPlazo(y.confirmado) && Math.abs(y.monto - pago.monto) < 0.01
      && (p.codigosPago || []).some((c) => c.codigo === pago.codigo && c.etapa === y.etapa));
    if (x) { Object.assign(x, { codigo: pago.codigo, nombre: pago.nombre, recibido: pago.recibido }); db.guardarPedido(p); return { resultado: 'confirmado', pedido: p.numero }; }
  }

  d.pagosSinPedido.push(pago);
  db.guardar();
  for (const p of pago.codigo ? esperandoPago().filter((x) => codigosDe(x).includes(pago.codigo)) : []) {
    const antes = p.estado;
    if (await buscarPagoSuelto(p) === true) return { resultado: p.estado === antes ? 'parcial' : 'confirmado', pedido: p.numero };
  }

  // Nadie mandó todavía ese código: se le pide a quien dijo que pagó ese monto
  const candidatos = esperandoPago().filter((p) => Math.abs(faltaPagar(p) - pago.monto) < 0.01);
  for (const p of pago.codigo ? candidatos.filter((c) => c.clienteDiceQuePago && c.telefono && !codigosDe(c).length && !c.pideCodigo) : []) {
    p.pideCodigo = true;
    db.guardarPedido(p);
    await wa.enviarTexto(p.telefono, PIDE_CODIGO(pago.monto));
  }
  const n = d.pagosSinPedido.indexOf(pago) + 1;
  const lista = candidatos.map((p) => '#' + p.numero).join(', ');
  await wa.avisarDueno(`Llegó un Yape de ${soles(pago.monto)} de ${pago.nombre || '¿?'}${pago.codigo ? ` (código ${pago.codigo})` : ''}. ` + (pago.codigo
    ? (candidatos.length ? `Esperan ese monto: ${lista}. Lo confirmo cuando un cliente mande ese código.` : 'Ningún pedido espera ese monto.')
    : `Vino sin código de seguridad, así que no lo confirmo solo.${candidatos.length ? ` Esperan ese monto: ${lista}.` : ''}`) + ` Si sabes de quién es: "asignar ${n} NUMERO".`);
  return { resultado: candidatos.length ? 'ambiguo' : 'sin_pedido' };
}

// ---------- Guía de Shalom ----------
function guardarFoto(buffer, ext = 'jpg') {
  fs.mkdirSync(config.guiasDir, { recursive: true });
  const nombre = crypto.randomBytes(12).toString('hex') + '.' + ext;
  fs.writeFileSync(path.join(config.guiasDir, nombre), buffer);
  return nombre;
}

// Clave de recojo Shalom: por defecto, los 4 últimos dígitos del WhatsApp del cliente
const claveDefecto = (p) => (p.telefono ? String(p.telefono).slice(-4) : null);

async function enviarGuiaInterno(p, { foto, codigo, orden, clave, flete }) {
  p.tipoEnvio = 'shalom';
  // Si el personal no escribió el flete, el bot lo lee de la foto de la guía (TOTAL S/ 8, 10, 12…)
  let lectura = null;
  if (!(Number(flete) > 0) && foto) {
    try {
      const ext = path.extname(foto).toLowerCase();
      lectura = await leerGuia(fs.readFileSync(path.join(config.guiasDir, foto)), ext === '.png' ? 'image/png' : 'image/jpeg');
    } catch (e) { console.error('lectura guía:', e.message); }
    if (lectura?.flete && lectura.legible) flete = lectura.flete;
    if (!codigo && lectura?.codigo) codigo = lectura.codigo;
    if (!orden && lectura?.orden) orden = lectura.orden;
  }
  const fleteLeido = Number(flete) > 0;
  // El envío cambia según el destino y nunca se supone: sin ese monto, la guía espera a que el dueño lo escriba
  if (!fleteLeido && !(Number(p.flete) > 0) && p.estado !== 'saldo_pagado') {
    p.guiaPendiente = { foto: foto || p.guiaPendiente?.foto, orden, codigo, clave }; db.guardarPedido(p);
    return { lectura, pendiente: true };
  }
  delete p.guiaPendiente;
  if (fleteLeido) p.flete = Number(flete);
  p.guia = { foto: foto || p.guia?.foto, orden: orden || p.guia?.orden, codigo: codigo || p.guia?.codigo, clave: clave || p.guia?.clave || claveDefecto(p), enviada: ahora() };
  const saldo = saldoShalom(p);
  const yaPagoSaldo = p.estado === 'saldo_pagado';
  if (!yaPagoSaldo) { p.estado = saldo > 0 ? 'esperando_saldo' : 'saldo_pagado'; p.esperaDesde = ahora(); }
  db.guardarPedido(p);
  if (!p.telefono) return wa.avisarDueno(`El pedido #${p.numero} no tiene teléfono; no pude enviar la guía.`);

  // Un solo mensaje: la foto de la guía con su texto. Desde aquí, la llegada y el restante los avisa el equipo
  const lineas = [`📦 *¡Tu pedido #${p.numero} ya fue enviado por Shalom!* ${p.guia.foto ? 'Este es tu comprobante de envío 📄' : ''}`.trim()];
  const seguimiento = [p.guia.orden && `Nro. de orden: *${p.guia.orden}*`, p.guia.codigo && `Código: *${p.guia.codigo}*`].filter(Boolean);
  if (seguimiento.length) lineas.push('', '🔎 *Para seguir tu envío en Shalom:*', ...seguimiento);
  if (p.estado !== 'esperando_saldo' && p.guia.clave) lineas.push('', `🔑 Clave para recoger: *${p.guia.clave}*`);
  if (p.estado === 'esperando_saldo') { lineas.push('', ...cuentaGuia(p)); p.fleteAvisado = Number(p.flete); db.guardarPedido(p); }
  lineas.push('', '🏪 Nos comunicaremos contigo *apenas tu producto esté en la agencia de destino* para que puedas recogerlo.', '', `💜 *¡Muchas gracias por confiar en ${config.tienda}!* 🐶🐱`);
  // Las cuentas de banco también van por escrito, si caben en el mismo mensaje que la foto
  if (p.estado === 'esperando_saldo' && config.yape.otrosDatos) {
    const k = lineas.findIndex((l) => l.startsWith('💜 *Yape'));
    const con = [...lineas.slice(0, k + 1), '', config.yape.otrosDatos, ...lineas.slice(k + 1)];
    if (con.join('\n').length <= 1024) lineas.splice(0, lineas.length, ...con); else lineas.splice(k + 1, 0, '🏦 O a la *cuenta de banco* que ya te indicamos.');
  }
  const fotoGuia = p.guia.foto && config.publicUrl ? `${config.publicUrl}/guias/${p.guia.foto}` : null;
  if (fotoGuia && wa.puedeTextoLibre(p.telefono)) await wa.enviarJunto(p.telefono, lineas.join('\n'), { foto: fotoGuia });
  else { // pasadas 24 h sin que escriba, WhatsApp solo deja usar la plantilla
    if (fotoGuia) await wa.enviarImagen(p.telefono, fotoGuia, `📄 Guía Shalom de tu pedido #${p.numero}`);
    await wa.avisar(p.telefono, lineas.join('\n'));
  }
  return { lectura, flete: fleteShalom(p), fleteConfirmado: fleteLeido, saldo };
}

// Corrige el flete de un pedido; si ya se le pidió el saldo, le manda el monto corregido
async function cambiarFleteInterno(p, monto) {
  if (p.guiaPendiente) return enviarGuiaInterno(p, { ...p.guiaPendiente, flete: monto }); // la guía solo esperaba este dato
  if (Number(p.flete) === Number(monto)) return;
  p.flete = Number(monto);
  db.guardarPedido(p);
  // En camino solo se le escribe si la guía le llegó con otro monto
  if (p.estado === 'esperando_saldo' && p.telefono && (!enCamino(p) || p.fleteAvisado)) {
    if (enCamino(p)) p.fleteAvisado = Number(monto);
    db.guardarPedido(p);
    await wa.avisar(p.telefono, [
      `🐾 Te actualizamos el saldo de tu pedido *#${p.numero}*:`,
      `Total ${sumaRestante(p)}`,
      enCamino(p) ? '🏪 Lo pagas cuando te avisemos que llegó a la agencia 💜' : `💰 *Pagas ${soles(saldoShalom(p))}* al *${config.yape.numero}* 💜`,
    ].join('\n'));
  }
}

// Texto para el personal después de enviar una guía
function resumenGuia(p, r) {
  if (!r) return `Guía enviada al cliente del pedido #${p.numero} ✅`;
  if (r.pendiente) return `✋ Tengo la guía del pedido #${p.numero}, pero *todavía no se la mandé al cliente*: no pude leer cuánto cuesta el envío.\n\n📄 Mira el *TOTAL* abajo de la guía y respóndeme solo el pedido y ese monto, por ejemplo: *${p.numero} 8*\nApenas lo escribas, le mando la guía con su cuenta.`;
  const partes = [`Guía enviada al cliente del pedido #${p.numero} ✅`];
  if (r.lectura?.flete) partes.push(`📄 Leí la guía: flete *${soles(r.lectura.flete)}*${r.lectura.orden ? `, orden ${r.lectura.orden}` : ''}${r.lectura.codigo ? `, código ${r.lectura.codigo}` : ''}${r.lectura.destino ? `, ${r.lectura.destino}` : ''}.`);
  if (p.estado === 'esperando_saldo') partes.push(`💵 Saldo: ${sumaRestante(p)}\nEs lo que te transfiere el cliente cuando llegue a la agencia de destino. Te aviso por aquí cuando le toque recoger.`);
  partes.push(`🔑 Clave de recojo: ${p.guia?.clave || '—'} (se la doy al cliente cuando pague el saldo).`);
  partes.push(`📄 El envío debe ser igual al *TOTAL* de la guía. Si no es ${soles(r.flete)}, escribe *flete ${p.numero}* y el monto correcto: le corrijo la cuenta al cliente.`);
  return partes.join('\n');
}

// ---------- Aliclik ----------
async function marcarEnAliclikInterno(p, { codigo, url } = {}) {
  p.tipoEnvio = 'aliclik';
  p.estado = 'en_aliclik';
  p.aliclik = { ...(p.aliclik || {}), codigo: codigo || p.aliclik?.codigo, url: url || p.aliclik?.url, subido: p.aliclik?.subido || ahora() };
  // Lima: al día siguiente le recordamos que el motorizado pasa en la tarde
  if (esLima(p) && !p.aliclik.recordarEl) p.aliclik.recordarEl = fechaLima(Date.now() + 24 * 3600e3);
  const yaAvisado = p.aliclik.avisado;
  p.aliclik.avisado = p.aliclik.avisado || ahora();
  db.guardarPedido(p);
  if (!p.telefono || yaAvisado) return;
  await wa.avisar(p.telefono, [
    `🚚 ¡Tu pedido *#${p.numero}* ya está programado para envío! 🐾`,
    esLima(p) && !p.horasCourier ? '⏱️ Te llega en un plazo de *24 horas*.' : `⏱️ Te llega en aprox. *${horasTxt(p)}*.`,
    p.aliclik.codigo ? `Código de seguimiento: *${p.aliclik.codigo}*` : '',
    p.aliclik.url ? `Rastréalo aquí: ${p.aliclik.url}` : '',
    `\n💵 Al recibirlo pagas *${soles(saldoContraentrega(p))}* al motorizado.`,
    esLima(p) ? '📲 Mañana te avisamos la hora aproximada de entrega. ¡Tu engreído pronto tendrá su ZÖE-PET! 🐶💜' : '📲 El courier te escribirá por WhatsApp antes de llegar. 🐶💜',
  ].filter(Boolean).join('\n'));
  await permiso.preguntar(p);
}

// Mensaje "tu pedido está en la agencia": automático al 3er día, o cuando tú lo confirmas con "agencia 5001"
function textoEnAgencia(p, confirmado) {
  const nombre = (p.nombre || '').split(' ')[0];
  return [
    confirmado
      ? `🏪 ¡Buenas noticias, ${nombre}! Tu pedido *#${p.numero}* ya *llegó a tu agencia Shalom* ✅`
      : `🏪 ${nombre}, tu pedido *#${p.numero}* ya debería estar en tu agencia Shalom. Cuando lo veas *en destino*, escríbeme 🐾`,
    '', '💰 *Monto restante:*',
    `Promo ${soles(p.total)} − adelanto ${soles(ADELANTO())}${descuentoDe(p) ? ` − descuento ${soles(descuentoDe(p))}` : ''} − flete Shalom ${soles(fleteShalom(p))} = *${soles(saldoShalom(p))}*`,
    '', `🔑 Para poder brindarte tu *clave de recojo*, requerimos que realices el *YAPE* del monto restante de *${soles(saldoShalom(p))}* al *${config.yape.numero}* y nos envíes tu comprobante.`,
    '⏰ Shalom da *48 horas* para recogerlo desde que llega.',
    '', '📌 *Recuerda:* el pago del monto restante se realiza *solo cuando confirmes que tu pedido ya está en destino* y estés en la agencia para recogerlo.',
  ].join('\n');
}

// Seguimiento automático: ¿ya lo recibiste?, el día del reparto en Lima. Después de la guía de Shalom no se le escribe solo: el equipo avisa la llegada.
// Cada mensaje se manda una sola vez por pedido (p.seguimientos[clave]).
const HORA = 3600e3;
const diasLima = (desdeIso, ms) => Math.round((Date.parse(fechaLima(ms)) - Date.parse(fechaLima(Date.parse(desdeIso)))) / (24 * HORA));
async function seguimientos(ms) {
  let n = 0;
  const nombre = (p) => (p.nombre || '').split(' ')[0];
  for (const p of Object.values(db.get().pedidos || {})) {
    if (!p.telefono) continue;
    p.seguimientos = p.seguimientos || {};
    const enviar = async (clave, texto) => {
      if (p.seguimientos[clave]) return;
      p.seguimientos[clave] = ahora();
      db.guardarPedido(p);
      await wa.avisar(p.telefono, texto);
      n++;
    };
    // Si el cliente no responde, no se le insiste: ni por la promoción, ni por el formulario, ni por la seña
    const horaAhora = new Date(ms - 5 * HORA).getUTCHours();
    if (p.estado === 'en_aliclik' && esLima(p) && p.aliclik?.recordado && fechaLima(Date.parse(p.aliclik.recordado)) === fechaLima(ms) && horaAhora >= 19) {
      await enviar('preguntaEntrega', `🐾 ${nombre(p)}, ¿ya recibiste tu pedido *#${p.numero}*? Respóndeme *SÍ* y te envío la guía para aplicarlo 💜\nSi aún no llegó, cuéntame y lo coordinamos con el courier 🛵`);
    }
  }
  return n;
}

// Fecha (AAAA-MM-DD) en hora de Lima
const fechaLima = (ms = Date.now()) => new Date(ms - 5 * 3600e3).toISOString().slice(0, 10);

// Al dueño: a quién le toca recoger en Shalom, con sus códigos, para que le escriba. Provincia a los 2 días de la guía, Lima al día siguiente.
// Si sigue sin pagar el restante, una vez más 2 días después (Shalom guarda el pedido 48 horas).
async function avisarRecojos(ms) {
  if (!config.ownerPhone || !db.dentroDe24h(config.ownerPhone)) return 0; // WhatsApp no deja escribirle: sale apenas le escriba a Zöe
  const toca = Object.values(db.get().pedidos || {}).filter((p) => {
    if (p.estado !== 'esperando_saldo' || !p.guia?.enviada) return false;
    const dias = diasLima(p.guia.enviada, ms) - (esLima(p) ? 1 : 2);
    const vez = dias >= 2 ? 2 : dias >= 0 ? 1 : 0;
    if (!vez || (p.recojoAvisado || 0) >= vez) return false;
    p.recojoAvisado = vez; return true;
  });
  for (let i = 0; i < toca.length; i += 10) { // de 10 en 10 para que se lea bien
    const grupo = toca.slice(i, i + 10);
    const r = await wa.avisarDueno(`🏪 *Ya les toca recoger en Shalom* (${toca.length})\nRevisa que figure *en destino* y escríbeles:\n\n${grupo.map((p) => [
      `👤 *#${p.numero} · ${p.nombre || 'Sin nombre'}*${p.recojoAvisado === 2 ? ' ⚠️ segundo aviso' : ''}`,
      `📱 ${String(p.celularDeclarado || p.telefono).replace(/^51(?=9\d{8}$)/, '')}`,
      `🏪 ${[p.agenciaShalom, p.provincia].filter(Boolean).join(' · ') || 'agencia por confirmar'}`,
      p.guia.orden || p.guia.codigo ? `📄 ${[p.guia.orden && `Orden *${p.guia.orden}*`, p.guia.codigo && `Código *${p.guia.codigo}*`].filter(Boolean).join(' · ')}` : '',
      `🔑 Clave *${p.guia.clave || 'sin clave'}* · dásela cuando pague ${sumaRestante(p)}`,
    ].filter(Boolean).join('\n')).join('\n\n')}\n\n¿Prefieres que le avise yo? Escribe *agencia* y el número del pedido.`).catch((e) => ({ error: e.message }));
    if (r?.error) for (const p of grupo) p.recojoAvisado--; // no salió: se intenta en la próxima revisión
  }
  if (toca.length) db.guardar();
  return toca.length;
}

// Día de reparto: "el motorizado está en camino entre las 3 y 7 pm, te escribirá por WhatsApp"
async function recordatoriosRepartoInterno(ms = Date.now()) {
  const hoy = fechaLima(ms);
  const horaLimaAhora = new Date(ms - 5 * 3600e3).getUTCHours();
  if (horaLimaAhora < config.recordatorioHora || horaLimaAhora >= 21) return 0;
  let n = await seguimientos(ms);
  n += await avisarRecojos(ms);
  for (const p of Object.values(db.get().pedidos || {})) {
    const a = p.aliclik;
    if (p.estado !== 'en_aliclik' || !a?.recordarEl || a.recordado || a.recordarEl > hoy || !p.telefono) continue;
    a.recordado = ahora();
    db.guardarPedido(p);
    await wa.avisar(p.telefono, [
      `🛵 ¡Hola ${(p.nombre || '').split(' ')[0]}! Hoy llega tu pedido *#${p.numero}* de ZÖE-PET 🐾`,
      `El *motorizado autorizado* estará en camino entre las *${config.franjaReparto}*.`,
      '📲 Se comunicará contigo por WhatsApp antes de llegar, así que mantente atento(a) para recibir tu producto.',
      `💵 Ten listo tu pago de *${soles(saldoContraentrega(p))}*.`,
      '¡Gracias por confiar en nosotros! 🐶💜',
    ].join('\n'));
    n++;
  }
  return n;
}

function filaAliclik(p) {
  return {
    pedido: p.numero, nombre: p.nombre, dni: p.dni || '', telefono: p.celularDeclarado || p.telefono, direccion: p.direccion, distrito: p.distrito,
    provincia: p.provincia, departamento: p.departamento || '', referencia: p.referencia, productos: (p.productos || []).join(' | '),
    cobrar: saldoContraentrega(p).toFixed(2), ubicacion_maps: p.ubicacion || '',
  };
}

async function marcarEntregadoInterno(p) {
  const antes = p.estado;
  p.estado = 'entregado';
  p.entregado = ahora();
  db.guardarPedido(p);
  if (antes === 'en_aliclik' || antes === 'por_subir_aliclik') shopify.marcarPagado(p.shopifyId).catch(() => {});
  if (p.telefono && !p.postventa && antes !== 'entregado') {
    p.postventa = ahora();
    db.guardarPedido(p);
    vale.darPorEntrega(p.telefono, p.numero);
    await postventa(p);
    await avisarVale(p.telefono);
  }
}
// Le entrega su vale para la próxima compra. Fuera de las 24 h de WhatsApp queda pendiente hasta que vuelva a escribir
const textoVale = (tel) => [
  `🎁 *Tu cupón para tu próxima compra: S/ ${config.vale.monto} de descuento*`,
  `🏷️ Código: *${config.vale.codigo}* · Úsalo *cuando quieras*`,
  'Solo escríbeme *promociones* y te muestro tus precios con descuento. Vale *solo desde este mismo número* y *una sola vez*.',
  ...(permiso.acepta(tel) && sorteo.abierto() && sorteo.puede(tel) ? ['', '🎟 También puedes entrar a nuestro *sorteo*: escríbeme *sorteo* y te cuento cómo.'] : []),
];
const conFacebook = (foto) => ({ foto: info.urlImagen(foto), enlace: ['Síguenos en Facebook', config.facebookUrl], pie: PIE_FB });
// Lo marcaron entregado cuando ya no se le podía escribir: su cupón va cuando vuelve a escribir
async function avisarVale(tel) {
  const v = vale.de(tel);
  if (!v?.porAvisar || !wa.puedeTextoLibre(tel)) return;
  v.porAvisar = false; db.guardar();
  if (!vale.vigente(tel)) return;
  await wa.enviarJunto(tel, ['💜 *¡Gracias por tu compra!*', '', ...textoVale(tel)].join('\n'), conFacebook('vale-proxima-compra.jpg'));
}

// ---------- Postventa y clientes recurrentes ----------
// Para ser "cliente recurrente" (con descuento): 1ª compra entregada + video de su engreído con el producto
// + captura de que sigue la página de Facebook. Se pide UNA sola vez; el monto depende de la campaña ("descuento 15").
const descuentoActual = () => Number(db.get().ajustes?.descuentoRecompra ?? config.descuentoRecompra);
const FB = () => config.facebookUrl || 'nuestra página de Facebook ZÖE-PET';

async function postventa(p) {
  const nombre = (p.nombre || '').split(' ')[0];
  const c = buscarCliente({ telefono: p.telefono, dni: p.dni });
  const lineas = [
    `🎉 ¡${nombre}, qué alegría que tu engreído ya tenga su *ZÖE-PET*! 🐶💜`,
    '',
    '🧴 *Cómo aplicarlo:*',
    '• *Limpia y seca* la zona y *agita* el frasco',
    '• Da *2 rociadas* y *frota suavemente*. Si son *varias zonas*, 2 en cada una',
    '• *Mañana y tarde* por *4 semanas*, aunque lo veas mejor antes',
    '⚠️ *Solo para uso externo:* evita ojos y boca. Si notas irritación, suspende su uso.',
  ];
  const regalo = libro.ofrecer(p, true);
  if (regalo) { // su foto o video ahora es para reclamar el libro: no se ofrece otra cosa por lo mismo
    p.sinPremioVideo = true; db.guardarPedido(p);
    lineas.push('', regalo);
    if (c?.registrado) lineas.push('', '⭐ Como cliente recurrente ZÖE, sigues teniendo tu descuento en tus próximas compras 🎁');
  } else if (c?.registrado) {
    lineas.push('', `⭐ Como cliente recurrente ZÖE, sigues teniendo tu descuento en tus próximas compras 🎁`);
  } else if (config.vale.nuevos) {
    // Con el vale para todos ya no se ofrece otro descuento por el video (quien ya lo tenía ofrecido lo conserva)
    p.sinPremioVideo = true; db.guardarPedido(p);
    lineas.push('', '🎥 ¿Nos compartes un *video* de tu engreído mientras le aplicas el producto? Cuéntanos qué tenía: nos encanta ver cómo va 🐾');
  } else {
    lineas.push('',
      '🎁 *¡Hazte cliente recurrente ZÖE y obtén descuento en tus próximas compras!* Solo envíanos:',
      '🎥 Un *video* de tu engreído mientras le aplicas el producto (cuéntanos qué tenía 🐾)',
      '📸 Una *captura* de que nos sigues en Facebook (toca el botón de abajo 👇)',
      '',
      'Así te registramos y en tu siguiente compra te aplicamos el descuento de la campaña vigente 💜');
  }
  // Un solo mensaje final: modo de uso, su cupón y el botón de Facebook
  const libre = wa.puedeTextoLibre(p.telefono), v = vale.de(p.telefono);
  if (!libre) return wa.avisar(p.telefono, lineas.join('\n'));
  const conVale = v?.origen === 'entrega' && vale.vigente(p.telefono), primera = v?.porAvisar; // si ya lo vio al pagar, aquí solo se le recuerda
  if (conVale) { v.porAvisar = false; db.guardar(); lineas.splice(7, 0, '', ...textoVale(p.telefono)); }
  await wa.enviarJunto(p.telefono, lineas.join('\n'), conFacebook(conVale && primera ? 'vale-proxima-compra.jpg' : 'modo-de-uso.jpg'));
}

const clientes = () => { const d = db.get(); d.clientes = d.clientes || {}; return d.clientes; };
const claveCliente = (p) => (p.dni ? 'dni:' + p.dni : 'tel:' + p.telefono);
function buscarCliente({ telefono, dni, codigo }) {
  return Object.values(clientes()).find((x) => (codigo && x.codigo === codigo) || (dni && x.dni === dni) || (telefono && x.telefonos?.includes(telefono))) || null;
}

// Video (testimonio) + captura de Facebook → cliente recurrente
async function recibirTestimonio(p, tel, { esVideo }) {
  const c = clientes();
  const k = claveCliente(p);
  const reg = c[k] = c[k] || { nombre: p.nombre, dni: p.dni, telefonos: [], desde: ahora(), pedido: p.numero };
  reg.telefonos = [...new Set([...reg.telefonos, p.telefono, tel].filter(Boolean))];
  if (reg.registrado) {
    db.guardar();
    return wa.enviarTexto(tel, `💜 ¡Gracias por compartir a tu engreído! Ya eres cliente recurrente ZÖE (código *${reg.codigo}*) 🐾`);
  }
  if (p.sinPremioVideo) {
    if (esVideo) reg.video = ahora();
    db.guardar();
    await wa.avisarDueno(`🎥 ${p.nombre} (#${p.numero}) mandó ${esVideo ? 'un video' : 'una foto'} de su engreído.`);
    return wa.enviarTexto(tel, `🥰 ¡Qué lindo, gracias por compartirlo! Nos alegra mucho acompañar a tu engreído 🐶💜`);
  }
  if (esVideo) reg.video = ahora(); else reg.captura = ahora();
  if (reg.video && reg.captura) {
    reg.registrado = ahora();
    reg.codigo = 'ZOE-' + String(p.telefono || p.dni || '').slice(-4) + crypto.randomBytes(1).toString('hex').toUpperCase();
    db.guardar();
    await wa.enviarTexto(tel, [
      '😍 ¡Gracias por tu testimonio y por seguirnos! 🐶💜',
      `⭐ Ya eres *cliente recurrente ZÖE*. Tu código es *${reg.codigo}*.`,
      '🎁 En tu próxima compra te reconocemos por tu celular o DNI y te aplicamos el descuento de la campaña vigente automáticamente ✨',
    ].join('\n'));
    return wa.avisarDueno(`⭐ ${p.nombre} (#${p.numero}) mandó video y captura de Facebook → cliente recurrente ${reg.codigo}.`);
  }
  db.guardar();
  return wa.enviarTexto(tel, esVideo
    ? `🥰 ¡Qué lindo video, gracias! Solo falta la *captura* de que nos sigues en Facebook (${FB()}) y quedas registrado(a) como cliente recurrente 🎁`
    : `📸 ¡Gracias! Solo falta un *video* corto de tu engreído mientras le aplicas el producto y quedas registrado(a) como cliente recurrente 🎁`);
}

// Mandó la foto o el video de su mascota: se junta para el resumen de la noche, sin contestarle. Si escribió algo, le llega al dueño
async function paraLibro(p, tel, { esVideo, mediaId, texto = '' }) {
  const buffer = !esVideo && mediaId ? await wa.descargarMedia(mediaId).catch(() => null) : null;
  libro.recibir(p, { buffer, esVideo });
  if (texto.trim()) await pasarDuda(p, tel, `${esVideo ? '🎥 Un video' : '📸 Una foto'} con este texto: "${texto.slice(0, 300)}"\nLa guardé para el resumen del libro.`);
}

// Pedido nuevo de alguien que ya compró: lo reconocemos por celular, DNI o código
function reconocerCliente(p, texto = '') {
  // Vale: no se junta con el descuento de cliente recurrente, vale el mayor
  const conVale = vale.monto(p.telefono);
  if (conVale && conVale >= descuentoActual()) { p.descuento = conVale; p.codigoDescuento = config.vale.codigo; }
  const codigo = (String(texto).toUpperCase().match(/ZOE-[0-9A-F]{4,8}/) || [])[0];
  const previo = db.todos().find((x) => x.numero !== p.numero && x.estado === 'entregado' && ((p.dni && x.dni === p.dni) || x.telefono === p.telefono));
  const c = buscarCliente({ telefono: p.telefono, dni: p.dni, codigo });
  if (!previo && !c) { if (!p.descuento) return null; p.recurrente = true; return {}; }
  p.recurrente = true;
  if (!p.descuento && c?.registrado && descuentoActual() > 0) {
    p.descuento = descuentoActual();
    p.codigoDescuento = c.codigo;
  }
  return c || {};
}

// ---------- Datos del cliente ----------
// Antes de cobrar la seña, nos aseguramos de tener nombres completos, DNI, celular y dirección.
function numeroNuevo() {
  const d = db.get();
  d.siguientePedido = Math.max(d.siguientePedido || 5001, 5001);
  const n = String(d.siguientePedido++);
  db.guardar();
  return n;
}
async function pedirSenaChat(p) {
  p.instruccionesEnviadas = ahora();
  db.guardarPedido(p);
  // Por Shalom ve su agencia en el resumen y puede corregirla ahí mismo
  await enviarSena(p.telefono, separarPorChat(p), p.tipoEnvio === 'shalom' ? [[CAMBIAR_AGENCIA, '🏪 Cambiar agencia']] : []);
}
const DEPARTAMENTOS = 'amazonas ancash apurimac arequipa ayacucho cajamarca cusco cuzco huancavelica huanuco ica junin la libertad lambayeque loreto madre de dios moquegua pasco piura puno san martin tacna tumbes ucayali'.match(/la libertad|madre de dios|san martin|\w+/g);
const CIUDADES = 'trujillo chiclayo chimbote huaraz iquitos pucallpa tarapoto juliaca huancayo ilo sullana talara cañete canete huacho huaral barranca chincha pisco nazca jaen chala tingo maria puerto maldonado abancay moyobamba cerro de pasco'.match(/tingo maria|puerto maldonado|cerro de pasco|[\wñ]+/g);
// Provincias y ciudades de la región Lima que están fuera de Lima Metropolitana
const LIMA_REGION = ['canete', 'huaral', 'chancay', 'huacho', 'huaura', 'barranca', 'yauyos', 'cajatambo', 'oyon'];
// Distritos de Lima y Callao cuyo nombre también existe en provincias: se le pregunta al cliente
const REPETIDOS = ['miraflores', 'la victoria', 'san miguel', 'san luis', 'san isidro', 'santa rosa', 'independencia', 'bellavista', 'pueblo libre', 'comas', 'magdalena', 'cercado'];
const ventaBot = {
  anotar: (tel, t) => anotarPregunta(tel, t),
  // ¿Este texto es el nombre de un lugar que conocemos?
  zonaConocida(texto) {
    const t = norm(texto);
    return /^(lima|callao|lima metropolitana)$/.test(t) || Boolean(tarifas().mapa[t]) || DEPARTAMENTOS.includes(t) || CIUDADES.includes(t)
      || coberturaCourier().some((x) => norm(x.provincia) === t || x.distritos.some((y) => y.n === t));
  },
  esCiudad: (texto) => [...DEPARTAMENTOS, ...CIUDADES].includes(norm(texto)),
  zonaDe(texto) {
    const t = ` ${norm(texto).replace(/[^a-z0-9ñ ]/g, ' ').replace(/\s+/g, ' ').trim()} `;
    if (/ provincia /.test(t)) return 'provincia';
    if (LIMA_REGION.some((x) => t.includes(` ${x} `))) return 'provincia'; // "Cañete, Lima": va por agencia
    if (/ (lima|callao) /.test(t)) return 'lima';
    // Quitamos los distritos de Lima (los más largos primero): "San Martín de Porres" no es San Martín, y "Santa Rosa, Chiclayo" sí es provincia
    let resto = t; const deLima = [];
    for (const x of Object.keys(tarifas().mapa).sort((a, b) => b.length - a.length)) if (resto.includes(` ${x} `)) { deLima.push(x); resto = resto.replaceAll(` ${x} `, '  '); }
    if ([...DEPARTAMENTOS, ...CIUDADES].some((x) => resto.includes(` ${x} `))) return 'provincia';
    if (coberturaCourier().some((x) => !/^(lima|callao)$/.test(norm(x.provincia)) && resto.includes(` ${norm(x.provincia)} `))) return 'provincia';
    if (deLima.length) return deLima.every((x) => REPETIDOS.includes(x)) ? 'duda' : 'lima';
    return coberturaCourier().some((x) => x.distritos.some((y) => y.n.length > 3 && resto.includes(` ${y.n} `))) ? 'provincia' : null;
  },
  tipoEnvio: (d) => tipoEnvioPorDireccion({ ...d }),
  async crearPedido(tel, v) {
    const promo = venta.PROMOS[v.unidades];
    const d = v.datos;
    const enCallao = coberturaCourier().find((x) => norm(x.provincia) === 'callao')?.distritos.some((x) => x.n === norm(d.distrito));
    const provincia = d.provincia && (v.zona !== 'lima' || enLimaCallao(d)) ? d.provincia : v.zona === 'provincia' && d.departamento ? d.departamento : (enCallao ? 'Callao' : 'Lima');
    const datos = {
      numero: numeroNuevo(), telefono: tel, origen: 'chat', total: promo.total, unidades: v.unidades, productos: [promo.producto],
      nombre: d.nombre, dni: d.dni, celularDeclarado: d.celular || '', celularMalo: Boolean(v.celularMalo && d.celular === tel), direccion: d.direccion || '', distrito: d.distrito, provincia,
      departamento: d.departamento || (v.zona === 'lima' ? provincia : ''), referencia: d.referencia || '', tipoEnvio: v.tipoEnvio, agenciaShalom: v.tipoEnvio === 'shalom' ? v.agencia : '',
      ubicacion: v.ubicacion || '', ubicacionAgencia: Boolean(v.ubicacionAgencia),
    };
    vale.reconocer(tel, datos.celularDeclarado); // si WhatsApp oculta su número, se le reconoce por el celular del formulario
    const conocido = reconocerCliente(datos, '');
    const p = await nuevoPedido(datos);
    await wa.avisarDueno(`🛒 Pedido nuevo #${p.numero} *por chat*${conocido ? ' (cliente que vuelve ⭐)' : ''}: ${promo.nombre} – ${soles(p.total)} – ${p.nombre} (${[p.distrito, p.provincia].filter(Boolean).join(', ')}). 📱 ${p.celularDeclarado}. Envío: ${p.tipoEnvio === 'shalom' ? `Shalom, agencia: ${p.agenciaShalom}` : p.tipoEnvio === 'aliclik' ? 'contraentrega' : 'por definir'}.${p.agenciaShalom === 'Por confirmar' ? ' ⚠️ No conoce su agencia: ayúdale a ubicarla.' : sinVincular(p)}`);
    if (p.estado !== 'pendiente_adelanto') return; // ya había pagado y se confirmó
    return pedirSenaChat(p);
  },
  // Ya tiene un pedido sin pagar y eligió otra promoción
  async cambiarPromo(tel, numero, unidades) {
    const p = db.pedido(numero);
    if (!p || p.estado !== 'pendiente_adelanto') return wa.enviarTexto(tel, '🐾 Tu pedido ya está en preparación. Si quieres cambiarlo, te atiende una persona del equipo por aquí 💜');
    const promo = venta.PROMOS[unidades];
    Object.assign(p, { unidades, total: promo.total, productos: [promo.producto] });
    db.guardarPedido(p);
    await wa.avisarDueno(`🔁 El pedido #${p.numero} cambió a ${promo.nombre} (${soles(promo.total)}).`);
    if (p.origen === 'chat') return pedirSenaChat(p);
    return siguientePasoDatos(p, tel);
  },
};

async function siguientePasoDatos(p, tel) {
  const faltan = faltantes(p);
  p.faltan = faltan;
  db.guardarPedido(p);
  if (faltan.length) return wa.enviarTexto(tel, pedirDatos(p, faltan));
  p.instruccionesEnviadas = ahora();
  db.guardarPedido(p);
  await enviarSena(tel, instruccionesPago(p));
}

const soloSiNo = (t) => /^\s*(si|no|ok|okey|listo|gracias|hola|bueno|ya|esta bien|promociones)\W*$/i.test(t);
function leerMapa({ texto, ubicacion }) {
  if (ubicacion?.latitude) return { url: `https://maps.google.com/?q=${ubicacion.latitude},${ubicacion.longitude}`, nombre: [ubicacion.name, ubicacion.address].filter(Boolean).join(', ') };
  const m = String(texto || '').match(MAPS);
  return m ? { url: m[1], nombre: '' } : null;
}
// Lo que escribió junto al link ("Shalom Av. España https://maps…"); "mi ubicación" no dice nada nuevo
const sinMapa = (texto) => { const t = String(texto || '').replace(MAPS, '').trim(); return /ubicaci[oó]n|\bmapa?s?\b|^(aqu[ií]|ah[ií]|esta? es|este|listo|ya)\b/i.test(t) && t.length < 45 ? '' : t; };
function guardarUbicacion(p, mapa) {
  p.ubicacion = mapa.url;
  if (p.tipoEnvio === 'shalom' && p.agenciaShalom !== 'Por confirmar') p.ubicacionAgencia = true;
  db.guardarPedido(p);
  aHoja(p);
  return true;
}

// ---------- Pedido ya pagado: menos mensajes ----------
// Con la seña (o el saldo) confirmada, Zöe solo manda los avisos del pedido. Un "gracias" no se contesta
// y una duda la responde una persona: al cliente no se le escribe nada y el dueño recibe el aviso.
const CIERRE = new Set('ok okey okay oki okis okok listo lista perfecto genial excelente buenisimo buenazo bacan chevere super gracias graciass muchas muchisimas mil entendido ya vale de acuerdo bien muy bueno claro si dale igualmente bendiciones saludos a ti usted ustedes por todo la el su tu atencion ayuda informacion info apoyo amable zoe senorita senor amiga amigo estare atenta atento pendiente quedo espero esperare estoy buen buena buenas dia dias tarde tardes noche noches feliz lindo linda'.split(' '));
const SOLO_SALUDO = /^(buen[oa]s?|hola)( (dias?|tardes?|noches?))?$/;
function soloAgradece(texto) {
  if (/[?¿\d]/.test(texto)) return false;
  const t = norm(texto).replace(/[^a-zñ ]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!t) return Boolean(texto.trim()); // solo emojis
  return !SOLO_SALUDO.test(t) && t.split(' ').every((w) => CIERRE.has(w));
}
const PAGADO = ['por_definir_envio', 'por_subir_aliclik', 'en_aliclik', 'por_enviar_shalom', 'saldo_pagado'];
// Con la guía enviada sigue callada hasta que el equipo avisa la llegada con "agencia 5001"
const enCamino = (p) => p.estado === 'esperando_saldo' && !p.enAgencia && !p.seguimientos?.shalom3;
const esperaEntrega = (p) => Boolean(p && (PAGADO.includes(p.estado) || enCamino(p)) && !p.pideAgencia && !db.pedidosPorTelefono(p.telefono).some((x) => montoEsperado(x) !== null && !enCamino(x)));
// Paga el restante sin que se lo pidan: si el Yape ya entró se confirma (y recibe su clave); si no, lo revisa el dueño
async function pagoEnSilencio(p, tel, foto, texto = '') {
  const r = await revisarCodigo(p, { foto, texto });
  if (r.listo) return;
  p.clienteDiceQuePago = ahora(); db.guardarPedido(p);
  // Hay un Yape de ese monto esperando dueño: solo falta que el cliente diga su código
  const pide = r.busca === 'pedir_codigo' && !p.pideCodigo;
  if (pide) { p.pideCodigo = true; db.guardarPedido(p); await wa.enviarTexto(tel, PIDE_CODIGO(faltaPagar(p))); }
  await wa.avisarDueno(`📸 *#${p.numero}* (${p.nombre || tel}) ${foto ? 'mandó una foto, puede ser su comprobante' : `escribió: "${texto.slice(0, 200)}"`}. Le falta pagar ${soles(faltaPagar(p))} y no veo ese Yape${r.codigo ? ` (código ${r.codigo})` : ''}.${r.nota}${foto ? `\nMírala: ${config.publicUrl}/guias/${foto}` : ''}\nSi ya entró a tu cuenta, respóndeme: pagado ${p.numero}. ${pide ? 'Le pedí su código de seguridad.' : 'No le contesté al cliente.'}`);
}
// Saca el código del comprobante (foto) o del texto y busca ese Yape. listo = ya quedó confirmado (o no debía nada)
async function revisarCodigo(p, { foto, texto }) {
  let codigo = codigoEscrito(texto, p.pideCodigo), via = 'texto';
  if (!codigo && foto) {
    const buffer = (() => { try { return fs.readFileSync(path.join(config.guiasDir, foto)); } catch { return null; } })();
    codigo = (await leerComprobante(buffer))?.codigo || null; via = 'captura';
  }
  if (faltaPagar(p) === null) return { listo: true }; // se confirmó mientras leía la foto
  const limite = codigo ? !anotarCodigo(p, codigo, via) : false;
  const busca = limite ? false : await buscarPagoSuelto(p);
  const usado = busca !== true && codigo && codigoUsado(p, codigo);
  const nota = limite ? `\n⚠️ Ya mandó ${MAX_CODIGOS} códigos distintos: no reviso más solo.` : usado ? `\n⚠️ Ojo: el código ${codigo} ya pagó el pedido #${usado.numero}. Puede ser un comprobante repetido.` : '';
  return { listo: busca === true, busca, codigo, nota };
}
async function pasarDuda(p, tel, que) {
  // Varios mensajes seguidos del mismo cliente son un solo aviso
  if (!hace(tel, 'dudaPagado', 0.25)) return;
  await wa.avisarDueno(`💬 *#${p.numero}* (${p.nombre || tel}) te escribió:\n${que}\nSu pedido ya está confirmado, así que no le contesté. Respóndele desde la app.${p.estado === 'saldo_pagado' ? `\nSi ya lo recogió, escribe *entregado ${p.numero}* y le mando cómo se usa.` : ''}`);
}

// ---------- Mensajes de clientes ----------
const RE_PAGUE = /(^|[^a-z])(pagu[eé]|yape[eé]|yapie|deposit[eé]|transfer[ií]|plin[eé]|envi[eé] el pago|listo el pago)(?![a-z])/i;

const sinVincular = (p) => (p.tipoEnvio === 'shalom' && p.agenciaShalom && p.agenciaShalom !== 'Por confirmar' && !agencias.vinculada(p.agenciaShalom) ? ' ⚠️ No la encontré en la lista de Shalom: confírmala antes de enviar.' : '');
async function cambiarAgencia(p, agencia) {
  p.agenciaShalom = agencia; p.cambiaAgencia = false; db.guardarPedido(p); aHoja(p);
  await wa.avisarDueno(`🏪 El pedido #${p.numero} (${p.nombre}) cambió su agencia Shalom a: ${p.agenciaShalom}${sinVincular(p)}`);
  return wa.enviarTexto(p.telefono, `✅ ¡Listo! Tu pedido *#${p.numero}* irá a *${p.agenciaShalom}* 🏪${p.estado === 'pendiente_adelanto' ? `\nSolo falta tu seña de *${soles(ADELANTO())}* 💜` : ''}`);
}
async function mensajeCliente(tel, { texto = '', esImagen = false, esVideo = false, esAudio = false, mediaId = null, ubicacion = null, boton = '', opcion = '', contexto = '' }) {
  db.registrarMensajeEntrante(tel);
  if (tel === config.ownerPhone || config.equipo.includes(tel)) return comandoDueno(texto, { mediaId, esImagen, tel });
  vale.reconocer(tel); // cliente de antes de Zöe: su vale ya aparece en las promociones
  if (boton === 'retomar_no') { // "No, gracias" de un recordatorio que ya no se envía
    venta.terminar(tel);
    return wa.enviarTexto(tel, '💜 ¡No hay problema! Cuando quieras, escríbeme *promociones* y seguimos 🐾');
  }
  if (difusion.esRespuesta(boton)) return difusion.responder(tel, boton, contexto); // tocó un botón de la campaña a clientes antiguos
  // El dueño ya aprobó su libro, pero habían pasado 24 h: sale ahora que volvió a escribir
  if (libro.activo()) for (const x of db.pedidosPorTelefono(tel).filter((y) => y.libroAprobado && !y.libroEnviado)) await libro.entregar(x, tel).catch((e) => console.error('libro:', e.message));
  // Zöe no puede escuchar audios → pide que lo escriban (una vez cada 6 h)
  if (esAudio && esperaEntrega(db.pedidosPorTelefono(tel)[0])) return pasarDuda(db.pedidosPorTelefono(tel)[0], tel, '🎧 Un audio. Escúchalo en la app.');
  if (esAudio) return hace(tel, 'audio', 6) ? wa.enviarTexto(tel, '🎧 ¡Gracias por tu audio! Por ahora no puedo escucharlos 🙈 ¿Me lo escribes en un mensajito? Así te ayudo al toque 🐾') : undefined;

  // Respondió si quiere recibir promociones (después de su compra)
  if (permiso.esRespuesta(boton)) {
    const acepta = boton === permiso.SI;
    const ped = db.pedidosPorTelefono(tel).find((x) => x.permisoPreguntado);
    permiso.guardar(tel, acepta, { origen: 'pregunta después de la compra', pedido: ped?.numero || '', texto: ped?.permisoTexto || permiso.TEXTO });
    const yaFacebook = ped?.facebookEnviado;
    if (ped) { ped.facebookEnviado = true; db.guardarPedido(ped); }
    const gracias = acepta
      ? '🥰 *¡Gracias!* Te avisaremos por aquí cuando tengamos promociones y códigos de descuento para ti 🎁'
      : '💜 *¡Gracias por responder!* No te enviaremos promociones. Seguimos aquí para tu pedido y lo que necesites 🐾';
    if (acepta && sorteo.abierto() && sorteo.puede(tel)) { await wa.enviarTexto(tel, gracias); await sorteo.invitar(tel); }
    else if (yaFacebook) await wa.enviarTexto(tel, gracias);
    else await botonFacebook(tel, `${gracias}\n\n`);
    return wa.avisarDueno(`${acepta ? '✅' : '🔕'} ${tel}${ped ? ` (#${ped.numero}, ${ped.nombre})` : ''} ${acepta ? 'aceptó' : 'no aceptó'} recibir promociones.`);
  }
  // Cambió de opinión y lo escribe
  if (/\bno (quiero|deseo)( recibir)?( mas)? (promo|promos|promociones|publicidad)\b/i.test(texto.normalize('NFD').replace(/[\u0300-\u036f]/g, ''))) boton = vale.BAJA;
  // Tocó "No recibir promociones": queda anotado y se avisa, para no volver a incluirlo en una campaña
  if (boton === vale.BAJA) {
    permiso.guardar(tel, false, { origen: 'botón de la campaña' });
    await wa.avisarDueno(`🔕 ${tel} no quiere recibir promociones. Márcalo con "No" en tu Excel de clientes.`);
    return wa.enviarTexto(tel, '💜 ¡Listo! No te enviaremos más promociones. Si algún día nos necesitas, escríbenos por aquí 🐾');
  }
  // "Ya compré y no me funcionó" → no más promociones, fila en rojo y lo atiende una persona
  if (!boton && !esImagen && !esVideo && noFunciono.loDice(tel, texto)) {
    const r = noFunciono.marcar(tel, texto, contexto);
    venta.terminar(tel);
    await wa.enviarTexto(tel, '💜 Gracias por contárnoslo, y lamentamos que no haya sido lo que esperabas 🙏\nYa le pasé tu mensaje a nuestro equipo para que una persona te escriba. No te enviaremos más promociones 🐾');
    await wa.avisarDueno(`🔴 *No le funcionó*: ${tel}\n"${String(texto).slice(0, 300)}"\n${noFunciono.AVISO(r)} Respóndele desde la app (Zöe se pausa sola).`);
    (db.get().pausas ||= {})[tel] = new Date(Date.now() + config.pausaHumanoHoras * 3600e3).toISOString();
    db.guardar();
    return;
  }
  // Tocó "Sí, usar mi vale" en el mensaje de la campaña
  if (boton === vale.PAYLOAD) {
    if (vale.abierto()) vale.dar(tel);
    if (vale.vigente(tel)) {
      // Si dejó un pedido sin pagar, el vale se aplica a ese mismo
      const pend = db.pedidosPorTelefono(tel).find((x) => x.estado === 'pendiente_adelanto');
      if (pend) { Object.assign(pend, { descuento: Math.max(descuentoDe(pend), config.vale.monto), codigoDescuento: config.vale.codigo }); db.guardarPedido(pend); }
      return venta.mandarPromos(tel, '', pend ? { numero: pend.numero } : {});
    }
    return venta.mandarPromos(tel, vale.usado(tel) ? '💜 Ya usaste tu vale en un pedido anterior. ¡Gracias por volver!\n\n' : '💜 Tu vale ya venció, pero aún tienes nuestras promociones.\n\n');
  }

  // ¿Es el mensaje de pedido que manda la página web? → creamos el pedido aquí mismo
  const web = leerPedidoWhatsapp(texto);
  if (web) {
    venta.terminar(tel); // pidió por la web: ese pedido manda
    const numero = numeroNuevo();
    const datosPedido = { ...web, numero, telefono: tel, origen: 'whatsapp' };
    vale.reconocer(tel, normalizarTelefono(web.celular || web.celularDeclarado || '') || tel);
    const conocido = reconocerCliente(datosPedido, texto);
    const nuevo = await nuevoPedido(datosPedido);
    if (conocido) {
      await wa.enviarTexto(tel, `💜 ¡Qué gusto tenerte de vuelta, ${(web.nombre || '').split(' ')[0]}! 🐶${nuevo.descuento ? `\n🎁 Te aplicamos tu descuento de cliente ZÖE: *−${soles(nuevo.descuento)}*` : ''}`);
      await wa.avisarDueno(`⭐ #${numero} es de un cliente que vuelve${nuevo.descuento ? ` (descuento ${soles(nuevo.descuento)}, código ${nuevo.codigoDescuento})` : ''}.`);
    }
    await wa.avisarDueno(`🛒 Pedido nuevo #${numero} por WhatsApp: ${web.productos.join(', ')} – ${soles(web.total)} – ${web.nombre} (${[web.distrito, web.provincia].filter(Boolean).join(', ')}). Envío: ${nuevo.tipoEnvio || 'por definir'}.`);
    if (nuevo.estado !== 'pendiente_adelanto') return; // ya había un Yape esperando y se confirmó
    return siguientePasoDatos(nuevo, tel);
  }

  if (!esImagen && !esVideo && !RE_RECLAMO.test(texto.normalize('NFD').replace(/[\u0300-\u036f]/g, ''))) await avisarVale(tel);

  // "¿y mi cupón de descuento?" → se lo mostramos (también a quien pagó antes de que se mandara con la seña)
  if (!esImagen && !esVideo && !boton && !venta.venta(tel)?.paso && /\bcup[oó]n|\bmi vale\b|c[oó]digo de descuento|\bzoe10\b/i.test(texto) && !/sorteo/i.test(texto)
    && (!sorteo.de(tel)?.cupon || /descuento|compra/i.test(texto)) && !RE_RECLAMO.test(texto)) {
    const pagado = db.pedidosPorTelefono(tel).find((x) => (x.pagos || []).length && x.estado !== 'cancelado');
    if (pagado) vale.darPorEntrega(tel, pagado.numero);
    if (vale.de(tel)?.origen === 'campaña' && vale.vigente(tel)) return venta.mandarPromos(tel);
    if (vale.de(tel)?.origen === 'entrega' && vale.vigente(tel)) {
      vale.de(tel).porAvisar = false; db.guardar();
      return wa.enviarJunto(tel, textoVale(tel).join('\n'), { foto: info.urlImagen('vale-proxima-compra.jpg') });
    }
  }

  // Sorteo: "sorteo" → cómo participar; su foto (si no debe un pago, que sería su comprobante) → ¿nos sigues? → cupón
  // Permiso de la foto: se puede cambiar siempre, también con el sorteo cerrado (con el botón o escribiéndolo)
  if (sorteo.de(tel)?.cupon && sorteo.retiraFoto(texto)) return sorteo.responderPermisoFoto(tel, sorteo.FOTO_NO);
  if (sorteo.esPermisoFoto(boton) && (sorteo.abierto() || sorteo.de(tel)?.cupon)) return sorteo.responderPermisoFoto(tel, boton);
  if (sorteo.abierto()) {
    if (boton === sorteo.SIGO) return sorteo.confirmar(tel);
    if (!esImagen && !esVideo && sorteo.pideSorteo(texto) && !RE_RECLAMO.test(texto.normalize('NFD').replace(/[\u0300-\u036f]/g, ''))) return sorteo.invitar(tel);
    if (!esImagen && !esVideo && sorteo.esperaNombre(tel) && sorteo.esNombre(texto)) return sorteo.recibirNombre(tel, texto);
    if (esImagen && sorteo.esperaFoto(tel) && !db.pedidosPorTelefono(tel).some((x) => montoEsperado(x) !== null)) {
      const foto = mediaId ? await wa.descargarMedia(mediaId).then((b) => guardarFoto(b)).catch(() => '') : '';
      const conLibro = db.pedidosPorTelefono(tel).find((x) => libro.toca(x)); // la misma foto sirve para su libro
      if (conLibro) libro.recibir(conLibro, { buffer: foto ? fs.readFileSync(path.join(config.guiasDir, foto)) : null });
      return sorteo.recibirFoto(tel, foto);
    }
  }
  // Ya cerró la inscripción: quien tiene cupón puede seguir preguntando por su número y la fecha
  else if (config.sorteo.activo && sorteo.de(tel)?.cupon && !esImagen && !esVideo && /^\W*(mi )?(sorteo|cup[oó]n)( del sorteo)?\W*$/i.test(texto)) return sorteo.invitar(tel);

  // Está haciendo su pedido por chat (promo → zona → datos → agencia)
  const plano = texto.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const mapa = leerMapa({ texto, ubicacion });
  if (!esVideo && !RE_RECLAMO.test(plano) && await venta.atender(tel, { texto: mapa ? sinMapa(texto) : texto, esImagen, mapa, opcion }, ventaBot)) return;

  // Tocó "Cambiar agencia" en su resumen (sirve hasta que sale la guía): la toca en la lista o la escribe
  const conAgencia = db.pedidosPorTelefono(tel).find((x) => x.tipoEnvio === 'shalom' && ['pendiente_adelanto', 'por_enviar_shalom'].includes(x.estado));
  if (boton === CAMBIAR_AGENCIA || agencias.esOpcion(opcion)) {
    if (!conAgencia && !db.pedidosPorTelefono(tel).some((x) => x.tipoEnvio === 'shalom')) return venta.mandarPromos(tel, '🐾 Ese pedido quedó a medias. ¡Empecemos otra vez!\n\n'); // tocó una lista vieja
    if (!conAgencia) return wa.enviarTexto(tel, '🐾 Tu pedido ya salió, así que la agencia ya no se puede cambiar por aquí. Si necesitas ayuda, escríbenos 💜');
    if (agencias.elegida(opcion)) return cambiarAgencia(conAgencia, agencias.texto(agencias.elegida(opcion)));
    conAgencia.cambiaAgencia = true; db.guardarPedido(conAgencia);
    if (opcion !== agencias.OTRA && await agencias.enviar(tel, conAgencia, { desde: agencias.pagina(opcion) })) return;
    return wa.enviarTexto(tel, '🏪 ¿A qué *agencia Shalom* te lo enviamos? Escríbeme el nombre o la dirección (ej: "Shalom Sunampe, Chincha").');
  }
  if (conAgencia?.cambiaAgencia && !esImagen && !esVideo && !boton && texto.trim().length > 3 && !/[?¿]/.test(texto) && !RE_PAGUE.test(texto) && !RE_RECLAMO.test(plano) && !soloSiNo(plano)) {
    return cambiarAgencia(conAgencia, venta.agenciaDe(texto, conAgencia));
  }

  // Después de ver su resumen escribe otro celular: se corrige en su pedido
  const otro = /^\D{0,25}(\+?51)?\s*9\d{2}[\s-]?\d{3}[\s-]?\d{3}\D{0,3}$/.test(texto) && db.pedidosPorTelefono(tel)[0];
  if (otro && otro.celularMalo && !(otro.pagos || []).length) {
    otro.celularDeclarado = '51' + texto.replace(/\D/g, '').slice(-9); otro.celularMalo = false; db.guardarPedido(otro);
    await wa.avisarDueno(`📱 El pedido #${otro.numero} cambió su celular a ${otro.celularDeclarado}.`);
    return wa.enviarTexto(tel, `✅ ¡Listo! Te contactamos al *${otro.celularDeclarado.slice(-9)}* 🐾`);
  }

  const m = !mapa && texto.match(/#?\s*(\d{4,7})\b/); // los números de un link de Maps no son un pedido
  let p = m && db.pedido(m[1]);
  // El número de una dirección o de un DNI no es un número de pedido: solo si escribe "pedido 5001", "#5001" o el número solo
  if (p && p.telefono !== tel && !/(pedido|orden|#)\D{0,8}\d|^\D{0,3}\d+\D{0,3}$/i.test(texto)) p = null;
  if (p && p.telefono !== tel) { p.telefono = tel; db.guardarPedido(p); }
  if (!p) p = db.pedidosPorTelefono(tel)[0];

  // Reclamo (llegó incompleto, otro producto, dañado, no llegó) → Zöe calma al cliente, avisa al dueño y deja que una persona lo atienda
  const sinTilde = texto.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const esReclamo = !esImagen && !esVideo && RE_RECLAMO.test(sinTilde);
  // Pedido que no está en Zöe (ej. venta manual) y pregunta por su clave/guía/pedido → lo atiende una persona
  const consultaManual = !p && !esImagen && !esVideo && RE_CONSULTA_PEDIDO.test(sinTilde) && !RE_HACER_PEDIDO.test(sinTilde);
  if (esReclamo || consultaManual) {
    await wa.enviarTexto(tel, esReclamo
      ? `💜 ¡Gracias por avisarnos${p ? ` sobre tu pedido *#${p.numero}*` : ''}! Lamentamos el inconveniente 🙏\nYa le pasé tu mensaje a nuestro equipo y una persona te escribe en breve para solucionarlo. Si puedes, envíanos una foto de lo que recibiste 📸🐾`
      : `💜 ¡Gracias por escribirnos! Ya le pasé tu mensaje a nuestro equipo y una persona te responde en breve con los datos de tu pedido 🙏🐾`);
    await wa.avisarDueno(`⚠️ *${esReclamo ? 'Reclamo' : 'Consulta de pedido (no está en Zöe)'}* de ${tel}${p ? ` (pedido #${p.numero}, ${p.productos?.join?.(', ') || ''})` : ''}:\n"${String(texto).slice(0, 300)}"\nZöe le dijo que una persona le escribe. Respóndele desde la app (Zöe se pausa sola).`);
    const pausas = (db.get().pausas ||= {});
    pausas[tel] = new Date(Date.now() + config.pausaHumanoHoras * 3600e3).toISOString();
    db.guardar();
    return;
  }

  // "Ya recibí mi pedido" → entregado (y postventa)
  // (por Shalom lo cierra el equipo con "entregado 5001": abajo le llega el aviso)
  if (p && p.estado === 'en_aliclik' && !esImagen && !esVideo
      && (/\b(ya\s+)?(lo\s+|la\s+)?(recib[ií]|recog[ií]|lleg[oó]|me\s+lleg[oó])/i.test(texto) || (p.seguimientos?.preguntaEntrega && /^\s*(s[ií]|si+|ok|listo|ya)\b/i.test(texto)))
      && !/no\s+(me\s+)?(ha\s+)?(lleg|recib|recog)|clave|gu[ií]a|c[oó]digo|comprobante|yape/i.test(texto)) {
    await marcarEntregado(p);
    await wa.avisarDueno(`✅ El cliente de #${p.numero} confirmó que recibió su pedido. Lo marqué como entregado.`);
    return;
  }

  // Foto o video de su engreído después de recibir el pedido → código de descuento
  if (p && p.estado === 'entregado' && (esVideo || esImagen) && !db.pedidosPorTelefono(tel).some((x) => montoEsperado(x) !== null)) {
    if (libro.toca(p)) return paraLibro(p, tel, { esVideo, mediaId, texto });
    if (p.libroEnviado) return wa.avisarDueno(`📸 *#${p.numero}* (${p.nombre || tel}) mandó ${esVideo ? 'otro video' : 'otra foto'}. Ya tiene su libro, así que no le contesté.`);
    return recibirTestimonio(p, tel, { esVideo });
  }

  // Ubicación de Google Maps (mensaje de ubicación o link)
  if (p && mapa) {
    guardarUbicacion(p, mapa);
    texto = sinMapa(texto) || (p.pideAgencia ? mapa.nombre : '');
    const shalom = p.tipoEnvio === 'shalom';
    await wa.enviarTexto(tel, !shalom ? '📍 ¡Gracias! Guardamos tu ubicación para que el courier llegue exacto 🛵'
      : p.agenciaShalom === 'Por confirmar' ? '📍 ¡Gracias! Con tu ubicación te confirmamos por aquí la agencia Shalom más cercana 🏪'
        : `📍 ¡Gracias! Guardamos la ubicación de tu agencia Shalom 🏪${p.pideAgencia && !texto ? '\n\n¿Me escribes también el *nombre o la dirección* de esa agencia?' : ''}`);
    if ((p.pagos || []).length && p.estado !== 'entregado') await wa.avisarDueno(`📍 Ubicación de #${p.numero} (${p.nombre})${shalom ? ` · Shalom: ${p.agenciaShalom || 'agencia por confirmar'}` : ''}:\n${mapa.url}`);
    if (!texto) { if ((p.pagos || []).length && !p.pideAgencia && p.estado !== 'entregado') await permiso.preguntar(p); return; }
  }

  // Ya pagó y solo agradece → silencio. Si tiene una duda → la responde una persona.
  // Siguen igual: los botones, pedir promociones o su clave de recojo, y todo lo de arriba (reclamo, "ya me llegó", cupón, ubicación).
  if (p && !esImagen && !esVideo && !boton && (p.pagos || []).length && !p.pideAgencia && soloAgradece(texto)
    && (esperaEntrega(p) || montoEsperado(p) === null || /gracias/i.test(texto))) return; // "listo" con un saldo pendiente puede ser que ya pagó
  if (esperaEntrega(p) && !boton && !RE_HACER_PEDIDO.test(plano) && !RE_PROMOS.test(plano) && !(p.estado === 'saldo_pagado' && p.guia?.clave && /\bclave\b/i.test(texto))) {
    if (!esImagen && !esVideo && !texto.trim()) return; // un sticker
    if (enCamino(p) && !esImagen && !esVideo && (RE_PAGUE.test(texto) || codigoEscrito(texto, p.pideCodigo))) return pagoEnSilencio(p, tel, '', texto);
    if (!esImagen && !esVideo) { anotarPregunta(tel, texto); return pasarDuda(p, tel, `"${texto.slice(0, 300)}"`); }
    if (libro.toca(p)) return paraLibro(p, tel, { esVideo, mediaId, texto });
    const foto = esImagen && mediaId ? await wa.descargarMedia(mediaId).then((b) => guardarFoto(b)).catch(() => '') : '';
    if (foto) { p.comprobantes = [...(p.comprobantes || []), { foto, etapa: p.estado, recibido: ahora() }]; db.guardarPedido(p); }
    if (enCamino(p) && esImagen) return pagoEnSilencio(p, tel, foto);
    return pasarDuda(p, tel, foto ? `📸 Una foto: ${config.publicUrl}/guias/${foto}` : esVideo ? '🎥 Un video. Míralo en la app.' : '📸 Una foto. Mírala en la app.');
  }

  // Si al pedido le faltan datos, lo que escriba se usa para completarlos
  if (p && p.estado === 'pendiente_adelanto' && p.faltan?.length && !esImagen && texto) {
    if (completarDatos(p, texto, p.faltan)) {
      db.guardarPedido(p);
      if (!p.tipoEnvio) { p.tipoEnvio = tipoEnvioPorDireccion(p); db.guardarPedido(p); }
      return siguientePasoDatos(p, tel);
    }
  }

  // ---------- Ventas por chat ----------
  // Quien ya recibió su pedido puede volver a comprar: se le atiende como cliente nuevo
  const cerrado = p && ['entregado', 'devuelto', 'cancelado'].includes(p.estado);
  const abierto = p && !cerrado ? p : null;
  const sinPedido = !abierto;
  const quierePedir = !esImagen && RE_HACER_PEDIDO.test(plano);
  const enEspera = abierto && (abierto.pideCodigo || abierto.pideAgencia);

  // "Quiero 2 sprays": va directo, sin repetirle las promociones
  const directo = !esImagen && !enEspera ? venta.leerPromo(texto, false) : null;
  if (directo !== null && (sinPedido || abierto.estado === 'pendiente_adelanto')) {
    if (abierto) { if (venta.PROMOS[directo]) return ventaBot.cambiarPromo(tel, abierto.numero, directo); } else {
      const hola = info.presentacion(tel);
      if (hola) await wa.enviarTexto(tel, hola.trim());
      return venta.empezarConPromo(tel, directo, texto, ventaBot);
    }
  }
  if (!esImagen && !RE_PAGUE.test(texto) && pideAyudaQR(plano)) return explicarQR(tel);
  // Pide cuenta o cómo pagar y aún no tiene pedido → primero elige su promo
  if (sinPedido && !esImagen && RE_PIDE_CUENTA.test(plano)) {
    return venta.mandarPromos(tel, '💜 ¡Claro que sí! Elige tu promoción, me das tus datos de envío y al toque te paso el *Yape* y la *cuenta* para tu seña de S/ 20 🐾\n\n');
  }
  if (sinPedido && quierePedir) return venta.mandarPromos(tel);
  // Tiene un pedido abierto y pide ver las promociones: si no ha pagado, puede cambiarla; si ya pagó, es otro pedido
  if (abierto && !esImagen && !enEspera && !m && (quierePedir || RE_PROMOS.test(plano))) {
    return venta.mandarPromos(tel, '', abierto.estado === 'pendiente_adelanto' ? { numero: abierto.numero } : {});
  }
  if (!esImagen && /^\s*mas opciones\s*$/i.test(plano)) return menu(tel, '🐾 Aquí tienes todo lo que puedo contarte. Toca *Ver opciones* 👇');

  // ¿Pide información del producto? (ficha, modo de uso, precios, síntomas de su mascota...)
  // Si escribe su número de pedido, o ya tiene pedido y pregunta por precio/envío, sigue el flujo del pedido.
  const temas = !esImagen && !m && !enEspera
    ? info.detectar(texto).filter((t) => sinPedido || !['precios', 'envio'].includes(t.id)) : [];
  if (temas.length && !RE_PAGUE.test(texto)) {
    const pidePromos = sinPedido && temas.some((t) => t.id === 'precios');
    const resto = pidePromos ? temas.filter((t) => t.id !== 'precios') : temas;
    // Las casillas para seguir van en el mismo mensaje de la respuesta
    const ids = temas.map((t) => t.id);
    const sig = [['uso', 'Modo de uso'], ['ficha', 'Ficha técnica'], ['envio', 'Envíos']].filter(([id]) => !ids.includes(id)).slice(0, 2);
    const seguir = sinPedido && !pidePromos ? { botones: [['precios', '🔥 Ver promociones'], ...sig], pie: 'Toca una opción para seguir 👇' } : {};
    if (ids.includes('confianza')) hace(tel, 'facebook', 24 * 30); // esa respuesta ya lleva el link de Facebook
    // Su primer mensaje es "información": la bienvenida ya lo cuenta todo
    if (sinPedido && ids.join() === 'info' && !db.get().presentados?.[tel]) return bienvenida(tel);
    if (resto.length) await info.responder(wa, tel, resto, seguir);
    if (pidePromos) return venta.mandarPromos(tel); // foto de la oferta + "¿cuál deseas separar?"
    return;
  }

  // "Gracias", "excelente", "ok"... → respuesta corta en vez de repetir todo el menú
  if (sinPedido && !esImagen && RE_AGRADECE.test(texto)) {
    return wa.enviarTexto(tel, `🥰 ¡Con gusto! Cuando quieras separar el tuyo, escríbeme *promociones* y te ayudo por aquí 🐾`);
  }

  if (sinPedido && esImagen) {
    // Foto de la mascota (o un comprobante sin pedido): la ve una persona, Zöe orienta mientras tanto
    if (hace(tel, 'foto', 6)) await wa.avisarDueno(`📸 ${tel} mandó una foto y no tiene pedido abierto. Mírala en la app: puede ser su mascota o un comprobante.`);
    return wa.enviarBotones(tel, `${info.presentacion(tel)}📸 ¡Gracias por la foto! Ya la está viendo una persona del equipo 💜\n\nMientras tanto, cuéntame: ¿se rasca, se lame o se le cae el pelo? ¿Desde cuándo? 🐾`, CASILLAS);
  }
  if (sinPedido) {
    // Saludo ("hola", "buenas"...) → bienvenida con casillas. Otro texto que Zöe no entiende → casillas cortas, y si es una pregunta avisa a una persona.
    const esSaludo = /^\W*(hola|holi|ola|buen[oa]s?|hey|hi|alo|al[oó]|saludos)\b/i.test(texto);
    const soloSaludo = esSaludo && texto.trim().split(/\s+/).length <= 5;
    const conocida = db.get().presentados?.[tel];
    if (!soloSaludo && texto) anotarPregunta(tel, texto);
    hace(tel, 'menu', 24);
    const d = db.get(); d.presentados ||= {}; d.presentados[tel] ||= new Date().toISOString(); db.guardar();
    const duda = !soloSaludo && /[?¿]/.test(texto);
    if (duda && hace(tel, 'duda', 3)) await wa.avisarDueno(`❓ ${tel} pregunta algo que no sé responder:\n"${texto.slice(0, 300)}"\nRespóndele desde la app (Zöe se pausa sola).`);
    if (soloSaludo || !conocida) await bienvenida(tel);
    if (duda) return wa.enviarTexto(tel, '💜 ¡Buena pregunta! Ya se la pasé a una persona del equipo para que te responda por aquí 🙌');
    return soloSaludo || !conocida ? undefined : wa.enviarBotones(tel, '🐾 ¿En qué te ayudo? Toca una opción 👇', CASILLAS);
  }

  let fotoComprobante = null;
  // Guardamos las capturas de comprobantes que manda el cliente (las ves en el panel)
  if (esImagen && mediaId) {
    try {
      const foto = guardarFoto(await wa.descargarMedia(mediaId));
      p.comprobantes = [...(p.comprobantes || []), { foto, etapa: p.estado, recibido: ahora() }];
      db.guardarPedido(p);
      fotoComprobante = foto;
    } catch (e) { console.error('No pude guardar el comprobante', e.message); }
  }

  const monto = montoEsperado(p);
  if (monto !== null) {
    if (!esImagen && !p.faltan?.length && !RE_PAGUE.test(texto) && (RE_CUENTA_ESCRITA.test(plano) || RE_PIDE_CUENTA.test(plano))) return wa.enviarTexto(tel, cuentasPorEscrito(monto));
    if (esImagen || RE_PAGUE.test(texto) || codigoEscrito(texto, p.pideCodigo)) {
      const r = await revisarCodigo(p, { foto: fotoComprobante, texto });
      if (r.listo) return;
      const falta = faltaPagar(p);
      p.clienteDiceQuePago = ahora();
      p.pideCodigo = !codigosDe(p).length;
      db.guardarPedido(p);
      // Transferencias y Plin no llevan código: el dueño revisa la captura y confirma con un mensaje
      if (fotoComprobante || r.nota) await wa.avisarDueno(`📸 #${p.numero} (${p.nombre}) mandó su ${fotoComprobante ? 'comprobante' : 'código'} de ${soles(falta)}${r.codigo ? ` (código ${r.codigo})` : ''}. Aún no veo ese pago en Yape.${r.nota}${fotoComprobante ? `\nMíralo: ${config.publicUrl}/guias/${fotoComprobante}` : ''}\nSi ya entró a tu cuenta, respóndeme: pagado ${p.numero}`);
      if (p.pideCodigo) return wa.enviarTexto(tel, PIDE_CODIGO(falta));
      return wa.enviarTexto(tel, `Gracias 🙌 Estoy verificando tu pago de ${soles(falta)}${r.codigo ? ` con el código *${r.codigo}*` : ''} directamente en nuestra cuenta. Apenas aparezca te confirmo por aquí y te digo cuándo llega tu pedido 🚚${r.codigo ? '\n_Si ese no es tu código de seguridad, escríbeme el correcto._' : ''}`);
    }
    if (p.estado === 'pendiente_adelanto' && p.faltan?.length) return wa.enviarTexto(tel, pedirDatos(p, p.faltan));
    if (p.estado === 'pendiente_adelanto' && (!p.instruccionesEnviadas || m)) {
      p.instruccionesEnviadas = ahora();
      db.guardarPedido(p);
      if (p.origen === 'chat') return pedirSenaChat(p);
      return enviarSena(tel, instruccionesPago(p));
    }
    return wa.enviarTexto(tel, `Tu pedido *#${p.numero}* está esperando un Yape de *${soles(monto)}* al ${config.yape.numero}. Si ya pagaste, escríbeme "ya pagué".`);
  }

  if (p.pideAgencia && texto.trim().length > 3) {
    p.agenciaShalom = venta.agenciaDe(texto, p);
    p.pideAgencia = false;
    db.guardarPedido(p);
    await wa.avisarDueno(`Pedido #${p.numero} (Shalom): agencia elegida → ${p.agenciaShalom}${sinVincular(p)}`);
    return conFichaYFacebook(p, `¡Perfecto! Lo enviamos a: *${p.agenciaShalom}* 👍 Te mando la guía apenas salga.`);
  }

  const respuestas = {
    por_definir_envio: `Tu adelanto del pedido *#${p.numero}* ya está confirmado ✅ En breve te decimos cómo te lo enviamos.`,
    por_subir_aliclik: `Tu pedido *#${p.numero}* está confirmado ✅ Lo estamos preparando para enviarlo a tu domicilio. Al recibirlo pagas *${soles(saldoContraentrega(p))}* al courier.`,
    en_aliclik: `Tu pedido *#${p.numero}* ya está con el courier 🚚${p.aliclik?.codigo ? ' Código: *' + p.aliclik.codigo + '*.' : ''} Al recibirlo pagas *${soles(saldoContraentrega(p))}*.`,
    por_enviar_shalom: `Tu pedido *#${p.numero}* está confirmado ✅ Lo estamos preparando para enviarlo por Shalom${p.agenciaShalom ? ' a ' + p.agenciaShalom : ''}. Te mando la guía apenas salga 📦`,
    saldo_pagado: p.guia?.clave ? `Tu clave para recoger en Shalom es *${p.guia.clave}* 🔑${p.guia.orden ? ' (orden ' + p.guia.orden + (p.guia.codigo ? ', código ' + p.guia.codigo : '') + ')' : ''}` : 'Tu pago está completo ✅ En breve te enviamos la clave de recojo.',
    entregado: `¡Gracias por tu compra en ${config.tienda}! 🐾 Si necesitas algo más, escríbenos por aquí.`,
  };
  return wa.enviarTexto(tel, respuestas[p.estado] || `Tu pedido *#${p.numero}* está en estado: ${ESTADOS[p.estado] || p.estado}.`);
}

// ---------- Comandos del dueño (desde OWNER_PHONE) ----------
const AYUDA = `Comandos:
• agencia 5001 — ya viste en Shalom que llegó: Zöe le avisa al cliente y le pide el monto restante
• carga — PDF de pedidos a cargar hoy (Lima / Provincia, promos X1 X2 X3)
• resumen — adelantos nuevos desde el último resumen
• hoy — adelantos de hoy
• pendientes — pedidos esperando un Yape
• pagos — Yapes que no supe a qué pedido van
• asignar N 1001 — asigna el Yape N de la lista al pedido
• pagado 1001 (o "pago 1001", "1001 pagado") — confirmas a mano el pago que espera el pedido
• contraentrega 1001 — el pedido va a domicilio (contraentrega)
• shalom 1001 (o "sin cobertura 1001") — no hay llegada a domicilio: va a la agencia Shalom más cercana y Zöe se lo explica al cliente
• subir — lista de pedidos contraentrega para programar con el courier
• subido 1001 1002 … — ya los programaste con el courier (avisa al cliente)
• borrar prueba 1001 — borra un pedido tuyo de prueba y la memoria de ese chat, para probar desde cero
• descuento 15 — cambia el descuento de clientes recurrentes según la campaña
• no funcionó 9XXXXXXXX — no mandarle más promociones y marcarlo en rojo en la hoja de clientes
• campaña — cómo va la campaña a clientes antiguos (también: campaña prueba 9XXXXXXXX, campaña iniciar, campaña parar)
• flete 1001 10 — corrige el flete Shalom y el saldo del cliente
• 📷 FOTO de la guía con texto "1001" (el bot lee el flete de la foto) o "1001 8" (pedido y el TOTAL que dice la guía) — envía la guía en un solo mensaje; después te aviso cuándo le toca recoger (clave = 4 últimos dígitos del celular). Opcional: "clave 4521", "codigo ABC123"
• guia 1001 CODIGO CLAVE — lo mismo, sin foto
• libros — PDF con las fotos y videos que faltan revisar (llega solo en la noche)
• 1001 1002 00 — envía el libro a esos pedidos (el 00 confirma)
• libro 1001 — envía el libro a un pedido aunque no haya mandado su foto
• clave 1001 XXXX — mandar/corregir la clave de recojo
• entregado 1001 — pedido entregado
• pedido 1001 — ver un pedido
Panel web: ${config.publicUrl || 'TU-SERVIDOR'}/panel`;

// Borra un pedido de prueba y lo que Zöe recuerda de ese chat. Nunca uno con un pago real leído de Yape o ya despachado
async function borrarPrueba(numero) {
  const p = db.pedido(numero);
  if (!p) return `No encuentro el pedido #${numero || '?'}. Escríbelo así: "borrar prueba 1001".`;
  if ((p.pagos || []).some((x) => !/^manual/.test(x.como || '')) || p.guia || p.aliclik?.subido || ['en_aliclik', 'esperando_saldo', 'saldo_pagado', 'devuelto'].includes(p.estado)) {
    return `⚠️ El pedido #${numero} (${p.nombre}) tiene un pago real de Yape o ya salió. Por seguridad no lo borro.`;
  }
  const tel = p.telefono, d = db.get();
  p.estado = 'cancelado'; await aHoja(p); // en la hoja queda "Cancelado"
  libro.borrarFotos(p);
  delete d.pedidos[String(numero)];
  const otros = tel ? db.pedidosPorTelefono(tel).map((x) => `#${x.numero}`) : [];
  if (tel) {
    venta.terminar(tel);
    for (const k of ['presentados', 'pausas', 'ultimoMensaje', 'retomar']) if (d[k]) delete d[k][tel];
    for (const m of Object.values(d.marcas || {})) delete m[tel];
    if (d.vales?.[tel]?.pedido === String(numero)) delete d.vales[tel];
    if (d.permisos?.[tel]?.pedido === String(numero)) { delete d.permisos[tel]; delete d.sinPromociones?.[tel]; }
  }
  db.guardar();
  return `🧹 Borré el pedido de prueba #${numero} (${p.nombre}) y la memoria de ese chat.${otros.length ? ` Ese número conserva otros pedidos: ${otros.join(', ')}.` : ' Ya puedes probar desde cero.'}\nEn tu hoja quedó como "Cancelado": si no quieres verla, borra esa fila a mano.`;
}

async function comandoDueno(texto, opts = {}) {
  const { mediaId, esImagen } = opts;
  const responder = (t) => wa.enviarTexto(opts.tel || config.ownerPhone, t);
  const tokens = texto.trim().split(/\s+/).filter(Boolean);

  // Foto de guía: la descripción empieza con el número de pedido
  if (esImagen && mediaId) {
    // Texto de la foto: "1001 10" (pedido y flete) · "1001 flete 10" · "1001 10 clave 4521" · "1001 codigo X"
    const txt = texto.toLowerCase();
    const num = (tokens[0] || '').replace('#', '');
    const p = num && db.pedido(num);
    if (!p) return responder('Para enviar una guía, manda la FOTO con el número de pedido y el flete. El flete es el TOTAL de abajo de la guía. Ej: "1001 8" (pedido 1001, flete S/ 8).');
    const flete = (txt.match(/flete\s*s?\/?\.?\s*(\d+(?:[.,]\d+)?)/) || [])[1] || tokens.slice(1).find((t) => /^\d{1,2}([.,]\d+)?$/.test(t));
    const clave = (txt.match(/clave\s*:?\s*(\d{3,6})/) || [])[1];
    const codigo = (texto.match(/c[oó]digo\s*:?\s*(\S+)/i) || [])[1];
    const foto = guardarFoto(await wa.descargarMedia(mediaId));
    const r = await enviarGuia(p, { foto, flete: flete && String(flete).replace(',', '.'), clave, codigo });
    return responder(resumenGuia(p, r));
  }

  const paraEnviar = !esImagen && libro.activo() ? libro.leerLista(texto) : null;
  if (paraEnviar) return responder(await libro.enviarLista(paraEnviar));
  if (!esImagen && libro.activo() && tokens.length > 1 && tokens.every((t) => /^#?\d{4,6},?$/.test(t))) return responder(`¿Les envío el libro? Repite la lista con *00* al final para confirmar:\n*${tokens.map((t) => t.replace(/[#,]/g, '')).join(' ')} 00*`);
  // Una guía espera su monto: "5009 8", "5009 S/ 8", o solo "8" si es la única
  const esperan = Object.values(db.get().pedidos || {}).filter((p) => p.guiaPendiente);
  const monto = esperan.length && !esImagen && texto.trim().match(/^(?:#?(\d{4,6})\s+)?(?:s\/?\.?\s*)?(\d{1,2}(?:[.,]\d{1,2})?)(?:\s*soles)?$/i);
  const suya = monto && (monto[1] ? esperan.find((p) => p.numero === monto[1]) : esperan.length === 1 && esperan[0]);
  if (suya && Number(monto[2].replace(',', '.')) > 0) return responder(resumenGuia(suya, await cambiarFlete(suya, Number(monto[2].replace(',', '.')))));
  // "5001 agencia" / "#5001 en agencia" / "5001 llegó" → igual que "agencia 5001"
  if (/^#?\d{3,6}$/.test(tokens[0] || '') && /^(agencia|llego|llegó|en)$/i.test(tokens[1] || '')) tokens.splice(0, tokens.length, 'agencia', tokens[0]);
  // "Pago 5007", "pagó 5007", "#5007 pagado", "confirmar pago del pedido 5007" → igual que "pagado 5007".
  // Solo si el mensaje entero dice eso: "no pagó 5007" o "¿pagó 5007?" no confirman nada.
  const frase = tokens.join(' ').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[\s.!]+$/, '');
  const PAGO = '(?:ya )?(?:pago|pagado|pagada|(?:confirmar|confirmado|confirmo|confirma)(?: el)?(?: pago)?)';
  const pagoDe = frase.match(new RegExp(`^${PAGO}(?: del?)?(?: el)?(?: pedido)? #?(\\d{4,6})$`)) || frase.match(new RegExp(`^(?:pedido )?#?(\\d{4,6}) ${PAGO}$`));
  if (pagoDe) tokens.splice(0, tokens.length, 'pagado', pagoDe[1]);
  const [cmd, ...args] = tokens;
  let c = (cmd || '').toLowerCase();
  if (['contraentrega', 'domicilio', 'courier'].includes(c)) c = 'aliclik';
  if (c === 'sin' && /^cobertura$/i.test(args[0] || '')) { c = 'shalom'; args.shift(); } // "sin cobertura 5001"
  if (c === 'sincobertura') c = 'shalom';
  const num = (args[0] || '').replace('#', '');
  const buscar = (n) => db.pedido(n) || (responder(`No encuentro el pedido #${n}.`), null);

  // "agencia 5001" / "llego 5001": revisaste en Shalom que ya está en destino → Zöe le pide el monto restante al cliente
  if (c === 'agencia' || c === 'llego' || c === 'llegó' || (c === 'en' && /^agencia$/i.test(args[0] || ''))) {
    const n = (c === 'en' ? args[1] : args[0] || '').replace('#', '');
    const p = buscar(n);
    if (!p) return;
    if (p.estado !== 'esperando_saldo') return responder(`El pedido #${n} no está esperando el saldo de Shalom (${ESTADOS[p.estado]}).`);
    p.seguimientos = { ...(p.seguimientos || {}), shalom1: p.seguimientos?.shalom1 || ahora(), shalom2: p.seguimientos?.shalom2 || ahora(), shalom3: ahora() };
    p.enAgencia = ahora();
    db.guardarPedido(p);
    await wa.avisar(p.telefono, textoEnAgencia(p, true));
    return responder(`Listo ✅ Le avisé al cliente del pedido #${p.numero} que ya está en la agencia y le pedí ${soles(saldoShalom(p))}.`);
  }

  if (c === 'carga' || c === 'cargar' || c === 'pdf') return enviarCarga(opts.tel || config.ownerPhone);

  if (c === 'resumen') {
    const d = db.get();
    return responder(resumen(d.ultimoResumen?.hora || new Date(Date.now() - 24 * 3600e3).toISOString()));
  }
  if (c === 'borrar' && /^prueba$/i.test(args[0] || '')) return responder(await borrarPrueba(String(args[1] || '').replace('#', '')));
  if (c === 'borrar' && /\d/.test(texto)) return responder(`Para borrar un pedido de prueba, escríbelo así: "borrar prueba ${texto.match(/\d+/)[0]}".`);
  if (c === 'hoy') {
    const lima = new Date(Date.now() - 5 * 3600e3).toISOString().slice(0, 10);
    return responder(resumen(new Date(lima + 'T05:00:00Z').toISOString()));
  }
  if (c === 'pendientes') {
    const l = esperandoPago();
    return responder(l.length ? l.map((p) => `#${p.numero} espera ${soles(montoEsperado(p))} (${p.estado === 'pendiente_adelanto' ? 'adelanto' : 'saldo'}) – ${p.nombre}${p.clienteDiceQuePago ? ' · dice que pagó' : ''}`).join('\n') : 'Nadie está debiendo un Yape ahora 🎉');
  }
  if (c === 'pagos') {
    const l = db.get().pagosSinPedido;
    return responder(l.length ? l.map((x, i) => `${i + 1}. ${soles(x.monto)} de ${x.nombre}${x.codigo ? ` · código ${x.codigo}` : ''} (${x.recibido.slice(0, 16).replace('T', ' ')})`).join('\n') : 'No hay Yapes sin asignar.');
  }
  if (c === 'asignar') {
    const d = db.get();
    const i = Number(args[0]) - 1;
    const p = buscar((args[1] || '').replace('#', ''));
    if (!p) return;
    if (!d.pagosSinPedido[i]) return responder('Ese número de Yape no existe. Escribe "pagos" para ver la lista.');
    const [pago] = d.pagosSinPedido.splice(i, 1);
    db.guardar();
    return confirmarPago(p, pago, 'asignado por ti');
  }
  if (c === 'pagado') {
    const p = buscar(num);
    if (!p) return;
    if (montoEsperado(p) === null) return responder(`El pedido #${num} no está esperando pagos (${ESTADOS[p.estado]}).`);
    return confirmarAMano(p, 'manual');
  }
  if (c === 'aliclik' || c === 'shalom') {
    const p = buscar(num);
    if (!p) return;
    if (c === 'shalom' && args[1]) { // compatibilidad: shalom 1001 CODIGO CLAVE
      return responder(resumenGuia(p, await enviarGuia(p, { codigo: args[1], clave: args[2] })));
    }
    if (c === 'aliclik' && args[1]) {
      await marcarEnAliclik(p, { codigo: args[1], url: args[2] });
      return responder(`Pedido #${p.numero} programado con el courier y cliente avisado ✅`);
    }
    await elegirEnvio(p, c);
    return responder(`Pedido #${p.numero} irá por ${c === 'aliclik' ? 'contraentrega a domicilio' : 'Shalom'} ✅`);
  }
  if (c === 'subir') {
    const l = db.todos().filter((p) => p.estado === 'por_subir_aliclik');
    if (!l.length) return responder('No hay pedidos contraentrega por programar.');
    return responder(l.map((p) => { const f = filaAliclik(p); return `#${f.pedido} · ${f.nombre} · ${f.telefono}\n${f.direccion}, ${f.distrito}, ${f.provincia}\n${f.productos}\nCobrar: S/ ${f.cobrar}`; }).join('\n\n') +
      `\n\nCuando los subas: "subido ${l.map((p) => p.numero).join(' ')}"\nExcel: ${config.publicUrl}/panel`);
  }
  if (c === 'subido') {
    const hechos = [];
    for (const n of args.map((x) => x.replace('#', ''))) {
      const p = db.pedido(n);
      if (p) { await marcarEnAliclik(p); hechos.push('#' + n); }
    }
    return responder(hechos.length ? `Programados con el courier y clientes avisados: ${hechos.join(', ')} ✅` : 'No encontré esos pedidos.');
  }
  if (c === 'guia') {
    const p = buscar(num);
    if (!p) return;
    return responder(resumenGuia(p, await enviarGuia(p, { codigo: args[1], clave: args[2] })));
  }
  if (c === 'flete') {
    const p = buscar(num);
    const monto = Number(String(args[1] || '').replace(',', '.'));
    if (!p || !(monto > 0)) return p && responder('Ej: flete 1001 10');
    if (p.guiaPendiente) return responder(resumenGuia(p, await cambiarFlete(p, monto)));
    await cambiarFlete(p, monto);
    return responder(`Flete de #${p.numero} = ${soles(monto)} ✅${p.estado !== 'esperando_saldo' ? '' : enCamino(p) ? ` Saldo: ${sumaRestante(p)}.${p.fleteAvisado ? ' Ya le corregí la cuenta al cliente.' : ''}` : ` Le envié al cliente su saldo corregido: ${soles(saldoShalom(p))}.`}`);
  }
  if (c === 'libros') { // el resumen, cuando lo pida
    if (!libro.activo()) return responder('El libro de regalo está apagado.');
    const n = await libro.enviarResumen(opts.tel || config.ownerPhone).catch(() => -1);
    return n > 0 ? undefined : responder(n ? '❌ No pude mandarte el resumen. Prueba otra vez en un momento.' : '📸 No hay fotos ni videos por revisar.');
  }
  if (c === 'libro') {
    const p = buscar(num);
    if (!p) return;
    if (!libro.activo()) return responder('El libro de regalo está apagado.');
    if (!libro.pagadoTotal(p)) return responder(`#${p.numero} todavía no está pagado por completo (${ESTADOS[p.estado]}). Si ya lo entregaste, escribe antes *entregado ${p.numero}*.`);
    const r = await libro.entregar(p);
    return responder(r?.error ? `❌ No se pudo enviar el libro a #${p.numero}. Si no te escribe hace más de 24 h, WhatsApp no lo deja.` : `📘 Libro enviado a #${p.numero} (${p.nombre}).`);
  }
  if (c === 'sorteo') return responder(sorteo.comando(args));
  // "no funcionó 987654321" (o el número de pedido): marcar a mano a quien lo dijo por audio, por teléfono o a una persona
  if (c === 'no' && /^funcion/i.test(args[0] || '')) {
    const n = args.slice(1).join('').replace(/\D/g, ''), ped = /^\d{4,6}$/.test(n) ? db.pedido(n) : null, t = ped?.telefono || normalizarTelefono(n);
    if (!ped && !/^519\d{8}$/.test(t || '')) return responder('Ej: no funcionó 987654321');
    noFunciono.marcar(t, 'marcado a mano');
    return responder(`🔴 Listo: ${ped ? `#${ped.numero} (${ped.nombre})` : t} no recibirá más promociones y su fila saldrá en rojo en tu hoja de clientes.`);
  }
  if (c === 'campaña' || c === 'campana') {
    if ((opts.tel || config.ownerPhone) !== config.ownerPhone) return responder('La campaña solo se maneja desde el número del dueño.');
    return responder(await difusion.comando(args).catch((e) => `❌ No se pudo: ${e.message}`));
  }
  if (c === 'vale') {
    const t = normalizarTelefono(args.join(''));
    if (!config.vale.activo) return responder('Los vales están apagados.');
    if (!/^51\d{9}$/.test(t || '')) return responder('Ej: vale 987654321');
    if (!vale.abierto() || vale.usado(t)) return responder(vale.usado(t) ? 'Ese cliente ya usó su vale.' : 'El vale ya venció.');
    vale.dar(t);
    return responder(`Listo ✅ ${t} tiene su vale ${config.vale.codigo} de ${soles(config.vale.monto)}, hasta el ${vale.fecha(t)}. Cuando pida promociones verá el precio con descuento.`);
  }
  if (c === 'descuento') {
    const monto = Number(String(args[0] || '').replace(',', '.'));
    if (!args[0] || !(monto >= 0)) return responder(`Descuento actual para clientes recurrentes: ${soles(descuentoActual())}. Para cambiarlo: "descuento 15" (0 = sin descuento).`);
    const d = db.get(); d.ajustes = { ...(d.ajustes || {}), descuentoRecompra: monto }; db.guardar();
    return responder(`Listo ✅ Clientes recurrentes: ${soles(monto)} de descuento desde ahora.`);
  }
  if (c === 'clave') {
    const p = buscar(num);
    if (!p || !args[1]) return p && responder('Ej: clave 1001 4521');
    p.guia = { ...(p.guia || {}), clave: args[1] };
    db.guardarPedido(p);
    if (p.estado === 'saldo_pagado' && p.telefono) await wa.avisar(p.telefono, `🔑 Tu clave para recoger en Shalom es: *${args[1]}*`);
    return responder(`Clave guardada para #${p.numero}${p.estado === 'saldo_pagado' ? ' y enviada al cliente' : ' (se enviará cuando pague el saldo)'} ✅`);
  }
  if (c === 'entregado') {
    const p = buscar(num);
    if (!p) return;
    await marcarEntregado(p);
    return responder(`Pedido #${p.numero} marcado como entregado ✅`);
  }
  if (c === 'pedido') {
    const p = buscar(num);
    return p && responder(`#${p.numero} · ${ESTADOS[p.estado]}\n${p.nombre} · ${p.telefono}\nTotal ${soles(p.total)} · envío: ${p.tipoEnvio || 'por definir'}\n${[p.direccion, p.distrito, p.provincia].filter(Boolean).join(', ')}${p.agenciaShalom ? '\nAgencia: ' + p.agenciaShalom : ''}`);
  }
  return responder(AYUDA);
}

// Después de cada paso importante, actualizamos la hoja de Google
const conHoja = (fn) => async (p, ...args) => { const r = await fn(p, ...args); aHoja(p); return r; };
const elegirEnvio = conHoja(elegirEnvioInterno);
const enviarGuia = conHoja(enviarGuiaInterno);
const marcarEnAliclik = conHoja(marcarEnAliclikInterno);
const recordatoriosReparto = (ms) => recordatoriosRepartoInterno(ms);
const marcarEntregado = conHoja(marcarEntregadoInterno);
const confirmarPago = conHoja(confirmarPagoInterno);
const cambiarFlete = conHoja(cambiarFleteInterno);

module.exports = {
  reconocerCliente, buscarCliente, tipoEnvioPorDireccion,
  resumen, iniciarResumenAutomatico, iniciarCargaAutomatica, filasCarga, enviarCarga, horaLima, recordatoriosReparto,
  ESTADOS, montoEsperado, saldoShalom, fleteShalom, saldoContraentrega, filaAliclik,
  nuevoPedido, elegirEnvio, pagoYapeRecibido, confirmarPago, confirmarAMano, enviarGuia, resumenGuia, cambiarFlete, guardarFoto, marcarEnAliclik, marcarEntregado,
  mensajeCliente, comandoDueno,
};
