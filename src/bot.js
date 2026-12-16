// Lógica principal: pedidos, pagos Yape, tracking y conversación
const config = require('./config');
const db = require('./db');
const wa = require('./whatsapp');
const shopify = require('./shopify');
const { soles, parecidoNombres } = require('./util');

const ahora = () => new Date().toISOString();

function instruccionesPago(p) {
  return [
    `¡Hola${p.nombre ? ' ' + p.nombre.split(' ')[0] : ''}! 👋 Gracias por tu pedido *#${p.numero}* en ${config.tienda}.`,
    p.productos?.length ? '\n' + p.productos.map((x) => '• ' + x).join('\n') : '',
    `\nTotal a pagar: *${soles(p.total)}*`,
    `\nYapea al *${config.yape.numero}*${config.yape.titular ? ` (${config.yape.titular})` : ''} el monto exacto.`,
    config.yape.otrosDatos ? '\n' + config.yape.otrosDatos + '\n' : '',
    'Apenas nos llegue el Yape te confirmo aquí automáticamente ✅',
  ].join('\n');
}

// ---------- Pedidos ----------
async function nuevoPedido(datos) {
  if (db.pedido(datos.numero)) return db.pedido(datos.numero);
  const pagado = datos.estadoShopify === 'paid';
  const p = db.guardarPedido({ ...datos, estado: pagado ? 'pagado' : 'pendiente_pago', creado: ahora(), historial: [] });
  if (!pagado) await buscarPagoSuelto(p);  // si ya llegó un Yape con ese monto
  return p;
}

async function confirmarPago(p, pago, como) {
  p.estado = 'pagado';
  p.pago = { ...pago, confirmado: ahora(), como };
  db.guardarPedido(p);
  await shopify.marcarPagado(p.shopifyId);
  if (p.telefono) {
    await wa.avisar(p.telefono, `✅ ¡Recibimos tu Yape de ${soles(p.pago.monto)}! Tu pedido *#${p.numero}* está confirmado. Te enviaremos el código de seguimiento cuando salga el envío 📦`);
  }
  await wa.avisarDueno(`Pago confirmado: pedido #${p.numero} – ${soles(p.pago.monto)} de ${pago.nombre || '¿?'} (${como}).`);
}

// Si un Yape llegó antes que el pedido (o el cliente dice que ya pagó), lo emparejamos aquí.
// Con un solo Yape suelto de ese monto, reciente, se confirma. Si hay varios, NO adivinamos:
// se usa el nombre del titular del Yape que nos da el cliente (o el código de seguridad,
// si tu notificación lo trae).
async function buscarPagoSuelto(p, { codigo, nombre } = {}) {
  const d = db.get();
  const mismos = d.pagosSinPedido.map((x, i) => ({ x, i })).filter(({ x }) => Math.abs(x.monto - p.total) < 0.01);
  let i = -1;
  if (codigo && mismos.some(({ x }) => x.codigo)) {
    i = (mismos.find(({ x }) => x.codigo === codigo) || { i: -1 }).i;
  } else if (nombre) {
    const ok = mismos.filter(({ x }) => parecidoNombres(nombre, x.nombre) >= 0.5);
    if (ok.length === 1) i = ok[0].i;
  } else if (mismos.length === 1 && Date.now() - Date.parse(mismos[0].x.recibido) < 6 * 3600e3) {
    i = mismos[0].i;
  }
  if (i === -1) {
    if (!mismos.length) return false;
    return mismos.some(({ x }) => x.codigo) ? 'pedir_codigo' : 'pedir_nombre';
  }
  const [pago] = d.pagosSinPedido.splice(i, 1);
  db.guardar();
  await confirmarPago(p, pago, 'automático');
  return true;
}

const PIDE_NOMBRE = (total) => `Nos llegaron varios pagos de ${soles(total)} 🙌 Para ubicar el tuyo, escríbeme el *nombre del titular del Yape* con el que pagaste (nombre y apellido, como sale en tu Yape).`;
const PIDE_CODIGO = () => `Para ubicar tu pago, escríbeme los *3 dígitos del código de seguridad* que aparece en tu comprobante de Yape 🔢`;

// ---------- Yape ----------
// Recibe un pago leído de la notificación real de Yape (no de una captura del cliente)
async function pagoYapeRecibido(pago) {
  pago = { ...pago, recibido: ahora() };
  const candidatos = db.pedidosPendientes().filter((p) => Math.abs(p.total - pago.monto) < 0.01);

  let elegido = null;
  const porCodigo = pago.codigo && candidatos.filter((p) => p.codigoCliente === pago.codigo);
  if (porCodigo && porCodigo.length === 1) elegido = porCodigo[0];
  else if (candidatos.length === 1) elegido = candidatos[0];
  else if (candidatos.length > 1) {
    const puntajes = candidatos
      .map((p) => ({ p, s: Math.max(parecidoNombres(pago.nombre, p.nombre), parecidoNombres(pago.nombre, p.nombreYape)) }))
      .sort((a, b) => b.s - a.s);
    if (puntajes[0].s >= 0.5 && puntajes[0].s > (puntajes[1]?.s || 0)) elegido = puntajes[0].p;
  }

  if (elegido) {
    await confirmarPago(elegido, pago, 'automático');
    return { resultado: 'confirmado', pedido: elegido.numero };
  }
  const d = db.get();
  d.pagosSinPedido.push(pago);
  db.guardar();
  // A los clientes que dijeron "ya pagué" con este monto, les pedimos el nombre (o código) para saber cuál es cuál
  for (const p of candidatos.filter((c) => c.clienteDiceQuePago && c.telefono)) {
    p.esperando = pago.codigo ? 'codigo' : 'nombre';
    db.guardarPedido(p);
    await wa.enviarTexto(p.telefono, pago.codigo ? PIDE_CODIGO() : PIDE_NOMBRE(p.total));
  }
  const msg = candidatos.length
    ? `Llegó un Yape de ${soles(pago.monto)} de ${pago.nombre}, pero hay ${candidatos.length} pedidos con ese monto (${candidatos.map((p) => '#' + p.numero).join(', ')}). Respóndeme "asignar ${d.pagosSinPedido.length} NUMERO_PEDIDO".`
    : `Llegó un Yape de ${soles(pago.monto)} de ${pago.nombre} que no coincide con ningún pedido pendiente. Si es de un pedido, respóndeme "asignar ${d.pagosSinPedido.length} NUMERO_PEDIDO".`;
  await wa.avisarDueno(msg);
  return { resultado: candidatos.length ? 'ambiguo' : 'sin_pedido' };
}

// ---------- Tracking ----------
async function enviarTracking(p, { empresa, codigo, url, clave }) {
  p.estado = 'enviado';
  p.envio = { empresa, codigo, url, clave, enviado: ahora() };
  db.guardarPedido(p);
  if (!p.telefono) return wa.avisarDueno(`El pedido #${p.numero} no tiene teléfono; no pude enviar el tracking.`);
  const lineas = [
    `📦 ¡Tu pedido *#${p.numero}* ya fue enviado!`,
    empresa ? `Empresa: *${empresa}*` : '',
    codigo ? `Código de seguimiento: *${codigo}*` : '',
    clave ? `Clave para recoger: *${clave}*` : '',
    url ? `Rastréalo aquí: ${url}` : '',
    '\nCualquier duda, escríbenos por aquí 😊',
  ].filter(Boolean);
  await wa.avisar(p.telefono, lineas.join('\n'));
}

// ---------- Mensajes de clientes ----------
const RE_PAGUE = /(^|[^a-z])(pagu[eé]|yape[eé]|yapie|deposit[eé]|transfer[ií]|plin[eé]|envi[eé] el pago|listo el pago)(?![a-z])/i;

async function mensajeCliente(tel, { texto = '', esImagen = false }) {
  db.registrarMensajeEntrante(tel);
  if (tel === config.ownerPhone) return comandoDueno(texto);

  // ¿Menciona un número de pedido? Lo vinculamos a este WhatsApp
  const m = texto.match(/#?\s*(\d{4,7})\b/);
  let p = m && db.pedido(m[1]);
  if (p && p.telefono !== tel) { p.telefono = tel; db.guardarPedido(p); }
  if (!p) p = db.pedidosPorTelefono(tel)[0];

  if (!p) {
    return wa.enviarTexto(tel, `¡Hola! 👋 Bienvenido a ${config.tienda}. Si ya hiciste tu pedido en la web, envíame tu número de pedido (por ejemplo: #1001) y te ayudo con el pago y el envío.`);
  }

  if (p.estado === 'pendiente_pago') {
    const codigo = (texto.match(/(?:^|\D)(\d{3})(?:\D|$)/) || [])[1];
    // Si le pedimos el nombre del titular, lo que escriba (con letras) es ese nombre
    const nombre = p.esperando === 'nombre' && /[a-záéíóúñ]{2,}.*\s+[a-záéíóúñ]{2,}/i.test(texto) && !RE_PAGUE.test(texto)
      ? texto.replace(/^(es|soy|a nombre de|el titular es|titular:?)\s+/i, '').trim() : null;
    if (esImagen || RE_PAGUE.test(texto) || codigo || nombre) {
      const r = await buscarPagoSuelto(p, { codigo, nombre });
      if (r === true) return;
      p.clienteDiceQuePago = p.clienteDiceQuePago || ahora();
      if (codigo) p.codigoCliente = codigo;
      if (nombre) p.nombreYape = nombre;
      if (r === 'pedir_codigo' || r === 'pedir_nombre') {
        const yaDio = (r === 'pedir_codigo' && codigo) || (r === 'pedir_nombre' && nombre);
        p.esperando = r === 'pedir_codigo' ? 'codigo' : 'nombre';
        db.guardarPedido(p);
        if (yaDio) {
          await wa.avisarDueno(`El cliente del pedido #${p.numero} (${soles(p.total)}) dice que pagó${nombre ? ' con el Yape de "' + nombre + '"' : ''}, pero no lo pude emparejar. Revisa con "pagos" y usa "asignar".`);
          return wa.enviarTexto(tel, `No encuentro un pago de ${soles(p.total)} con esos datos 🤔 Ya le avisé a un asesor para que lo revise a mano; te escribimos en breve.`);
        }
        return wa.enviarTexto(tel, r === 'pedir_codigo' ? PIDE_CODIGO() : PIDE_NOMBRE(p.total));
      }
      db.guardarPedido(p);
      return wa.enviarTexto(tel, `Gracias 🙌 Estoy verificando tu pago de ${soles(p.total)} directamente en nuestra cuenta. Apenas aparezca te confirmo por aquí (normalmente toma menos de un minuto).`);
    }
    if (!p.instruccionesEnviadas || m) {
      p.instruccionesEnviadas = ahora();
      db.guardarPedido(p);
      await wa.enviarTexto(tel, instruccionesPago(p));
      if (config.qrImagen && config.publicUrl) {
        await wa.enviarImagen(tel, `${config.publicUrl}/qr.png`, `Escanea este QR con Yape, Plin o tu banco para pagar ${soles(p.total)}`);
      }
      return;
    }
    return wa.enviarTexto(tel, `Tu pedido *#${p.numero}* está esperando el Yape de *${soles(p.total)}* al ${config.yape.numero}. Si ya pagaste, escríbeme "ya pagué".`);
  }
  if (p.estado === 'pagado') {
    return wa.enviarTexto(tel, `Tu pago del pedido *#${p.numero}* ya está confirmado ✅ Estamos preparando tu envío; te mandaré el código de seguimiento por aquí.`);
  }
  if (p.estado === 'enviado') return enviarTracking(p, p.envio);
}

// ---------- Comandos del dueño (desde OWNER_PHONE) ----------
const AYUDA = `Comandos:
• pendientes — pedidos esperando Yape
• pagos — Yapes que no encontré a qué pedido van
• asignar N 1001 — asigna el Yape N de la lista al pedido #1001
• pagado 1001 — confirma a mano el pago del pedido
• shalom 1001 CODIGO [CLAVE] — envía el tracking de Shalom
• aliclik 1001 CODIGO [URL] — envía el tracking de Aliclik
• pedido 1001 — ver el estado de un pedido`;

async function comandoDueno(texto) {
  const [cmd, ...args] = texto.trim().split(/\s+/);
  const c = (cmd || '').toLowerCase();
  const num = (args[0] || '').replace('#', '');
  const responder = (t) => wa.enviarTexto(config.ownerPhone, t);
  const buscar = (n) => db.pedido(n) || (responder(`No encuentro el pedido #${n}.`), null);

  if (c === 'pendientes') {
    const l = db.pedidosPendientes();
    return responder(l.length ? l.map((p) => `#${p.numero} ${soles(p.total)} ${p.nombre}${p.clienteDiceQuePago ? ' (dice que pagó)' : ''}`).join('\n') : 'No hay pedidos pendientes de pago 🎉');
  }
  if (c === 'pagos') {
    const l = db.get().pagosSinPedido;
    return responder(l.length ? l.map((x, i) => `${i + 1}. ${soles(x.monto)} de ${x.nombre} (${x.recibido.slice(0, 16).replace('T', ' ')})`).join('\n') : 'No hay Yapes sin asignar.');
  }
  if (c === 'asignar') {
    const d = db.get();
    const i = Number(args[0]) - 1;
    const p = buscar((args[1] || '').replace('#', ''));
    if (!p) return;
    if (!d.pagosSinPedido[i]) return responder('Ese número de Yape no existe. Escribe "pagos" para ver la lista.');
    const [pago] = d.pagosSinPedido.splice(i, 1);
    db.guardar();
    return confirmarPago(p, pago, 'asignado por ti');
  }
  if (c === 'pagado') {
    const p = buscar(num);
    return p && confirmarPago(p, { monto: p.total, nombre: 'confirmado a mano' }, 'manual');
  }
  if (c === 'shalom' || c === 'aliclik' || c === 'envio' || c === 'tracking') {
    const p = buscar(num);
    if (!p || !args[1]) return p && responder(`Falta el código. Ej: ${c} ${num} ABC123`);
    const extra = args[2] || '';
    const esUrl = /^https?:\/\//.test(extra);
    await enviarTracking(p, { empresa: c === 'aliclik' ? 'Aliclik' : c === 'shalom' ? 'Shalom' : '', codigo: args[1], url: esUrl ? extra : '', clave: esUrl ? '' : extra });
    return responder(`Tracking enviado al cliente del pedido #${p.numero} ✅`);
  }
  if (c === 'pedido') {
    const p = buscar(num);
    return p && responder(`#${p.numero} – ${p.estado} – ${soles(p.total)} – ${p.nombre} – ${p.telefono}`);
  }
  return responder(AYUDA);
}

module.exports = { nuevoPedido, pagoYapeRecibido, enviarTracking, mensajeCliente, comandoDueno };
