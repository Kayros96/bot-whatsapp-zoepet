// Lee la foto de una guía / ticket de Shalom y saca el flete (TOTAL S/), el NRO. ORDEN y el CÓDIGO.
// Usa Claude (visión). Si no hay ANTHROPIC_API_KEY o algo falla, devuelve null y el bot usa lo que escribió el personal.
const config = require('./config');

let cliente = null;
function getCliente() {
  if (!config.anthropicKey) return null;
  if (!cliente) {
    const Anthropic = require('@anthropic-ai/sdk');
    cliente = new (Anthropic.default || Anthropic)({ apiKey: config.anthropicKey });
  }
  return cliente;
}

const INSTRUCCION = `Esta foto es un ticket / guía de envío de la agencia Shalom (Perú).
Devuelve SOLO un JSON con estas claves:
{"flete": número en soles que figura como "TOTAL: S/" (ej. 8, 10, 12), "orden": texto de "NRO. ORDEN", "codigo": texto de "CÓDIGO", "destino": la agencia de destino (línea grande arriba, ej. "JUANJUI CENTRO - TERRESTRE"), "legible": true si pudiste leer el TOTAL con seguridad}
Si un dato no se lee, pon null. No inventes números.`;

function interpretar(texto) {
  const m = String(texto || '').match(/\{[\s\S]*\}/);
  if (!m) return null;
  try {
    const j = JSON.parse(m[0]);
    const flete = Number(String(j.flete ?? '').replace(',', '.'));
    return {
      flete: flete > 0 && flete < 100 ? flete : null,
      orden: j.orden ? String(j.orden).trim() : null,
      codigo: j.codigo ? String(j.codigo).trim() : null,
      destino: j.destino ? String(j.destino).trim() : null,
      legible: j.legible !== false,
    };
  } catch {
    return null;
  }
}

async function leerGuia(buffer, mediaType = 'image/jpeg') {
  const c = getCliente();
  if (!c || !buffer) return null;
  try {
    const r = await c.messages.create({
      model: config.modeloGuia,
      max_tokens: 2000,
      output_config: { effort: 'low' },
      messages: [{
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: mediaType, data: Buffer.from(buffer).toString('base64') } },
          { type: 'text', text: INSTRUCCION },
        ],
      }],
    });
    if (r.stop_reason === 'refusal') return null;
    const texto = r.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
    return interpretar(texto);
  } catch (e) {
    console.error('leerGuia:', e.message);
    return null;
  }
}

module.exports = { leerGuia, interpretar, getCliente };
