/**
 * Conecta el bot de ZÖE-PET con tu hoja "Control ZÖE-PET".
 * El bot escribe cada pedido (cuando el cliente paga su adelanto) en la pestaña "Pedidos",
 * y los cuadros diarios de cada mes se calculan solos desde ahí.
 *
 * Instalación (una sola vez, desde una computadora):
 *  1. Abre la hoja en Google Sheets → Extensiones → Apps Script. Borra todo y pega este archivo. Guarda.
 *  2. Cambia CLAVE (abajo) por una palabra secreta.
 *  3. Implementar → Nueva implementación → ⚙️ Aplicación web.
 *     Ejecutar como: Yo · Quién tiene acceso: Cualquier usuario → Implementar → Autorizar acceso.
 *  4. Copia la URL que termina en /exec y en Railway pon:
 *     SHEETS_WEBHOOK_URL=https://script.google.com/macros/s/XXXX/exec?clave=TU_CLAVE
 *
 * Lo que tú escribes a mano se respeta: el bot NUNCA borra Observaciones,
 * y el Estado solo lo hace avanzar (Confirmado → Cargado → Enviado → Recogido), nunca lo retrocede.
 */
const CLAVE = 'CAMBIA_ESTA_CLAVE';
const HOJA = 'Pedidos';
const FILA_INICIO = 5;
// Columnas A..S de la pestaña Pedidos (T = Observaciones, solo tuya)
const CAMPOS = ['fecha', 'hora', 'pedido', 'cliente', 'celular', 'canal', 'promo', 'unidades', 'total', 'adelanto',
  'saldo', 'direccion', 'zona', 'agencia', 'estado', 'clave', 'titular', 'dni', 'ubicacion'];
const COL_ESTADO = CAMPOS.indexOf('estado');
const ORDEN = ['Confirmado', 'Cargado', 'Enviado', 'Recogido', 'Devuelto', 'Cancelado'];

function doPost(e) {
  if (e.parameter.clave !== CLAVE) return salida({ error: 'clave' });
  const { fila } = JSON.parse(e.postData.contents);
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const h = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(HOJA);
    const [a, m, d] = String(fila.fecha).split('-').map(Number);
    fila.fecha = new Date(a, m - 1, d);
    const valores = CAMPOS.map((c) => fila[c] ?? '');
    let r = buscarFila(h, fila.pedido);
    if (r) {
      const actual = h.getRange(r, COL_ESTADO + 1).getValue();
      // Si tú ya pusiste un estado más avanzado (o Devuelto/Cancelado), lo respetamos
      if (ORDEN.indexOf(actual) >= ORDEN.indexOf(valores[COL_ESTADO])) valores[COL_ESTADO] = actual;
    } else {
      r = Math.max(h.getLastRow() + 1, FILA_INICIO);
      // primera fila vacía (por si hay formato hasta abajo)
      const col = h.getRange(FILA_INICIO, 3, Math.max(h.getLastRow() - FILA_INICIO + 1, 1), 1).getValues();
      const libre = col.findIndex((v) => v[0] === '');
      if (libre !== -1) r = FILA_INICIO + libre;
    }
    h.getRange(r, 1, 1, CAMPOS.length).setValues([valores]);
    h.getRange(r, 5).setNumberFormat('@');
    h.getRange(r, 18).setNumberFormat('@');
    return salida({ ok: true, fila: r });
  } finally {
    lock.releaseLock();
  }
}

function buscarFila(h, pedido) {
  const n = h.getLastRow();
  if (n < FILA_INICIO) return null;
  const col = h.getRange(FILA_INICIO, 3, n - FILA_INICIO + 1, 1).getValues();
  const i = col.findIndex((v) => String(v[0]) === String(pedido));
  return i === -1 ? null : FILA_INICIO + i;
}

function salida(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
