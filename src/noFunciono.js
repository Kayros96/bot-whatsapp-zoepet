// "Ya compré y no me funcionó": no se le mandan más promociones, su fila sale en rojo en la hoja de clientes y se avisa al dueño.
const db = require('./db');
const permiso = require('./permiso');
const vale = require('./vale');
const config = require('./config');
const difusion = require('./difusion');

const MOTIVO = 'no le funcionó';
const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const RE_MAL = new RegExp([
  /\bno\s+(?:(?:me|le|les|nos|se)\s+)*(?:ha\s+|han\s+|a\s+)?(?:funcion|sirv|servi|resulto|resulta|ayudo|ayuda\b|calmo|calma\b|mejoro|mejora\b)/,
  /\bno\s+(?:(?:me|le|les|nos)\s+)*(?:ha\s+)?(?:hizo|hace|hecho)\s+(?:nada|efecto|ningun)/,
  /\bno\s+(?:he\s+)?(?:vi|veo|visto|hay|hubo|noto|note|notado)\s+(?:ningun\w*\s+|nada\s+de\s+)?(?:cambio|resultado|mejor|efecto)/,
  /\bsigue\s+(?:igual|peor|lo mismo|rascandose|con (?:la )?(?:picazon|comezon|lo mismo))/,
  /\b(?:empeoro|se puso peor|esta peor|por las puras|plata botada|dinero botado|bote mi (?:plata|dinero))\b/,
].map((r) => r.source).join('|'));
// Habla del pago, del envío o de la página, no del producto
const RE_OTRA_COSA = /\b(qr|yape|plin|link|enlace|pagina|web|boton|botones|codigo|clave|cupon|vale|mapa|ubicacion|app|aplicacion|audio|video|whatsapp|numero|celular|tarjeta|cuenta|agencia|horario|hora|fecha|direccion|promo|promocion)\b/;
const RE_HIPOTESIS = /\b(?:si|cuando|en caso)\s+(?:de que\s+)?no\s+(?:(?:me|le|les|nos|se)\s+)*(?:funcion|sirv|resulta|hace|veo|hay|mejora|ayuda|calma)/;
// Cuenta lo que probó antes de conocernos
const RE_OTRO_PRODUCTO = /\b(otros?|otras?|cremas?|champu|shampoo|jabon|pastillas?|inyeccion\w*|veterinari\w*|remedios?|medicamentos?|medicina)\b/;
const RE_NUESTRO = /\b(zoe|su producto|sus productos|el producto|su spray|el spray|ya (?:lo |les |te )?compre|les compre|lo compre|(?:lo|ya) (?:use|usamos|aplique|probe))\b/;

const esCliente = (tel) => db.pedidosPorTelefono(tel).some((p) => p.estado !== 'cancelado') || !!vale.de(tel)?.antiguo || vale.de(tel)?.origen === 'campaña'
  || (/^519\d{8}$/.test(tel) && config.vale.sal && config.vale.antiguos.has(vale.huella(tel)));
function loDice(tel, texto) {
  const t = norm(texto);
  if (!RE_MAL.test(t) || RE_HIPOTESIS.test(t) || RE_OTRA_COSA.test(t)) return false;
  if (RE_NUESTRO.test(t)) return true;
  return esCliente(tel) && !RE_OTRO_PRODUCTO.test(t);
}

// Deja la marca en su chat y en su celular, si WhatsApp lo oculta pero se conoce por un pedido o por la campaña
function marcar(tel, texto = '', contexto = '') {
  const celulares = new Set([tel, difusion.celularDe(contexto), ...db.pedidosPorTelefono(tel).map((p) => p.celularDeclarado)].filter(Boolean).map(String));
  for (const t of celulares) { permiso.guardar(t, false, { origen: MOTIVO, motivo: MOTIVO, texto: String(texto).slice(0, 300) }); difusion.anotar(t, 'no le funcionó'); }
  return { conCelular: [...celulares].some((t) => /^519\d{8}$/.test(t)) };
}
const marcado = (tel) => db.get().permisos?.[tel]?.motivo === MOTIVO;
const AVISO = ({ conCelular }) => (conCelular ? 'Ya no recibirá promociones y su fila saldrá en rojo en tu hoja de clientes.' : 'Ya no recibirá promociones. WhatsApp oculta su número, así que no puedo marcar su fila: pídele su celular y escríbeme *no funcionó 9XXXXXXXX*.');

module.exports = { MOTIVO, loDice, marcar, marcado, AVISO };
