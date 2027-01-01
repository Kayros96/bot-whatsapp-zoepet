// Lista de clientes que compraron por el bot (chat, QR o web), una fila por WhatsApp, para el Excel de Drive. Incluye DNI y dirección: solo se entrega con CLIENTES_CLAVE.
const config = require('./config');
const db = require('./db');
const vale = require('./vale');

const COLUMNAS = ['WhatsApp', 'Nombre', 'Primera compra', 'Última compra', 'Compras', 'Última promoción', 'Total comprado', 'Llegó por', 'Estado del último pedido',
  'Código del vale', 'Vale vence', 'Estado del vale', '¿Acepta promociones?',
  'Cupón del sorteo', 'Nombre en el cupón', 'Fecha del cupón', '¿Autoriza publicar su foto?', 'Premios que puede ganar', // talonario del sorteo
  'N.º de pedido', 'Estado del pedido', 'Lima o provincia', 'DNI', 'Celular del formulario', 'Dirección', 'Distrito', 'Provincia', 'Departamento', 'Agencia Shalom', 'Referencia']; // formulario. Lo nuevo va siempre al final: el Excel de Drive lee por posición
const ESTADO = { entregado: 'Entregado', devuelto: 'Devuelto', saldo_pagado: 'Por recoger', esperando_saldo: 'Enviado', en_aliclik: 'En camino' };
const dia = (iso) => new Date(Date.parse(iso) - 5 * 3600e3).toISOString().slice(0, 10);
const sena = (p) => (p.pagos || []).find((x) => x.etapa === 'pendiente_adelanto');
// Comillas para el CSV; un nombre que empieza con = + - @ no se vuelve fórmula en la hoja
const celda = (v) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return `"${(/^[=+\-@]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`; };

function estadoVale(tel) {
  if (vale.usado(tel)) return 'Usado';
  if (vale.vigente(tel)) return 'Disponible';
  if (vale.de(tel)) return 'Vencido';
  return config.vale.nuevos ? 'Se le da al recibir' : 'Sin vale';
}
const cupon = (tel) => { const r = db.get().sorteo?.[tel]; return r?.cupon ? [r.cupon, r.nombre, dia(r.emitido), ...(r.usoFoto?.acepta ? ['Sí', 2] : ['No', 1])] : ['', '', '', '', '']; };
// Vale, permiso de promociones y cupón del sorteo
function promo(tel) {
  const v = vale.de(tel), permiso = db.get().permisos?.[tel];
  return [v || vale.usado(tel) ? config.vale.codigo : '', vale.hasta(tel), estadoVale(tel), permiso ? (permiso.acepta ? 'Sí' : permiso.motivo ? `No: ${permiso.motivo}` : 'No') : db.get().sinPromociones?.[tel] ? 'No' : 'Sin responder', ...cupon(tel)];
}
// Lo que llenó en el formulario de su último pedido, aunque todavía no pague la seña
function formulario(p) {
  if (!p) return Array(11).fill('');
  const cel = String(p.celularDeclarado || '').replace(/\D/g, '').slice(-9), lima = p.tipoEnvio !== 'shalom' && /^(lima|callao)$/i.test(String(p.provincia || '').trim());
  return [p.numero, p.estado === 'pendiente_adelanto' ? 'Falta la seña' : ESTADO[p.estado] || 'En preparación', p.tipoEnvio === 'shalom' || p.provincia ? (lima ? 'Lima' : 'Provincia') : '',
    p.dni, cel.length === 9 ? `51${cel}` : '', p.direccion, p.distrito, p.provincia, p.departamento, p.agenciaShalom, p.referencia].map((x) => x ?? '');
}
function filas() {
  const porTel = new Map();
  const ultimo = new Map();
  for (const p of db.todos()) if (p.telefono && p.estado !== 'cancelado' && !ultimo.has(p.telefono)) ultimo.set(p.telefono, p);
  for (const p of db.todos()) if (p.telefono && p.estado !== 'cancelado' && sena(p)) porTel.set(p.telefono, [...(porTel.get(p.telefono) || []), p]); // del más nuevo al más antiguo
  // También quien tocó un botón de la campaña (usar su vale, no recibir promociones) y todavía no compra: sale con 0 compras
  const d = db.get(), conCupon = Object.fromEntries(Object.entries(d.sorteo || {}).filter(([, r]) => r.cupon));
  for (const tel of Object.keys({ ...Object.fromEntries(ultimo), ...d.vales, ...d.permisos, ...d.sinPromociones, ...conCupon })) if (!porTel.has(tel)) porTel.set(tel, []);
  return [...porTel].map(([tel, l]) => {
    if (!l.length) return [tel, '', '', '', 0, '', 0, '', '', ...promo(tel), ...formulario(ultimo.get(tel))];
    const u = l[0], buenos = l.filter((p) => p.estado !== 'devuelto');
    return [tel, u.nombre, dia(sena(l.at(-1)).confirmado), dia(sena(u).confirmado), l.length, u.unidades ? `x${u.unidades}` : '', buenos.reduce((t, p) => t + p.total - (Number(p.descuento) || 0), 0),
      u.origen === 'chat' ? 'Chat o QR' : 'Web', ESTADO[u.estado] || 'En preparación',
      ...promo(tel), ...formulario(ultimo.get(tel))];
  });
}
const csv = () => [COLUMNAS, ...filas()].map((f) => f.map(celda).join(',')).join('\n') + '\n';

module.exports = { COLUMNAS, filas, csv };
