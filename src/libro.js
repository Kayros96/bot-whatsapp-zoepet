// Regalo por la compra: libro digital de primeros auxilios para perros y gatos.
// Apagado mientras LIBRO_ACTIVO no sea "true" o no esté el PDF en contenido/.
// Se entrega cuando el pedido está pagado por completo y el cliente manda una foto o un video de su mascota con el producto.
const fs = require('fs');
const path = require('path');
const config = require('./config');
const db = require('./db');
const wa = require('./whatsapp');

const NOMBRE = 'libro digital de primeros auxilios para perros y gatos';
const activo = () => config.libro.activo && Boolean(config.publicUrl) && fs.existsSync(path.join(__dirname, '..', 'contenido', config.libro.archivo));
const tachado = () => (config.libro.precio > 0 ? `~S/ ${config.libro.precio}~ ` : '');
const alVender = () => `🎁 *¡De regalo con tu compra!* 📖 Libro digital de *Primeros auxilios para perros y gatos* ${tachado()}*GRATIS*\n📸 Cuando recibas tu producto, envíanos una foto o video de tu engreído con su ZÖE-PET y te mandamos tu libro por aquí.`; // texto aprobado
const reclamalo = (ya) => `🎁 *¡Reclama tu ${NOMBRE}!* 📘 ${tachado()}*GRATIS*\n${ya ? 'M' : 'Cuando recojas tu producto, m'}ándame por aquí una *foto o video* de tu mascota con su ZÖE-PET, o mientras se lo aplicas 🐶🐱`;

const pagadoTotal = (p) => ['saldo_pagado', 'entregado'].includes(p?.estado);
// ¿Esta foto o video es para el libro? 'si' | 'duda' (puede ser su voucher: decide el dueño) | ''
function toca(p, { esVideo }, ms = Date.now()) {
  if (!activo() || !p?.libroOfrecido || p.libroEnviado || !pagadoTotal(p)) return '';
  if (esVideo || p.estado === 'entregado') return 'si';
  return ms - Date.parse(p.saldoPagado || 0) > 12 * 3600e3 ? 'si' : 'duda';
}
function ofrecer(p, ya) {
  if (!activo() || p.libroEnviado) return '';
  p.libroOfrecido ||= new Date().toISOString(); db.guardarPedido(p);
  return reclamalo(ya);
}
async function entregar(p, tel = p.telefono) {
  p.libroEnviado = new Date().toISOString(); db.guardarPedido(p); // antes de enviar: nunca sale dos veces
  const r = await wa.enviarDocumento(tel, `${config.publicUrl}/contenido/${encodeURIComponent(config.libro.archivo)}`, 'Primeros-auxilios-perros-y-gatos-ZOE-PET.pdf',
    `🥰 *¡Qué lindo, gracias por compartirlo!*\n🎁 Aquí tienes tu *${NOMBRE}* 📘\n\n🩺 Ante una emergencia, llévalo al veterinario lo antes posible.\n🔒 No publicaremos tu foto ni tu video sin pedirte permiso.`);
  if (r?.error) { delete p.libroEnviado; db.guardarPedido(p); }
  return r;
}

module.exports = { activo, alVender, toca, ofrecer, entregar, pagadoTotal };
