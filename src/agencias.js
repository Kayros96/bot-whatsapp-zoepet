// Agencias de Shalom de todo el Perú: el cliente toca la suya en una lista en vez de escribirla.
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
// { lista, suyas: cuántas son de su distrito, donde: 'provincia' | 'departamento', nombre }
function buscar({ distrito = '', provincia = '', departamento = '' } = {}) {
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
  return { lista, suyas: suyas.length, donde, nombre: donde === 'provincia' ? zona[0].provincia : zona[0].departamento };
}

const recorta = (s, n) => (s.length <= n ? s : `${s.slice(0, n - 1).replace(/\s+\S*$/, '')}…`);
const MAS = 'ag:mas:', OTRA = 'ag:otra';
const esOpcion = (id) => /^ag:(\d+|mas:\d+|otra)$/.test(String(id || ''));
const elegida = (id) => (/^ag:\d+$/.test(String(id || '')) ? porId(String(id).slice(3)) : null);
const pagina = (id) => (String(id || '').startsWith(MAS) ? Number(String(id).slice(MAS.length)) : 0);
// Lo que se guarda en el pedido: el nombre que usa Shalom y dónde queda
const texto = (a) => `${a.nombre} (${a.distrito}, ${a.provincia}): ${recorta(a.direccion, 110)}`;

// Manda la lista para tocar. Devuelve false si no tenemos agencias de ese lugar (hay que preguntarle por escrito).
async function enviar(tel, datos, { intro = '', desde = 0 } = {}) {
  const b = buscar(datos);
  if (!b) return false;
  const inicio = desde < b.lista.length ? desde : 0;
  const quedan = b.lista.length - inicio, caben = quedan > 9 ? 8 : 9; // WhatsApp muestra hasta 10 opciones
  const ver = b.lista.slice(inicio, inicio + caben);
  const sitio = `${b.donde === 'provincia' ? 'de la provincia' : 'del departamento'} de *${b.nombre}*`;
  const cuales = inicio ? `Aquí tienes más agencias ${sitio}.`
    : b.suyas ? `Te muestro las de *${new Set(ver.slice(0, b.suyas).map((a) => a.distrito)).size > 1 ? String(datos.distrito).slice(0, 60) : ver[0].distrito}*${b.lista.length > b.suyas ? ' primero' : ''}.`
      : `No veo una en *${String(datos.distrito || 'tu distrito').slice(0, 60)}*, pero estas son las ${sitio}.`;
  await wa.enviarLista(tel, `${intro}🏪 *¿En qué agencia Shalom quieres recogerlo?*\n${cuales}\n\n👇 Toca *Ver agencias* y elige la tuya.`, 'Ver agencias', [
    ...ver.map((a) => [`ag:${a.id}`, recorta(a.nombre, 24), recorta(`${b.donde === 'departamento' ? `${a.distrito}, ${a.provincia}` : a.distrito} · ${a.direccion}`, 72)]),
    ...(quedan > caben ? [[`${MAS}${inicio + caben}`, '➕ Ver más agencias', `Hay ${quedan - caben} más`]] : []),
    [OTRA, 'No veo mi agencia', 'Escríbeme cuál es y la anoto'],
  ]);
  return true;
}

module.exports = { buscar, enviar, esOpcion, elegida, pagina, texto, OTRA, TODAS };
