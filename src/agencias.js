// Agencias de Shalom de todo el Perú: se vincula la que escribe el cliente, y si hay dudas la toca en una lista.
// La lista sale de la web de Shalom; se actualiza con `node scripts/agencias.js`.
const wa = require('./whatsapp');

const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
const TODAS = require('../contenido/agencias-shalom.json').map(([id, departamento, provincia, distrito, nombre, direccion, lat, lon]) => ({
  id, departamento, provincia, distrito, nombre, direccion, lat, lon, D: norm(distrito), P: norm(provincia), R: norm(departamento),
}));
const porId = (id) => TODAS.find((a) => a.id === Number(id)) || null;

// Como los escribe la gente
const OTROS_NOMBRES = {
  cuzco: 'cusco', surco: 'santiago de surco', sjl: 'san juan de lurigancho', sjm: 'san juan de miraflores', smp: 'san martin de porres', vmt: 'villa maria del triunfo', ves: 'villa el salvador',
  chosica: 'lurigancho', vitarte: 'ate', 'puerto maldonado': 'tambopata', 'cerro de pasco': 'pasco', 'tingo maria': 'leoncio prado', 'la merced': 'chanchamayo',
};
// Distritos de Lima sin agencia que reciba envíos: las más cercanas están al lado
const VECINOS = { pucusana: ['punta hermosa', 'lurin'], 'santa maria del mar': ['punta hermosa', 'lurin'], 'san bartolo': ['punta hermosa', 'lurin'], 'punta negra': ['punta hermosa', 'lurin'], chaclacayo: ['lurigancho', 'ate'] };
const lugar = (s) => { const t = norm(s).replace(/^(?:(?:la )?(?:provincia|region|ciudad)|(?:el )?(?:departamento|distrito)) (?:de )?/, ''); return OTROS_NOMBRES[t] || t; };

// ¿Se parecen salvo una letra? ("Chinca" = "Chincha")
function casi(a, b) {
  if (Math.min(a.length, b.length) < 5 || Math.abs(a.length - b.length) > 1) return false;
  let i = 0; while (i < a.length && a[i] === b[i]) i++;
  let j = 0; while (j < Math.min(a.length, b.length) - i && a.at(-1 - j) === b.at(-1 - j)) j++;
  return Math.max(a.length, b.length) - i - j <= 1;
}
// Las que coinciden en ese campo: primero igual, después como parte del nombre ("Chincha" → Chincha Alta) y al final con una letra distinta
function que(lista, campo, x, partes = false) {
  if (!x) return [];
  const igual = lista.filter((a) => a[campo] === x);
  if (igual.length) return igual;
  const parte = partes && x.length > 3 ? lista.filter((a) => ` ${a[campo]} `.includes(` ${x} `)) : [];
  return parte.length ? parte : lista.filter((a) => casi(a[campo], x));
}
const unica = (lista) => (lista.length && lista.every((a) => a.P === lista[0].P && a.R === lista[0].R) ? lista[0] : null);
const deProvincia = (a) => TODAS.filter((x) => x.P === a.P && x.R === a.R);
const km = (a, b) => Math.hypot(a.lat - b.lat, (a.lon - b.lon) * Math.cos((a.lat * Math.PI) / 180));

// Agencias para un cliente, las de su distrito primero. Devuelve null si no reconocemos el lugar.
// { zona: todas las de ahí, lista: las que se muestran, suyas: cuántas son de su distrito, donde: 'provincia' | 'departamento', nombre }
function buscar({ distrito = '', provincia = '', departamento = '' } = {}) {
  // Puso la provincia y el departamento al revés: "Provincia: Lima, Departamento: Huaura"
  if (!que(TODAS, 'R', lugar(departamento)).length && que(TODAS, 'P', lugar(departamento)).length && que(TODAS, 'R', lugar(provincia)).length) [provincia, departamento] = [departamento, provincia];
  const d = norm(distrito) === 'tingo maria' ? 'rupa rupa' : lugar(distrito), p = lugar(provincia), r = lugar(departamento);
  const region = que(TODAS, 'R', r);
  const ambito = region.length ? region : TODAS;
  let zona = que(ambito, 'P', p);
  // "Provincia: La Libertad", o puso la capital del departamento: su distrito dice en qué provincia está
  const depto = region.length ? region : que(TODAS, 'R', p);
  if (!que(zona, 'D', d, true).length && (!zona.length || zona[0].R === p) && depto.length) {
    const otra = unica(depto.filter((a) => a.D === d)) || unica(depto.filter((a) => a.P === d));
    if (otra) zona = deProvincia(otra);
  }
  if (!zona.length && p && !que(TODAS, 'R', p).length) { const c = unica(que(ambito, 'D', p, true)); if (c) zona = deProvincia(c); } // puso su ciudad: "Juliaca", "Iquitos"
  if (!zona.length && !p && !r) { const c = unica(TODAS.filter((a) => a.P === d)) || unica(TODAS.filter((a) => a.D === d)); if (c) zona = deProvincia(c); }
  const donde = zona.length ? 'provincia' : 'departamento';
  if (!zona.length) zona = depto;
  if (!zona.length) return null;

  let suyas = que(zona, 'D', d, true);
  const lima = zona.every((a) => a.P === 'lima' || a.P === 'callao');
  let cerca = suyas;
  if (!suyas.length && lima) { // son más de cien: solo sirven las de al lado
    cerca = (VECINOS[d] || []).flatMap((x) => zona.filter((a) => a.D === x));
    if (!cerca.length) return null;
  }
  const resto = zona.filter((a) => !cerca.includes(a));
  const ref = cerca.find((a) => a.lat);
  const capital = (a) => (donde === 'departamento' && (a.D === a.R || a.P === a.R) ? 0 : a.D === a.P ? 1 : 2);
  if (ref) resto.sort((a, b) => (a.lat ? km(ref, a) : 99) - (b.lat ? km(ref, b) : 99)); else resto.sort((a, b) => capital(a) - capital(b));
  // En Lima hay agencias en casi todos los distritos: basta con las suyas y unas cuantas de al lado
  const lista = lima ? [...cerca, ...resto.slice(0, Math.max(0, 18 - cerca.length))] : [...cerca, ...resto];
  return { zona, lista, suyas: suyas.length, donde, nombre: donde === 'provincia' ? zona[0].provincia : zona[0].departamento };
}

// ---------- Vincular lo que escribió ----------
const RELLENO = new Set('shalom agencia agencias sucursal oficina local sede av avda avenida jr jiron calle ca psje pasaje mz mza manzana lt lote nro num numero no co de del la las el los en y con por a al es mi seria la que esta queda urb urbanizacion distrito provincia departamento peru ref referencia'.split(' '));
const palabras = (s) => [...new Set(norm(s).split(' ').filter((w) => w && !RELLENO.has(w) && (w.length > 2 || /\d/.test(w))))];
const TEXTO = new Map(TODAS.map((a) => [a, norm([a.nombre, a.direccion, a.distrito, a.provincia, a.departamento].join(' ')).split(' ')]));
const tiene = (a, w) => TEXTO.get(a).some((x) => x === w || (!/\d/.test(w) && casi(x, w)));

// Busca en la base la agencia que escribió. `una`: es esa, sin dudas. `parecidas`: las que más se acercan.
// `fuera`: las que coinciden pero quedan en otra provincia; se ofrecen después de las suyas.
// null = no reconocemos su zona, no hay con qué comparar.
function vincular(escrito, datos) {
  const b = buscar(datos);
  if (!b) return null;
  const w = palabras(escrito);
  if (!w.length) return { una: null, parecidas: [] };
  const coincide = (a) => w.every((x) => tiene(a, x));
  // En otra provincia del departamento solo vale si también nombró ese distrito o provincia: "Salaverry" desde Huacho no es la de Jesús María
  const lejos = TODAS.filter((a) => a.R === b.zona[0].R && !b.zona.includes(a) && coincide(a));
  const nombrada = lejos.length > 1 ? [] : lejos.filter((a) => [a.D, a.P === a.R ? '' : a.P].some((l) => l && ` ${norm(escrito)} `.includes(` ${l} `)));
  const fuera = lejos.length <= 2 ? lejos : [];
  for (const grupo of [b.zona, nombrada]) {
    const todas = grupo.filter(coincide);
    const exacta = todas.filter((a) => palabras(a.nombre).join(' ') === w.join(' ') && !w.every((x) => `${a.P} ${a.R}`.includes(x)));
    if (todas.length === 1 || exacta.length === 1) return { una: exacta.length === 1 ? exacta[0] : todas[0], parecidas: [] };
    if (todas.length) return { una: null, parecidas: todas };
  }
  // Coincide solo en parte: nunca se da por hecha. Las palabras de la provincia no cuentan, las tienen todas
  const propias = w.filter((x) => !b.zona.every((a) => tiene(a, x)));
  const puntos = b.zona.map((a) => [a, propias.filter((x) => tiene(a, x)).length]), max = Math.max(...puntos.map((x) => x[1]));
  return { una: null, parecidas: max ? puntos.filter((x) => x[1] === max).map((x) => x[0]) : [], fuera };
}
const vinculada = (t) => TODAS.some((a) => texto(a) === t);

const recorta = (s, n) => (s.length <= n ? s : `${s.slice(0, n - 1).replace(/\s+\S*$/, '')}…`);
const MAS = 'ag:mas:', OTRA = 'ag:otra';
const esOpcion = (id) => /^ag:(\d+|mas:\d+|otra)$/.test(String(id || ''));
const elegida = (id) => (/^ag:\d+$/.test(String(id || '')) ? porId(String(id).slice(3)) : null);
const pagina = (id) => (String(id || '').startsWith(MAS) ? Number(String(id).slice(MAS.length)) : 0);
// Lo que se guarda en el pedido: el nombre que usa Shalom y dónde queda
const texto = (a) => `${a.nombre} (${a.distrito}, ${a.provincia}): ${recorta(a.direccion, 110)}`;

// Manda la lista para tocar. Devuelve false si no tenemos agencias de ese lugar (hay que preguntarle por escrito).
// `escrito`: la agencia que puso y no pudimos vincular; las parecidas van primero
async function enviar(tel, datos, { intro = '', desde = 0, escrito = '' } = {}) {
  const b = buscar(datos);
  if (!b) return false;
  const { parecidas = [], fuera = [] } = (escrito && vincular(escrito, datos)) || {};
  b.lista = [...new Set([...parecidas, ...b.lista])];
  b.lista.splice(7, 0, ...fuera);
  const inicio = desde < b.lista.length ? desde : 0;
  const quedan = b.lista.length - inicio, caben = quedan > 9 ? 8 : 9; // WhatsApp muestra hasta 10 opciones
  const ver = b.lista.slice(inicio, inicio + caben);
  const sitio = `${b.donde === 'provincia' ? 'de la provincia' : 'del departamento'} de *${b.nombre}*`;
  const cuales = inicio ? `Aquí tienes más agencias ${sitio}.`
    : parecidas.length > 1 ? `Encontré varias parecidas a *${escrito.slice(0, 80)}*. Te las muestro primero.`
    : escrito ? `No ubico *${escrito.slice(0, 80)}* entre las agencias ${sitio}. Elige la que te quede mejor.`
    : b.suyas ? `Te muestro las de *${new Set(ver.slice(0, b.suyas).map((a) => a.distrito)).size > 1 ? String(datos.distrito).slice(0, 60) : ver[0].distrito}*${b.lista.length > b.suyas ? ' primero' : ''}.`
      : `No veo una en *${String(datos.distrito || 'tu distrito').slice(0, 60)}*, pero estas son las ${sitio}.`;
  await wa.enviarLista(tel, `${intro}🏪 *¿En qué agencia Shalom quieres recogerlo?*\n${cuales}\n\n👇 Toca *Ver agencias* y elige la tuya.`, 'Ver agencias', [
    ...ver.map((a) => [`ag:${a.id}`, recorta(a.nombre, 24), recorta(`${b.donde === 'departamento' || fuera.includes(a) ? `${a.distrito}, ${a.provincia}` : a.distrito} · ${a.direccion}`, 72)]),
    ...(quedan > caben ? [[`${MAS}${inicio + caben}`, '➕ Ver más agencias', `Hay ${quedan - caben} más`]] : []),
    [OTRA, 'No veo mi agencia', 'Escríbeme cuál es y la anoto'],
  ]);
  return true;
}

// Cliente que ya recogió en una agencia: se le pregunta si es la misma
const preguntar = (tel, a) => wa.enviarBotones(tel, `✅ *¡Ya tengo tus datos!* Tu envío irá por *Shalom* 🚚📦\n\n🏪 *¿Lo recoges en la misma agencia de la última vez?*\n${texto(a)}`, [[`ag:${a.id}`, 'Sí, esa'], [`${MAS}0`, 'Otra agencia']]);

module.exports = { preguntar, porId, buscar, vincular, vinculada, enviar, esOpcion, elegida, pagina, texto, OTRA, TODAS };
