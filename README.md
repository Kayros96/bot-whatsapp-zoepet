# Bot de WhatsApp: verifica Yapes y envía el tracking solo

Hace lo mismo que el bot del video:

1. **Pedido en Shopify** → el bot lo guarda.
2. **El cliente escribe al WhatsApp** con su número de pedido → el bot le responde con el monto y tu número de Yape.
3. **Llega el Yape** → tu celular Android reenvía la notificación *real* de Yape al bot. El bot la empareja con el pedido (por monto y nombre), lo marca como pagado en Shopify y le confirma al cliente. Una captura de pantalla **nunca** confirma un pago, así que las capturas falsas no funcionan.
4. **Despachas** → el bot le manda al cliente el código de seguimiento:
   - **Aliclik**: automático, si Aliclik pone el tracking en el pedido de Shopify.
   - **Shalom**: le escribes al bot desde tu WhatsApp `shalom 1001 CODIGO CLAVE` y él se lo manda al cliente.
5. Si llega un Yape que no cuadra con ningún pedido, **te avisa a ti** para que lo asignes.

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
| `pendientes` | Pedidos esperando Yape |
| `pagos` | Yapes que el bot no supo a qué pedido van |
| `asignar 1 1005` | Asigna el Yape nº 1 de esa lista al pedido #1005 |
| `pagado 1005` | Confirmas a mano un pago |
| `shalom 1005 CODIGO CLAVE` | Manda el tracking de Shalom al cliente |
| `aliclik 1005 CODIGO URL` | Manda el tracking de Aliclik a mano |
| `pedido 1005` | Ver estado del pedido |

## Archivos

- `src/bot.js` — toda la lógica (mensajes, pagos, tracking, comandos)
- `src/yape.js` — lee la notificación de Yape
- `src/whatsapp.js` — envía mensajes por WhatsApp
- `src/shopify.js` — pedidos y "marcar pagado" en Shopify
- `src/index.js` — el servidor (webhooks)
- `test/simulacion.js` — prueba todo el flujo sin WhatsApp real
