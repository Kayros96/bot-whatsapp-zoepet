// Respuestas de información del producto (ficha técnica, modo de uso, precios...)
// El contenido se edita en contenido/producto.json
const fs = require('fs');
const path = require('path');
const config = require('./config');

const ARCHIVO = path.join(__dirname, '..', 'contenido', 'producto.json');
let cache = null, mtime = 0;
function contenido() {
  try {
    const m = fs.statSync(ARCHIVO).mtimeMs;
    if (!cache || m !== mtime) { cache = JSON.parse(fs.readFileSync(ARCHIVO, 'utf8')); mtime = m; }
  } catch (e) { console.error('No pude leer contenido/producto.json', e.message); cache = cache || { temas: [] }; }
  return cache;
}

const norm = (s) => ` ${String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9ñ ]/g, ' ').replace(/\s+/g, ' ')} `;
const contiene = (texto, palabras) => palabras.some((p) => texto.includes(norm(p)));

// Devuelve la lista de temas que pidió el cliente (puede pedir varios a la vez)
function detectar(texto) {
  const t = norm(texto);
  const c = contenido();
  let temas = (c.temas || []).filter((x) => contiene(t, x.palabras || []));
  if (c.sintomas && contiene(t, c.sintomas.palabras || [])) temas.unshift({ id: 'sintomas', ...c.sintomas });
  // "info" general solo si no pidió algo más concreto
  // Si pregunta por malassezia, esa respuesta ya explica los síntomas
  if (temas.some((x) => x.id === 'malassezia')) temas = temas.filter((x) => x.id !== 'sintomas');
  // Una duda puntual ("¿le echo en todo el cuerpo?") tiene su propia respuesta: no la mezclamos con las generales
  const puntual = temas.filter((x) => x.puntual);
  if (puntual.length) return [...puntual, ...temas.filter((x) => x.id === 'precios')];
  return temas.length > 1 ? temas.filter((x) => x.id !== 'info') : temas;
}

function urlImagen(img) {
  if (/^https?:\/\//.test(img)) return img;
  return config.publicUrl ? `${config.publicUrl}/contenido/${encodeURIComponent(img)}` : null;
}

// La primera vez que le escribimos a un cliente, Zöe se presenta (después devuelve '')
function presentacion(tel) {
  const db = require('./db');
  const d = db.get();
  d.presentados = d.presentados || {};
  if (d.presentados[tel] || db.pedidosPorTelefono(tel).length) return '';
  d.presentados[tel] = new Date().toISOString();
  db.guardar();
  return `🐶 ¡Hola! Te damos la bienvenida a *${config.tienda}* 💜 Soy *${config.asesora}*, tu asesora 🐾\n\n`;
}

async function responder(wa, tel, temas) {
  const c = contenido();
  const intro = presentacion(tel);
  for (const [i, t] of temas.slice(0, 3).entries()) {
    await wa.enviarTexto(tel, (i === 0 ? intro : '') + String(t.texto || '').replace(/\{tienda_url\}/g, c.tienda_url || '')
      .replace(/\{yape\}/g, config.yape.numero).replace(/\{titular\}/g, config.yape.titular ? ` a nombre de *${config.yape.titular}*` : ''));
    for (const img of t.imagenes || []) {
      const u = urlImagen(img);
      if (u) await wa.enviarImagen(tel, u, '');
    }
  }
}

// Ficha técnica + modo de uso que se mandan solos al confirmar el adelanto
async function enviarAlConfirmar(wa, tel) {
  const c = contenido();
  const temas = (c.enviar_al_confirmar || []).map((id) => (c.temas || []).find((t) => t.id === id)).filter(Boolean);
  if (temas.length) await responder(wa, tel, temas);
}

module.exports = { presentacion, urlImagen, detectar, responder, enviarAlConfirmar, ARCHIVO };
