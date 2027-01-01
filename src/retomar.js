// Recordatorio único para quien preguntó por el producto y no eligió promoción.
// Apagado mientras RETOMAR_ACTIVO no sea "true". Solo cuenta a quien escribe con el interruptor ya encendido.
// Va dentro de las 24 h de WhatsApp (texto libre, sin plantilla) y en el horario de los demás recordatorios (9 a 21 h de Lima).
const config = require('./config');
const db = require('./db');
const wa = require('./whatsapp');
const venta = require('./venta');

const NO = 'retomar_no';
const HORA = 3600e3;
const DIAS_SIN_REPETIR = 30;
const sinTildes = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
// Dijo que no, o escribe por un pedido que ya hizo: no se le insiste
const RE_NO = /^\W*(no|no,? gracias|ya no( quiero)?|cancelar|despues|luego|otro dia|mas adelante)\b(?!.*\?)/;
const RE_YA_COMPRO = /\b(mi (pedido|envio|paquete|guia|clave)|ya (compre|pague|recogi|recibi|lo tengo)|reclamo|devolucion|estafa)\b/;

const TEXTO = () => [
  `🐾 ¡Hola! Soy *${config.asesora}*, de *${config.tienda}* 💜`,
  '',
  '¿Te quedó alguna duda para elegir tu promoción?',
  '',
  'Llevando 2 sprays, *el segundo te sale a S/ 20*, y el envío es gratis a todo el Perú.',
  `Separas con S/ ${config.adelanto} y el resto lo pagas cuando llega 🚚`,
  '',
  'Toca una opción y te ayudo 👇',
].join('\n');

const lista = () => (db.get().retomar ||= {});

// Se llama con cada mensaje del cliente
function anotar(tel, texto, { boton = '', reclamo = false } = {}) {
  if (!config.retomar.activo) return;
  const t = sinTildes(texto);
  const r = (lista()[tel] ||= {});
  r.cerrado = boton === NO || reclamo || RE_NO.test(t) || RE_YA_COMPRO.test(t);
  r.ultimo = new Date().toISOString();
  db.guardar();
}

function toca(tel, r, ms) {
  const d = db.get();
  const horas = (ms - Date.parse(d.ultimoMensaje[tel])) / HORA;
  if (r.cerrado || !(horas >= config.retomar.horas && horas < 23)) return false;
  if (r.enviado && ms - Date.parse(r.enviado) < DIAS_SIN_REPETIR * 24 * HORA) return false;
  if (d.sinPromociones?.[tel] || db.pedidosPorTelefono(tel).length) return false;
  if (d.pausas?.[tel] && Date.parse(d.pausas[tel]) > ms - 24 * HORA) return false; // lo atiende o lo acaba de atender una persona
  return !d.ventas?.[tel]?.unidades; // ya eligió promoción: está dando sus datos
}

async function revisar(ms = Date.now()) {
  if (!config.retomar.activo) return 0;
  let n = 0;
  for (const [tel, r] of Object.entries(lista())) {
    if (!toca(tel, r, ms)) continue;
    r.enviado = new Date(ms).toISOString(); // antes de enviar: nunca sale dos veces
    db.guardar();
    await wa.enviarBotones(tel, TEXTO(), [['precios', '🔥 Ver promociones'], ['envio', '🚚 Envío y pago'], [NO, 'No, gracias']]);
    n++;
  }
  return n;
}

function despedir(tel) {
  venta.terminar(tel);
  return wa.enviarTexto(tel, '💜 ¡No hay problema! Cuando quieras, escríbeme *promociones* y seguimos 🐾');
}

module.exports = { NO, TEXTO, anotar, revisar, despedir };
