/**
 * Conecta el bot de ZÖE-PET con tu hoja "Control ZÖE-PET".
 * El bot escribe cada pedido (cuando el cliente paga su adelanto) en la pestaña "Pedidos",
 * y los cuadros diarios de cada mes se calculan solos desde ahí.
 *
 * Instalación (una sola vez, desde una computadora):
 *  1. Abre la hoja en Google Sheets → Extensiones → Apps Script. Borra todo y pega este archivo. Guarda.
 *  2. (No hace falta escribir claves: la primera vez que el bot escribe, la hoja guarda la clave
 *     que viene en su URL y desde ahí solo acepta esa misma clave.)
 *  3. Implementar → Nueva implementación → ⚙️ Aplicación web.
 *     Ejecutar como: Yo · Quién tiene acceso: Cualquier usuario → Implementar → Autorizar acceso.
 *  4. Copia la URL que termina en /exec y en Railway pon:
 *     SHEETS_WEBHOOK_URL=https://script.google.com/macros/s/XXXX/exec?clave=TU_CLAVE
 *
 * Lo que tú escribes a mano se respeta: el bot NUNCA borra Observaciones,
 * y el Estado solo lo hace avanzar (Confirmado → Cargado → Enviado → Recogido), nunca lo retrocede.
 */
// La clave se guarda sola la primera vez que el bot escribe (Propiedades del script).
function claveGuardada(nueva) {
  const props = PropertiesService.getScriptProperties();
  let c = props.getProperty('CLAVE');
  if (!c && nueva && String(nueva).length >= 12) { props.setProperty('CLAVE', String(nueva)); c = String(nueva); }
  return c;
}
const HOJA = 'Pedidos';
const FILA_INICIO = 5;
// Columnas A..U de la pestaña Pedidos (V = Observaciones, solo tuya)
const CAMPOS = ['fecha', 'hora', 'pedido', 'cliente', 'celular', 'canal', 'promo', 'unidades', 'total', 'adelanto',
  'saldo', 'direccion', 'zona', 'agencia', 'estado', 'clave', 'titular', 'dni', 'ubicacion', 'flete', 'descuento'];
const COL_ESTADO = CAMPOS.indexOf('estado');
const ORDEN = ['Confirmado', 'Cargado', 'Enviado', 'En agencia', 'Saldo pagado', 'Recogido', 'Devuelto', 'Cancelado'];

function doPost(e) {
  const clave = claveGuardada(e.parameter.clave);
  if (!clave || e.parameter.clave !== clave) return salida({ error: 'clave' });
  const { fila } = JSON.parse(e.postData.contents);
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const h = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(HOJA);
    const [a, m, d] = String(fila.fecha).split('-').map(Number);
    fila.fecha = new Date(a, m - 1, d, 12); // mediodía: evita que la zona horaria cambie el día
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
    const iF = CAMPOS.indexOf('flete');
    if (!valores[iF] && r <= h.getLastRow()) valores[iF] = h.getRange(r, iF + 1).getValue();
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

/**
 * Cuando tu personal cambia el CANAL (Shalom / Mañana – Lima / Tarde – Provincia) o el ESTADO
 * de un pedido en la pestaña "Pedidos", se le avisa al bot para que escriba al cliente.
 *
 * Instalación (una vez): en Apps Script → Activadores (reloj ⏰) → Añadir activador →
 *   función: alEditar · evento: De una hoja de cálculo → Al editar → Guardar → Autorizar.
 * Usa la misma clave que el bot le dio a la hoja (no hay que escribir nada).
 */
const BOT_URL = 'https://bot-production-cd4d42fe.up.railway.app';

function alEditar(e) {
  const h = e.range.getSheet();
  if (h.getName() !== HOJA || e.range.getRow() < FILA_INICIO) return;
  const col = e.range.getColumn();
  const COL_CANAL = CAMPOS.indexOf('canal') + 1;
  const COL_FLETE = CAMPOS.indexOf('flete') + 1;
  if (col !== COL_CANAL && col !== COL_ESTADO + 1 && col !== COL_FLETE) return;
  for (let r = e.range.getRow(); r <= e.range.getLastRow(); r++) {
    const pedido = h.getRange(r, 3).getValue();
    if (!pedido) continue;
    UrlFetchApp.fetch(BOT_URL + '/api/hoja', {
      method: 'post', contentType: 'application/json', muteHttpExceptions: true,
      headers: { 'x-clave': claveGuardada() || '' },
      payload: JSON.stringify({
        pedido: String(pedido),
        canal: h.getRange(r, COL_CANAL).getValue(),
        estado: h.getRange(r, COL_ESTADO + 1).getValue(),
        flete: h.getRange(r, COL_FLETE).getValue(),
      }),
    });
  }
}
