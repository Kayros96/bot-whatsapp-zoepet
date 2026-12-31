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
    // Acepta emojis o viñetas antes de la etiqueta: "📍 Distrito: Lurigancho"
    const m = t.match(new RegExp(`^[^\\p{L}\\n]*${n}\\s*:\\s*(.+?)\\s*$`, 'imu'));
    if (m) return m[1].trim();
  }
  return '';
}

function leerPedidoWhatsapp(texto) {
  const t = String(texto || '');
  if (!/(quiero hacer (este|el|un) pedido|confirmar (mi|el) pedido|realizar (una|mi) compra|acabo de (realizar|hacer) una compra)/i.test(t) || !/total\s*:/i.test(t)) return null;
  const totalTxt = campo(t, ['Total']).match(/S\/\.?\s*([\d.,]+)/);
  const total = totalTxt ? Number(totalTxt[1].replace(/,/g, '')) : 0;
  if (!total) return null;
  const productos = [];
  let unidades = 0;
  for (const m of t.matchAll(/^[^\p{L}\d\n]*(\d+)\s*x\s*(.+?)(?::\s*S\/\.?\s*[\d.,]+)?\s*$/gimu)) {
    productos.push(`${m[1]} x ${m[2].trim()}`);
    const u = Number((m[2].match(/(\d+)\s*unidad/i) || [])[1] || 1);
    unidades += Number(m[1]) * u;
  }
  // Formato "Producto: ... / Cantidad: ..."
  if (!productos.length) {
    const prod = campo(t, ['Producto', 'Productos']);
    const cant = campo(t, ['Cantidad']);
    if (prod) {
      const n = Number((cant.match(/^\s*(\d+)/) || [])[1] || 1);
      productos.push(`${n} x ${prod.replace(/\s+/g, ' ')}`);
      unidades = n * Number((prod.match(/(\d+)\s*unidad/i) || [])[1] || 1);
    }
  }
  return {
    total, productos, unidades: unidades || 1,
    nombre: campo(t, ['Nombre completo', 'Nombres y apellidos', 'Nombre', 'Nombres']),
    dni: (campo(t, ['DNI\\s*/\\s*C\\.?\\s*E\\.?', 'DNI', 'Documento', 'C\\.?\\s*E\\.?']).match(/\d{8,9}/) || [''])[0],
    celularDeclarado: normalizarTelefono(campo(t, ['Celular', 'Tel[eé]fono', 'WhatsApp'])),
    direccion: campo(t, ['Direcci[oó]n']),
    distrito: campo(t, ['Distrito']),
    provincia: campo(t, ['Provincia']).replace(/\s*\(provincia\)\s*$/i, ''),
    departamento: campo(t, ['Departamento']),
    referencia: campo(t, ['Referencia']),
  };
}

// ---------- Datos obligatorios para programar el envío ----------
const MAPS = /(https?:\/\/(?:maps\.app\.goo\.gl|goo\.gl\/maps|(?:www\.)?google\.[a-z.]+\/maps|maps\.google\.[a-z.]+|share\.google|g\.co\/kgs)\S*)/i;

const ETIQUETAS = {
  nombre: '👤 *Nombres y apellidos completos* (2 nombres y 2 apellidos, como en tu DNI)',
  dni: '🪪 *DNI*',
  celular: '📱 *Celular* con el que recibirás el pedido',
  direccion: '🏠 *Dirección* exacta',
  distrito: '📍 *Distrito*',
  provincia: '📍 *Provincia*',
};

function faltantes(p) {
  const f = [];
  // 2 nombres + 2 apellidos (4 palabras). Si el cliente ya lo corrigió dos veces y tiene 3 (ej. un solo nombre), lo aceptamos.
  const palabras = String(p.nombre || '').trim().split(/\s+/).filter((w) => w.length > 1).length;
  if (palabras < 4 && !(palabras >= 3 && p.intentosNombre >= 2)) f.push('nombre');
  if (!/^\d{8,9}$/.test(p.dni || '')) f.push('dni');
  if (!p.celularDeclarado && !p.telefono) f.push('celular');
  if (!p.direccion) f.push('direccion');
  if (!p.distrito) f.push('distrito');
  if (!p.provincia) f.push('provincia');
  return f;
}

function pedirDatos(p, faltan) {
  return [
    `🐶 ¡Gracias por tu pedido *#${p.numero}*! Para programarlo me faltan estos datos 📝`,
    '',
    ...faltan.map((k) => ETIQUETAS[k]),
    '',
    '✍️ Puedes copiar y completar:',
    faltan.map((k) => ({ nombre: 'Nombre: ', dni: 'DNI: ', celular: 'Celular: ', direccion: 'Dirección: ', distrito: 'Distrito: ', provincia: 'Provincia: ' }[k])).join('\n'),
  ].join('\n');
}

// Completa el pedido con lo que respondió el cliente (con etiquetas o sueltos)
function completarDatos(p, texto, faltan) {
  const t = String(texto || '');
  const cambios = {};
  const n = campo(t, ['Nombre completo', 'Nombres y apellidos', 'Nombres?', 'Nombre']);
  if (n) cambios.nombre = n;
  const dni = campo(t, ['DNI', 'Documento']).match(/\d{8,9}/)?.[0] || (faltan.includes('dni') && t.match(/(?:^|\D)(\d{8})(?:\D|$)/)?.[1]);
  if (dni) cambios.dni = dni;
  const cel = campo(t, ['Celular', 'Tel[eé]fono']);
  if (cel) cambios.celularDeclarado = normalizarTelefono(cel);
  for (const [k, ns] of [['direccion', ['Direcci[oó]n']], ['distrito', ['Distrito']], ['provincia', ['Provincia']], ['departamento', ['Departamento']], ['referencia', ['Referencia']]]) {
    const v = campo(t, ns);
    if (v) cambios[k] = v;
  }
  // Si solo faltaba el nombre y escribió algo como "Juan Carlos Pérez López"
  if (!cambios.nombre && faltan[0] === 'nombre' && !/\d/.test(t) && t.trim().split(/\s+/).length >= 2 && t.trim().split(/\n/).length === 1) {
    cambios.nombre = t.trim();
  }
  if (cambios.nombre) p.intentosNombre = (p.intentosNombre || 0) + 1;
  Object.assign(p, cambios);
  return Object.keys(cambios).length > 0;
}

module.exports = { leerPedidoWhatsapp, faltantes, pedirDatos, completarDatos, MAPS };
