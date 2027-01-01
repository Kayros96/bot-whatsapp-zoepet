// Sorteo en vivo por Facebook para clientes que ya compraron. Apagado mientras SORTEO_ACTIVO no sea "true".
// Participa quien ya compró, nos sigue en Facebook y manda por aquí una foto de su perrito con el producto.
// Al completar todo recibe su cupón numerado (uno por cliente). Que siga la página lo declara el cliente: se revisa al ganador antes de entregar.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const config = require('./config');
const db = require('./db');
const wa = require('./whatsapp');
const info = require('./info');
const vale = require('./vale');
const cupon = require('./cupon');

const SIGO = 'sorteo_sigo', FOTO_SI = 'sorteo_foto_si', FOTO_NO = 'sorteo_foto_no';
// Permiso para publicar la foto. El cupón llega con cualquiera de las dos respuestas: así el permiso es libre y sirve como prueba
const PERMISO_FOTO = [
  '🌟 *¡Tu engreído se ve hermoso con su ZÖE-PET!*',
  '',
  '*¿Nos das permiso para compartir su foto en nuestras redes?* Saldría en Facebook junto a otros engreídos que ya son parte de la familia ZÖE-PET 🐶🐱',
  '',
  '🎁 *Si dices que sí*, tu cupón sigue en juego aunque ya hayas ganado: puedes ganar *hasta 2 premios*.',
  '🎟 *Si dices que no*, participas igual y puedes ganar *1 premio*.',
  '',
  'Solo usamos la foto, nunca tu número ni tus datos. Puedes cambiar de opinión cuando quieras escribiendo *no publiquen mi foto*; en ese caso tu cupón queda para 1 premio.',
].join('\n');
const lista = () => (db.get().sorteo ||= {});
const de = (tel) => lista()[tel] || null;
const dia = () => new Date(Date.now() - 5 * 3600e3).toISOString().slice(0, 10);
const abierto = () => config.sorteo.activo && (!config.sorteo.hasta || dia() <= config.sorteo.hasta);
// Ya compró: recibió un pedido del bot, o es de la base de antiguos clientes (vale de la campaña)
const puede = (tel) => db.pedidosPorTelefono(tel).some((p) => p.estado === 'entregado') || vale.de(tel)?.origen === 'campaña';
const esperaFoto = (tel) => abierto() && de(tel)?.paso === 'foto';
const esperaNombre = (tel) => abierto() && de(tel)?.paso === 'nombre';
// ¿Este texto es un nombre y apellido, y no otra consulta?
const esNombre = (t) => /^[\p{L}.'-]+( [\p{L}.'-]+){1,6}$/u.test(t.trim()) && t.length <= 60 && !/\b(hola|buen[oa]s|quiero|deseo|precio|cu[aá]nto|promo\w*|pedido|gracias|sorteo|cup[oó]n|comprar|env[ií]o|tengo|cuando|cu[aá]ndo|como|c[oó]mo|no|ya)\b/i.test(t);
const nombreDe = (tel) => de(tel)?.nombre || db.pedidosPorTelefono(tel).find((p) => p.nombre)?.nombre || '';
// Código al azar, sin letras que se confunden (0/O, 1/I/L), que nadie más tenga
const LETRAS = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
function codigoNuevo() {
  const usados = new Set([...Object.values(lista()).map((r) => r.cupon), ...(db.get().cuponesAnulados || [])]);
  for (;;) { const c = `ZP-${Array.from({ length: 6 }, () => LETRAS[crypto.randomInt(LETRAS.length)]).join('')}`; if (!usados.has(c)) return c; }
}
const pideSorteo = (plano) => /\bsorteos?\b/i.test(plano);
const fecha = () => (config.sorteo.fecha ? `📅 Sorteo en vivo: *${config.sorteo.fecha}*` : '📅 La fecha la anunciamos en nuestra página de Facebook');
const enviarFacebook = (tel, texto) => wa.enviarBotonUrl(tel, texto, 'Síguenos en Facebook', config.facebookUrl, 'Página oficial y verificada de ZÖE-PET');

async function invitar(tel) {
  const r = de(tel);
  if (r?.cupon) return mandarCupon(tel); // lo perdió o pregunta: se lo mandamos otra vez
  if (r?.paso === 'nombre') return pedirNombre(tel);
  if (r?.paso === 'permiso') return pedirPermisoFoto(tel);
  if (!puede(tel)) return wa.enviarTexto(tel, '🎁 El sorteo es para clientes que ya recibieron su ZÖE-PET. Cuando te llegue el tuyo, escríbeme *sorteo* y te digo cómo participar 🐾');
  if (!r) { lista()[tel] = { desde: new Date().toISOString(), paso: 'foto' }; db.guardar(); }
  if (r?.paso === 'facebook') return preguntarFacebook(tel);
  const foto = info.urlImagen('sorteo.jpg');
  if (foto) await wa.enviarImagen(tel, foto, '');
  return enviarFacebook(tel, [
    '🎁 *¡Participa en nuestro sorteo!* Es solo para clientes afiliados que ya compraron ZÖE-PET 🐶🐱',
    '',
    '🏆 *Son 50 premios:*',
    '🎁 5 premios grandes sorpresa',
    '🏷️ 10 vales de descuento para pet shops afiliadas (pronto anunciamos cuáles y el descuento)',
    '🐾 35 premios entre accesorios, juguetes y sprays ZÖE-PET',
    '',
    '*Para participar:*',
    '1️⃣ Síguenos en Facebook con el botón de abajo',
    '2️⃣ Mándame por aquí una *foto de tu engreído mientras le aplicas el producto*',
    '',
    'Con eso te envío tu cupón 🎟',
    fecha(),
    ...(config.sorteo.hasta ? [`⏳ Tienes hasta el *${config.sorteo.hasta.split('-').reverse().join('/')}* para participar`] : []),
    '',
    '🔒 Tu foto es para validar tu participación. Solo la publicamos si tú nos das permiso.',
  ].join('\n'));
}
const preguntarFacebook = (tel) => wa.enviarBotones(tel, `📸 *¡Qué lindo! Ya tengo tu foto* 🐶💜\n\nSolo falta un paso: *¿ya nos sigues en Facebook?*\n👉 ${config.facebookUrl}`, [[SIGO, 'Sí, ya los sigo']]);

// `foto`: nombre del archivo guardado (para que el equipo la vea)
async function recibirFoto(tel, foto) {
  Object.assign(lista()[tel], { paso: 'facebook', foto: foto || '', fotoFecha: new Date().toISOString() }); db.guardar();
  return preguntarFacebook(tel);
}
async function confirmar(tel) {
  const r = de(tel);
  if (!r || r.cupon || r.paso !== 'facebook') return invitar(tel);
  r.sigueFacebook = new Date().toISOString(); db.guardar();
  if (nombreDe(tel)) return pedirPermisoFoto(tel);
  r.paso = 'nombre'; db.guardar(); // antiguo cliente que todavía no compra por el bot: no tenemos su nombre
  return pedirNombre(tel);
}
const pedirNombre = (tel) => wa.enviarTexto(tel, '📝 ¡Último paso! Escríbeme tu *nombre y apellido* para ponerlo en tu cupón 🎟');
function recibirNombre(tel, texto) { de(tel).nombre = cupon.limpio(texto); return pedirPermisoFoto(tel); }
function pedirPermisoFoto(tel) {
  de(tel).paso = 'permiso'; db.guardar();
  return wa.enviarBotones(tel, PERMISO_FOTO, [[FOTO_SI, '¡Sí, que sea famoso!'], [FOTO_NO, 'Prefiero que no']]);
}
const retiraFoto = (t) => /\b(no|quiten?|borren?|saquen?|retiren?|eliminen?)\b.{0,30}\b(publi\w*|compart\w*|us[ea]\w*|mi|la|su)\b.{0,20}\bfotos?\b/i.test(t);
// Con permiso para publicar la foto, el cupón sigue en juego después de ganar una vez
const premios = (r) => (r?.usoFoto?.acepta ? 2 : 1);
const OPORTUNIDADES = { 1: '🎁 Con este cupón puedes ganar *1 premio*.', 2: '🎁 Con este cupón puedes ganar *hasta 2 premios*: si sale una vez, sigue en juego para una segunda.' };
const esPermisoFoto = (boton) => boton === FOTO_SI || boton === FOTO_NO;
async function responderPermisoFoto(tel, boton) {
  const r = de(tel);
  if (!r || (r.paso !== 'permiso' && !r.cupon)) return invitar(tel);
  const acepta = boton === FOTO_SI, cambia = r.cupon && r.usoFoto?.acepta !== acepta;
  r.usoFoto = { acepta, fecha: new Date().toISOString(), texto: PERMISO_FOTO }; db.guardar();
  await wa.enviarTexto(tel, acepta ? '🥰 *¡Gracias!* Tu engreído ya es parte de la familia ZÖE-PET 🌟' : '💜 ¡Entendido! No publicaremos su foto.');
  if (!r.cupon) return entregar(tel);
  if (!cambia) return;
  await wa.enviarTexto(tel, `Tu cupón *${r.cupon}* sigue participando. ${OPORTUNIDADES[premios(r)]}`);
  return wa.avisarDueno(`📸 ${r.nombre} (${tel}) cambió de opinión: ahora ${acepta ? 'SÍ' : 'NO'} autoriza publicar la foto de su engreído. Su cupón ${r.cupon} vale para ${premios(r)} ${premios(r) === 1 ? 'premio' : 'premios'}.`);
}
// Genera la imagen del cupón. Si falla, va la imagen general: el código igual sale escrito en el mensaje
function imagen(tel, r) {
  if (r.imagen && config.publicUrl) return `${config.publicUrl}/guias/${r.imagen}`;
  try {
    const nombre = `${crypto.randomBytes(12).toString('hex')}.png`;
    fs.mkdirSync(config.guiasDir, { recursive: true });
    fs.writeFileSync(path.join(config.guiasDir, nombre), cupon.png({ codigo: r.cupon, nombre: nombreDe(tel), tel, fecha: [config.sorteo.fecha.match(/\d+ de [a-z]+/i)?.[0] || 'Muy pronto', 'En vivo', 'por Facebook'] }));
    r.imagen = nombre; db.guardar();
  } catch (e) { console.error('Cupón sin imagen propia:', e.message); }
  return r.imagen && config.publicUrl ? `${config.publicUrl}/guias/${r.imagen}` : info.urlImagen('cupon-sorteo.jpg');
}
async function mandarCupon(tel) {
  const r = de(tel), img = imagen(tel, r);
  if (img) await wa.enviarImagen(tel, img, '');
  return wa.enviarTexto(tel, [`🎟 *${cupon.corto(nombreDe(tel))}, este es tu cupón: ${r.cupon}* 🎉`, '', OPORTUNIDADES[premios(r)], '', '🔐 Este código está *vinculado a tu número de teléfono registrado* en nuestra base de datos y es personal. Si ganas, el premio se reclama desde este mismo número.', '', fecha(), 'Para entregar el premio revisamos que nos sigas en Facebook 🐾'].join('\n'));
}
async function entregar(tel) {
  const r = de(tel);
  Object.assign(r, { paso: 'listo', cupon: codigoNuevo(), nombre: nombreDe(tel), emitido: new Date().toISOString() }); db.guardar();
  await mandarCupon(tel);
  const aviso = `🎟 ${r.nombre} (${tel}) ya participa en el sorteo con el cupón ${r.cupon}. ${r.usoFoto?.acepta ? '✅ Autoriza publicar su foto en redes.' : '🚫 NO autoriza publicar su foto.'} Si la foto no corresponde, escribe: sorteo anular ${r.cupon}`;
  const url = r.foto && config.publicUrl ? `${config.publicUrl}/guias/${r.foto}` : null;
  return url && config.ownerPhone ? wa.enviarImagen(config.ownerPhone, url, aviso) : wa.avisarDueno(aviso);
}
// Para el equipo: "sorteo" muestra los cupones; "sorteo anular ZP-7K4M9P" quita uno
function comando(args) {
  const con = Object.entries(lista()).filter(([, r]) => r.cupon);
  if (/^anular$/i.test(args[0] || '')) {
    const x = con.find(([, r]) => r.cupon === String(args[1] || '').toUpperCase());
    if (!x) return 'No encuentro ese cupón. Ej: sorteo anular ZP-7K4M9P';
    (db.get().cuponesAnulados ||= []).push(x[1].cupon);
    delete lista()[x[0]]; db.guardar();
    return `Listo ✅ Cupón ${x[1].cupon} anulado (${x[0]}). Si escribe "sorteo" puede volver a participar.`;
  }
  const filas = con.map(([tel, r]) => `${r.cupon} · ${r.nombre} · ${tel} · hasta ${premios(r)}`);
  return `🎟 Sorteo ${abierto() ? 'abierto' : 'apagado'}: ${con.length} ${con.length === 1 ? 'cupón' : 'cupones'}${filas.length ? `\n${filas.slice(-80).join('\n')}` : ''}`;
}

module.exports = { SIGO, FOTO_NO, retiraFoto, premios, esPermisoFoto, responderPermisoFoto, de, abierto, puede, esperaFoto, esperaNombre, esNombre, pideSorteo, invitar, recibirFoto, recibirNombre, confirmar, comando };
