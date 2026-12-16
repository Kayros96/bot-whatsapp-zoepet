/**
 * Hoja de pedidos del bot de ZÖE-PET.
 * Cada vez que un cliente paga su adelanto (o cambia de estado), el bot escribe aquí.
 * Pestañas: "Contraentrega" (para subir a Aliclik), "Shalom" y "Por definir".
 *
 * Instalación (una sola vez, desde una computadora):
 *  1. En la hoja: Extensiones → Apps Script. Borra todo y pega este archivo. Guarda.
 *  2. Cambia CLAVE abajo por la misma que pongas en el bot (SHEETS_WEBHOOK_URL ...?clave=XXX).
 *  3. Implementar → Nueva implementación → Tipo: Aplicación web.
 *     Ejecutar como: Yo. Quién tiene acceso: Cualquier usuario. → Implementar → Autorizar.
 *  4. Copia la URL que termina en /exec y ponla en el bot como:
 *     SHEETS_WEBHOOK_URL=https://script.google.com/macros/s/XXXX/exec?clave=XXX
 */
const CLAVE = 'CAMBIA_ESTA_CLAVE';
const COLUMNAS = ['pedido', 'adelanto_hora', 'estado', 'nombre', 'celular', 'productos', 'total', 'cobrar',
  'direccion', 'distrito', 'provincia', 'referencia', 'agencia_shalom', 'clave', 'titular_yape', 'actualizado'];
const TITULOS = ['Pedido', 'Adelanto (hora)', 'Estado', 'Nombre', 'Celular', 'Productos', 'Total S/', 'Cobrar / saldo S/',
  'Dirección', 'Distrito', 'Provincia', 'Referencia', 'Agencia Shalom', 'Clave recojo', 'Titular Yape', 'Actualizado'];
const PESTANAS = ['Contraentrega', 'Shalom', 'Por definir'];

function doPost(e) {
  if (e.parameter.clave !== CLAVE) return salida({ error: 'clave' });
  const { hoja, fila } = JSON.parse(e.postData.contents);
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const libro = SpreadsheetApp.getActiveSpreadsheet();
    fila.actualizado = new Date();
    // Si el pedido estaba en otra pestaña (cambió de envío), lo quitamos de ahí
    PESTANAS.forEach((n) => {
      if (n === hoja) return;
      const h = libro.getSheetByName(n);
      const r = h && buscarFila(h, fila.pedido);
      if (r) h.deleteRow(r);
    });
    const h = pestana(libro, hoja);
    const valores = [COLUMNAS.map((c) => fila[c] ?? '')];
    const r = buscarFila(h, fila.pedido);
    if (r) h.getRange(r, 1, 1, COLUMNAS.length).setValues(valores);
    else h.appendRow(valores[0]);
    return salida({ ok: true });
  } finally {
    lock.releaseLock();
  }
}

function pestana(libro, nombre) {
  let h = libro.getSheetByName(nombre);
  if (!h) {
    h = libro.insertSheet(nombre);
    h.appendRow(TITULOS);
    h.getRange(1, 1, 1, TITULOS.length).setFontWeight('bold').setBackground('#6b21a8').setFontColor('#ffffff');
    h.setFrozenRows(1);
  }
  return h;
}

function buscarFila(h, pedido) {
  const n = h.getLastRow();
  if (n < 2) return null;
  const col = h.getRange(2, 1, n - 1, 1).getValues();
  const i = col.findIndex((v) => String(v[0]) === String(pedido));
  return i === -1 ? null : i + 2;
}

function salida(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
