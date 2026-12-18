// Lee el texto de la notificación de Yape que reenvía tu celular Android.
// Ejemplo: "Yape! JUAN PEREZ te envió un pago por S/ 50. El cód. de seguridad es: 123"
function leerNotificacionYape(texto) {
  const t = String(texto || '').replace(/\s+/g, ' ');
  const m = t.replace(/^\s*Confirmaci[oó]n\s+de\s+pago[:.!\s-]*/i, '').match(/(?:Yape!?\s*)?([A-Za-zÁÉÍÓÚÑÜáéíóúñü.'* ]+?)\s+te\s+(?:ha\s+)?envi(?:ó|o|ado)\s+un\s+pago\s+(?:de|por)\s+S\/\.?\s*([\d.,]+)/i);
  if (!m) return leerOtroPago(t);
  let monto = m[2].replace(/[.,]$/, '');
  // "1,250.50" → 1250.50 ; "50,5" → 50.5
  if (/,\d{1,2}$/.test(monto) && !monto.includes('.')) monto = monto.replace(',', '.');
  monto = Number(monto.replace(/,/g, ''));
  if (!monto) return null;
  const cod = t.match(/c[oó]d(?:igo|\.)?\s*de\s*seguridad\s*(?:es)?:?\s*(\d{3,})/i);
  return { nombre: m[1].trim().replace(/^Yape!?\s*/i, '').replace(/^Confirmaci[oó]n\s+de\s+pago\s*/i, ''), monto, codigo: cod ? cod[1] : null };
}

// Otros avisos de dinero recibido (Plin, BBVA, Interbank, Yape Empresa con otro texto).
// Ej: "Recibiste S/ 92.00 de Juan Perez" o "Te transfirieron S/ 92 ... de MARIA"
function leerOtroPago(t) {
  if (!/(recibiste|te\s+(transfiri|plinear|yapear|deposit)|abono|ingres[oó]|has\s+recibido)/i.test(t)) return null;
  if (/(enviaste|yapeaste|pagaste|transferiste)/i.test(t)) return null; // pagos que TÚ haces
  const mm = t.match(/S\/\.?\s*([\d.,]+)/);
  if (!mm) return null;
  let monto = mm[1].replace(/[.,]$/, '');
  if (/,\d{1,2}$/.test(monto) && !monto.includes('.')) monto = monto.replace(',', '.');
  monto = Number(monto.replace(/,/g, ''));
  if (!monto) return null;
  const n = t.match(/\bde\s+([A-Za-zÁÉÍÓÚÑÜáéíóúñü.' ]{3,40}?)(?=[.,:;]|\s+(?:por|a\s+tu|en\s+tu|el|con)\b|$)/i);
  const cod = t.match(/c[oó]d(?:igo|\.)?\s*de\s*seguridad\s*(?:es)?:?\s*(\d{3,})/i);
  return { nombre: n ? n[1].trim() : '', monto, codigo: cod ? cod[1] : null };
}

module.exports = { leerNotificacionYape };
