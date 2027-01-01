// Vale de descuento (S/ 10, código ZOE10). Hay dos maneras de tenerlo, cada una con su interruptor:
//  · campaña (VALE_ACTIVO): antiguos clientes que tocan el botón de la plantilla (payload VALE_SI) o a quien se lo da el equipo ("vale 9XXXXXXXX"). Vence en VALE_HASTA.
//  · entrega (VALE_NUEVOS): clientes nuevos, de la web o del QR, al confirmarse que recibieron su producto. Lo guardan para otra compra; vence a los VALE_NUEVOS_DIAS.
// Uno por cliente y de un solo uso: cuenta como usado cuando se confirma la seña de un pedido con el vale.
const config = require('./config');
const db = require('./db');

const PAYLOAD = 'VALE_SI';
const BAJA = 'NO_PROMOS'; // botón "No recibir promociones" de la misma plantilla
const vales = () => (db.get().vales ||= {});
const de = (tel) => vales()[tel] || null;
const hasta = (tel) => de(tel)?.hasta || config.vale.hasta;
const aTiempo = (dia) => Date.now() <= Date.parse(`${dia}T23:59:59-05:00`);
const abierto = () => config.vale.activo && config.vale.monto > 0 && aTiempo(config.vale.hasta); // ¿sigue la campaña?
const usado = (tel) => db.pedidosPorTelefono(tel).some((p) => p.codigoDescuento === config.vale.codigo && !['pendiente_adelanto', 'cancelado'].includes(p.estado));
function vigente(tel) {
  const v = de(tel);
  if (!v || !(config.vale.monto > 0) || usado(tel)) return false;
  return (v.origen === 'entrega' ? config.vale.nuevos : config.vale.activo) && aTiempo(hasta(tel));
}
function dar(tel) { vales()[tel] ||= { desde: new Date().toISOString(), origen: 'campaña' }; db.guardar(); }
// Al recibir su producto. Devuelve true si se le dio (una sola vez por cliente)
function darPorEntrega(tel) {
  if (!config.vale.nuevos || !(config.vale.monto > 0) || !tel || de(tel)) return false;
  const vence = new Date(Date.now() + config.vale.nuevosDias * 24 * 3600e3 - 5 * 3600e3).toISOString().slice(0, 10); // día de Lima
  vales()[tel] = { desde: new Date().toISOString(), origen: 'entrega', hasta: vence, porAvisar: true };
  db.guardar();
  return true;
}
// Lo que se le descuenta hoy a este cliente en su próxima promoción
const monto = (tel) => (vigente(tel) ? config.vale.monto : 0);
const fecha = (tel) => hasta(tel).split('-').reverse().join('/');

// Va después de cada vale: el vale está atado al número (vales[tel])
const SOLO_ESTE_NUMERO = '🎟 Tu vale es válido *solo si nos escribes desde este mismo número*, porque ya eres cliente afiliado ZÖE-PET.';

module.exports = { SOLO_ESTE_NUMERO, PAYLOAD, BAJA, de, abierto, usado, vigente, dar, darPorEntrega, monto, fecha };
