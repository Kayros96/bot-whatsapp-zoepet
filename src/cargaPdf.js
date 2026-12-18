// PDF "Pedidos a cargar": pedidos con adelanto pagado que todavía no salen (se cargan hoy, llegan mañana).
// Separados en LIMA y PROVINCIA, con conteo de promos X1 / X2 / X3.
const PDFDocument = require('pdfkit');

// filas: [{ numero, nombre, telefono, zona, canal, promo, unidades, total, cobrar, agencia, esLima }]
function generar(filas, { tienda = 'ZÖE-PET', fecha = '', despacho = '' } = {}) {
  return new Promise((resolve) => {
    const doc = new PDFDocument({ size: 'A4', margin: 36 });
    const partes = [];
    doc.on('data', (b) => partes.push(b));
    doc.on('end', () => resolve(Buffer.concat(partes)));

    const ancho = doc.page.width - 72;
    const conteo = (arr) => {
      const c = { X1: 0, X2: 0, X3: 0, otros: 0, unidades: 0 };
      for (const f of arr) { c[['X1', 'X2', 'X3'].includes(f.promo) ? f.promo : 'otros']++; c.unidades += Number(f.unidades) || 0; }
      return c;
    };

    doc.font('Helvetica-Bold').fontSize(18).fillColor('#222').text(`${tienda} · Pedidos a cargar`, { align: 'left' });
    doc.font('Helvetica').fontSize(10).fillColor('#555').text(`Generado: ${fecha} (hora de Lima) · Pedidos con adelanto pagado que aún no se cargan`);
    doc.font('Helvetica-Bold').fontSize(10).fillColor('#333').text(`Despacho${despacho ? ' del ' + despacho : ''}:  LIMA → motorizado 8:00 AM   ·   PROVINCIA → motorizado 2:00 PM   ·   Corte: 11:00 PM del día anterior`);
    doc.moveDown(0.6);

    const tot = conteo(filas);
    caja(doc, `TOTAL: ${filas.length} pedidos · ${tot.unidades} unidades   |   X1: ${tot.X1}   X2: ${tot.X2}   X3: ${tot.X3}${tot.otros ? `   Otros: ${tot.otros}` : ''}`, '#FFD54F');

    for (const [titulo, arr] of [['LIMA', filas.filter((f) => f.esLima)], ['PROVINCIA', filas.filter((f) => !f.esLima)]]) {
      doc.moveDown(0.8);
      const c = conteo(arr);
      doc.font('Helvetica-Bold').fontSize(14).fillColor('#222').text(`${titulo} — ${arr.length} pedidos · ${c.unidades} unidades`);
      doc.font('Helvetica').fontSize(10).fillColor('#333').text(`X1: ${c.X1}    X2: ${c.X2}    X3: ${c.X3}${c.otros ? `    Otros: ${c.otros}` : ''}`);
      doc.moveDown(0.3);
      if (!arr.length) { doc.fillColor('#888').text('Sin pedidos.'); continue; }
      tabla(doc, ancho, arr);
    }
    doc.end();
  });
}

function caja(doc, texto, color) {
  const y = doc.y, w = doc.page.width - 72;
  doc.rect(36, y, w, 24).fill(color);
  doc.font('Helvetica-Bold').fontSize(11).fillColor('#222').text(texto, 44, y + 7, { width: w - 16 });
  doc.y = y + 30; doc.x = 36;
}

const COLS = [
  ['Pedido', 0.08], ['Cliente', 0.2], ['Celular', 0.12], ['Distrito / Provincia', 0.22], ['Envío', 0.15], ['Promo', 0.07], ['Cobrar', 0.16],
];

function tabla(doc, ancho, arr) {
  const fila = (vals, bold, fondo) => {
    const alto = Math.max(18, ...vals.map((v, i) => doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(9).heightOfString(String(v), { width: COLS[i][1] * ancho - 6 }) + 8));
    if (doc.y + alto > doc.page.height - 40) doc.addPage();
    const y = doc.y;
    if (fondo) doc.rect(36, y, ancho, alto).fill(fondo);
    let x = 36;
    vals.forEach((v, i) => {
      const w = COLS[i][1] * ancho;
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(9).fillColor('#222').text(String(v), x + 3, y + 4, { width: w - 6 });
      x += w;
    });
    doc.moveTo(36, y + alto).lineTo(36 + ancho, y + alto).strokeColor('#ddd').stroke();
    doc.y = y + alto; doc.x = 36;
  };
  fila(COLS.map((c) => c[0]), true, '#eeeeee');
  arr.forEach((f, i) => fila([
    '#' + f.numero, f.nombre || '', f.telefono || '', f.zona || '',
    f.canal + (f.agencia ? `\n${f.agencia}` : ''), f.promo || '-', f.cobrar,
  ], false, i % 2 ? '#fafafa' : null));
}

module.exports = { generar };
