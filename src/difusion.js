// Campaña para volver a hablar con los clientes de antes de Zöe: una plantilla con la imagen de su vale de S/ 10, a 100 por día.
//  · Nada sale solo: el dueño autoriza UN bloque de 100 con "campaña bloque 1"; al terminarlo se apaga. Se frena con "campaña parar".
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
  const clientes = (Array.isArray(lista) ? lista : []).map((x) => ({ tel: String(x?.tel || '').replace(/\D/g, ''), nombre: String(x?.nombre || '').replace(/\s+/g, ' ').trim().slice(0, 40), bloque: Number(x?.bloque) || 0, agencia: Number(x?.agencia) || 0 }))
    .filter((x) => /^519\d{8}$/.test(x.tel) && x.nombre && Number.isInteger(x.bloque) && x.bloque > 0 && !vistos.has(x.tel) && vistos.add(x.tel));
  est().clientes = clientes; db.guardar();
  return clientes.length;
}

// Hasta qué bloque sirve este mensaje: agradece una compra. Del 17 en adelante (por confirmar y no recogieron) no se envía hasta que tengan su propio mensaje aprobado
const CON_MENSAJE = 16;
const delBloque = (n) => est().clientes.filter((c) => c.bloque === n);
// Agencia Shalom (id de contenido/agencias-shalom.json) donde recogió su última compra, o 0. Solo las reconocidas sin dudas; se le pregunta, no se da por hecha
const agenciaDe = (tel) => est().clientes.find((c) => c.tel.slice(-9) === String(tel || '').replace(/\D/g, '').slice(-9))?.agencia || 0;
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
  return wa.avisarDueno(`⛔ Frené la campaña: ${motivo}. No saldrá ningún mensaje más hasta que lo autorices otra vez con *campaña bloque ${e.bloque || 1}*.`);
}

let enviando = false;
// Se llama cada 10 minutos. Completa los 100 del día; si el servidor se reinicia a medias, sigue donde quedó
async function revisar(ms = Date.now(), espera = config.dryRun ? 0 : 1500) {
  const e = est(), hoy = hoyLima(ms), hora = new Date(ms - 5 * 3600e3).getUTCHours();
  if (!e.activa || !e.bloque || e.bloque > CON_MENSAJE || enviando || hora < HORA_INICIO || hora >= HORA_FIN) return 0;
  const deHoy = () => Object.values(e.enviados).filter((x) => x.dia === hoy).length;
  const cupo = POR_DIA - deHoy();
  if (cupo <= 0) return 0;
  enviando = true;
  let n = 0, seguidos = 0;
  try {
    for (const { tel, nombre } of delBloque(e.bloque)) {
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
    // Recorrió todo el bloque: se apaga. El siguiente necesita otro comando. (Si se acabó el cupo del día, sigue mañana con el mismo bloque)
    if (e.activa && !delBloque(e.bloque).some((c) => !excluido(c.tel, ms))) {
      const saltados = delBloque(e.bloque).filter((c) => !e.enviados[c.tel]).length, sigue = e.bloque < CON_MENSAJE && e.clientes.some((c) => c.bloque === e.bloque + 1);
      e.activa = false; db.guardar();
      await wa.avisarDueno(`🏁 Terminó el *bloque ${e.bloque}*: salieron ${deHoy()} mensajes hoy${saltados ? ` y salté a ${saltados} (están conversando, ya pidieron o no quieren promociones)` : ''}.\n\n${resumen()}\n\n${sigue ? `No saldrá nada más hasta que escribas *campaña bloque ${e.bloque + 1}*.` : 'Era el último bloque con mensaje aprobado.'}`);
    }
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

const celularDe = (contexto) => enviadoPorId(contexto)?.[0] || '';
function anotar(tel, respuesta) { const x = est().enviados[tel]; if (x) { x.respuesta = respuesta; db.guardar(); } }
const esRespuesta = (boton) => boton === SI || boton === NO;
// Tocó uno de los botones. `contexto` = id del mensaje que respondió: sirve para saber su celular si WhatsApp lo oculta
async function responder(tel, boton, contexto) {
  const par = enviadoPorId(contexto), celular = par?.[0] || tel, acepta = boton === SI;
  const nombre = est().clientes.find((c) => c.tel === celular)?.nombre || est().pruebas?.[tel] || '';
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
    `Usar su vale: ${n((x) => x.respuesta === 'si')} · No quieren: ${n((x) => x.respuesta === 'no')} · No les funcionó: ${n((x) => x.respuesta === 'no le funcionó')}`,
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
  if (que === 'parar' || que === 'pausar') { e.activa = false; e.motivo = 'la paraste tú'; db.guardar(); return '⏸️ Campaña parada. No saldrá ningún mensaje más hasta que autorices un bloque.'; }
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
  // "campaña prueba 5008" (el celular de ese pedido) o "campaña prueba 987654321": solo a ese celular, no cuenta como envío
  if (que === 'prueba') {
    const num = args.slice(1).join('').replace(/\D/g, ''), ped = /^\d{4,6}$/.test(num) ? db.pedido(num) : null;
    const cel = num.replace(/^51(?=9\d{8}$)/, '');
    if (!ped && !/^9\d{8}$/.test(cel)) return 'Escríbelo con el número de un pedido de prueba o con el celular. Ej: campaña prueba 987654321';
    const tel = ped ? ped.telefono : `51${cel}`, nombre = String(ped?.nombre || '').trim().split(/\s+/)[0] || 'Rosa';
    if (esDelEquipo(tel)) return 'Ese es un número de dueño o del equipo: Zöe lo toma como comandos. Usa otro celular para la prueba.';
    // Si escribió hace menos de 24 h, el mismo mensaje sale como respuesta normal, sin esperar a que Meta apruebe la plantilla
    const libre = wa.puedeTextoLibre(tel);
    if (!libre) {
      const { t } = await plantilla();
      if (t?.status !== 'APPROVED') return `Ese celular no le ha escrito a Zöe en las últimas 24 horas, y el mensaje está ${t ? ESTADO_PLANTILLA[t.status] || t.status : 'sin crear en Meta'}. Escríbele *hola* a Zöe desde ese celular y repite la prueba.`;
    }
    const antes = vale.de(tel);
    if (antes?.origen !== 'campaña') { vale.devolver(tel, null); vale.dar(tel); if (antes?.pedido) vale.de(tel).pedido = antes.pedido; } // ve lo mismo que un cliente antiguo
    (e.pruebas ||= {})[tel] = nombre;
    const r = libre
      ? await wa.enviarJunto(tel, textoPara(nombre), { foto: info.urlImagen(IMAGEN), botones: [[SI, BOTONES[0]], [NO, BOTONES[1]]] })
      : await wa.enviarPlantilla(tel, PLANTILLA, IDIOMA, [nombre], [SI, NO], info.urlImagen(IMAGEN));
    if (r?.error) { vale.devolver(tel, antes); return `❌ No se pudo enviar la prueba (${r.error.code || ''}): ${String(r.error.message || '').slice(0, 200)}`; }
    if (!libre) e.probada = new Date().toISOString(); // para autorizar un bloque hace falta probar la plantilla de verdad
    db.guardar();
    const pausa = db.get().pausas?.[tel];
    return `📱 Prueba enviada${ped ? ` al celular del #${ped.numero}` : ` a ${cel}`}. Toca los botones como si fueras cliente.${vale.usado(tel) ? '\n⚠️ Ese celular ya usó su vale: verá los precios normales.' : ''}${pausa && Date.parse(pausa) > Date.now() ? '\n⚠️ Zöe está en pausa en ese chat porque alguien respondió desde la app. Escribe *#zoe* en ese chat para reactivarla.' : ''}`;
  }
  if (que === 'iniciar') return 'Ahora se autoriza bloque por bloque. Ej: campaña bloque 1';
  if (que === 'bloque') {
    const n = Number(args[1]), ultimo = Math.max(0, ...e.clientes.map((c) => c.bloque));
    if (n > CON_MENSAJE) return `🔒 Desde el bloque ${CON_MENSAJE + 1} falta aprobar su mensaje: son clientes por confirmar o que no recogieron. No se envió nada.`;
    if (!config.vale.activo) return 'Falta encender el vale de la campaña (VALE_ACTIVO).';
    if (!ultimo) return 'Falta cargar la lista de clientes.';
    if (args.length !== 2 || !delBloque(n).length) return `Dime qué bloque autorizas, del 1 al ${ultimo}. Ej: campaña bloque 1`;
    if (e.activa) return e.bloque === n ? `El bloque ${n} ya está autorizado.` : `Todavía está saliendo el bloque ${e.bloque}. Espera a que termine o escribe *campaña parar*.`;
    if (!e.probada) return 'Primero haz la prueba con el mensaje ya aprobado por Meta: campaña prueba 987654321';
    const quedan = delBloque(n).filter((c) => !excluido(c.tel, Date.now())).length;
    if (!quedan) return `En el bloque ${n} ya no queda nadie por escribirle.`;
    const { t } = await plantilla();
    if (t?.status !== 'APPROVED') return `Meta todavía no aprueba el mensaje (${t ? ESTADO_PLANTILLA[t.status] || t.status : 'sin crear'}).`;
    e.activa = true; e.bloque = n; delete e.motivo; db.guardar();
    return `🚀 Autorizaste el *bloque ${n}*: ${quedan} clientes. Sale entre ${HORA_INICIO} a. m. y 8 p. m., máximo ${POR_DIA} por día; si ahora está fuera de ese horario, sale en el próximo. Solo este bloque. Para frenarlo: *campaña parar*.`;
  }
  let meta;
  try {
    const { t } = await plantilla(), num = await wa.numeroMeta();
    meta = `Mensaje en Meta: ${t ? ESTADO_PLANTILLA[t.status] || t.status : 'sin crear'}\nCalidad del número: ${num.calidad} · Límite por día: ${num.limite}`;
  } catch (x) { meta = `No pude consultar a Meta: ${x.message}`; }
  return `📣 *Campaña a clientes antiguos*: ${e.activa ? `saliendo el bloque ${e.bloque} 🟢` : `apagada ⚪${e.motivo ? ` (${e.motivo})` : ''}`}\n${meta}\n\n${resumen()}\n\nComandos: campaña plantilla · campaña prueba 9XXXXXXXX · campaña bloque 1 · campaña parar`;
}

module.exports = { agenciaDe, celularDe, anotar, SI, NO, PLANTILLA, TEXTO, POR_DIA, cargar, revisar, alEstado, esRespuesta, responder, resumen, comando, excluido };
