// Regalo por la compra: libro digital de primeros auxilios para perros y gatos.
// Apagado mientras LIBRO_ACTIVO no sea "true" o no se pueda abrir el libro con LIBRO_CLAVE.
// Requisitos: pedido pagado por completo y una foto o un video de su mascota con el producto.
// Las fotos del día se juntan en silencio; en la noche el dueño recibe un PDF y confirma con una lista que termina en 00 ("5009 5010 00").
// Las fotos son de clientes: se guardan fuera de las carpetas públicas y se borran al entregar el libro.
const fs = require('fs');
const path = require('path');
const config = require('./config');
const crypto = require('crypto');
const db = require('./db');
const wa = require('./whatsapp');

const NOMBRE = 'libro digital “Manual de primeros auxilios para perros y gatos”';
const cifrar = (pdf, clave) => { const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', Buffer.from(clave, 'hex'), iv), x = Buffer.concat([c.update(pdf), c.final()]); return Buffer.concat([iv, c.getAuthTag(), x]); };
// El libro se vende y el repositorio es público: el archivo está cifrado y solo se abre con LIBRO_CLAVE (scripts/libro.js)
let abierto = {};
function archivo() {
  const { archivo: nombre, clave } = config.libro;
  if (abierto.de === nombre + clave) return abierto.pdf;
  abierto = { de: nombre + clave, pdf: null };
  try {
    const b = fs.readFileSync(path.join(__dirname, '..', 'contenido', nombre)), d = crypto.createDecipheriv('aes-256-gcm', Buffer.from(clave, 'hex'), b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28)); abierto.pdf = Buffer.concat([d.update(b.subarray(28)), d.final()]);
  } catch (e) { console.error('libro: no se pudo abrir el archivo', e.message); }
  return abierto.pdf;
}
const activo = () => config.libro.activo && Boolean(archivo());
const tachado = () => (config.libro.precio > 0 ? `~S/ ${config.libro.precio}~ ` : '');
const alVender = () => `🎁 *¡De regalo con tu compra!* 📖 Libro digital: *Manual de primeros auxilios para perros y gatos* ${tachado()}*GRATIS*\n📸 Cuando recibas tu producto, envíanos una foto o video de tu engreído con su ZÖE-PET y te mandamos tu libro por aquí.`; // texto aprobado
const reclamalo = (ya) => `🎁 *¡Reclama tu ${NOMBRE}!* 📘 ${tachado()}*GRATIS*\n${ya ? 'M' : 'Cuando recojas tu producto, m'}ándame por aquí una *foto o video* de tu mascota con su ZÖE-PET, o mientras se lo aplicas 🐶🐱`;

const pagadoTotal = (p) => ['saldo_pagado', 'entregado'].includes(p?.estado);
const HORA = 3600e3;
const carpeta = () => path.join(path.dirname(config.dataFile), 'libro');
// ¿Esta foto o video puede ser para el libro? En contra entrega suele llegar antes de que se marque "entregado"
const toca = (p) => Boolean(activo() && p?.libroOfrecido && !p.libroEnviado && (pagadoTotal(p) || p.estado === 'en_aliclik'));
// La guarda para el resumen de la noche (máximo 3 fotos por pedido)
function recibir(p, { buffer = null, esVideo = false } = {}) {
  const r = (p.libroRecibido ||= { fotos: [], videos: 0, desde: new Date().toISOString() });
  r.ultimo = new Date().toISOString();
  // Recién pagó el saldo: puede ser su voucher
  if (!esVideo && !r.videos && p.estado === 'saldo_pagado' && Date.now() - Date.parse(p.saldoPagado || 0) < 12 * HORA) r.dudosa = true; else r.dudosa = false;
  if (esVideo) r.videos++;
  if (buffer && r.fotos.length < 3) {
    fs.mkdirSync(carpeta(), { recursive: true });
    const nombre = `${crypto.randomBytes(12).toString('hex')}.jpg`;
    fs.writeFileSync(path.join(carpeta(), nombre), buffer); r.fotos.push(nombre);
  }
  db.guardarPedido(p);
}
function borrarFotos(p) {
  for (const f of p.libroRecibido?.fotos || []) fs.rmSync(path.join(carpeta(), path.basename(f)), { force: true });
  if (p.libroRecibido) p.libroRecibido.fotos = [];
}
function ofrecer(p, ya) {
  if (!activo() || p.libroEnviado) return '';
  p.libroOfrecido ||= new Date().toISOString(); db.guardarPedido(p);
  return reclamalo(ya);
}
const mandar = (tel, texto) => wa.enviarDocumentoPrivado(tel, archivo(), 'Manual-de-primeros-auxilios-ZOE-PET.pdf', texto);
async function entregar(p, tel = p.telefono) {
  p.libroEnviado = new Date().toISOString(); db.guardarPedido(p); // antes de enviar: nunca sale dos veces
  const r = await mandar(tel, `🥰 *¡Gracias por compartir a tu engreído!*\n🎁 Aquí tienes tu *${NOMBRE}* 📘\n\n🩺 Ante una emergencia, llévalo al veterinario lo antes posible.\n🔒 No publicaremos tu foto ni tu video sin pedirte permiso.`);
  if (r?.error) { delete p.libroEnviado; db.guardarPedido(p); return r; }
  delete p.libroAprobado; borrarFotos(p); db.guardarPedido(p);
  return r;
}

// ---------- Resumen de la noche ----------
const pendientes = () => Object.values(db.get().pedidos || {}).filter((p) => p.libroRecibido && !p.libroEnviado && !p.libroAprobado && p.estado !== 'cancelado')
  .sort((a, b) => vence(a) - vence(b));
const vence = (p) => Date.parse(db.get().ultimoMensaje?.[p.telefono] || 0) + 24 * HORA; // hasta cuándo deja escribirle WhatsApp
const lima = (ms) => new Date(ms - 5 * HORA).toISOString();
const plazo = (p, ms) => (vence(p) <= ms ? 'Pasaron 24 h: el libro saldrá cuando vuelva a escribir' : `Se le puede enviar hasta las ${lima(vence(p)).slice(11, 16)} del ${lima(vence(p)).slice(8, 10)}/${lima(vence(p)).slice(5, 7)}`);

function pdf(lista, ms) {
  const PDFDocument = require('pdfkit');
  return new Promise((ok, mal) => {
    const doc = new PDFDocument({ size: 'A4', margin: 36 }), partes = [], ALTO = 236;
    doc.on('data', (b) => partes.push(b)); doc.on('end', () => ok(Buffer.concat(partes))); doc.on('error', mal);
    const limpio = (t) => String(t || '').replace(/[^\x20-\x7e\u00a0-\u00ff]/g, '').trim(); // la letra del PDF no tiene emojis
    doc.font('Helvetica-Bold').fontSize(18).fillColor('#222').text('ZÖE-PET · Fotos y videos para el libro');
    doc.font('Helvetica').fontSize(10).fillColor('#555').text(`${lima(ms).slice(8, 10)}/${lima(ms).slice(5, 7)}/${lima(ms).slice(0, 4)} · ${lista.length} ${lista.length === 1 ? 'cliente' : 'clientes'} · No compartir: son fotos de clientes`);
    doc.moveDown(0.8);
    for (const p of lista) {
      if (doc.y + ALTO > doc.page.height - 36) doc.addPage();
      const y = doc.y, r = p.libroRecibido;
      doc.roundedRect(36, y, 523, ALTO - 12, 8).strokeColor('#ccc').stroke();
      doc.font('Helvetica-Bold').fontSize(20).fillColor('#222').text(`#${p.numero}`, 50, y + 14, { width: 210 });
      doc.font('Helvetica-Bold').fontSize(12).text(limpio(p.nombre) || 'Sin nombre', { width: 210 });
      doc.font('Helvetica').fontSize(10).fillColor('#444').text(String(p.celularDeclarado || p.telefono).replace(/^51(?=9\d{8}$)/, ''), { width: 210 })
        .text(p.tipoEnvio === 'shalom' ? 'Shalom' : 'Contra entrega', { width: 210 }).moveDown(0.5).text(plazo(p, ms), { width: 210 });
      const avisos = [!pagadoTotal(p) && `Falta marcarlo: entregado ${p.numero}`, r.dudosa && 'Revisa: puede ser su voucher', r.videos && `Mandó ${r.videos === 1 ? 'un video' : `${r.videos} videos`}: míralo en su chat`].filter(Boolean);
      if (avisos.length) doc.moveDown(0.5).font('Helvetica-Bold').fillColor('#b45309').text(avisos.join('\n'), { width: 210 });
      const fotos = r.fotos.filter((f) => fs.existsSync(path.join(carpeta(), path.basename(f)))), ancho = 270 / Math.max(1, fotos.length);
      fotos.forEach((f, i) => {
        try { doc.image(path.join(carpeta(), path.basename(f)), 276 + i * ancho, y + 10, { fit: [ancho - 6, ALTO - 32], align: 'center', valign: 'center' }); }
        catch { doc.font('Helvetica').fontSize(10).fillColor('#888').text('Mira la foto en su chat', 276 + i * ancho, y + 100, { width: ancho - 6, align: 'center' }); }
      });
      if (!fotos.length) doc.font('Helvetica-Bold').fontSize(16).fillColor('#888').text(r.videos ? 'VIDEO' : 'Mira la foto en su chat', 276, y + 100, { width: 264, align: 'center' });
      doc.x = 36; doc.y = y + ALTO;
    }
    doc.end();
  });
}

// Devuelve cuántos clientes lleva el resumen (0 si no hay ninguno)
async function enviarResumen(tel = config.ownerPhone, ms = Date.now()) {
  const l = pendientes();
  if (!l.length) return 0;
  const listos = l.filter((p) => pagadoTotal(p) && !p.libroRecibido.dudosa).map((p) => p.numero), otros = l.length - listos.length;
  const r = await wa.enviarDocumentoPrivado(tel, await pdf(l, ms), `Fotos-para-el-libro-${lima(ms).slice(0, 10)}.pdf`, [
    `📸 *${l.length} ${l.length === 1 ? 'cliente mandó' : 'clientes mandaron'} su foto o video para el libro*`,
    ...(otros ? [`⚠️ ${otros} por revisar: mira la nota en el PDF.`] : []),
    '',
    'Para enviarles el libro, respóndeme los números de pedido y *00* al final.',
    ...(listos.length ? [`Por ejemplo: *${listos.slice(0, 60).join(' ')} 00*`] : []),
  ].join('\n').slice(0, 1024));
  if (r?.error) throw new Error(r.error.message || 'no salió el resumen');
  return l.length;
}

// Todos los días desde LIBRO_HORA (8 p. m. de Lima), una vez. Si el dueño no le ha escrito a Zöe en 24 h, sale apenas lo haga.
async function revisar(ms = Date.now()) {
  const d = db.get(), dia = lima(ms).slice(0, 10);
  if (!activo() || !config.ownerPhone || d.libroResumen === dia || Number(lima(ms).slice(11, 13)) < config.libro.hora || !db.dentroDe24h(config.ownerPhone)) return 0;
  if (!pendientes().some((p) => p.libroRecibido.ultimo > (d.libroResumenEn || ''))) return 0; // solo si llegó algo nuevo
  const antes = d.libroResumenEn;
  d.libroResumen = dia; d.libroResumenEn = new Date(ms).toISOString(); db.guardar();
  return enviarResumen(config.ownerPhone, ms).catch((e) => { d.libroResumen = ''; d.libroResumenEn = antes; db.guardar(); throw e; });
}

// "5009 5010 5012 00", o uno por línea ("5009 00"). Siempre termina en 00: es la confirmación. Devuelve los números, o null si no es eso.
function leerLista(texto) {
  const t = String(texto || '').trim().split(/[\s,;.+\-]+|\by\b/i).map((x) => x.replace('#', '')).filter(Boolean);
  if (t.length < 2 || t.at(-1) !== '00' || !t.every((x) => x === '00' || /^\d{4,6}$/.test(x))) return null;
  return [...new Set(t.filter((x) => x !== '00'))];
}
async function enviarLista(numeros) {
  const g = { enviados: [], espera: [], ya: [], entregar: [], foto: [], no: [], error: [] };
  for (const n of numeros) {
    const p = db.pedido(n);
    if (!p?.telefono) g.no.push(n);
    else if (p.libroEnviado) g.ya.push(n);
    else if (!p.libroRecibido) g.foto.push(n);
    else if (!pagadoTotal(p)) g.entregar.push(n);
    else if (!wa.puedeTextoLibre(p.telefono)) { p.libroAprobado = new Date().toISOString(); db.guardarPedido(p); g.espera.push(n); }
    else { const r = await entregar(p).catch((e) => ({ error: e.message })); (r?.error ? g.error : g.enviados).push(n); }
  }
  const l = (k) => g[k].map((n) => `#${n}`).join(', ');
  return [
    g.enviados.length ? `📘 *Libro enviado a ${g.enviados.length}:* ${l('enviados')}` : '📘 No envié ningún libro.',
    g.espera.length && `⏳ Pasaron 24 h sin que escriban, les llegará apenas vuelvan a escribir: ${l('espera')}`,
    g.entregar.length && `🚚 Falta marcarlos como entregados (escribe *entregado* y el número, y repite la lista): ${l('entregar')}`,
    g.foto.length && `📸 No tengo su foto ni su video: ${l('foto')}. Si igual quieres enviárselo, escribe *libro* y el número.`,
    g.ya.length && `✅ Ya lo tenían: ${l('ya')}`,
    g.error.length && `❌ WhatsApp no lo dejó salir, prueba otra vez: ${l('error')}`,
    g.no.length && `❓ No encuentro: ${l('no')}`,
  ].filter(Boolean).join('\n');
}

// ---------- El libro solo (S/ 70 en la tienda): no es un pedido de sprays ni pide foto; sale cuando el dueño confirma el pago ----------
const ventas = () => (db.get().librosVendidos ||= []);
const ventaAbierta = (tel, ms = Date.now()) => ventas().find((v) => v.tel === tel && v.estado !== 'enviado' && ms - Date.parse(v.creado) < 72 * HORA);
const recienComprado = (tel, ms = Date.now()) => ventas().some((v) => v.tel === tel && v.estado === 'enviado' && ms - Date.parse(v.enviado) < 24 * HORA);
function quiereComprar(texto) {
  const t = String(texto || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  if (!activo() || !config.libro.precio || !/\b(libro|manual)\b/.test(t)) return false;
  if (/\b(sprays?|frascos?|promo\w*|regalo|gratis|mi (libro|manual)|no)\b/.test(t)) return false; // pregunta por el regalo o por el producto
  return /\b(comprar|adquirir|solo el (libro|manual)|cuanto (cuesta|esta|vale|sale)|(que )?precio)\b/.test(t);
}
function abrirVenta(tel) {
  const ya = ventaAbierta(tel);
  if (ya) return ya;
  const d = db.get(), v = { id: `L${(d.siguienteLibro = (d.siguienteLibro || 0) + 1)}`, tel, estado: 'espera', creado: new Date().toISOString() };
  ventas().push(v); db.guardar();
  return v;
}
async function entregarVenta(id) {
  const v = ventas().find((x) => x.id === id.toUpperCase());
  if (!v) return `No encuentro la venta ${id.toUpperCase()}.`;
  if (v.estado === 'enviado') return `✅ ${v.id} ya tenía su libro. No lo envié otra vez.`;
  const antes = v.estado;
  Object.assign(v, { estado: 'enviado', enviado: new Date().toISOString() }); db.guardar(); // antes de enviar: nunca sale dos veces
  const r = await mandar(v.tel, `🥰 *¡Gracias por tu compra!*\n📘 Aquí tienes tu *${NOMBRE}*. Guárdalo en tu celular.\n\n🩺 Ante una emergencia, llévalo al veterinario lo antes posible.`).catch((e) => ({ error: e.message }));
  if (r?.error) { v.estado = antes; delete v.enviado; db.guardar(); return `❌ No pude enviar el libro de ${v.id}. Si no te escribe hace más de 24 h, WhatsApp no lo deja.`; }
  // Su Yape ya no queda "sin pedido", para que no se confunda con el saldo de otro cliente
  const d = db.get(), suyos = (d.pagosSinPedido || []).filter((x) => Math.abs(x.monto - config.libro.precio) < 0.01 && Date.parse(x.recibido) >= Date.parse(v.creado));
  if (suyos.length === 1) { d.pagosSinPedido.splice(d.pagosSinPedido.indexOf(suyos[0]), 1); db.guardar(); }
  return `📘 Libro enviado (${v.id}, ${v.tel}).`;
}

module.exports = { quiereComprar, ventaAbierta, abrirVenta, entregarVenta, recienComprado, activo, cifrar, archivo, alVender, toca, recibir, ofrecer, entregar, pagadoTotal, pendientes, pdf, enviarResumen, revisar, leerLista, enviarLista, borrarFotos, carpeta };
