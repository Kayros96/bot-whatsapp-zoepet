// Vale de descuento (S/ 10, código ZOE10). Hay dos maneras de tenerlo, cada una con su interruptor:
//  · campaña (VALE_ACTIVO): antiguos clientes que tocan el botón de la plantilla (payload VALE_SI) o a quien se lo da el equipo ("vale 9XXXXXXXX"). Dura 1 mes desde que se le da: el envío de la campaña debe llamar a dar(tel) al mandar el mensaje. VALE_HASTA (opcional) es el último día para activarlo.
//  · entrega (VALE_NUEVOS): clientes nuevos, de la web o del QR, cuando pagan su seña (o al recibir, si no se le pudo escribir antes). Lo usan cuando quieran en otra compra: no vence.
//  · antiguos (VALE_ANTIGUOS): quien ya compró antes de que existiera Zöe lo tiene desde su primer pedido por aquí. Tampoco vence. Los nuevos pagan su primera compra completa.
// Uno por cliente y de un solo uso: cuenta como usado cuando se confirma la seña de un pedido con el vale.
const crypto = require('crypto');
const config = require('./config');
const db = require('./db');

const PAYLOAD = 'VALE_SI';
const BAJA = 'NO_PROMOS'; // botón "No recibir promociones" de la misma plantilla
const vales = () => (db.get().vales ||= {});
const de = (tel) => vales()[tel] || null;
// Un mes calendario después, en día de Lima (31 de enero → 28 de febrero)
function unMes(desde) {
  const d = new Date(Date.parse(desde) - 5 * 3600e3), dia = d.getUTCDate();
  d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + 1);
  d.setUTCDate(Math.min(dia, new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()));
  return d.toISOString().slice(0, 10);
}
const hasta = (tel) => { const v = de(tel); return !v || v.origen === 'entrega' ? '' : v.hasta || unMes(v.desde); };
const aTiempo = (dia) => Date.now() <= Date.parse(`${dia}T23:59:59-05:00`);
const abierto = () => config.vale.activo && config.vale.monto > 0 && (!config.vale.hasta || aTiempo(config.vale.hasta)); // ¿sigue la campaña?
const usado = (tel) => db.pedidosPorTelefono(tel).some((p) => p.codigoDescuento === config.vale.codigo && !['pendiente_adelanto', 'cancelado'].includes(p.estado));
function vigente(tel) {
  const v = de(tel);
  if (!v || !(config.vale.monto > 0) || usado(tel)) return false;
  return v.origen === 'entrega' ? config.vale.nuevos : config.vale.activo && aTiempo(hasta(tel));
}
function dar(tel) { const desde = new Date().toISOString(); vales()[tel] ||= { desde, hasta: unMes(desde), origen: 'campaña' }; db.guardar(); }
// Al mandarle la campaña: su vale dura 1 mes desde hoy, aunque antes lo tuviera sin fecha por ser cliente antiguo
function darCampana(tel) { const v = de(tel); if (v && !v.antiguo) return; delete vales()[tel]; dar(tel); }
function devolver(tel, antes) { if (antes) vales()[tel] = antes; else delete vales()[tel]; db.guardar(); }
// WhatsApp oculta su número: el vale que se le mandó a su celular vale también en este chat, con la misma fecha
function heredar(tel, celular) {
  const v = de(`51${String(celular || '').slice(-9)}`);
  if (v?.origen !== 'campaña' || (de(tel) && !de(tel).antiguo)) return false;
  vales()[tel] = { ...v }; db.guardar();
  return true;
}
// Por su compra. `pedido` es el que lo originó. Devuelve true si se le dio (una sola vez por cliente)
function darPorEntrega(tel, pedido = '') {
  if (!config.vale.nuevos || !(config.vale.monto > 0) || !tel || de(tel)) return false;
  vales()[tel] = { desde: new Date().toISOString(), origen: 'entrega', pedido: String(pedido), porAvisar: true };
  db.guardar();
  return true;
}
// Huella de un celular peruano, para reconocerlo sin guardar la lista de números
const huella = (cel, sal = config.vale.sal) => crypto.createHmac('sha256', sal).update(String(cel).replace(/\D/g, '').slice(-9)).digest('hex').slice(0, 10);
// `celular` = el número desde el que escribe o, si WhatsApp lo oculta, el que puso en el formulario. Devuelve true si se le dio ahora
function reconocer(tel, celular = tel) {
  if (!de(tel) && /^(51)?9\d{8}$/.test(String(celular)) && !usado(`51${String(celular).slice(-9)}`) && heredar(tel, celular)) return vigente(tel);
  const { nuevos, monto, antiguos, sal } = config.vale;
  if (!nuevos || !(monto > 0) || !sal || !antiguos.size || de(tel) || !/^(51)?9\d{8}$/.test(String(celular))) return false;
  if (!antiguos.has(huella(celular))) return false;
  const cel = String(celular).slice(-9); // no lo usó ya desde otro chat
  if (db.todos().some((p) => p.codigoDescuento === config.vale.codigo && p.estado !== 'cancelado' && [p.telefono, p.celularDeclarado].some((x) => String(x || '').slice(-9) === cel))) return false;
  if (db.pedidosPorTelefono(tel).some((p) => p.estado !== 'cancelado')) return false; // a quien ya compró por aquí le toca el cupón de siempre
  vales()[tel] = { desde: new Date().toISOString(), origen: 'entrega', antiguo: true };
  db.guardar();
  return true;
}
// Lo que se le descuenta hoy a este cliente en su próxima promoción
const monto = (tel) => (vigente(tel) ? config.vale.monto : 0);
const fecha = (tel) => hasta(tel).split('-').reverse().join('/');

// Va después de cada vale: el vale está atado al número (vales[tel])
const SOLO_ESTE_NUMERO = '🎟 Tu vale es válido *solo si nos escribes desde este mismo número*, porque ya eres cliente afiliado ZÖE-PET.';

module.exports = { darCampana, devolver, heredar, SOLO_ESTE_NUMERO, PAYLOAD, BAJA, de, abierto, usado, vigente, dar, darPorEntrega, reconocer, huella, hasta, unMes, monto, fecha };
