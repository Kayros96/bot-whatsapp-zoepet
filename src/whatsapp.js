// Envío de mensajes por la API oficial de WhatsApp (Meta Cloud API)
const crypto = require('crypto');
const config = require('./config');
const db = require('./db');

const API = 'https://graph.facebook.com/v21.0';
const enviados = []; // se usa en pruebas (DRY_RUN)
// Si el número real se conectó desde /conectar, se usan esas credenciales; si no, las del .env
const cred = () => {
  const c = db.get().waConexion;
  return c?.token && c?.phoneNumberId ? { token: c.token, phoneId: c.phoneNumberId } : { token: config.wa.token, phoneId: config.wa.phoneNumberId };
};

// Clientes con "usuario" de WhatsApp pueden llegar sin teléfono: Meta da un ID (BSUID, ej. "PE.1234…") que va en "recipient", no en "to"
const esBsuid = (id) => /[^\d+]/.test(String(id || ''));
async function llamar(body) {
  if (body.to && esBsuid(body.to)) { const { to, ...resto } = body; body = { recipient: to, ...resto }; }
  if (config.dryRun) {
    enviados.push(body);
    console.log('[DRY_RUN] →', body.to || body.recipient, JSON.stringify(body.text?.body || body.interactive?.body?.text || body.template?.name));
    return { ok: true };
  }
  const r = await fetch(`${API}/${cred().phoneId}/messages`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${cred().token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ messaging_product: 'whatsapp', ...body }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) console.error('Error WhatsApp', r.status, JSON.stringify(j));
  return j;
}

// Descarga una foto que te mandaron por WhatsApp (ej. la guía de Shalom) → Buffer
async function descargarMedia(mediaId) {
  if (config.dryRun) return Buffer.from('foto-de-prueba');
  const h = { Authorization: `Bearer ${cred().token}` };
  const info = await (await fetch(`${API}/${mediaId}`, { headers: h })).json();
  if (!info.url) throw new Error('No pude obtener la foto: ' + JSON.stringify(info));
  return Buffer.from(await (await fetch(info.url, { headers: h })).arrayBuffer());
}

function enviarImagen(to, link, caption) {
  return llamar({ to, type: 'image', image: { link, caption } });
}

function enviarVideo(to, link, caption) {
  return llamar({ to, type: 'video', video: { link, caption } });
}

// Mensaje con botón "Ver opciones" que despliega una lista para tocar (máx. 10 opciones, títulos de 24 letras)
function enviarLista(to, texto, boton, opciones) {
  return llamar({
    to, type: 'interactive',
    interactive: {
      type: 'list',
      body: { text: texto.slice(0, 1024) },
      action: { button: boton.slice(0, 20), sections: [{ title: 'ZÖE-PET', rows: opciones.map(([id, title, description]) => ({ id, title: title.slice(0, 24), ...(description ? { description: description.slice(0, 72) } : {}) })) }] },
    },
  });
}

// Hasta 3 botones para tocar debajo del mensaje (títulos de máx. 20 letras)
function enviarBotones(to, texto, botones, { foto = null, pie = '' } = {}) {
  return llamar({ to, type: 'interactive', interactive: { type: 'button', ...(foto ? { header: { type: 'image', image: { link: foto } } } : {}), body: { text: texto.slice(0, 1024) }, ...(pie ? { footer: { text: pie.slice(0, 60) } } : {}),
    action: { buttons: botones.slice(0, 3).map(([id, title]) => ({ type: 'reply', reply: { id, title: title.slice(0, 20) } })) } } });
}

// Una respuesta completa en UN solo mensaje: foto arriba, texto y hasta 3 botones debajo.
// Si no cabe en un mensaje (WhatsApp: 1024 letras con foto o botones) o Meta rechaza la foto, el texto llega igual.
const MAX_JUNTO = 1024;
async function enviarJunto(to, texto, { foto = null, botones = [], pie = '', enlace = null } = {}) {
  // enlace = [texto del botón, url]: un botón que abre un link, con su foto arriba
  if (enlace) {
    if (texto.length > MAX_JUNTO) { await enviarTexto(to, texto); texto = '👇'; }
    const r = await enviarBotonUrl(to, texto, enlace[0], enlace[1], pie, foto);
    return r?.error && foto ? enviarBotonUrl(to, texto, enlace[0], enlace[1], pie) : r;
  }
  if (!foto && !botones.length) return enviarTexto(to, texto);
  if (texto.length > MAX_JUNTO) {
    if (foto) await enviarImagen(to, foto, '');
    const r = await enviarTexto(to, texto);
    return botones.length ? enviarBotones(to, pie || 'Toca una opción 👇', botones) : r;
  }
  const r = botones.length ? await enviarBotones(to, texto, botones, { foto, pie }) : await enviarImagen(to, foto, texto);
  if (!r?.error || !foto) return r;
  return botones.length ? enviarBotones(to, texto, botones, { pie }) : enviarTexto(to, texto);
}

// Un botón que abre un link (ej. la tienda) al tocarlo
function enviarBotonUrl(to, texto, boton, url, pie = '', foto = null) {
  return llamar({ to, type: 'interactive', interactive: { type: 'cta_url', ...(foto ? { header: { type: 'image', image: { link: foto } } } : {}), body: { text: texto.slice(0, 1024) }, ...(pie ? { footer: { text: pie.slice(0, 60) } } : {}),
    action: { name: 'cta_url', parameters: { display_text: boton.slice(0, 20), url } } } });
}

function enviarDocumento(to, link, filename, caption = '') {
  return llamar({ to, type: 'document', document: { link, filename, caption } });
}

function enviarTexto(to, texto) {
  return llamar({ to, type: 'text', text: { body: texto, preview_url: true } });
}

// WhatsApp solo deja escribir texto libre si el cliente te escribió en las últimas 24 h.
// Fuera de eso hay que usar una plantilla aprobada por Meta.
async function avisar(to, texto) {
  if (db.dentroDe24h(to) || !config.wa.template || to === config.ownerPhone) return enviarTexto(to, texto);
  return llamar({
    to,
    type: 'template',
    template: {
      name: config.wa.template,
      language: { code: config.wa.templateLang },
      components: [{ type: 'body', parameters: [{ type: 'text', text: texto.replace(/\n+/g, ' ').slice(0, 1000) }] }],
    },
  });
}

function avisarDueno(texto) {
  if (!config.ownerPhone) return console.log('[DUEÑO]', texto);
  return enviarTexto(config.ownerPhone, '🤖 ' + texto);
}

function firmaValida(req) {
  if (!config.wa.appSecret) return true;
  const firma = req.get('x-hub-signature-256') || '';
  const esperado = 'sha256=' + crypto.createHmac('sha256', config.wa.appSecret).update(req.rawBody || '').digest('hex');
  return firma.length === esperado.length && crypto.timingSafeEqual(Buffer.from(firma), Buffer.from(esperado));
}

const puedeTextoLibre = (to) => db.dentroDe24h(to);

module.exports = { enviarJunto, enviarDocumento, enviarLista, enviarBotones, enviarBotonUrl, puedeTextoLibre, descargarMedia, enviarImagen, enviarVideo, enviarTexto, avisar, avisarDueno, firmaValida, enviados };
