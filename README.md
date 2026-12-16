# Bot de WhatsApp de ZÖE-PET: cobra adelantos, verifica Yapes y envía guías

## Cómo funciona

1. **El cliente compra en Shopify** y la página lo manda al WhatsApp. Escribe su número de pedido.
2. **El bot le pide el adelanto de S/ 20** (se descuenta del total) y le manda el QR. Según su dirección le explica el envío:
   - **Contraentrega (Aliclik)** si su zona está en `COBERTURA_CONTRAENTREGA`: el resto lo paga al courier.
   - **Shalom** si no hay cobertura: tiene S/ 8 de descuento por el flete, que paga en la agencia.
3. **Llega el Yape**: tu Android reenvía la notificación *real* al bot y el bot confirma el adelanto. Una captura sola **nunca** confirma un pago, pero se guarda como comprobante y la ves en el panel.
4. **Contraentrega:** el pedido aparece en *Subir a Aliclik*. Descargas el Excel, lo subes a Aliclik y tocas "Ya lo subí". El bot avisa al cliente cuánto pagará al courier. No hay guía; Aliclik hace el resto.
5. **Shalom:** el bot pregunta la agencia. Cuando despachas, le mandas al bot la **foto de la guía** con el número de pedido (o la subes en el panel). El cliente recibe la guía y el saldo a pagar (total − 20 − 8). Cuando llega a la agencia y yapea el saldo, el bot le manda la **clave de recojo** (por defecto, los 4 últimos dígitos de su celular).
6. Si dos personas pagan el mismo monto y el nombre no coincide, el bot pregunta el **titular del Yape**. Si no cuadra, te avisa a ti.

**Saldos Shalom:** promo 1 (S/ 100) → S/ 72 · promo 2 (S/ 120) → S/ 92 · promo 3 (S/ 150) → S/ 122.

## Panel web

`https://TU-SERVIDOR/panel?clave=PANEL_CLAVE`, pensado para usarlo desde el celular. Tiene pestañas: Por cobrar · Elegir envío · Subir a Aliclik (con Excel) · Enviar Shalom (subir guía) · Esperando saldo · En camino · Yapes sin asignar · Todos.

## Lo que necesitas

| Qué | Para qué |
|---|---|
| El número del bot: **904 880 076** (el mismo del Yape) | Para usarlo con el bot **y** seguir usándolo en tu celular, ese número tiene que estar en **WhatsApp Business** (no en WhatsApp normal) y conectarse a la API con la opción **"coexistencia"** de Meta. Así ves los chats en tu celular y el bot responde a la vez. |
| Tu **Android** con el Yape de **empresa** instalado, siempre prendido y con internet | Reenvía las notificaciones de Yape al bot. |
| La app **MacroDroid** (gratis en Play Store) en ese Android | Es la que reenvía las notificaciones. |
| Un servidor para el bot (Railway, Render, o un VPS) | El bot tiene que estar encendido 24/7. Elige uno con **disco persistente** para que no se borre `data/db.json`. |
| Node.js 18 o más nuevo | Para correr el bot. |

## Paso 1 — WhatsApp Cloud API (Meta)

1. Entra a <https://developers.facebook.com>, crea una app de tipo **Business** y agrega el producto **WhatsApp**.
2. Agrega el número **904 880 076**. Si ya lo usas en WhatsApp Business, elige la opción de conectar un número de la **app WhatsApp Business** (coexistencia): escaneas un código QR desde la app y conservas tus chats.
3. Copia el **Phone number ID** → `WA_PHONE_NUMBER_ID`.
4. Crea un **token permanente** (usuario del sistema en Business Manager con permiso `whatsapp_business_messaging`) → `WA_TOKEN`.
5. En *Configuración de la app → Básica* copia el **App secret** → `WA_APP_SECRET`.
6. En *WhatsApp → Configuración → Webhook*: URL `https://TU-SERVIDOR/whatsapp`, token de verificación = lo que pusiste en `WA_VERIFY_TOKEN`. Suscríbete al campo **messages**.
7. **Plantilla** (para avisos cuando el cliente no te escribió en las últimas 24 h): en *Plantillas de mensajes* crea una de categoría **Utilidad**, nombre `aviso_pedido`, idioma Español, con el cuerpo:
   `Hola, tenemos una novedad de tu pedido: {{1}}`

## Paso 2 — Shopify

1. *Configuración → Notificaciones → Webhooks*, crea dos (formato JSON):
   - **Creación de pedido** → `https://TU-SERVIDOR/shopify/pedido`
   - **Creación de preparación de pedido (fulfillment)** → `https://TU-SERVIDOR/shopify/envio`
   Abajo aparece la clave de firma → `SHOPIFY_WEBHOOK_SECRET`.
2. Para que el bot marque pedidos como pagados: crea una app personalizada con permiso **write_orders** y copia su token de Admin API → `SHOPIFY_ADMIN_TOKEN`. (Si no lo pones, todo funciona igual pero el pago lo marcas tú en Shopify.)
3. En tu checkout, deja **Yape** como método de pago manual y pide el **teléfono** obligatorio.

## Paso 3 — MacroDroid en tu Android (el "ojo" del bot sobre Yape)

1. Instala MacroDroid y dale permiso de **acceso a notificaciones**. Desactiva el ahorro de batería para MacroDroid.
2. Crea una macro:
   - **Disparador**: *Notificación recibida* → app **Yape** (o Yape Empresa) → cualquier contenido.
   - **Acción**: *Solicitud HTTP* →
     - Método: **POST**
     - URL: `https://TU-SERVIDOR/yape?clave=TU_YAPE_WEBHOOK_SECRET`
     - Tipo de contenido: `application/json`
     - Cuerpo: `{"titulo":"[notification_title]","texto":"[notification]"}`
3. Prueba: pídele a alguien que te yapee S/ 1. En tu WhatsApp personal te llegará el aviso del bot.

> El bot entiende avisos de **Yape** ("te envió un pago por S/ ...") y avisos tipo **"Recibiste S/ ... de ..."** (Plin, BBVA, Interbank). Si también quieres que vea los depósitos a las cuentas BBVA/Interbank de la empresa, crea otra macro igual con la app del banco como disparador.
>
> **Montos repetidos:** tu notificación de Yape trae el nombre completo de quien paga (ej. *"Yape! ELVIS VALENCIA te envió un pago por S/ 92"*). Si el nombre coincide con el del pedido, se confirma solo. Si hay dos pedidos de S/ 92 y el nombre no coincide con ninguno, el bot le pregunta al cliente el **nombre del titular del Yape** con el que pagó y solo confirma si cuadra con un pago real. Si no cuadra, te avisa a ti.
>
> ✅ Probado con el formato real de tu notificación: título *"Confirmación de Pago"* y texto *"Yape! NOMBRE te envió un pago por S/ 92"*.
>
> ⚠️ **El Yape tiene que estar en el Android.** El iPhone no deja que otras apps lean las notificaciones, y Yape solo funciona en un celular a la vez.

## Paso 4 — Instalar y encender

```bash
npm install
cp .env.example .env     # y llena tus datos
npm test                 # simula todo sin enviar nada real
npm start
```

## Comandos para ti (desde tu WhatsApp personal = `OWNER_PHONE`)

| Escribe | Qué hace |
|---|---|
| 📷 foto de la guía con texto `1002` | Envía la guía Shalom al cliente y le cobra el saldo |
| `pendientes` | Quién debe un Yape (adelanto o saldo) |
| `pagos` / `asignar 1 1005` | Yapes sin dueño / asignarlos |
| `pagado 1005` | Confirmas a mano el pago que espera el pedido |
| `aliclik 1005` / `shalom 1005` | Eliges el tipo de envío |
| `subir` / `subido 1005 1006` | Lista para Aliclik / marcar como subidos |
| `clave 1005 4521` | Cambiar la clave de recojo |
| `entregado 1005` | Pedido entregado |
| `pedido 1005` | Ver un pedido |

## Archivos

- `src/bot.js` — toda la lógica (mensajes, pagos, tracking, comandos)
- `src/yape.js` — lee la notificación de Yape
- `src/whatsapp.js` — envía mensajes por WhatsApp
- `src/shopify.js` — pedidos, etiquetas y "marcar pagado" en Shopify
- `src/panel.js` — el panel web
- `src/index.js` — el servidor (webhooks)
- `test/simulacion.js` — prueba todo el flujo sin WhatsApp real
