// Conectar el número de WhatsApp Business (app del celular) al bot SIN perder la app ni los chats
// ("coexistencia" de Meta, con código QR). Se entra con /conectar?clave=PANEL_CLAVE.
// Necesita: WA_APP_ID, WA_CONFIG_ID (configuración "Embedded Signup" de Facebook Login para empresas)
// y WA_APP_SECRET (para canjear el código por el token).
const crypto = require('crypto');
const config = require('./config');
const db = require('./db');
const wa = require('./whatsapp');

const API = 'https://graph.facebook.com/v21.0';

function claveOk(req) {
  const dada = req.get('x-clave') || req.query.clave || (req.get('cookie') || '').match(/panel=([^;]+)/)?.[1] || '';
  const a = Buffer.from(decodeURIComponent(dada)), b = Buffer.from(config.panelClave);
  return config.panelClave && a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function graph(path, { method = 'GET', token, body } = {}) {
  const r = await fetch(`${API}/${path}`, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${path.split('?')[0]}: ${j.error?.message || r.status}`); // nunca mostrar la URL con claves
  return j;
}

const estilo = `<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>body{font-family:system-ui,sans-serif;max-width:520px;margin:40px auto;padding:0 16px;color:#222}
a.b{display:block;text-align:center;background:#1877f2;color:#fff;border-radius:8px;padding:14px 20px;font-size:17px;text-decoration:none}
.caja{background:#f4f6f8;border-radius:10px;padding:14px;margin:16px 0}</style>`;

// Dirección exacta a la que Meta devuelve al usuario (debe estar en "URI de redireccionamiento de OAuth válidos")
const volverA = () => `${config.publicUrl}/conectar`;

function urlDialogo(state) {
  const q = new URLSearchParams({
    client_id: config.wa.appId,
    config_id: config.wa.configId,
    response_type: 'code',
    override_default_response_type: 'true',
    redirect_uri: volverA(),
    state,
    // v2/v3 quedaron obsoletas (15-oct-2026). En v5 la incorporación de la app WhatsApp Business (coexistencia, QR) viene activada por defecto.
    extras: JSON.stringify({ version: 'v5', setup: {}, featureType: 'whatsapp_business_app_onboarding', features: [{ name: 'whatsapp_business_app_onboarding' }] }),
  });
  return `https://www.facebook.com/v21.0/dialog/oauth?${q}`;
}

const PAGINA = (url) => `<!doctype html><html lang="es"><head>${estilo}<title>Conectar WhatsApp – ${config.tienda}</title></head>
<body><h2>🐾 Conectar tu WhatsApp Business al bot</h2>
<div class="caja">1. Toca el botón azul: se abre una <b>ventanita</b> de Facebook.<br>2. Elige <b>"Conectar tu cuenta de WhatsApp Business"</b> (la app del celular).<br>
3. Escribe tu número <b>${config.yape.numero || ''}</b> y escanea el <b>código QR</b> con la app WhatsApp Business del celular.<br>4. Acepta compartir el historial. Al final esta página te dice si quedó conectado.</div>
<a class="b" href="#" id="btn">Conectar WhatsApp</a>
<div class="caja" id="estado" style="display:none"></div>
<p style="font-size:13px;color:#777">Si la ventanita no se abre, usa <a href="${url}">este enlace</a>.</p>
<script>
const est = document.getElementById('estado');
const ver = (t) => { est.style.display = 'block'; est.innerHTML = t; };
let sesion = {};
window.addEventListener('message', (e) => {
  if (!/facebook\\.com$/.test(new URL(e.origin).hostname)) return;
  try { const d = JSON.parse(e.data); if (d.type === 'WA_EMBEDDED_SIGNUP') { sesion = { evento: d.event, ...(d.data || {}) };
    fetch('/conectar/evento', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(sesion) }); } } catch (_) {}
});
window.fbAsyncInit = () => FB.init({ appId: '${config.wa.appId}', autoLogAppEvents: true, xfbml: true, version: 'v21.0' });
document.getElementById('btn').onclick = (ev) => { ev.preventDefault();
  FB.login((r) => {
    const code = r.authResponse && r.authResponse.code;
    if (!code && !sesion.waba_id) return ver('Se cerró la ventana sin terminar. Puedes intentarlo otra vez.');
    ver('⏳ Conectando…');
    setTimeout(() => fetch('/conectar/fin', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code, ...sesion }) })
      .then((x) => x.json()).then((j) => ver(j.ok ? '✅ <b>¡Conectado!</b> Tu número ' + j.numero + ' ya está con el bot 🐾' : '❌ ' + j.error))
      .catch(() => ver('❌ Error de conexión, inténtalo otra vez.')), 1500);
  }, { config_id: '${config.wa.configId}', response_type: 'code', override_default_response_type: true,
       extras: { setup: {}, featureType: 'whatsapp_business_app_onboarding', sessionInfoVersion: '3' } });
};
</script><script async defer crossorigin="anonymous" src="https://connect.facebook.net/es_LA/sdk.js"></script></body></html>`;

const RESULTADO = (ok, texto) => `<!doctype html><html lang="es"><head>${estilo}<title>Conectar WhatsApp</title></head>
<body><h2>${ok ? '✅ ¡Conectado!' : '❌ No se pudo conectar'}</h2><div class="caja">${texto}</div>
${ok ? '' : '<a class="b" href="/conectar">Intentar otra vez</a>'}</body></html>`;

const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

async function canjear(code, redirects) {
  for (const redirect_uri of redirects) {
    const q = new URLSearchParams({ client_id: config.wa.appId, client_secret: config.wa.appSecret, code, ...(redirect_uri ? { redirect_uri } : {}) });
    try { return (await graph(`oauth/access_token?${q}`)).access_token; }
    catch (e) { console.warn('[CONECTAR] canje', redirect_uri || '(sin redirect)', '→', e.message); }
  }
  return null;
}

async function finalizar(code, sesion = {}) {
  if (!config.wa.appSecret) throw new Error('Falta WA_APP_SECRET en el servidor');
  // Con la ventanita (SDK) Meta no usa redirect_uri; con el enlace, sí. Si el canje falla, usamos el token permanente del bot.
  let token = code ? await canjear(code, sesion.waba_id ? [null, volverA()] : [volverA(), null]) : null;
  if (!token && sesion.waba_id && config.wa.token) { token = config.wa.token; console.log('[CONECTAR] uso el token permanente'); }
  if (!token) throw new Error('Meta no devolvió el token');
  if (sesion.waba_id) return terminar(token, sesion.waba_id, sesion.phone_number_id);
  // Qué cuenta de WhatsApp se conectó: lo dice el propio token
  const dbg = await graph(`debug_token?input_token=${token}`, { token: `${config.wa.appId}|${config.wa.appSecret}` });
  const ids = (scope) => dbg.data?.granular_scopes?.find((s) => s.scope === scope)?.target_ids || [];
  console.log('[CONECTAR] permisos del token:', JSON.stringify(dbg.data?.granular_scopes || dbg.data?.scopes || []));
  let wabaId = ids('whatsapp_business_management')[0] || ids('whatsapp_business_messaging')[0];
  if (!wabaId) {
    // Plan B: buscar las cuentas de WhatsApp de los negocios a los que da acceso el token
    const negocios = [...ids('business_management'), config.wa.businessId].filter(Boolean);
    for (const b of negocios) {
      for (const tipo of ['owned_whatsapp_business_accounts', 'client_whatsapp_business_accounts']) {
        const lista = await graph(`${b}/${tipo}?fields=id,name`, { token }).then((r) => r.data || []).catch((e) => { console.warn('[CONECTAR]', tipo, e.message); return []; });
        console.log('[CONECTAR]', b, tipo, JSON.stringify(lista));
        if (!wabaId && lista.length) wabaId = lista[lista.length - 1].id;
      }
    }
  }
  if (!wabaId) throw new Error('No encontré la cuenta de WhatsApp conectada. ¿Llegaste al paso del código QR?');
  return terminar(token, wabaId);
}

async function terminar(token, wabaId, phoneId) {
  const numeros = (await graph(`${wabaId}/phone_numbers?fields=id,display_phone_number`, { token })).data || [];
  const fin = (config.yape.numero || '').slice(-9);
  const numero = numeros.find((n) => phoneId && n.id === String(phoneId)) || numeros.find((n) => fin && String(n.display_phone_number).replace(/\D/g, '').endsWith(fin)) || numeros[0];
  if (!numero) throw new Error('No encontré el número conectado');
  await graph(`${wabaId}/subscribed_apps`, { method: 'POST', token });
  const d = db.get();
  d.waConexion = { wabaId, phoneNumberId: numero.id, numero: numero.display_phone_number, token, conectado: new Date().toISOString() };
  db.guardar();
  console.log(`[CONECTAR] WhatsApp conectado: WABA ${wabaId}, número ${numero.display_phone_number}`);
  // Coexistencia: pedir a Meta que sincronice contactos e historial (solo se puede en las primeras 24 h)
  for (const sync_type of ['smb_app_state_sync', 'history']) {
    await graph(`${numero.id}/smb_app_data`, { method: 'POST', token, body: { messaging_product: 'whatsapp', sync_type } })
      .catch((e) => console.warn('[CONECTAR] sync', sync_type, e.message));
  }
  Promise.resolve(wa.avisarDueno('✅ Tu WhatsApp Business quedó conectado al bot. Desde ahora Zöe responde en tu número.')).catch(() => {});
  return numero.display_phone_number;
}

module.exports = function conectar(app) {
  const express = require('express');
  app.post('/conectar/evento', express.json(), (req, res) => {
    if (!claveOk(req)) return res.status(401).end();
    console.log('[CONECTAR] evento de Meta:', JSON.stringify(req.body).slice(0, 400));
    res.json({ ok: true });
  });
  app.post('/conectar/fin', express.json(), async (req, res) => {
    if (!claveOk(req)) return res.status(401).json({ ok: false, error: 'Clave incorrecta' });
    const { code, waba_id, phone_number_id } = req.body || {};
    try { res.json({ ok: true, numero: esc(await finalizar(code && String(code), { waba_id, phone_number_id })) }); }
    catch (e) { console.error('[CONECTAR] Error:', e.message); res.json({ ok: false, error: esc(e.message) }); }
  });
  app.get('/conectar', async (req, res) => {
    if (!claveOk(req)) return res.status(401).send('Clave incorrecta. Entra con /conectar?clave=TU_CLAVE');
    if (req.query.clave) {
      res.set('Set-Cookie', `panel=${encodeURIComponent(req.query.clave)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=31536000`);
      return res.redirect('/conectar');
    }
    if (!config.wa.appId || !config.wa.configId) return res.send('Falta configurar WA_APP_ID y WA_CONFIG_ID en el servidor.');
    res.type('html');
    // Meta nos devuelve aquí con ?code=… (o ?error=…)
    if (req.query.error || req.query.error_reason) {
      return res.send(RESULTADO(false, esc(req.query.error_description || req.query.error_reason || req.query.error)));
    }
    if (req.query.code) {
      if (req.query.state !== (req.get('cookie') || '').match(/conectar_state=([^;]+)/)?.[1]) {
        return res.send(RESULTADO(false, 'La sesión expiró. Vuelve a intentarlo.'));
      }
      try {
        const numero = await finalizar(String(req.query.code));
        return res.send(RESULTADO(true, `Tu número <b>${esc(numero)}</b> ya está conectado al bot. Zöe responderá a tus clientes 🐾 Ya puedes cerrar esta página.`));
      } catch (e) {
        console.error('[CONECTAR] Error:', e.message);
        return res.send(RESULTADO(false, esc(e.message)));
      }
    }
    const state = crypto.randomBytes(12).toString('hex');
    res.set('Set-Cookie', `conectar_state=${state}; Path=/conectar; HttpOnly; Secure; SameSite=Lax; Max-Age=3600`);
    res.send(PAGINA(urlDialogo(state)));
  });
};
