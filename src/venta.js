// Venta completa por chat (clientes que llegan por el QR de la caja o escriben directo):
//   promociones (foto) → elige promo → Lima o provincia → su formulario → en provincia, se vincula la agencia Shalom que escribió (si hay dudas, la toca en una lista) → pedido y seña
// Lo que lleva cada cliente se guarda en db.ventas[tel] = { paso, unidades, zona, datos, agencia, desde }
const config = require('./config');
const db = require('./db');
const wa = require('./whatsapp');
const info = require('./info');
const vale = require('./vale');
const agencias = require('./agencias');
const { normalizarTelefono } = require('./util');

const PROMOS = {
  1: { total: 100, nombre: '1 spray', producto: '1 x Pack 1 unidad' },
  2: { total: 120, nombre: '2 sprays', producto: '1 x Pack 2 unidades' },
  3: { total: 150, nombre: '3 sprays', producto: '1 x Pack 3 unidades' },
};
const precio = (tel, n) => PROMOS[n].total - vale.monto(tel); // con su vale, si lo tiene
const botonesPromo = (tel) => [1, 2, 3].map((n) => [`promo${n}`, `${PROMOS[n].nombre} · S/ ${precio(tel, n)}`]);
const BOTONES_ZONA = [['lima', 'Lima o Callao'], ['provincia', 'Provincia']];
const HORAS_VENTA = 24;

const sinTildes = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '');
const norm = (s) => sinTildes(s).toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();

const ventas = () => (db.get().ventas ||= {});
function venta(tel) {
  const v = ventas()[tel];
  if (!v) return null;
  if (Date.now() - Date.parse(v.desde) > HORAS_VENTA * 3600e3) { terminar(tel); return null; }
  return v;
}
function poner(tel, v) { ventas()[tel] = { datos: {}, ...v, desde: new Date().toISOString() }; db.guardar(); return ventas()[tel]; }
function terminar(tel) { clearTimeout(esperas.get(tel)); esperas.delete(tel); if (ventas()[tel]) { delete ventas()[tel]; db.guardar(); } }

// ---------- Entender al cliente ----------
const NUM = { un: 1, uno: 1, una: 1, dos: 2, tres: 3, primera: 1, segunda: 2, tercera: 3 };
const UNIDAD = '(?:sprays?|unidad(?:es)?|frascos?|productos?|zoe ?pets?)';
// Cuántos sprays quiere. `suelto` = ya le preguntamos la promo, así que vale "2", "la de dos", "el de 120".
function leerPromo(texto, suelto) {
  const t = norm(texto);
  const n = (x) => NUM[x] || Number(x);
  let m = t.match(new RegExp(`\\b(?:promo(?:cion)?|pack|oferta)\\s+(?:de\\s+|por\\s+|x\\s*)?(\\d{1,3}|una?|uno|dos|tres)\\b(?!\\s*soles)`)) || t.match(new RegExp(`\\b(\\d{1,3}|una?|uno|dos|tres)\\s+${UNIDAD}\\b`));
  if (m) {
    if (!suelto && !/\b(quiero|deseo|quisiera|separ\w*|dame|deme|llevo|mandame|enviame|pedir|comprar|necesito)\b/.test(t) && !/^\d sprays? s \d+$/.test(t)) return null;
    return n(m[1]);
  }
  if (!suelto || t.split(' ').length > 7 || /\b(perr|gat|mascota|anos?|mes|dias?|vez|veces|hora)/.test(t)) return null;
  if ((m = t.match(/\b(100|120|150|90|110|140)\b/))) return { 100: 1, 120: 2, 150: 3, 90: 1, 110: 2, 140: 3 }[m[1]]; // 90, 110 y 140: con vale
  if ((m = t.match(/\b(\d{1,3}|una?|uno|dos|tres|primera|segunda|tercera)\b/))) return n(m[1]);
  return null;
}

const LINEA_BOT = /^(🐶|✍️|🎉|📝|🚚|🛵|📲|🔒|🤔)|que sean los de|puedes copiar|para programarlo|me faltan|\(2 nombres/i;
const CAMPOS = [
  ['nombre', /^(?:nombres?(?:\s*(?:y|,|\/)?\s*apellidos?)?(?:\s+completos?)?|apellidos? y nombres?)$/],
  ['dni', /^(?:dni|documento|c ?e|dni c ?e|carnet)$/],
  ['celular', /^(?:celular con whatsapp|celular whatsapp|whatsapp|wsp|celular|cel|telefono|numero(?: de)? (?:telefono|celular)|whatsapp|numero)$/],
  ['direccion', /^(?:direccion(?: exacta| completa)?|domicilio)$/],
  ['distrito', /^distrito$/],
  ['provincia', /^(?:provincia|ciudad|provincia o ciudad|ciudad o provincia)$/],
  ['departamento', /^(?:departamento|region)(?: ej .*)?$/],
  ['referencia', /^(?:referencia|ref)$/],
  ['agencia', /^(?:agencia(?: de)?(?: shalom)?(?: mas cercan[ao])?|shalom)$/],
];
// "El mismo", "este número", "Celular: este mismo" = el WhatsApp desde el que escribe
const RE_MISMO = /^(?:(?:celular|cel|telefono|whatsapp|numero)(?: con whatsapp)? )?(?:es )?(?:(?:el|al|a) )?(?:este|mismo|mi)(?: mismo)?(?: (?:numero|celular|cel|whatsapp|wsp|wasap))?(?: (?:de )?(?:whatsapp|wsp|wasap|donde|desde|del|que).*)?$/;
const RE_DIRECCION = /\b(av|avda|avenida|jr|jiron|calle|ca|psje|pasaje|mz|mza|manzana|lt|lote|urb|urbanizacion|asoc|aahh|block|dpto|cdra|cuadra|carretera|km|sector|condominio|nro|sn)\b/;

// Lee los datos como los escribe la gente: con etiquetas, sueltos por líneas o separados por comas
// `esLima(distrito)`: en Lima, lo que viene después del distrito es la referencia
// `provincia`: en su formulario, lo que sobra después de los lugares es la agencia ("Juliaca centro")
function leerDatos(texto, tiene, esZona, esLima = () => false, provincia = false) {
  const d = {};
  let lineas = String(texto || '').split(/\n+/).map((l) => l.trim()).filter(Boolean);
  if (lineas.length === 1 && lineas[0].split(',').length >= 3) lineas = lineas[0].split(',').map((l) => l.trim()).filter(Boolean);
  for (const linea of lineas) {
    if (LINEA_BOT.test(linea) || RE_MISMO.test(norm(linea))) continue;
    if (/^ya\b.{0,12}\b(envi|mand|pas|di\b|puse|escrib)/.test(norm(linea))) continue; // "ya te lo envié" no es un dato
    const l = linea.replace(/^[^\p{L}\p{N}]+/u, '').replace(/\*/g, '').replace(/\(\s*\d+ d[ií]gitos\s*\)/gi, '');
    const e = l.match(/^([^:=]{2,40})\s*[:=]\s*(.*)$/);
    const campo = e && CAMPOS.find(([, re]) => re.test(norm(e[1])));
    if (campo) {
      const v = e[2].trim();
      if (!v) continue;
      if (campo[0] === 'dni') { const x = v.replace(/[\s.-]/g, '').match(/\d+/)?.[0] || ''; if (x.length === 8 || (x.length === 9 && /\bc ?e\b|carn/.test(norm(l)))) d.dni = x; else if (x.length > 5) d.dniMalo = x; }
      else if (campo[0] === 'celular') { const x = v.replace(/\D/g, '').match(/(?:51)?9\d{8}$/); if (x) d.celular = normalizarTelefono(x[0]); else if (/\d{6,}/.test(v.replace(/\D/g, ''))) d.celularMalo = v.replace(/\D/g, ''); }
      else if (campo[0] === 'departamento' && /\d/.test(v)) d.direccion = [d.direccion || tiene.direccion, `dpto ${v}`].filter(Boolean).join(', '); // puso el número de su depa
      else d[campo[0]] = v;
      continue;
    }
    // Sin etiqueta: primero los números. El DNI tiene 8 dígitos y el celular 9 (empieza con 9); un carné de extranjería, 9 con "CE"
    const num = l.replace(/^\s*(dni|documento|cel(ular)?|tel[eé]fono|whatsapp|c\.?\s?e\.?|carn[eé]t?( de extranjer[ií]a)?)\b[\s:.]*/i, '').replace(/[\s.-]/g, '');
    if (/^\+?\d{6,13}$/.test(num)) {
      const n = num.replace('+', ''), ce = /^\W*(c\.?\s?e\b|carn)/i.test(l), dice = /^\W*(dni|documento)/i.test(l) ? 'dni' : /^\W*(cel|tel|whats)/i.test(l) ? 'celular' : '';
      if (/^(51)?9\d{8}$/.test(n) && !ce && dice !== 'dni') d.celular ||= normalizarTelefono(n);
      else if ((n.length === 8 && dice !== 'celular') || (n.length === 9 && ce)) d.dni ||= n;
      else if (dice === 'celular' || (!dice && /^(51)?9/.test(n))) d.celularMalo = n;
      else d.dniMalo = n;
      continue;
    }
    let resto = l;
    const cel = resto.match(/(?:^|\D)((?:\+?51[\s-]?)?9\d{2}[\s-]?\d{3}[\s-]?\d{3})(?!\d)/);
    if (cel) { d.celular ||= normalizarTelefono(cel[1]); resto = resto.replace(cel[1], ' '); }
    const dni = resto.match(/(?:^|\D)(\d{8})(?!\d)/);
    if (dni) { d.dni ||= dni[1]; resto = resto.replace(dni[1], ' '); }
    resto = resto.replace(/\b(dni|cel(ular)?|tel[eé]fono|mi nombre es|me llamo|soy|vivo en)\b\s*:?/gi, ' ').replace(/\s+/g, ' ').replace(/^[\s,.:-]+|[\s,.:-]+$/g, '');
    if (!/\p{L}{2,}/u.test(resto)) continue;
    const n = norm(resto);
    if (/\b(shalom|agencia)\b/.test(n)) { d.agencia ||= resto; continue; }
    if (/^(ref|referencia|frente|al frente|cerca|al costado|altura|a la altura|por el|por la)\b/.test(n)) { d.referencia ||= resto; continue; }
    if (RE_DIRECCION.test(n) || /\d/.test(n)) { if (!d.direccion) d.direccion = resto; else d.referencia ||= resto; continue; }
    if (esZona(resto)) { // "Ate", "Trujillo", "Lima"…
      if (!d.distrito && !tiene.distrito) d.distrito = resto; else if (!d.provincia && !tiene.provincia) d.provincia = resto; else d.departamento ||= resto;
      continue;
    }
    if (!d.nombre && !tiene.nombre && n.split(' ').length >= 2 && n.split(' ').length <= 6) { d.nombre = resto; continue; }
    if (!d.nombre && tiene.nombre && tiene.nombre.split(/\s+/).length < 3) { // completó el nombre que estaba corto
      if (n.split(' ').length >= 3) { d.nombre = resto; continue; }
      if (tiene.distrito) { d.nombre = `${tiene.nombre} ${resto}`; continue; }
    }
    if (!tiene.distrito && !d.distrito && (tiene.nombre || d.nombre) && n.split(' ').length <= 5) d.distrito = resto;
    else if ((tiene.distrito || d.distrito) && esLima(tiene.distrito || d.distrito)) d.referencia ||= resto; // en Lima, después del distrito va la referencia ("frente al parque")
    else if (!tiene.provincia && !d.provincia && (tiene.distrito || d.distrito) && n.split(' ').length <= 4) d.provincia = resto;
    else if (provincia && (tiene.provincia || d.provincia)) d.agencia ||= resto;
  }
  // "Av. Larco 345, Miraflores, Lima": el distrito y la ciudad vienen al final de la dirección
  if (d.direccion && !/\b(shalom|agencia)\b/i.test(d.direccion)) {
    const lugares = d.direccion.split(',').slice(1).map((x) => x.trim()).filter((x) => x && esZona(x));
    for (const x of lugares) {
      if (!d.distrito && !tiene.distrito) d.distrito = x;
      else if (!d.provincia && !tiene.provincia && norm(x) !== norm(d.distrito || tiene.distrito)) d.provincia = x;
    }
  }
  return d;
}

const ETIQUETA = {
  nombre: '👤 Nombres y apellidos:', dni: '🪪 DNI (8 dígitos):', celular: '📱 Celular con WhatsApp (9 dígitos):', direccion: '🏠 Dirección:',
  distrito: '📍 Distrito:', provincia: '📍 Provincia:', departamento: '📍 Departamento (ej. Lima, Puno):', referencia: '📌 Referencia:', agencia: '🏪 Agencia Shalom más cercana:',
};
function faltan(v) {
  const d = v.datos, f = [];
  // 3 palabras bastan: muchas personas tienen un solo nombre
  if (String(d.nombre || '').trim().split(/\s+/).filter((w) => w.length > 1).length < 3) f.push('nombre');
  if (!/^\d{8,9}$/.test(d.dni || '')) f.push('dni');
  if (!d.direccion && (v.zona === 'lima' || (!v.zona && !d.distrito))) f.push('direccion'); // en Shalom se recoge en agencia
  if (!d.distrito) f.push('distrito');
  if (v.faltaProvincia) f.push('provincia'); // "Imperial, departamento de Lima" puede ser Cañete
  else if (!d.provincia && !d.departamento && v.zona !== 'lima') f.push(v.zona ? 'provincia' : 'departamento');
  if (!d.celular) f.push('celular'); // siempre, y al final para no confundirlo con el DNI: el courier confirma la entrega por ahí
  return f;
}

// ---------- Mensajes ----------
async function mandarPromos(tel, intro = '', extra = {}) {
  poner(tel, { paso: 'promo', ...extra });
  if (vale.vigente(tel)) return mandarPromosVale(tel, intro);
  const foto = info.urlImagen('promociones.jpg');
  return wa.enviarJunto(tel, [
    `${info.presentacion(tel)}${intro}🔥 *¡Estas son nuestras promociones!* 🐶🐱`,
    '',
    '🧴 1 spray: *S/ 100*',
    '🧴🧴 2 sprays: *S/ 120*. ¡El segundo te sale a S/ 20! ⭐',
    '🧴🧴🧴 3 sprays: *S/ 150*. ¡A mitad de precio! 💥',
    '',
    '🚚 *Envío gratis a todo el Perú.* Separas con solo S/ 20 y el resto lo pagas al recibir.',
    '',
    '🐾 *¿Cuál promoción deseas separar?*',
  ].join('\n'), { foto, botones: botonesPromo(tel) });
}
// Las mismas promociones con el precio anterior tachado y el del vale
async function mandarPromosVale(tel, intro) {
  const foto = info.urlImagen(vale.de(tel)?.origen === 'entrega' ? 'promociones-con-vale-guardado.jpg' : 'promociones-con-vale.jpg');
  const fila = (n) => `${'🧴'.repeat(n)} ${PROMOS[n].nombre}: ~S/ ${PROMOS[n].total}~ *S/ ${precio(tel, n)}*`;
  return wa.enviarJunto(tel, [
    `${info.presentacion(tel)}${intro}🎁 *¡Tu vale ${config.vale.codigo} está activo!* Tienes S/ ${config.vale.monto} menos en la promoción que elijas 🐶🐱`,
    '',
    fila(1), fila(2), fila(3),
    '',
    '🚚 *Envío gratis a todo el Perú.* Separas con solo S/ 20 y el resto lo pagas al recibir.',
    vale.de(tel)?.origen === 'entrega' ? '📅 Úsalo *cuando quieras*, en un solo pedido.' : `📅 Vale por un solo pedido, hasta el ${vale.fecha(tel)}.`,
    vale.SOLO_ESTE_NUMERO,
    '',
    '🐾 *¿Cuál promoción deseas separar?*',
  ].join('\n'), { foto, botones: botonesPromo(tel) });
}

const pedirZona = (tel, v, intro) => wa.enviarBotones(tel, `${intro ?? `🎉 *¡Excelente elección!* Te separo *${PROMOS[v.unidades].nombre} por S/ ${precio(tel, v.unidades)}* 💜\n\n`}📍 *¿Tu envío es para Lima o para provincia?*`, BOTONES_ZONA);

function pedirDatos(tel, v, yaSaludo = false) {
  v.paso = 'datos'; poner(tel, v);
  const campos = v.zona === 'lima' ? ['nombre', 'dni', 'direccion', 'distrito', 'referencia', 'celular'] : ['nombre', 'dni', 'distrito', 'provincia', 'departamento', 'agencia', 'celular']; // recoge en Shalom: no hace falta su dirección
  return wa.enviarTexto(tel, [
    ...(yaSaludo ? [] : [`🎉 *¡Excelente elección!* Te separo *${PROMOS[v.unidades].nombre} por S/ ${precio(tel, v.unidades)}* 💜`, '']),
    v.zona === 'lima'
      ? '🛵 *¡Genial! En Lima y Callao te lo llevamos a tu puerta* 🏠'
      : '🚚 *¡Llegamos a todo el Perú!* A provincia te lo enviamos por *Shalom* 🏪, a la agencia que te quede más cerca.',
    '',
    '📝 Para preparar tu envío, mándame estos datos. Puedes copiar y completar:',
    ...(v.zona === 'provincia' ? ['🪪 Que sean los de *quien va a recoger* el pedido en la agencia.'] : []),
    '',
    ...campos.filter((c) => !(c === 'agencia' ? v.agencia : v.datos[c])).map((c) => ETIQUETA[c]),
    '',
    ...(v.zona === 'provincia' && !v.agencia ? ['🤔 ¿No conoces tu agencia? Escribe *no sé* y te muestro las de tu zona.'] : []),
    `📲 Pon un celular con WhatsApp que tengas a la mano: por ahí ${v.zona === 'provincia' ? 'te avisamos cuando llegue' : 'confirman tu entrega'}.`,
    '🔒 Solo los usamos para tu envío 🐾',
  ].join('\n'));
}

// Cuando no sabemos cuál es: muestra las agencias de su zona para tocar; si no tenemos ninguna de ese lugar, se la pregunta por escrito
async function pedirAgencia(tel, v, intro, desde = 0) {
  v.paso = 'agencia'; poner(tel, v);
  return await agencias.enviar(tel, v.datos, { intro, desde, escrito: v.agencia === 'Por confirmar' ? '' : v.agencia }) || escribirAgencia(tel, v, intro);
}
const escribirAgencia = (tel, v, intro) => { v.paso = 'agencia'; poner(tel, v); return wa.enviarTexto(tel, `${intro}🏪 *¿Cuál es la agencia Shalom más cercana a ti?*\nEscríbeme el nombre o la dirección (ej: "Shalom Sunampe, Chincha").\n\n🤔 Si no la conoces, escribe *no sé* y te ayudamos a ubicarla.`); };

const pedirLoQueFalta = (tel, f, algo, malo, dniMalo) => wa.enviarTexto(tel, [
  ...(malo ? [`🔎 El celular que me pusiste (*${malo}*) tiene ${malo.length} dígitos y deben ser *9*. ¿Me lo escribes otra vez?`, ''] : []),
  ...(dniMalo ? [`🔎 El DNI que me pusiste (*${dniMalo}*) tiene ${dniMalo.length} dígitos y deben ser *8*. ¿Me lo escribes otra vez?${dniMalo.length === 9 ? `\nSi es carné de extranjería, escríbelo así: *CE ${dniMalo}*` : ''}`, ''] : []),
  algo ? '✅ ¡Anotado! Solo me falta:' : '🐾 Para preparar tu envío me falta:', '', ...f.map((c) => ETIQUETA[c]),
  ...(f.includes('nombre') ? ['', '💡 Escríbelo completo, como en tu DNI (nombre y dos apellidos). Lo piden para entregarte el pedido.'] : []),
  ...(f.includes('celular') && !malo ? ['', `📲 El courier te llama o te escribe a ese número para confirmar la entrega.${/^\d{9,15}$/.test(tel) ? ' Si es este mismo WhatsApp, responde *el mismo*.' : ''}`] : []),
].join('\n'));

// El cliente suele mandar sus datos en varios mensajes seguidos: esperamos un momento antes de responder
const esperas = new Map();
function luego(tel, fn) {
  clearTimeout(esperas.get(tel));
  if (!config.esperaDatosMs) return fn();
  esperas.set(tel, setTimeout(() => { esperas.delete(tel); Promise.resolve(fn()).catch((e) => console.error('venta:', e)); }, config.esperaDatosMs));
}

// ---------- Paso a paso ----------
const NO_SABE = /\b(no se|no la se|no conozco|no la conozco|no sabria|cual|donde|ayuda)\b/;
// h = { zonaDe(texto) → 'lima' | 'provincia' | null, tipoEnvio(datos), crearPedido(tel, venta), cambiarPromo(numero, unidades) }
// Devuelve true si el mensaje ya quedó atendido aquí.
// `mapa` = { url, nombre }: ubicación de Google Maps que mandó en este mensaje
// `opcion`: lo que tocó en la lista de agencias
async function atender(tel, { texto = '', esImagen, mapa, opcion = '' }, h) {
  const v = venta(tel);
  if (!v || !v.paso) return false;
  if (agencias.esOpcion(opcion)) {
    const a = agencias.elegida(opcion);
    if (v.paso !== 'agencia') { if (a) { v.agencia = agencias.texto(a); v.agenciaLista = true; } poner(tel, v); if (v.paso === 'promo') await mandarPromos(tel); else await repetir(tel, v); } // una lista de antes
    else if (a) { v.agencia = agencias.texto(a); v.agenciaLista = true; poner(tel, v); await cerrar(tel, v, h); }
    else if (opcion === agencias.OTRA) await escribirAgencia(tel, v, '');
    else { if (v.conocida) v.conocida = -1; await pedirAgencia(tel, v, '', agencias.pagina(opcion)); } // -1: ya se le preguntó
    return true;
  }
  if (mapa) {
    v.ubicacion = mapa.url; v.ubicacionAgencia = v.paso === 'agencia';
    poner(tel, v);
    if (v.paso === 'agencia') texto = texto.trim() || mapa.nombre || 'no sé';
    if (!texto.trim()) {
      await wa.enviarTexto(tel, '📍 ¡Gracias! Ya guardé tu ubicación 🙌');
      if (v.paso === 'promo') await mandarPromos(tel, '', { ubicacion: v.ubicacion }); else await repetir(tel, v);
      return true;
    }
  }
  if (/^\s*(cancelar|ya no|ya no quiero|no gracias|despues|luego)\b/i.test(sinTildes(texto)) && texto.length < 40) {
    terminar(tel);
    await wa.enviarTexto(tel, '💜 ¡No hay problema! Cuando quieras, escríbeme *promociones* y seguimos 🐾');
    return true;
  }
  if (esImagen) {
    if (v.paso === 'promo') return false;
    await wa.enviarTexto(tel, '📸 ¡Gracias por la foto! No puedo leer los datos de una imagen 🙈 ¿Me los escribes en un mensajito, por favor? 🐾');
    return true;
  }
  if (!texto.trim()) return false;

  // Cambia de promo a mitad de camino ("mejor quiero 3 sprays")
  const promo = leerPromo(texto, v.paso === 'promo');
  if (promo !== null && (v.paso === 'promo' || v.paso === 'zona' || /\b(mejor|cambi|quiero|promo)/i.test(texto))) {
    if (!PROMOS[promo]) { await porMayor(tel, promo, texto); return true; }
    if (v.numero) { terminar(tel); await h.cambiarPromo(tel, v.numero, promo); return true; }
    v.unidades = promo;
    if (v.paso === 'promo' || v.paso === 'zona') {
      // "Quiero 2 sprays para Trujillo": ya dijo la zona
      const z = v.zona || (/lima|callao|provincia| para | a /i.test(` ${texto} `) ? h.zonaDe(texto) : null);
      v.paso = 'zona'; poner(tel, v);
      if (z && z !== 'duda') { v.zona = v.zonaElegida = z; await pedirDatos(tel, v); return true; }
      await pedirZona(tel, v); return true; // cada zona tiene su formulario
    }
    poner(tel, v);
    await wa.enviarTexto(tel, `✅ ¡Listo! Lo cambié a *${PROMOS[promo].nombre} por S/ ${precio(tel, promo)}* 💜`);
    if (!/\n/.test(texto)) { await repetir(tel, v); return true; }
  }
  if (v.paso === 'promo') return false; // preguntó otra cosa: responde el resto del bot

  // Una duda a mitad del pedido: se responde y se retoma donde estaba
  const pregunta = /[?¿]|^\s*(c[oó]mo|cu[aá]nto|cu[aá]ndo|cu[aá]l|d[oó]nde|qu[eé]|tiene|sirve|puedo)\b/i.test(texto);
  const etiquetado = /^[^\p{L}\n]*(nombre|dni|direcci|distrito|provincia|celular)/imu.test(texto);
  if (pregunta && !etiquetado) {
    if (v.paso === 'agencia' && /\b(cual|donde|no se)\b/.test(norm(texto)) && !info.detectar(texto).some((t) => t.id !== 'envio')) { /* sigue abajo: no conoce su agencia */ }
    else {
      const temas = info.detectar(texto);
      if (temas.length) await info.responder(wa, tel, temas);
      else {
        h.anotar(tel, texto);
        await wa.avisarDueno(`❓ ${tel} está haciendo su pedido por chat y pregunta: "${texto.slice(0, 300)}". No tengo esa respuesta: contéstale desde la app.`);
        await wa.enviarTexto(tel, '💜 ¡Buena pregunta! Ya se la pasé a una persona del equipo para que te responda por aquí 🙌');
        return true;
      }
      await repetir(tel, v);
      return true;
    }
  }

  // Mandó sus datos sin tocar el botón: la zona sale de su dirección
  if (v.paso === 'zona' && (/\n|\d{8}/.test(texto) || texto.split(',').length >= 3)) { v.paso = 'datos'; poner(tel, v); }

  if (v.paso === 'zona') {
    // Le acabamos de preguntar la zona: un lugar que no conocemos ("Juliaca") es provincia
    const z = h.zonaDe(texto) || (norm(texto).split(' ').length <= 4 && !/^(si|ok|ya|listo|bueno|gracias|hola|no)\b/.test(norm(texto)) ? 'provincia' : null);
    if (!z || z === 'duda') { await pedirZona(tel, v, '🐾 '); return true; }
    v.zona = v.zonaElegida = z;
    await pedirDatos(tel, v, true);
    return true;
  }

  if (v.paso === 'datos') {
    // Tocó "Lima o Callao" / "Provincia" porque su distrito existe en los dos lados
    const n = norm(texto);
    let toca = /^(lima o callao|provincia)$/.test(n) ? (n === 'provincia' ? 'provincia' : 'lima') : null;
    // Todavía no da ningún dato y solo cuenta a dónde es: "es para Lima", "soy de Trujillo"
    if (!toca && !Object.keys(v.datos).length && !/[\n\d:]/.test(texto) && n.split(' ').length <= 6 && /^(?:lima|callao)$|^(?:es |soy |vivo |estoy |seria )?(?:para|de|en|a)\b/.test(n)) toca = h.zonaDe(texto);
    if (toca === 'duda') { await pedirDatos(tel, v); return true; }
    if (toca) {
      v.zona = v.zonaElegida = toca; v.faltaProvincia = false; poner(tel, v);
      if (!Object.keys(v.datos).length) await pedirDatos(tel, v);
      else if (faltan(v).length) await pedirLoQueFalta(tel, faltan(v), true); else await cerrar(tel, v, h);
      return true;
    }
    const leido = leerDatos(texto, v.datos, (x) => Boolean(h.zonaConocida(x)), (distrito) => v.zona === 'lima' || h.zonaDe(distrito) === 'lima', v.zona === 'provincia');
    const { agencia, celularMalo, dniMalo, ...datos } = leido;
    if (agencia) v.agencia = NO_SABE.test(norm(agencia)) ? 'Por confirmar' : agencia.slice(0, 200);
    else if (v.zona === 'provincia' && !v.agencia && texto.split(/\n/).some((l) => /^no (la )?(se|conozco)( cual)?$/.test(norm(l)))) v.agencia = 'Por confirmar';
    Object.assign(v.datos, datos);
    if (!v.datos.celular && /^\d{9,15}$/.test(tel) && texto.split(/\n|,/).some((l) => RE_MISMO.test(norm(l)))) { v.datos.celular = tel; leido.celular = tel; }
    // Ya dio su número pero con un dígito de más o de menos: no se le vuelve a pedir, queda el WhatsApp desde el que escribe y lo ve en su resumen
    // (si WhatsApp oculta su número, tel no es un celular: se le explica qué tiene mal)
    if (celularMalo && !v.datos.celular) { v.celularMalo = celularMalo; if (/^519\d{8}$/.test(tel)) v.datos.celular = tel; }
    else if (datos.celular) v.celularMalo = '';
    if (dniMalo && !v.datos.dni) v.dniMalo = dniMalo; else if (datos.dni) v.dniMalo = '';
    // La zona sale de lo que escribió: primero la provincia (con su distrito), después el distrito solo
    const { distrito = '', provincia = '', departamento = '' } = v.datos;
    let real = h.zonaDe([distrito, provincia, departamento].join(' , '));
    // El departamento de Lima también tiene Cañete, Huaral...: si el distrito no es de la ciudad, hace falta la provincia
    v.faltaProvincia = Boolean(distrito && !provincia && real === 'lima' && !v.zonaElegida && !['lima', 'duda'].includes(h.zonaDe(distrito)));
    if (v.faltaProvincia) { real = null; v.zona = ''; }
    v.duda = real === 'duda' && !v.zonaElegida && !v.zona;
    if (real && real !== 'duda') v.zona = real;
    else if (!real && distrito && provincia) v.zona = 'provincia'; // un lugar que no conocemos es provincia
    poner(tel, v);
    const algo = Object.keys(leido).length > 0;
    await luego(tel, async () => {
      const w = venta(tel);
      if (!w || w.paso !== 'datos') return;
      const q = w.datos; // "Distrito: Trujillo": ya dijo la ciudad
      if (w.zona === 'provincia' && q.distrito && !q.provincia && !q.departamento && h.esCiudad(q.distrito)) q.provincia = q.distrito;
      const f = faltan(w);
      if (f.join() === 'departamento' && w.duda) return pedirZona(tel, w, `✅ ¡Anotado! Hay un *${w.datos.distrito}* en Lima y también en provincia.\n\n`);
      if (f.length) return pedirLoQueFalta(tel, f, algo, !w.datos.celular && w.celularMalo, !w.datos.dni && w.dniMalo);
      return cerrar(tel, w, h);
    });
    return true;
  }

  if (v.paso === 'agencia' && v.conocida > 0) { // contestó escribiendo a "¿la misma de la última vez?"
    const n = norm(texto), a = agencias.porId(v.conocida), si = /^(?:(?:si|claro|ok|okey|dale)(?: (?:esa|esa misma|la misma|ahi|ahi mismo|a la misma|por favor|gracias))?|esa|esa misma|la misma|ahi mismo|a la misma)$/.test(n);
    if (si) { v.agencia = agencias.texto(a); v.agenciaLista = true; poner(tel, v); await cerrar(tel, v, h); return true; }
    if (/^(no|otra|otra agencia|en otra|no otra|no en otra)$/.test(n)) { v.conocida = -1; await pedirAgencia(tel, v, ''); return true; }
  }

  if (v.paso === 'agencia') {
    if (norm(texto).length < 3 || /^(si|ok|okey|listo|ya|gracias|bueno|claro)$/.test(norm(texto))) { await pedirAgencia(tel, v, ''); return true; }
    v.agencia = NO_SABE.test(norm(texto)) ? 'Por confirmar' : agenciaDe(texto, v.datos);
    v.agenciaLista = true; // ya vio la lista: no se le pregunta otra vez, y al equipo le llega el aviso si falta confirmarla
    poner(tel, v);
    await cerrar(tel, v, h);
    return true;
  }
  return false;
}

// La agencia de la base de Shalom si es una sola sin dudas; si no, lo que escribió
function agenciaDe(escrito, datos) {
  const a = agencias.vincular(escrito, datos)?.una;
  return a ? agencias.texto(a) : escrito.trim().slice(0, 200);
}

async function cerrar(tel, v, h) {
  const tipo = v.zona === 'provincia' ? 'shalom' : h.tipoEnvio({ ...v.datos, provincia: /lima|callao/i.test(v.datos.provincia || '') ? v.datos.provincia : 'Lima' });
  if (tipo === 'shalom' && !v.agenciaLista) {
    if (v.agencia && v.agencia !== 'Por confirmar') v.agencia = agenciaDe(v.agencia, v.datos);
    // Sin dudas, o de un lugar que no tenemos en la lista: sigue como está
    v.agenciaLista = Boolean(v.agencia && (agencias.vinculada(v.agencia) || !agencias.buscar(v.datos)));
  }
  if (tipo === 'shalom' && !v.agenciaLista && !v.conocida) {
    // No quedó claro cuál es, pero ya recogió antes en una
    const a = agencias.porId(h.agenciaConocida(tel, v.datos.celular));
    // Con el número oculto solo sabemos el celular que escribió, que podría ser de otra persona: se le muestra si él mismo la nombró
    if (a && (/^\d{9,15}$/.test(tel) || agencias.vincular(v.agencia === 'Por confirmar' ? '' : v.agencia || '', v.datos)?.parecidas.includes(a))) {
      v.paso = 'agencia'; v.conocida = a.id; poner(tel, v);
      return agencias.preguntar(tel, a);
    }
  }
  if (tipo === 'shalom' && !v.agenciaLista) {
    return pedirAgencia(tel, v, v.zona === 'provincia'
      ? '✅ *¡Ya tengo tus datos!* Tu envío irá por *Shalom* 🚚📦\n\n'
      : `✅ *¡Ya tengo tus datos!* A *${v.datos.distrito}* todavía no llega nuestro motorizado, así que te lo enviamos por *Shalom* 🚚📦\n\n`);
  }
  terminar(tel);
  return h.crearPedido(tel, { ...v, tipoEnvio: tipo });
}

function repetir(tel, v) {
  if (v.paso === 'zona') return pedirZona(tel, v, '🐾 Sigamos con tu pedido. ');
  if (v.paso === 'agencia') return pedirAgencia(tel, v, '🐾 Sigamos con tu pedido.\n\n');
  return pedirLoQueFalta(tel, faltan(v), false, !v.datos.celular && v.celularMalo, !v.datos.dni && v.dniMalo);
}

async function porMayor(tel, n, texto) {
  terminar(tel);
  await wa.enviarTexto(tel, `🤩 ¡Qué gran pedido! Para *${n} sprays* te atiende una persona del equipo. Te escribe por aquí en breve 💜`);
  return wa.avisarDueno(`🛒 ${tel} quiere *${n} sprays*: "${texto.slice(0, 200)}". Le dije que lo atiende una persona. Respóndele desde la app.`);
}

// "Quiero 2 sprays" sin haber visto las promociones
async function empezarConPromo(tel, n, texto, h) {
  poner(tel, { paso: 'promo' });
  return atender(tel, { texto }, h);
}

module.exports = { PROMOS, venta, terminar, mandarPromos, atender, leerPromo, leerDatos, agenciaDe, empezarConPromo };
