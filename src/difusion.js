// Campaña para volver a hablar con los clientes de antes de Zöe: una plantilla con la imagen de su vale de S/ 10, a 100 por día.
//  · Nada sale solo: el dueño la enciende con "campaña iniciar" y la frena con "campaña parar".
//  · La lista (nombre y celular) NO va en el repositorio, que es público: se carga en POST /api/difusion/lista y vive en la base de datos del servidor.
//  · A cada cliente se le escribe una sola vez. No se escribe a quien ya respondió si quiere promociones, pidió por aquí o está conversando.
const path = require('path');
const config = require('./config');
const db = require('./db');
const wa = require('./whatsapp');
const vale = require('./vale');
const permiso = require('./permiso');
const info = require('./info');

const SI = 'difusion_si', NO = 'difusion_no';
const PLANTILLA = 'vale_clientes_antiguos_v1', IDIOMA = 'es', IMAGEN = 'vale-descuento.jpg';
const TEXTO = 'Hola, {{1}} 🐾 Somos *ZÖE-PET*. Gracias por confiar en nosotros para cuidar a tu engreído 💜\n\n🎁 Te regalamos un *vale de S/ 10* para tu próxima compra, con envío gratis a todo el Perú. Es válido por *1 mes*.\n\n¿Quieres usarlo?';
const BOTONES = ['Sí, usar mi vale', 'No más promociones'];
const POR_DIA = 100, HORA_INICIO = 10, HORA_FIN = 20, DIA = 24 * 3600e3;
// Errores de Meta que afectan a todos los envíos: se frena la campaña (pago, límite, bloqueo, plantilla pausada o rechazada, token)
const GRAVES = new Set([10, 190, 200, 130429, 131031, 131042, 131048, 131056, 131064, 132001, 132007, 132015, 132016, 80007, 368]);

const est = () => (db.get().difusion ||= { clientes: [], enviados: {}, activa: false });
const hoyLima = (ms) => new Date(ms - 5 * 3600e3).toISOString().slice(0, 10);
const textoPara = (nombre) => TEXTO.replace('{{1}}', nombre);
const esDelEquipo = (tel) => tel === config.ownerPhone || config.equipo.includes(tel);

function cargar(lista) {
  const vistos = new Set();
  const clientes = (Array.isArray(lista) ? lista : []).map((x) => ({ tel: String(x?.tel || '').replace(/\D/g, ''), nombre: String(x?.nombre || '').replace(/\s+/g, ' ').trim().slice(0, 40) }))
    .filter((x) => /^519\d{8}$/.test(x.tel) && x.nombre && !vistos.has(x.tel) && vistos.add(x.tel));
  est().clientes = clientes; db.guardar();
  return clientes.length;
}

const enviadoPorId = (id) => (id ? Object.entries(est().enviados).find(([, e]) => e.id === id) : null);

// Por qué no se le escribe (o '' si le toca)
function excluido(tel, ms) {
  const d = db.get();
  if (est().enviados[tel]) return 'enviado';
  if (esDelEquipo(tel)) return 'equipo';
  if (d.permisos?.[tel] || d.sinPromociones?.[tel]) return 'ya respondió';
  const cel = tel.slice(-9);
  if (db.todos().some((p) => p.estado !== 'cancelado' && [p.telefono, p.celularDeclarado].some((x) => String(x || '').slice(-9) === cel))) return 'ya pidió por aquí';
  if (d.pausas?.[tel] && Date.parse(d.pausas[tel]) > ms) return 'lo atiende una persona';
  if (d.ultimoMensaje?.[tel] && ms - Date.parse(d.ultimoMensaje[tel]) < 2 * DIA) return 'conversando';
  return '';
}

// Su mes cuenta desde que se le manda. Si Meta no lo entrega, el vale vuelve a como estaba
async function mandar(tel, nombre) {
  const antes = vale.de(tel);
  vale.darCampana(tel);
  const r = await wa.enviarPlantilla(tel, PLANTILLA, IDIOMA, [nombre], [SI, NO], info.urlImagen(IMAGEN)).catch((x) => ({ error: { message: x.message } }));
  if (r?.error) vale.devolver(tel, antes);
  return r;
}
function frenar(motivo) {
  const e = est(); e.activa = false; e.motivo = motivo; db.guardar();
  return wa.avisarDueno(`⛔ Frené la campaña: ${motivo}. No saldrá ningún mensaje más hasta que escribas *campaña iniciar*.`);
}

let enviando = false;
// Se llama cada 10 minutos. Completa los 100 del día; si el servidor se reinicia a medias, sigue donde quedó
async function revisar(ms = Date.now(), espera = config.dryRun ? 0 : 1500) {
  const e = est(), hoy = hoyLima(ms), hora = new Date(ms - 5 * 3600e3).getUTCHours();
  if (!e.activa || enviando || hora < HORA_INICIO || hora >= HORA_FIN) return 0;
  const deHoy = () => Object.values(e.enviados).filter((x) => x.dia === hoy).length;
  const cupo = POR_DIA - deHoy();
  if (cupo <= 0) return 0;
  enviando = true;
  let n = 0, seguidos = 0;
  try {
    for (const { tel, nombre } of e.clientes) {
      if (!e.activa || n >= cupo) break;
      if (excluido(tel, ms)) continue;
      e.enviados[tel] = { dia: hoy, estado: 'enviando' }; db.guardar(); // antes de enviar: nunca sale dos veces
      n++;
      const r = await mandar(tel, nombre);
      if (r?.error) {
        e.enviados[tel] = { dia: hoy, estado: 'error', codigo: r.error.code || 0 }; db.guardar();
        seguidos++;
        if (GRAVES.has(r.error.code) || seguidos >= 3) {
          // No le llegó a nadie por un problema de la cuenta: a este cliente se le podrá escribir después
          delete e.enviados[tel]; n--; await frenar(`Meta rechazó el envío (${r.error.code || 'sin código'}: ${String(r.error.message || '').slice(0, 150)})`); break;
        }
      } else { seguidos = 0; Object.assign(e.enviados[tel], { estado: 'enviado', id: r?.messages?.[0]?.id || '' }); db.guardar(); }
      if (espera) await new Promise((ok) => setTimeout(ok, espera));
    }
    if (e.activa && !e.clientes.some((c) => !e.enviados[c.tel] && !['ya respondió', 'ya pidió por aquí', 'equipo'].includes(excluido(c.tel, ms)))) {
      e.activa = false; db.guardar(); await wa.avisarDueno(`🏁 Terminó la campaña: ya se le escribió a toda la lista.\n\n${resumen()}`);
    } else if (e.activa && n) await wa.avisarDueno(`📣 Campaña de hoy: salieron ${deHoy()} mensajes.\n\n${resumen()}`);
  } finally { enviando = false; }
  return n;
}

// Avisos de Meta sobre cada mensaje: entregado, leído o fallido
function alEstado(s) {
  const par = enviadoPorId(s?.id);
  if (!par) return;
  const orden = ['enviado', 'entregado', 'leido'], nuevo = { sent: 'enviado', delivered: 'entregado', read: 'leido', failed: 'error' }[s.status];
  if (!nuevo) return;
  const [tel, e] = par, codigo = s.errors?.[0]?.code;
  if (nuevo !== 'error' && orden.indexOf(nuevo) <= orden.indexOf(e.estado)) return;
  if (nuevo === 'error' && !vale.usado(tel)) vale.devolver(tel, null);
  e.estado = nuevo; if (codigo) e.codigo = codigo;
  db.guardar();
  if (nuevo === 'error' && GRAVES.has(codigo) && est().activa) return frenar(`Meta avisó un problema con la cuenta (${codigo}: ${String(s.errors[0].title || '').slice(0, 120)})`);
}

const esRespuesta = (boton) => boton === SI || boton === NO;
// Tocó uno de los botones. `contexto` = id del mensaje que respondió: sirve para saber su celular si WhatsApp lo oculta
async function responder(tel, boton, contexto) {
  const par = enviadoPorId(contexto), celular = par?.[0] || tel, acepta = boton === SI;
  const nombre = est().clientes.find((c) => c.tel === celular)?.nombre || '';
  if (par) { par[1].respuesta = acepta ? 'si' : 'no'; db.guardar(); }
  // Usar el vale no es aceptar promociones: eso se pregunta aparte, después de su compra (src/permiso.js)
  if (!acepta) {
    for (const t of new Set([tel, celular])) permiso.guardar(t, false, { origen: 'campaña a clientes antiguos', texto: textoPara(nombre || '{{1}}') });
    return wa.enviarTexto(tel, '💜 ¡Listo! No te enviaremos más promociones. Si algún día nos necesitas, escríbenos por aquí 🐾');
  }
  vale.heredar(tel, celular);
  const venta = require('./venta');
  if (!vale.vigente(tel)) return venta.mandarPromos(tel, vale.usado(tel) ? '💜 Ya usaste tu vale en un pedido anterior. ¡Gracias por volver!\n\n' : '💜 Tu vale ya venció, pero aún tienes nuestras promociones.\n\n');
  return venta.mandarPromos(tel, `💜 *¡Qué gusto tenerte de vuelta${nombre ? `, ${nombre}` : ''}!* `);
}

function resumen() {
  const e = est(), l = Object.values(e.enviados), n = (f) => l.filter(f).length;
  return [
    `Lista: ${e.clientes.length} · Enviados: ${n((x) => x.estado !== 'error')} · Con error: ${n((x) => x.estado === 'error')}`,
    `Entregados: ${n((x) => ['entregado', 'leido'].includes(x.estado))} · Leídos: ${n((x) => x.estado === 'leido')}`,
    `Usar su vale: ${n((x) => x.respuesta === 'si')} · No quieren: ${n((x) => x.respuesta === 'no')}`,
  ].join('\n');
}

async function plantilla() {
  const waba = await wa.cuentaWaba();
  const r = await wa.graph(`${waba}/message_templates?name=${PLANTILLA}&fields=name,status,category,rejected_reason`);
  return { waba, t: (r.data || []).find((x) => x.name === PLANTILLA) };
}
const ESTADO_PLANTILLA = { APPROVED: 'aprobada ✅', PENDING: 'en revisión ⏳', REJECTED: 'rechazada ❌', PAUSED: 'pausada ⛔', DISABLED: 'desactivada ⛔' };

// "campaña …" desde el número del dueño
async function comando(args) {
  const e = est(), que = (args[0] || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  if (que === 'parar' || que === 'pausar') { e.activa = false; e.motivo = 'la paraste tú'; db.guardar(); return '⏸️ Campaña parada. No saldrá ningún mensaje más hasta que escribas *campaña iniciar*.'; }
  if (que === 'plantilla') {
    const { waba, t } = await plantilla();
    if (t) return `El mensaje ya está en Meta: ${ESTADO_PLANTILLA[t.status] || t.status}${t.status === 'REJECTED' ? ` (${t.rejected_reason || 'sin motivo'})` : ''}.`;
    const muestra = await wa.subirMuestra(path.join(__dirname, '..', 'contenido', IMAGEN));
    await wa.graph(`${waba}/message_templates`, { method: 'POST', body: { name: PLANTILLA, language: IDIOMA, category: 'MARKETING', components: [
      { type: 'HEADER', format: 'IMAGE', example: { header_handle: [muestra] } },
      { type: 'BODY', text: TEXTO, example: { body_text: [['Rosa']] } },
      { type: 'BUTTONS', buttons: BOTONES.map((text) => ({ type: 'QUICK_REPLY', text })) },
    ] } });
    return '📨 Mandé el mensaje a Meta para que lo apruebe. Escribe *campaña* para ver si ya está. No se le envió nada a ningún cliente.';
  }
  if (que === 'prueba') {
    const cel = args.slice(1).join('').replace(/\D/g, '').replace(/^51(?=9\d{8}$)/, '');
    if (!/^9\d{8}$/.test(cel)) return 'Escríbelo con el celular de prueba. Ej: campaña prueba 987654321';
    const tel = `51${cel}`;
    if (esDelEquipo(tel)) return 'Ese es un número de dueño o del equipo: Zöe lo toma como comandos. Usa otro celular para la prueba.';
    const { t } = await plantilla();
    if (t?.status !== 'APPROVED') return `Todavía no se puede probar: el mensaje está ${t ? ESTADO_PLANTILLA[t.status] || t.status : 'sin crear. Escribe *campaña plantilla*'}.`;
    const r = await mandar(tel, 'Rosa');
    if (r?.error) return `❌ Meta no dejó enviar la prueba (${r.error.code || ''}): ${String(r.error.message || '').slice(0, 200)}`;
    e.probada = new Date().toISOString(); db.guardar();
    return `📱 Prueba enviada a ${cel}. Toca los botones como si fueras cliente.`;
  }
  if (que === 'iniciar') {
    if (!config.vale.activo) return 'Falta encender el vale de la campaña (VALE_ACTIVO).';
    if (!e.clientes.length) return 'Falta cargar la lista de clientes.';
    if (!e.probada) return 'Primero haz la prueba: campaña prueba 987654321';
    const { t } = await plantilla();
    if (t?.status !== 'APPROVED') return `Meta todavía no aprueba el mensaje (${t ? ESTADO_PLANTILLA[t.status] || t.status : 'sin crear'}).`;
    e.activa = true; delete e.motivo; db.guardar();
    return `🚀 Campaña encendida: hasta ${POR_DIA} clientes por día, desde las ${HORA_INICIO} a. m. Para frenarla, escribe *campaña parar*.`;
  }
  let meta;
  try {
    const { t } = await plantilla(), num = await wa.numeroMeta();
    meta = `Mensaje en Meta: ${t ? ESTADO_PLANTILLA[t.status] || t.status : 'sin crear'}\nCalidad del número: ${num.calidad} · Límite por día: ${num.limite}`;
  } catch (x) { meta = `No pude consultar a Meta: ${x.message}`; }
  return `📣 *Campaña a clientes antiguos*: ${e.activa ? 'encendida 🟢' : `apagada ⚪${e.motivo ? ` (${e.motivo})` : ''}`}\n${meta}\n\n${resumen()}\n\nComandos: campaña plantilla · campaña prueba 9XXXXXXXX · campaña iniciar · campaña parar`;
}

module.exports = { SI, NO, PLANTILLA, TEXTO, POR_DIA, cargar, revisar, alEstado, esRespuesta, responder, resumen, comando, excluido };
