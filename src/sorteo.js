// Sorteo en vivo por Facebook para clientes que ya compraron. Apagado mientras SORTEO_ACTIVO no sea "true".
// Participa quien ya compró, nos sigue en Facebook y manda por aquí una foto de su perrito con el producto.
// Al completar todo recibe su cupón numerado (uno por cliente). Que siga la página lo declara el cliente: se revisa al ganador antes de entregar.
const config = require('./config');
const db = require('./db');
const wa = require('./whatsapp');
const info = require('./info');
const vale = require('./vale');

const SIGO = 'sorteo_sigo';
const lista = () => (db.get().sorteo ||= {});
const de = (tel) => lista()[tel] || null;
const dia = () => new Date(Date.now() - 5 * 3600e3).toISOString().slice(0, 10);
const abierto = () => config.sorteo.activo && (!config.sorteo.hasta || dia() <= config.sorteo.hasta);
// Ya compró: recibió un pedido del bot, o es de la base de antiguos clientes (vale de la campaña)
const puede = (tel) => db.pedidosPorTelefono(tel).some((p) => p.estado === 'entregado') || vale.de(tel)?.origen === 'campaña';
const esperaFoto = (tel) => abierto() && de(tel)?.paso === 'foto';
const pideSorteo = (plano) => /\bsorteos?\b/i.test(plano);
const fecha = () => (config.sorteo.fecha ? `📅 Sorteo en vivo: *${config.sorteo.fecha}*` : '📅 La fecha la anunciamos en nuestra página de Facebook');
const enviarFacebook = (tel, texto) => wa.enviarBotonUrl(tel, texto, 'Síguenos en Facebook', config.facebookUrl, 'Página oficial y verificada de ZÖE-PET');

async function invitar(tel) {
  const r = de(tel);
  if (r?.cupon) return wa.enviarTexto(tel, `🎟 Ya estás participando. Tu cupón es el *${r.cupon}*.\n${fecha()} 🐾`);
  if (!puede(tel)) return wa.enviarTexto(tel, '🎁 El sorteo es para clientes que ya recibieron su ZÖE-PET. Cuando te llegue el tuyo, escríbeme *sorteo* y te digo cómo participar 🐾');
  if (!r) { lista()[tel] = { desde: new Date().toISOString(), paso: 'foto' }; db.guardar(); }
  if (r?.paso === 'facebook') return preguntarFacebook(tel);
  const foto = info.urlImagen('sorteo.jpg');
  if (foto) await wa.enviarImagen(tel, foto, '');
  return enviarFacebook(tel, [
    '🎁 *¡Participa en nuestro sorteo!* Es solo para clientes afiliados que ya compraron ZÖE-PET 🐶',
    '',
    '🏆 *Son 50 premios:*',
    '🎁 5 premios grandes sorpresa',
    '🏷️ 10 vales de descuento para pet shops afiliadas',
    '🐾 35 premios entre accesorios, juguetes y sprays ZÖE-PET',
    '',
    '*Para participar:*',
    '1️⃣ Síguenos en Facebook con el botón de abajo',
    '2️⃣ Mándame por aquí una *foto de tu perrito mientras le aplicas el producto*',
    '',
    'Con eso te envío tu cupón 🎟',
    fecha(),
    ...(config.sorteo.hasta ? [`⏳ Tienes hasta el *${config.sorteo.hasta.split('-').reverse().join('/')}* para participar`] : []),
    '',
    '🔒 Tu foto la usamos solo para validar tu participación.',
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
  const d = db.get();
  d.siguienteCupon = (d.siguienteCupon || 0) + 1;
  Object.assign(r, { paso: 'listo', cupon: `SZ-${String(d.siguienteCupon).padStart(4, '0')}`, sigueFacebook: new Date().toISOString() }); db.guardar();
  const img = info.urlImagen('cupon-sorteo.jpg');
  if (img) await wa.enviarImagen(tel, img, '');
  await wa.enviarTexto(tel, [`🎟 *¡Listo! Tu cupón es el ${r.cupon}* 🎉`, '', fecha(), 'Guarda este mensaje. Si ganas, te escribimos a este mismo número.', '', 'Para entregar el premio revisamos que nos sigas en Facebook 🐾'].join('\n'));
  const nombre = db.pedidosPorTelefono(tel)[0]?.nombre || tel, aviso = `🎟 ${nombre} (${tel}) ya participa en el sorteo con el cupón ${r.cupon}. Si la foto no corresponde, escribe: sorteo anular ${r.cupon}`;
  const url = r.foto && config.publicUrl ? `${config.publicUrl}/guias/${r.foto}` : null;
  return url && config.ownerPhone ? wa.enviarImagen(config.ownerPhone, url, aviso) : wa.avisarDueno(aviso);
}
// Para el equipo: "sorteo" muestra los cupones; "sorteo anular SZ-0001" quita uno
function comando(args) {
  const con = Object.entries(lista()).filter(([, r]) => r.cupon);
  if (/^anular$/i.test(args[0] || '')) {
    const x = con.find(([, r]) => r.cupon === String(args[1] || '').toUpperCase());
    if (!x) return 'No encuentro ese cupón. Ej: sorteo anular SZ-0001';
    delete lista()[x[0]]; db.guardar();
    return `Listo ✅ Cupón ${x[1].cupon} anulado (${x[0]}). Si escribe "sorteo" puede volver a participar.`;
  }
  const filas = con.map(([tel, r]) => `${r.cupon} · ${db.pedidosPorTelefono(tel)[0]?.nombre || 'Cliente antiguo'} · ${tel}`);
  return `🎟 Sorteo ${abierto() ? 'abierto' : 'apagado'}: ${con.length} ${con.length === 1 ? 'cupón' : 'cupones'}${filas.length ? `\n${filas.slice(-80).join('\n')}` : ''}`;
}

module.exports = { SIGO, de, abierto, puede, esperaFoto, pideSorteo, invitar, recibirFoto, confirmar, comando };
