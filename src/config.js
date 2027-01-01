// Carga variables desde .env (sin dependencias extra)
const fs = require('fs');
const path = require('path');

const envPath = path.join(__dirname, '..', '.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

const e = process.env;
module.exports = {
  port: Number(e.PORT || 3000),
  publicUrl: (e.PUBLIC_URL || '').replace(/\/$/, ''),
  qrImagen: e.QR_IMAGEN === undefined ? 'assets/qr-yape.png' : e.QR_IMAGEN,
  dryRun: e.DRY_RUN === 'true',
  pausaHumanoHoras: Number(e.PAUSA_HUMANO_HORAS || 12),
  dataFile: e.DATA_FILE || path.join(__dirname, '..', 'data', 'db.json'),
  get guiasDir() { return path.join(path.dirname(this.dataFile), 'guias'); },
  wa: {
    token: e.WA_TOKEN || '',
    phoneNumberId: e.WA_PHONE_NUMBER_ID || '',
    verifyToken: e.WA_VERIFY_TOKEN || '',
    appSecret: e.WA_APP_SECRET || '',
    appId: e.WA_APP_ID || '',
    configId: e.WA_CONFIG_ID || '',
    businessId: e.WA_BUSINESS_ID || '',
    template: e.WA_TEMPLATE_AVISO || '',
    templateLang: e.WA_TEMPLATE_IDIOMA || 'es',
  },
  // Reglas de venta
  adelanto: Number(e.ADELANTO || 20),
  shalomCorteHora: Number(e.SHALOM_CORTE_HORA || 17), // seña confirmada antes de esta hora (Lima): sale hoy por Shalom; después, mañana a primera hora
  shalomFeriados: (e.SHALOM_FERIADOS || '').split(',').map((x) => x.trim()).filter(Boolean), // días sin envíos además del domingo, ej. 2027-01-01,2027-04-01
  // Cuánto espera Zöe antes de responder cuando el cliente manda sus datos en varios mensajes seguidos
  esperaDatosMs: Number(e.ESPERA_DATOS_MS ?? 7000),
  descuentoShalom: Number(e.DESCUENTO_SHALOM || 8),
  // Recordatorio del día de reparto (contraentrega Lima): hora en que se envía y franja del motorizado
  recordatorioHora: Number(e.RECORDATORIO_HORA || 9),
  franjaReparto: e.FRANJA_REPARTO || '11:00 am y 6:00 pm',
  // Clientes que vuelven: descuento por mandar foto/video de su engreído, y página de Facebook
  descuentoRecompra: Number(e.DESCUENTO_RECOMPRA || 10),
  // Vale para antiguos clientes de Shalom (src/vale.js). Apagado hasta que se apruebe la campaña.
  // Preguntar a todo el que compra si quiere recibir promociones (src/permiso.js). Interruptor aparte del vale.
  preguntaPromos: e.PREGUNTA_PROMOS === 'true',
  vale: { activo: e.VALE_ACTIVO === 'true', codigo: e.VALE_CODIGO || 'ZOE10', monto: Number(e.VALE_MONTO || 10), hasta: e.VALE_HASTA || '',
    nuevos: e.VALE_NUEVOS === 'true',
    // Clientes de antes de Zöe: huellas de sus celulares, 10 letras cada una, pegadas (scripts/huellas.js). Nunca los números: el repositorio es público
    antiguos: new Set(String(e.VALE_ANTIGUOS || '').match(/[0-9a-f]{10}/g) || []), sal: e.VALE_ANTIGUOS_SAL || '' },
  // Sorteo para clientes que ya compraron (src/sorteo.js). `fecha` es el texto que lee el cliente; `hasta`, el último día para participar (AAAA-MM-DD).
  sorteo: { activo: e.SORTEO_ACTIVO === 'true', fecha: e.SORTEO_FECHA || 'jueves 25 de febrero de 2027', hasta: e.SORTEO_HASTA || '2027-02-24' },
  // Libro digital de regalo (src/libro.js). El PDF va en contenido/ con este nombre. Precio tachado: solo si de verdad se vende a ese precio (0 = no se muestra).
  libro: { activo: e.LIBRO_ACTIVO === 'true', archivo: e.LIBRO_ARCHIVO || 'libro-primeros-auxilios.pdf.cifrado', clave: e.LIBRO_CLAVE || '', precio: Number(e.LIBRO_PRECIO) || 0, hora: Number(e.LIBRO_HORA ?? 20) },
  facebookUrl: e.FACEBOOK_URL || 'https://www.facebook.com/share/1GGZi7fqHF/',
  // Lectura automática de la guía Shalom (flete y código) con Claude. Opcional: sin clave se escribe el flete a mano.
  anthropicKey: e.ANTHROPIC_API_KEY || e.IA_API_KEY || '',
  modeloGuia: e.MODELO_GUIA || 'claude-opus-5-5',
  // Ciudades/provincias/distritos con contraentrega (Aliclik), separados por coma. Vacío = decides tú por pedido.
  cobertura: (e.COBERTURA_CONTRAENTREGA || '').split(',').map((x) => x.trim()).filter(Boolean),
  // Horas (Lima) en que te llega el resumen por WhatsApp, ej "9,14,19". Vacío = sin resumen automático.
  cargaHora: Number(e.CARGA_HORA ?? 21),
  resumenHoras: (e.RESUMEN_HORAS || '9,14,19').split(',').map((x) => Number(x.trim())).filter((x) => x >= 0 && x < 24),
  // URL de la hoja de Google (Apps Script) para registrar pedidos. Vacío = desactivado.
  sheetsUrl: e.SHEETS_WEBHOOK_URL || '',
  // Zonas que en tu Excel cuentan como "Mañana – Lima" (el resto de contraentrega es "Tarde – Provincia")
  zonasManana: (e.ZONAS_MANANA || 'Lima,Callao').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean),
  // Excel de clientes en Drive: la hoja lee /clientes.csv?clave=… Vacío = desactivado.
  clientesClave: e.CLIENTES_CLAVE || '',
  // Para cargar la lista de la campaña (src/difusion.js). Vacío = nadie puede cargarla.
  difusionClave: e.DIFUSION_CLAVE || '',
  panelClave: e.PANEL_CLAVE || '',
  ownerPhone: (e.OWNER_PHONE || '').replace(/\D/g, ''),
  // Celulares del equipo que también pueden mandar guías y comandos al bot (separados por coma, con 51)
  equipo: (e.EQUIPO_TELEFONOS || '').split(',').map((x) => x.replace(/\D/g, '')).filter(Boolean),
  tienda: e.NOMBRE_TIENDA || 'ZÖE-PET',
  // Cómo se presenta el bot con los clientes
  asesora: e.NOMBRE_ASESORA || 'Zöe',
  yape: {
    numero: e.YAPE_NUMERO || '',
    titular: e.YAPE_TITULAR || '',
    otrosDatos: (e.DATOS_TRANSFERENCIA || '').replace(/\\n/g, '\n'),
    secret: e.YAPE_WEBHOOK_SECRET || '',
    horasPendiente: Number(e.HORAS_PEDIDO_PENDIENTE || 72),
  },
  shopify: {
    tienda: e.SHOPIFY_TIENDA || '',
    token: e.SHOPIFY_ADMIN_TOKEN || '',
    webhookSecret: e.SHOPIFY_WEBHOOK_SECRET || '',
    marcarPagado: e.SHOPIFY_MARCAR_PAGADO !== 'false',
  },
};
