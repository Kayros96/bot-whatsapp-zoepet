// Vale de descuento para antiguos clientes (campaña de recompra). Apagado mientras VALE_ACTIVO no sea "true".
// Solo lo tiene quien toca el botón de la plantilla que le enviamos (payload VALE_SI) o a quien se lo da el equipo ("vale 9XXXXXXXX").
// Es de un solo uso: cuenta como usado cuando se confirma la seña de un pedido con el vale.
const config = require('./config');
const db = require('./db');

const PAYLOAD = 'VALE_SI';
const BAJA = 'NO_PROMOS'; // botón "No recibir promociones" de la misma plantilla
const vales = () => (db.get().vales ||= {});
const abierto = () => config.vale.activo && config.vale.monto > 0 && Date.now() <= Date.parse(`${config.vale.hasta}T23:59:59-05:00`);
const usado = (tel) => db.pedidosPorTelefono(tel).some((p) => p.codigoDescuento === config.vale.codigo && !['pendiente_adelanto', 'cancelado'].includes(p.estado));
const vigente = (tel) => abierto() && Boolean(vales()[tel]) && !usado(tel);
function dar(tel) { vales()[tel] ||= { desde: new Date().toISOString() }; db.guardar(); }
// Lo que se le descuenta hoy a este cliente en su próxima promoción
const monto = (tel) => (vigente(tel) ? config.vale.monto : 0);

module.exports = { PAYLOAD, BAJA, abierto, usado, vigente, dar, monto };
