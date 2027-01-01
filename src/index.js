const express = require('express');
const crypto = require('crypto');
const config = require('./config');
const bot = require('./bot');
const wa = require('./whatsapp');
const shopify = require('./shopify');
const { leerNotificacionYape } = require('./yape');
const db = require('./db');
const difusion = require('./difusion');
const noFunciono = require('./noFunciono');

const app = express();
const guardarRaw = (req, _res, buf) => { req.rawBody = buf; };
app.use(express.json({ verify: guardarRaw, limit: '15mb' }));
app.use(express.urlencoded({ extended: true, verify: guardarRaw }));
app.use(express.text({ type: 'text/*', verify: guardarRaw }));

app.get('/', (_req, res) => res.send('Bot de WhatsApp funcionando ✅'));
app.get('/qr.png', (_req, res) => {
  if (!config.qrImagen) return res.sendStatus(404);
  if (/^https:/.test(config.qrImagen)) return res.redirect('/pago.jpg');
  res.sendFile(require('path').resolve(__dirname, '..', config.qrImagen));
});

// Imagen de pago con las cuentas: vive fuera del repositorio (público) y se pide siempre en JPG, que es lo que WhatsApp acepta
let imagenPago = null;
app.get('/pago.jpg', async (_req, res) => {
  try {
    if (!/^https:/.test(config.qrImagen || '')) return res.sendStatus(404);
    if (!imagenPago) {
      const r = await fetch(config.qrImagen, { headers: { Accept: 'image/jpeg' } });
      if (!r.ok || !/jpeg/.test(r.headers.get('content-type') || '')) throw new Error(`respuesta ${r.status}`);
      imagenPago = Buffer.from(await r.arrayBuffer());
    }
    res.type('jpg').send(imagenPago);
  } catch (e) {
    console.error('No pude traer la imagen de pago', e.message);
    res.sendFile(require('path').resolve(__dirname, '..', 'assets/qr-yape.png')); // al menos el QR de siempre
  }
});

// Fotos de guías y comprobantes (nombres aleatorios imposibles de adivinar)
app.get('/guias/:archivo', (req, res) => {
  if (!/^[a-f0-9]{24}\.(jpg|png|pdf)$/.test(req.params.archivo)) return res.sendStatus(404);
  res.sendFile(require('path').join(config.guiasDir, req.params.archivo), (err) => err && res.sendStatus(404));
});

// Clientes para el Excel de Drive (src/clientes.js): la hoja lo lee sola con su propia clave
app.get('/clientes.csv', (req, res) => {
  const a = Buffer.from(String(req.query.clave || '')), b = Buffer.from(config.clientesClave);
  if (b.length < 24 || a.length !== b.length || !crypto.timingSafeEqual(a, b)) return res.sendStatus(404);
  res.set('Cache-Control', 'no-store').type('text/csv; charset=utf-8').send(require('./clientes').csv());
});

// Lista de la campaña a clientes antiguos (src/difusion.js). Solo mientras DIFUSION_CLAVE esté puesta; responde cuántos cargó, nunca los datos
app.post('/api/difusion/lista', (req, res) => {
  const a = Buffer.from(String(req.get('x-clave') || '')), b = Buffer.from(config.difusionClave);
  if (b.length < 24 || a.length !== b.length || !crypto.timingSafeEqual(a, b)) return res.sendStatus(404);
  res.json({ cargados: difusion.cargar(req.body?.clientes) });
});

// Imágenes de contenido (ficha técnica, modo de uso) guardadas en la carpeta contenido/
app.get('/contenido/:archivo', (req, res) => {
  if (!/^[\w.-]+\.(jpg|jpeg|png|webp|mp4)$/i.test(req.params.archivo)) return res.sendStatus(404);
  res.sendFile(require('path').join(__dirname, '..', 'contenido', req.params.archivo), (err) => err && res.sendStatus(404));
});

// Panel web para ti
require('./panel')(app);
require('./conectar')(app);
require('./privacidad')(app);

// ---- WhatsApp: verificación del webhook (Meta lo llama una vez) ----
app.get('/whatsapp', (req, res) => {
  if (req.query['hub.mode'] === 'subscribe' && req.query['hub.verify_token'] === config.wa.verifyToken) {
    return res.send(req.query['hub.challenge']);
  }
  res.sendStatus(403);
});

// ---- WhatsApp: mensajes de clientes ----
app.post('/whatsapp', async (req, res) => {
  if (!wa.firmaValida(req)) { console.warn('[WHATSAPP] Firma inválida'); return res.sendStatus(401); }
  res.sendStatus(200); // responder rápido a Meta
  try {
    for (const entry of req.body.entry || []) {
      for (const ch of entry.changes || []) {
        // Coexistencia: tú o tu equipo respondieron desde la app WhatsApp Business → Zöe se pausa en ese chat
        for (const eco of ch.value?.message_echoes || []) {
          const tel = String(eco.to || eco.to_user_id || '');
          if (!tel) continue;
          const texto = (eco.text?.body || '').trim().toLowerCase();
          const pausas = (db.get().pausas ||= {});
          if (texto !== '#zoe') require('./venta').terminar(tel); // lo atiendes tú: Zöe no retoma el pedido a medias
          if (texto === '#zoe') { delete pausas[tel]; console.log(`[PAUSA] Zöe reactivada con ${tel.slice(0, -4)}****`); }
          else { pausas[tel] = new Date(Date.now() + config.pausaHumanoHoras * 3600e3).toISOString(); console.log(`[PAUSA] Respondiste tú a ${tel.slice(0, -4)}**** → Zöe calla ${config.pausaHumanoHoras} h`); }
          db.guardar();
        }
        for (const s of ch.value?.statuses || []) await difusion.alEstado(s); // ¿llegó el mensaje de la campaña?
        for (const msg of ch.value?.messages || []) {
          // Si el cliente usa "usuario" de WhatsApp, Meta puede no mandar su teléfono: usamos su ID (BSUID)
          msg.from = msg.from || msg.from_user_id || (ch.value.contacts || [])[0]?.user_id;
          if (!msg.from) { console.warn('[WHATSAPP] Mensaje sin remitente, se ignora'); continue; }
          const hasta = (db.get().pausas || {})[msg.from];
          const esEquipo = msg.from === config.ownerPhone || (config.equipo || []).includes(msg.from); // el dueño y el equipo nunca se pausan
          if (!esEquipo && hasta && Date.parse(hasta) > Date.now()) {
            db.registrarMensajeEntrante(msg.from);
            if (noFunciono.loDice(msg.from, msg.text?.body) && !noFunciono.marcado(msg.from)) { // lo atiende una persona: Zöe no contesta, pero lo deja marcado
              const r = noFunciono.marcar(msg.from, msg.text.body, msg.context?.id);
              await wa.avisarDueno(`🔴 *No le funcionó*: ${msg.from}\n${noFunciono.AVISO(r)}`);
            }
            console.log(`[PAUSA] Mensaje de ${String(msg.from).slice(0, -4)}**** → lo atiende una persona, Zöe no responde`);
            continue;
          }
          console.log(`[WHATSAPP] Mensaje de ${String(msg.from).slice(0, -4)}**** (${msg.type})`);
          await bot.mensajeCliente(msg.from, {
            texto: msg.text?.body || msg.image?.caption || msg.button?.text || msg.interactive?.button_reply?.title || msg.interactive?.list_reply?.title || '',
            boton: msg.button?.payload || msg.interactive?.button_reply?.id || '',
            opcion: msg.interactive?.list_reply?.id || '',
            esImagen: msg.type === 'image' || msg.type === 'document',
            esVideo: msg.type === 'video',
            esAudio: msg.type === 'audio',
            mediaId: msg.image?.id || msg.document?.id || null,
            ubicacion: msg.location || null,
            contexto: msg.context?.id || '',
          });
        }
      }
    }
  } catch (e) { console.error('Error procesando mensaje', e); }
});

// ---- Shopify: pedido nuevo ----
app.post('/shopify/pedido', async (req, res) => {
  if (!shopify.firmaValida(req)) return res.sendStatus(401);
  res.sendStatus(200);
  try {
    const p = await bot.nuevoPedido(shopify.pedidoDesdeShopify(req.body));
    console.log('Pedido recibido', p.numero, p.total, p.telefono);
  } catch (e) { console.error('Error pedido Shopify', e); }
});

// ---- Shopify: pedido despachado (Aliclik u otra app que ponga el tracking en Shopify) ----
app.post('/shopify/envio', async (req, res) => {
  if (!shopify.firmaValida(req)) return res.sendStatus(401);
  res.sendStatus(200);
  try {
    const f = req.body;
    const numero = String(f.order_number || f.name || '').replace('#', '').split('.')[0];
    const p = db.pedido(numero) || Object.values(db.get().pedidos).find((x) => x.shopifyId?.endsWith('/' + f.order_id));
    const codigo = f.tracking_number || (f.tracking_numbers || [])[0];
    if (p && codigo) {
      await bot.enviarTracking(p, { empresa: f.tracking_company || '', codigo, url: f.tracking_url || (f.tracking_urls || [])[0] || '' });
    }
  } catch (e) { console.error('Error envío Shopify', e); }
});

// ---- Yape: tu Android reenvía aquí cada notificación de Yape ----
function claveCorrecta(c) {
  const a = Buffer.from(String(c || '')), b = Buffer.from(config.yape.secret);
  return config.yape.secret && a.length === b.length && crypto.timingSafeEqual(a, b);
}
// El mismo aviso puede llegar dos veces (reintento de la app, o MacroDroid y la app a la vez).
// Es el mismo si repite el id del aviso, o si repite nombre, monto y código de seguridad en 10 minutos.
function avisoRepetido(id, pago) {
  const d = db.get(), t = Date.now();
  const vistos = (d.avisosYape || []).filter((v) => t - v.t < 7 * 86400e3);
  const huella = pago.codigo ? [pago.nombre, pago.monto, pago.codigo].join('|').toLowerCase() : null;
  const repetido = vistos.some((v) => (id && v.id === String(id)) || (huella && v.huella === huella && t - v.t < 10 * 60e3));
  if (!repetido) vistos.push({ id: id ? String(id).slice(0, 80) : null, huella, t });
  d.avisosYape = vistos;
  db.guardar();
  return repetido;
}
app.post('/yape', async (req, res) => {
  if (!claveCorrecta(req.get('x-clave') || req.query.clave)) return res.sendStatus(401);
  const b = typeof req.body === 'string' ? { texto: req.body } : req.body || {};
  const texto = [b.titulo, b.texto, b.title, b.text].filter(Boolean).join(' ');
  console.log(`[YAPE] Aviso recibido del celular: ${texto.slice(0, 120) || '(vacío)'}`);
  const pago = leerNotificacionYape(texto);
  res.set('x-sin-duplicados', '1'); // la app Zöe Avisos puede reintentar sin riesgo
  if (!pago) return res.json({ resultado: 'no_es_pago', texto });
  if (avisoRepetido(b.id, pago)) {
    console.log('[YAPE] Aviso repetido, no se cuenta otra vez');
    return res.json({ resultado: 'duplicado' });
  }
  try {
    res.json(await bot.pagoYapeRecibido(pago));
  } catch (e) {
    // Pudo quedar a medias: no se pide reintento (contaría el pago dos veces), se avisa al dueño
    console.error('Error procesando Yape', e);
    res.json({ resultado: 'error' });
    Promise.resolve(wa.avisarDueno(`⚠️ Llegó un Yape de S/ ${pago.monto} de ${pago.nombre || '¿?'} y hubo un error al procesarlo. Revísalo en el panel.`)).catch(() => {});
  }
});

if (require.main === module) {
  bot.iniciarResumenAutomatico();
  bot.iniciarCargaAutomatica();
  app.listen(config.port, () => console.log(`Bot escuchando en el puerto ${config.port}${config.dryRun ? ' (modo prueba)' : ''}`));
}
module.exports = app;
