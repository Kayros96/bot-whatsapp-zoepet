// Permiso para enviar promociones: se pregunta una vez, con la compra ya programada, a todo el que compra.
// Apagado mientras PREGUNTA_PROMOS no sea "true".
// Se guarda qué aceptó, cuándo y el texto exacto que leyó, por si alguien reclama.
const config = require('./config');
const db = require('./db');
const wa = require('./whatsapp');

const SI = 'permiso_si', NO = 'permiso_no';
const TEXTO = [
  '🎁 *¿Quieres recibir nuestras promociones y códigos de descuento?*',
  '',
  `Te los enviaríamos por este WhatsApp, de parte de *${config.tienda}*. Así te enteras primero cuando haya un precio especial para tu engreído 🐶🐱`,
  '',
  'Tú decides, y puedes cambiar de opinión cuando quieras escribiendo *no quiero promociones*.',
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
  db.guardarPedido(p);
  await wa.enviarBotones(p.telefono, TEXTO, [[SI, 'Sí, acepto 🎁'], [NO, 'Por ahora no']]);
  return true;
}
const esRespuesta = (boton) => boton === SI || boton === NO;

module.exports = { SI, NO, TEXTO, guardar, acepta, preguntar, esRespuesta };
