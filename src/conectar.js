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

const PAGINA = (appId, configId) => `<!doctype html><html lang="es"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Conectar WhatsApp – ${config.tienda}</title>
<style>body{font-family:system-ui,sans-serif;max-width:520px;margin:40px auto;padding:0 16px;color:#222}
button{background:#1877f2;color:#fff;border:0;border-radius:8px;padding:14px 20px;font-size:17px;cursor:pointer;width:100%}
button:disabled{opacity:.5}.caja{background:#f4f6f8;border-radius:10px;padding:14px;margin:16px 0}#estado{font-weight:600;margin-top:16px}</style></head>
<body><h2>🐾 Conectar tu WhatsApp Business al bot</h2>
<div class="caja">1. Toca el botón azul e inicia sesión con tu Facebook.<br>2. Elige <b>"Conectar tu cuenta de WhatsApp Business"</b> (la app del celular).<br>
3. Escribe tu número <b>${config.yape.numero || ''}</b> y escanea el <b>código QR</b> con la app WhatsApp Business del celular.<br>4. Acepta compartir el historial. ¡Listo!</div>
<button id="b" disabled>Cargando…</button><div id="estado"></div>
<script>
const est = (t) => document.getElementById('estado').textContent = t;
let datos = {};
window.addEventListener('message', (ev) => {
  if (!/facebook\\.com$/.test(new URL(ev.origin).hostname)) return;
  try { const d = JSON.parse(ev.data); if (d.type === 'WA_EMBEDDED_SIGNUP') {
    if (d.data && d.data.waba_id) datos = { wabaId: d.data.waba_id, phoneNumberId: d.data.phone_number_id };
    if (d.event === 'CANCEL') est('Se canceló en el paso: ' + (d.data.current_step || '?'));
    if (d.event === 'ERROR') est('Meta dio un error: ' + (d.data.error_message || ''));
  } } catch (e) {}
});
window.fbAsyncInit = () => {
  FB.init({ appId: '${appId}', autoLogAppEvents: true, xfbml: true, version: 'v21.0' });
  const b = document.getElementById('b'); b.disabled = false; b.textContent = 'Conectar WhatsApp';
  b.onclick = () => FB.login((r) => {
    const code = r.authResponse && r.authResponse.code;
    if (!code) return est('No se completó la conexión. Puedes intentarlo otra vez.');
    est('Guardando la conexión…');
    const enviar = () => fetch('/conectar/finalizar', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, pagina: location.href, ...datos }) }).then((x) => x.json()).then((j) => est(j.ok ? '✅ ¡Conectado! Ya puedes cerrar esta página.' : '❌ ' + j.error));
    setTimeout(enviar, datos.wabaId ? 0 : 1500);
  }, { config_id: '${configId}', response_type: 'code', override_default_response_type: true,
       extras: { setup: {}, featureType: 'whatsapp_business_app_onboarding', sessionInfoVersion: '3' } });
};
</script><script async defer crossorigin="anonymous" src="https://connect.facebook.net/es_LA/sdk.js"></script></body></html>`;

module.exports = function conectar(app) {
  app.get('/conectar', (req, res) => {
    if (!claveOk(req)) return res.status(401).send('Clave incorrecta. Entra con /conectar?clave=TU_CLAVE');
    // La página debe quedar en /conectar SIN ?clave: Meta compara la URL exacta al canjear el código
    if (req.query.clave) {
      res.set('Set-Cookie', `panel=${encodeURIComponent(req.query.clave)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=31536000`);
      return res.redirect('/conectar');
    }
    if (!config.wa.appId || !config.wa.configId) return res.send('Falta configurar WA_APP_ID y WA_CONFIG_ID en el servidor.');
    res.type('html').send(PAGINA(config.wa.appId, config.wa.configId));
  });

  app.post('/conectar/finalizar', async (req, res) => {
    if (!claveOk(req)) return res.status(401).json({ ok: false, error: 'Clave incorrecta' });
    const { code } = req.body || {};
    let { wabaId, phoneNumberId } = req.body || {};
    try {
      if (!code) throw new Error('Falta el código de Meta');
      if (!config.wa.appSecret) throw new Error('Falta WA_APP_SECRET en el servidor');
      // Meta exige el mismo redirect_uri que usó el diálogo; con el SDK de JavaScript varía, así que probamos los posibles.
      const pagina = String(req.body?.pagina || '');
      const base = `${config.publicUrl}/conectar`;
      const candidatos = [null, pagina.split('#')[0], pagina.split('?')[0], base, base + '/', 'https://www.facebook.com/connect/login_success.html']
        .filter((x, i, a) => x !== '' && a.indexOf(x) === i);
      let token = null, ultimoError = null;
      for (const redirect_uri of candidatos) {
        const q = new URLSearchParams({ client_id: config.wa.appId, client_secret: config.wa.appSecret, code, ...(redirect_uri ? { redirect_uri } : {}) });
        try { token = (await graph(`oauth/access_token?${q}`)).access_token; if (token) break; }
        catch (e) { ultimoError = e; console.warn('[CONECTAR] canje con redirect', redirect_uri === null ? '(ninguno)' : redirect_uri, '→', e.message); if (!/redirect_uri|domain/i.test(e.message)) break; }
      }
      if (!token && ultimoError) throw ultimoError;
      if (!token) throw new Error('Meta no devolvió el token');
      if (!wabaId) {
        // Si la página no recibió los IDs, los buscamos con el token
        const dbg = await graph(`debug_token?input_token=${token}`, { token: `${config.wa.appId}|${config.wa.appSecret}` });
        wabaId = dbg.data?.granular_scopes?.find((s) => s.scope === 'whatsapp_business_management')?.target_ids?.[0];
      }
      if (!wabaId) throw new Error('No encontré la cuenta de WhatsApp conectada');
      if (!phoneNumberId) phoneNumberId = (await graph(`${wabaId}/phone_numbers`, { token })).data?.[0]?.id;
      if (!phoneNumberId) throw new Error('No encontré el número conectado');
      await graph(`${wabaId}/subscribed_apps`, { method: 'POST', token });
      const d = db.get();
      d.waConexion = { wabaId, phoneNumberId, token, conectado: new Date().toISOString() };
      db.guardar();
      console.log(`[CONECTAR] WhatsApp conectado: WABA ${wabaId}, número ${phoneNumberId}`);
      // Coexistencia: pedir a Meta que sincronice contactos e historial (solo se puede en las primeras 24 h)
      for (const sync_type of ['smb_app_state_sync', 'history']) {
        await graph(`${phoneNumberId}/smb_app_data`, { method: 'POST', token, body: { messaging_product: 'whatsapp', sync_type } })
          .catch((e) => console.warn('[CONECTAR] sync', sync_type, e.message));
      }
      Promise.resolve(wa.avisarDueno('✅ Tu WhatsApp Business quedó conectado al bot. Desde ahora Zöe responde en tu número.')).catch(() => {});
      res.json({ ok: true });
    } catch (e) {
      console.error('[CONECTAR] Error:', e.message);
      res.json({ ok: false, error: e.message });
    }
  });
};
