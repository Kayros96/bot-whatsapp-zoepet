// Lista de clientes que compraron por el bot (chat, QR o web), una fila por WhatsApp, para el Excel de Drive.
const config = require('./config');
const db = require('./db');
const vale = require('./vale');

const COLUMNAS = ['WhatsApp', 'Nombre', 'Primera compra', 'Última compra', 'Compras', 'Última promoción', 'Total comprado', 'Llegó por', 'Estado del último pedido',
  'Código del vale', 'Vale vence', 'Estado del vale', '¿Acepta promociones?'];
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
function filas() {
  const porTel = new Map();
  for (const p of db.todos()) if (p.telefono && p.estado !== 'cancelado' && sena(p)) porTel.set(p.telefono, [...(porTel.get(p.telefono) || []), p]); // del más nuevo al más antiguo
  return [...porTel].map(([tel, l]) => {
    const u = l[0], v = vale.de(tel), permiso = db.get().permisos?.[tel], buenos = l.filter((p) => p.estado !== 'devuelto');
    return [tel, u.nombre, dia(sena(l.at(-1)).confirmado), dia(sena(u).confirmado), l.length, u.unidades ? `x${u.unidades}` : '', buenos.reduce((t, p) => t + p.total - (Number(p.descuento) || 0), 0),
      u.origen === 'chat' ? 'Chat o QR' : 'Web', ESTADO[u.estado] || 'En preparación',
      v || vale.usado(tel) ? config.vale.codigo : '', v ? v.hasta || config.vale.hasta : '', estadoVale(tel), permiso ? (permiso.acepta ? 'Sí' : 'No') : db.get().sinPromociones?.[tel] ? 'No' : 'Sin responder'];
  });
}
const csv = () => [COLUMNAS, ...filas()].map((f) => f.map(celda).join(',')).join('\n') + '\n';

module.exports = { COLUMNAS, filas, csv };
