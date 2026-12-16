// Lee el mensaje que manda la página web al WhatsApp, por ejemplo:
//   Hola ZÖE-PET, quiero hacer este pedido:
//   1 x Pack 2 unidades: S/ 120
//   Total: S/ 120 (envío gratis, pago contra entrega)
//   Nombre: Juan Carlos
//   Celular: 926814546
//   Dirección: Guardia civil 881
//   Distrito: San Isidro
//   Provincia: Lima
//   Departamento: Lima
//   Referencia: Óvalo Quiñones
const { normalizarTelefono } = require('./util');

function campo(t, nombres) {
  for (const n of nombres) {
    const m = t.match(new RegExp(`^\\s*${n}\\s*:\\s*(.+?)\\s*$`, 'im'));
    if (m) return m[1].trim();
  }
  return '';
}

function leerPedidoWhatsapp(texto) {
  const t = String(texto || '');
  if (!/quiero hacer (este|el|un) pedido/i.test(t) || !/total\s*:/i.test(t)) return null;
  const totalTxt = campo(t, ['Total']).match(/S\/\.?\s*([\d.,]+)/);
  const total = totalTxt ? Number(totalTxt[1].replace(/,/g, '')) : 0;
  if (!total) return null;
  const productos = [];
  let unidades = 0;
  for (const m of t.matchAll(/^\s*(\d+)\s*x\s*(.+?)(?::\s*S\/\.?\s*[\d.,]+)?\s*$/gim)) {
    productos.push(`${m[1]} x ${m[2].trim()}`);
    const u = Number((m[2].match(/(\d+)\s*unidad/i) || [])[1] || 1);
    unidades += Number(m[1]) * u;
  }
  return {
    total, productos, unidades: unidades || 1,
    nombre: campo(t, ['Nombre', 'Nombres']),
    celularDeclarado: normalizarTelefono(campo(t, ['Celular', 'Tel[eé]fono', 'WhatsApp'])),
    direccion: campo(t, ['Direcci[oó]n']),
    distrito: campo(t, ['Distrito']),
    provincia: campo(t, ['Provincia']),
    departamento: campo(t, ['Departamento']),
    referencia: campo(t, ['Referencia']),
  };
}

module.exports = { leerPedidoWhatsapp };
