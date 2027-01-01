// Páginas públicas que Meta pide para la Revisión de la app:
// política de privacidad y cómo borrar tus datos.
const pagina = (titulo, cuerpo) => `<!doctype html><html lang="es"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${titulo}</title>
<style>body{font-family:system-ui,sans-serif;max-width:720px;margin:2rem auto;padding:0 1rem;line-height:1.5;color:#222}</style>
</head><body>${cuerpo}</body></html>`;

module.exports = (app) => {
  app.get('/privacidad', (req, res) => res.send(pagina('Política de privacidad – ZÖE-PET', `
<h1>Política de privacidad – ZÖE-PET 🐾</h1>
<p><b>Responsable:</b> KAYROS GLOBAL HOLDING S.A.C. (RUC 20614843854), Av. Guardia Civil 881, San Isidro, Lima, Perú. Marca ZÖE-PET.</p>
<h2>Qué datos usamos</h2>
<p>Cuando nos escribes por WhatsApp para comprar, guardamos tu nombre, número de WhatsApp, DNI, dirección de entrega, los mensajes del pedido y los datos de tu pago (nombre del titular y monto).</p>
<h2>Para qué</h2>
<p>Para atender tu pedido: confirmar el pago, coordinar la entrega con el courier o la agencia Shalom, enviarte el seguimiento y darte la guía de uso del producto. Solo si lo aceptas, también te enviamos promociones y códigos de descuento por WhatsApp; puedes dejar de recibirlos cuando quieras escribiendo "no quiero promociones". Si participas en un sorteo, usamos la foto que nos envías para validar tu participación, y solo la publicamos en nuestras redes si nos das permiso. No vendemos ni compartimos tus datos con terceros, salvo con la empresa de envío para entregar tu pedido.</p>
<h2>Cuánto tiempo</h2>
<p>Guardamos los datos mientras sean necesarios para el pedido, garantías y obligaciones tributarias.</p>
<h2>Tus derechos</h2>
<p>Puedes pedir ver, corregir o borrar tus datos (Ley N.° 29733) escribiéndonos por WhatsApp al +51 904 880 076. Ver <a href="/eliminar-datos">cómo eliminar tus datos</a>.</p>
`)));
  app.get('/eliminar-datos', (req, res) => res.send(pagina('Eliminar mis datos – ZÖE-PET', `
<h1>Eliminar mis datos – ZÖE-PET</h1>
<p>Para borrar tus datos, escríbenos por WhatsApp al <b>+51 904 880 076</b> con el mensaje <b>"BORRAR MIS DATOS"</b>. Los eliminaremos en un plazo máximo de 7 días y te confirmaremos por el mismo chat.</p>
`)));
};
