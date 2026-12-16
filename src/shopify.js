const crypto = require('crypto');
const config = require('./config');
const { normalizarTelefono } = require('./util');

function firmaValida(req) {
  if (!config.shopify.webhookSecret) return true;
  const firma = req.get('x-shopify-hmac-sha256') || '';
  const esperado = crypto.createHmac('sha256', config.shopify.webhookSecret).update(req.rawBody || '').digest('base64');
  return firma.length === esperado.length && crypto.timingSafeEqual(Buffer.from(firma), Buffer.from(esperado));
}

// Convierte el pedido que manda Shopify a nuestro formato
function pedidoDesdeShopify(o) {
  const dir = o.shipping_address || o.billing_address || {};
  const nombre = [dir.first_name || o.customer?.first_name, dir.last_name || o.customer?.last_name].filter(Boolean).join(' ');
  return {
    numero: String(o.order_number || o.name || o.id).replace('#', ''),
    shopifyId: o.admin_graphql_api_id || (o.id ? `gid://shopify/Order/${o.id}` : null),
    total: Number(o.total_price || 0),
    telefono: normalizarTelefono(o.phone || dir.phone || o.customer?.phone || o.billing_address?.phone),
    nombre,
    direccion: [dir.address1, dir.address2].filter(Boolean).join(' '),
    distrito: dir.city || '',
    provincia: dir.province || '',
    referencia: o.note || '',
    // Unidades: "2 unidades" en la variante = promo X2
    unidades: (o.line_items || []).reduce((t, l) => t + (Number(l.quantity) || 1) * (Number(String(l.variant_title || '').match(/(\d+)\s*unidad/i)?.[1]) || 1), 0),
    productos: (o.line_items || []).map((l) => `${l.quantity} x ${l.title}${l.variant_title ? ' (' + l.variant_title + ')' : ''}`),
    metodoPago: (o.payment_gateway_names || []).join(', '),
    estadoShopify: o.financial_status,
  };
}

async function graphql(query, variables) {
  if (!config.shopify.token || config.dryRun) return null;
  const r = await fetch(`https://${config.shopify.tienda}/admin/api/2025-10/graphql.json`, {
    method: 'POST',
    headers: { 'X-Shopify-Access-Token': config.shopify.token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, variables }),
  });
  const j = await r.json().catch(() => ({}));
  if (j.errors) console.error('Shopify:', JSON.stringify(j.errors));
  return j.data;
}

async function marcarPagado(shopifyId) {
  if (!config.shopify.marcarPagado || !shopifyId) return;
  const d = await graphql('mutation($input: OrderMarkAsPaidInput!){ orderMarkAsPaid(input:$input){ userErrors{ message } } }', { input: { id: shopifyId } });
  const err = d?.orderMarkAsPaid?.userErrors;
  if (err?.length) console.error('Shopify no marcó pagado:', JSON.stringify(err));
}

// Pone una etiqueta en el pedido de Shopify (ej. "adelanto-pagado", "shalom", "aliclik")
async function etiquetar(shopifyId, tags) {
  if (!shopifyId) return;
  await graphql('mutation($id: ID!, $tags: [String!]!){ tagsAdd(id:$id, tags:$tags){ userErrors{ message } } }', { id: shopifyId, tags: [].concat(tags) });
}

module.exports = { firmaValida, pedidoDesdeShopify, marcarPagado, etiquetar };
