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
    productos: (o.line_items || []).map((l) => `${l.quantity} x ${l.title}${l.variant_title ? ' (' + l.variant_title + ')' : ''}`),
    metodoPago: (o.payment_gateway_names || []).join(', '),
    estadoShopify: o.financial_status,
  };
}

async function marcarPagado(shopifyId) {
  if (!config.shopify.marcarPagado || !shopifyId || !config.shopify.token || config.dryRun) return;
  const r = await fetch(`https://${config.shopify.tienda}/admin/api/2025-10/graphql.json`, {
    method: 'POST',
    headers: { 'X-Shopify-Access-Token': config.shopify.token, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      query: 'mutation($input: OrderMarkAsPaidInput!){ orderMarkAsPaid(input:$input){ userErrors{ message } } }',
      variables: { input: { id: shopifyId } },
    }),
  });
  const j = await r.json().catch(() => ({}));
  const err = j.errors || j.data?.orderMarkAsPaid?.userErrors?.length && j.data.orderMarkAsPaid.userErrors;
  if (err) console.error('Shopify no marcó pagado:', JSON.stringify(err));
}

module.exports = { firmaValida, pedidoDesdeShopify, marcarPagado };
