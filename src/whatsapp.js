// Envío de mensajes por la API oficial de WhatsApp (Meta Cloud API)
const crypto = require('crypto');
const config = require('./config');
const db = require('./db');

const API = 'https://graph.facebook.com/v21.0';
const enviados = []; // se usa en pruebas (DRY_RUN)

async function llamar(body) {
  if (config.dryRun) {
    enviados.push(body);
    console.log('[DRY_RUN] →', body.to, JSON.stringify(body.text?.body || body.template?.name));
    return { ok: true };
  }
  const r = await fetch(`${API}/${config.wa.phoneNumberId}/messages`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${config.wa.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ messaging_product: 'whatsapp', ...body }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) console.error('Error WhatsApp', r.status, JSON.stringify(j));
  return j;
}

function enviarImagen(to, link, caption) {
  return llamar({ to, type: 'image', image: { link, caption } });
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

module.exports = { enviarImagen, enviarTexto, avisar, avisarDueno, firmaValida, enviados };
