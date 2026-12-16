// Base de datos simple en un archivo JSON (suficiente para cientos de pedidos al día)
const fs = require('fs');
const path = require('path');
const config = require('./config');

let data = { pedidos: {}, pagosSinPedido: [], ultimoMensaje: {} };

function cargar() {
  try {
    data = { ...data, ...JSON.parse(fs.readFileSync(config.dataFile, 'utf8')) };
  } catch { /* primera vez: archivo vacío */ }
}
function guardar() {
  fs.mkdirSync(path.dirname(config.dataFile), { recursive: true });
  const tmp = config.dataFile + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, config.dataFile);
}
cargar();

module.exports = {
  get: () => data,
  guardar,
  pedido: (numero) => data.pedidos[String(numero)],
  guardarPedido(p) { data.pedidos[String(p.numero)] = p; guardar(); return p; },
  pedidosPorTelefono: (tel) =>
    Object.values(data.pedidos).filter((p) => p.telefono === tel).sort((a, b) => b.creado.localeCompare(a.creado)),
  pedidosPendientes() {
    const limite = Date.now() - config.yape.horasPendiente * 3600e3;
    return Object.values(data.pedidos).filter((p) => p.estado === 'pendiente_pago' && Date.parse(p.creado) > limite);
  },
  registrarMensajeEntrante(tel) { data.ultimoMensaje[tel] = new Date().toISOString(); guardar(); },
  dentroDe24h(tel) {
    const t = data.ultimoMensaje[tel];
    return t && Date.now() - Date.parse(t) < 23.5 * 3600e3;
  },
};
