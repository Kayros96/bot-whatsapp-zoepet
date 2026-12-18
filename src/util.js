// Normaliza teléfonos peruanos al formato que usa WhatsApp: 51 + 9 dígitos
function normalizarTelefono(t) {
  let d = String(t || '').replace(/\D/g, '');
  if (d.length === 9 && d.startsWith('9')) d = '51' + d;
  if (d.startsWith('0051')) d = d.slice(2);
  if (d.length === 11 && d.startsWith('51')) return d;
  return d;
}

function soles(n) {
  return 'S/ ' + Number(n).toFixed(2);
}

function normalizarNombre(s) {
  return String(s || '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/[^a-z\s*]/g, ' ').replace(/\*/g, '* ').split(/\s+/).filter((w) => w.replace('*', '').length > 1);
}

// Qué tanto se parecen dos nombres (0 a 1). Yape suele mostrar "Juan P." o "JUAN PEREZ G."
function parecidoNombres(a, b) {
  const A = normalizarNombre(a), B = normalizarNombre(b);
  if (!A.length || !B.length) return 0;
  let hits = 0;
  // "Car*" = apellido cortado por Yape: vale si otro nombre empieza igual
  const igual = (w, x) => x === w || (w.endsWith('*') && x.startsWith(w.slice(0, -1))) || (x.endsWith('*') && w.startsWith(x.slice(0, -1)));
  for (const w of A) if (B.some((x) => igual(w, x) || (w.length <= 2 && x.startsWith(w[0])) || (x.length <= 2 && w.startsWith(x[0])))) hits++;
  return hits / Math.min(A.length, B.length);
}

module.exports = { normalizarTelefono, soles, parecidoNombres };
