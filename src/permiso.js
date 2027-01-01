// Permiso para enviar promociones: se pregunta una vez, con la compra ya programada, a todo el que compra.
// Apagado mientras PREGUNTA_PROMOS no sea "true".
// Se guarda qué aceptó, cuándo y el texto exacto que leyó, por si alguien reclama.
const config = require('./config');
const db = require('./db');
const wa = require('./whatsapp');
const vale = require('./vale');
const info = require('./info');

const SI = 'permiso_si', NO = 'permiso_no';
const TEXTO = [
  '🎁 *¿Quieres recibir nuestras promociones y códigos de descuento?*',
  '',
  `Te los enviaríamos por este WhatsApp, de parte de *${config.tienda}*. Así te enteras primero cuando haya un precio especial para tu engreído 🐶🐱`,
  '',
  'Tú decides, y puedes cambiar de opinión cuando quieras escribiendo *no quiero promociones*.',
].join('\n');

// Con su cupón arriba. El cupón es suyo aunque diga que no
const TEXTO_CUPON = () => [
  `🎁 *¡Este cupón de S/ ${config.vale.monto} es tuyo para tu próxima compra!*`,
  `🏷️ Código: *${config.vale.codigo}* · Úsalo *cuando quieras*, *una sola vez* y *desde este mismo número*. Solo escríbeme *promociones*.`,
  '',
  `💜 *¿Quieres recibir también nuestras promociones y códigos de descuento?* Te los enviaríamos por este WhatsApp, de parte de *${config.tienda}* 🐶🐱`,
  '',
  'Tú decides: el cupón es tuyo igual. Puedes cambiar de opinión cuando quieras escribiendo *no quiero promociones*.',
].join('\n');

const permisos = () => (db.get().permisos ||= {});
function guardar(tel, acepta, extra = {}) {
  permisos()[tel] = { acepta, fecha: new Date().toISOString(), ...extra };
  const baja = (db.get().sinPromociones ||= {});
  if (acepta) delete baja[tel]; else baja[tel] = new Date().toISOString();
  db.guardar();
}
const acepta = (tel) => permisos()[tel]?.acepta === true;
// Devuelve true si preguntó. `p` ya tiene la seña pagada.
async function preguntar(p) {
  if (!config.preguntaPromos || !p?.telefono || p.permisoPreguntado || permisos()[p.telefono]) return false; // quien ya respondió no vuelve a recibirla
  if (!wa.puedeTextoLibre(p.telefono)) return false; // fuera de las 24 h WhatsApp no deja mandar botones
  p.permisoPreguntado = new Date().toISOString();
  vale.darPorEntrega(p.telefono, p.numero);
  const v = vale.de(p.telefono), conCupon = v?.porAvisar && vale.vigente(p.telefono);
  if (conCupon) v.porAvisar = false;
  p.permisoTexto = conCupon ? TEXTO_CUPON() : TEXTO; // lo que leyó, para el registro
  db.guardarPedido(p);
  await wa.enviarJunto(p.telefono, p.permisoTexto, { foto: conCupon ? info.urlImagen('vale-proxima-compra.jpg') : null, botones: [[SI, 'Sí, acepto 🎁'], [NO, 'Por ahora no']] });
  return true;
}
const esRespuesta = (boton) => boton === SI || boton === NO;

module.exports = { SI, NO, TEXTO, guardar, acepta, preguntar, esRespuesta };
