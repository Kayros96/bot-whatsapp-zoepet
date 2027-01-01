// Panel web: ver pedidos, subir guías de Shalom, lista para Aliclik, asignar Yapes.
// Se entra con https://TU-SERVIDOR/panel?clave=PANEL_CLAVE (queda guardado en el navegador).
const crypto = require('crypto');
const config = require('./config');
const db = require('./db');
const bot = require('./bot');

function claveOk(req) {
  const dada = req.get('x-clave') || req.query.clave || (req.get('cookie') || '').match(/panel=([^;]+)/)?.[1] || '';
  const a = Buffer.from(decodeURIComponent(dada)), b = Buffer.from(config.panelClave);
  return config.panelClave && a.length === b.length && crypto.timingSafeEqual(a, b);
}
const proteger = (req, res, next) => (claveOk(req) ? next() : res.status(401).send('Clave incorrecta. Entra con /panel?clave=TU_CLAVE'));

const csv = (filas) => {
  if (!filas.length) return '';
  const cols = Object.keys(filas[0]);
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  return '\ufeff' + [cols.join(','), ...filas.map((f) => cols.map((c) => esc(f[c])).join(','))].join('\r\n');
};

module.exports = function panel(app) {
  // PDF de pedidos a cargar (Lima / Provincia, promos X1 X2 X3)
  app.get('/panel/carga.pdf', proteger, async (req, res) => {
    const bot = require('./bot');
    const fecha = new Date().toLocaleString('es-PE', { timeZone: 'America/Lima' });
    const pdf = await require('./cargaPdf').generar(bot.filasCarga(), { tienda: config.tienda, fecha });
    res.type('application/pdf').send(pdf);
  });

  // Lo que Zöe no supo responder (para ir mejorándola)
  app.get('/panel/preguntas', proteger, (req, res) => res.json((db.get().preguntas || []).slice(-100)));

  app.get('/panel', proteger, (req, res) => {
    if (req.query.clave) res.set('Set-Cookie', `panel=${encodeURIComponent(req.query.clave)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=31536000`);
    res.type('html').send(HTML);
  });

  app.get('/api/panel', proteger, (_req, res) => {
    res.json({
      tienda: config.tienda,
      pedidos: db.todos().map((p) => ({
        ...p, estadoTexto: bot.ESTADOS[p.estado], espera: bot.montoEsperado(p),
        saldoShalom: bot.saldoShalom(p), saldoContraentrega: bot.saldoContraentrega(p),
      })),
      pagosSinPedido: db.get().pagosSinPedido,
    });
  });

  app.get('/api/aliclik.csv', proteger, (_req, res) => {
    const filas = db.todos().filter((p) => p.estado === 'por_subir_aliclik').map(bot.filaAliclik);
    res.set('Content-Disposition', `attachment; filename="aliclik-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.type('text/csv').send(csv(filas));
  });

  app.post('/api/accion', proteger, async (req, res) => {
    const { accion, numero, indice } = req.body || {};
    const p = numero && db.pedido(numero);
    try {
      if (accion === 'asignar') {
        const d = db.get();
        if (!p || !d.pagosSinPedido[indice]) return res.status(400).json({ error: 'Datos inválidos' });
        const [pago] = d.pagosSinPedido.splice(indice, 1);
        db.guardar();
        await bot.confirmarPago(p, pago, 'asignado en el panel');
      } else if (!p) return res.status(404).json({ error: 'Pedido no encontrado' });
      else if (accion === 'pagado') {
        if (bot.montoEsperado(p) === null) return res.status(400).json({ error: 'Ese pedido no espera pagos' });
        await bot.confirmarAMano(p, 'manual (panel)');
      } else if (accion === 'aliclik' || accion === 'shalom') await bot.elegirEnvio(p, accion);
      else if (accion === 'subido') await bot.marcarEnAliclik(p);
      else if (accion === 'entregado') await bot.marcarEntregado(p);
      else if (accion === 'cancelar') { p.estado = 'cancelado'; db.guardarPedido(p); }
      else return res.status(400).json({ error: 'Acción desconocida' });
      res.json({ ok: true });
    } catch (e) { console.error(e); res.status(500).json({ error: e.message }); }
  });

  // La hoja de Google avisa cuando tu personal cambia Canal o Estado
  // La hoja de Google entra con la clave de su propia URL (SHEETS_WEBHOOK_URL ...?clave=X) o con la del panel
  const claveHoja = (() => { try { return new URL(config.sheetsUrl).searchParams.get('clave') || ''; } catch { return ''; } })();
  const protegerHoja = (req, res, next) => (claveHoja && (req.get('x-clave') || req.query.clave) === claveHoja ? next() : proteger(req, res, next));
  app.post('/api/hoja', protegerHoja, async (req, res) => {
    const { pedido, canal, estado, flete } = req.body || {};
    const p = db.pedido(pedido);
    if (!p) return res.status(404).json({ error: 'Pedido no encontrado' });
    try {
      const tipo = /shalom/i.test(canal || '') ? 'shalom' : /contraentrega|mañana|tarde/i.test(canal || '') ? 'aliclik' : null;
      if (tipo && tipo !== p.tipoEnvio && ['por_definir_envio', 'por_subir_aliclik', 'por_enviar_shalom'].includes(p.estado)) {
        if (p.estado !== 'por_definir_envio') p.estado = 'por_definir_envio';
        await bot.elegirEnvio(p, tipo);
      }
      // Columna "Costo envío": en Shalom es el flete de la guía (cambia el saldo); en contraentrega, la tarifa del courier
      if (Number(flete) > 0 && p.tipoEnvio === 'shalom' && Number(flete) !== Number(p.flete)) await bot.cambiarFlete(p, Number(flete));
      if (Number(flete) > 0 && p.tipoEnvio === 'aliclik') { p.tarifaCourier = Number(flete); db.guardarPedido(p); }
      // "Cargado" (subido a Aliclik) o "Enviado" en un pedido contraentrega → aviso de 24 h (una sola vez)
      if (['Cargado', 'Enviado'].includes(estado) && (p.estado === 'por_subir_aliclik' || (p.estado === 'en_aliclik' && !p.aliclik?.avisado))) await bot.marcarEnAliclik(p);
      if (estado === 'Recogido' && !['entregado', 'cancelado'].includes(p.estado)) await bot.marcarEntregado(p);
      if (estado === 'Cancelado') { p.estado = 'cancelado'; db.guardarPedido(p); }
      if (estado === 'Devuelto') { p.estado = 'devuelto'; p.devuelto = new Date().toISOString(); db.guardarPedido(p); }
      res.json({ ok: true, estado: p.estado });
    } catch (e) { console.error(e); res.status(500).json({ error: e.message }); }
  });

  app.post('/api/guia', proteger, async (req, res) => {
    const { numero, codigo, clave, foto, flete } = req.body || {};
    const p = db.pedido(numero);
    if (!p) return res.status(404).json({ error: 'Pedido no encontrado' });
    try {
      let archivo;
      if (foto) {
        const m = String(foto).match(/^data:image\/(png|jpe?g);base64,(.+)$/);
        if (!m) return res.status(400).json({ error: 'La foto debe ser JPG o PNG' });
        archivo = bot.guardarFoto(Buffer.from(m[2], 'base64'), m[1] === 'png' ? 'png' : 'jpg');
      }
      const r = await bot.enviarGuia(p, { foto: archivo, flete: flete || undefined, codigo: codigo || undefined, clave: clave || undefined });
      res.json({ ok: true, mensaje: bot.resumenGuia(p, r), flete: r?.flete });
    } catch (e) { console.error(e); res.status(500).json({ error: e.message }); }
  });
};

const HTML = `<!DOCTYPE html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Panel del bot</title>
<style>
:root{--m:#6b21a8;--bg:#f6f5f8;--b:#e4e1ea;--t:#1d1a22;--s:#6b6574;--ok:#15803d;--w:#b45309}
*{box-sizing:border-box}body{margin:0;font:15px/1.4 -apple-system,system-ui,sans-serif;background:var(--bg);color:var(--t)}
header{background:var(--m);color:#fff;padding:14px 16px;position:sticky;top:0;z-index:2}
header h1{margin:0;font-size:18px}header small{opacity:.8}
nav{display:flex;gap:6px;overflow-x:auto;scrollbar-width:none;padding:10px 12px;background:#fff;border-bottom:1px solid var(--b);position:sticky;top:52px;z-index:2}
nav button{flex:none;border:1px solid var(--b);background:#fff;border-radius:999px;padding:7px 12px;font-size:14px}
nav button.on{background:var(--m);color:#fff;border-color:var(--m)}
nav b{display:inline-block;min-width:18px;margin-left:4px;padding:0 5px;border-radius:9px;background:#0001;font-size:12px}
main{padding:12px;max-width:760px;margin:auto}
.card{background:#fff;border:1px solid var(--b);border-radius:12px;padding:12px;margin-bottom:10px}
.top{display:flex;justify-content:space-between;gap:8px;align-items:baseline}.n{font-weight:700;font-size:16px}
.st{font-size:12px;padding:2px 8px;border-radius:999px;background:#f3e8ff;color:var(--m);white-space:nowrap}
.s{color:var(--s);font-size:13px}.row{display:flex;gap:6px;flex-wrap:wrap;margin-top:10px}
.btn{border:0;border-radius:8px;padding:9px 12px;font-size:14px;background:var(--m);color:#fff}
.btn.sec{background:#fff;color:var(--m);border:1px solid var(--m)}.btn.g{background:var(--ok)}
input{width:100%;padding:9px;border:1px solid var(--b);border-radius:8px;font-size:15px;margin-top:6px}
.thumbs img{width:64px;height:64px;object-fit:cover;border-radius:6px;border:1px solid var(--b);margin:6px 6px 0 0}
.money{font-weight:600}.empty{color:var(--s);text-align:center;padding:30px}
select{padding:8px;border-radius:8px;border:1px solid var(--b);font-size:14px}
</style></head><body>
<header><h1>🐾 Panel del bot</h1><small id="tienda"></small></header>
<nav id="tabs"></nav><main id="lista"></main>
<script>
const TABS=[
 ['cobrar','💰 Por cobrar',p=>p.espera!==null],
 ['definir','❓ Elegir envío',p=>p.estado==='por_definir_envio'],
 ['aliclik','🚚 Subir a Aliclik',p=>p.estado==='por_subir_aliclik'],
 ['shalom','📦 Enviar Shalom',p=>p.estado==='por_enviar_shalom'],
 ['saldo','⏳ Esperando saldo',p=>p.estado==='esperando_saldo'],
 ['camino','🛣️ En camino',p=>['en_aliclik','saldo_pagado'].includes(p.estado)],
 ['yapes','🔎 Yapes sin asignar',null],
 ['todos','📋 Todos',p=>true]];
let D={pedidos:[],pagosSinPedido:[]},tab='cobrar';
const S=n=>'S/ '+Number(n).toFixed(2);
const esc=s=>String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
async function cargar(){D=await (await fetch('/api/panel')).json();document.getElementById('tienda').textContent=D.tienda;pintar()}
async function accion(a,numero,extra){const r=await fetch('/api/accion',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({accion:a,numero,...extra})});const j=await r.json();if(!r.ok)alertar(j.error);else if(j.mensaje)alertar(j.mensaje);cargar()}
function alertar(t){const m=document.getElementById('lista');m.insertAdjacentHTML('afterbegin','<div class="card" style="border-color:#f87171">⚠️ '+esc(t)+'</div>')}
function pintar(){
 document.getElementById('tabs').innerHTML=TABS.map(([k,t,f])=>{const n=f?D.pedidos.filter(f).length:D.pagosSinPedido.length;return '<button class="'+(k===tab?'on':'')+'" onclick="tab=\\''+k+'\\';pintar()">'+t+(n?'<b>'+n+'</b>':'')+'</button>'}).join('');
 const m=document.getElementById('lista');
 if(tab==='yapes'){m.innerHTML=D.pagosSinPedido.length?D.pagosSinPedido.map((x,i)=>{const ops=D.pedidos.filter(p=>p.espera!==null&&Math.abs(p.espera-x.monto)<.01);return '<div class="card"><div class="top"><span class="n">'+S(x.monto)+'</span><span class="s">'+esc(x.recibido.slice(0,16).replace('T',' '))+'</span></div><div>de <b>'+esc(x.nombre)+'</b>'+(x.codigo?' · código <b>'+esc(x.codigo)+'</b>':' · sin código')+'</div><div class="row"><select id="as'+i+'">'+(ops.length?ops:D.pedidos.filter(p=>p.espera!==null)).map(p=>'<option value="'+p.numero+'">#'+p.numero+' '+esc(p.nombre)+' (espera '+S(p.espera)+')</option>').join('')+'</select><button class="btn" onclick="accion(\\'asignar\\',document.getElementById(\\'as'+i+'\\').value,{indice:'+i+'})">Asignar</button></div></div>'}).join(''):'<div class="empty">Todos los Yapes están asignados 🎉</div>';return}
 const f=TABS.find(t=>t[0]===tab)[2],l=D.pedidos.filter(f);
 let extra='';
 if(tab==='aliclik'&&l.length)extra='<div class="card"><b>'+l.length+' pedido(s) por subir.</b><div class="s">Descarga el Excel, súbelo a Aliclik y luego marca "Ya lo subí" (el bot avisa a cada cliente).</div><div class="row"><a class="btn" href="/api/aliclik.csv">⬇️ Descargar Excel (CSV)</a><button class="btn sec" onclick="if(confirm(\\'¿Marcar los '+l.length+' como subidos y avisar a los clientes?\\'))Promise.all(D.pedidos.filter(p=>p.estado===\\'por_subir_aliclik\\').map(p=>fetch(\\'/api/accion\\',{method:\\'POST\\',headers:{\\'Content-Type\\':\\'application/json\\'},body:JSON.stringify({accion:\\'subido\\',numero:p.numero})}))).then(cargar)">✅ Marcar todos subidos</button></div></div>';
 m.innerHTML=extra+(l.length?l.map(tarjeta).join(''):'<div class="empty">Nada por aquí 👌</div>');
}
function tarjeta(p){
 const dir=[p.direccion,p.distrito,p.provincia].filter(Boolean).join(', ');
 const comp=(p.comprobantes||[]).map(c=>'<a href="/guias/'+c.foto+'" target="_blank"><img src="/guias/'+c.foto+'"></a>').join('');
 const guia=p.guia?.foto?'<a href="/guias/'+p.guia.foto+'" target="_blank"><img src="/guias/'+p.guia.foto+'"></a>':'';
 let b='';
 if(p.espera!==null)b+='<button class="btn g" onclick="if(confirm(\\'¿Confirmar a mano el pago de '+S(p.espera)+'?\\'))accion(\\'pagado\\',\\''+p.numero+'\\')">✅ Confirmar pago '+S(p.espera)+'</button>';
 if(['pendiente_adelanto','por_definir_envio'].includes(p.estado))b+='<button class="btn sec" onclick="accion(\\'aliclik\\',\\''+p.numero+'\\')">Contraentrega</button><button class="btn sec" onclick="accion(\\'shalom\\',\\''+p.numero+'\\')">Shalom</button>';
 if(p.estado==='por_subir_aliclik')b+='<button class="btn" onclick="accion(\\'subido\\',\\''+p.numero+'\\')">Ya lo subí a Aliclik</button>';
 if(['en_aliclik','saldo_pagado'].includes(p.estado))b+='<button class="btn g" onclick="accion(\\'entregado\\',\\''+p.numero+'\\')">Entregado</button>';
 let form='';
 if(['por_enviar_shalom','esperando_saldo'].includes(p.estado)){
  const cl=p.guia?.clave||(p.telefono||'').slice(-4);
  form='<details '+(p.estado==='por_enviar_shalom'?'open':'')+'><summary class="s" style="margin-top:10px">'+(p.guia?'Reenviar / corregir guía':'📄 Subir guía de Shalom')+'</summary><input type="file" accept="image/*" id="f'+p.numero+'"><input placeholder="Flete Shalom (vacío = lo lee de la foto)" inputmode="decimal" id="t'+p.numero+'" value="'+esc(p.flete||'')+'"><input placeholder="Código de la orden (opcional)" id="c'+p.numero+'" value="'+esc(p.guia?.codigo||'')+'"><input placeholder="Clave de recojo" id="k'+p.numero+'" value="'+esc(cl)+'"><div class="row"><button class="btn" onclick="subirGuia(\\''+p.numero+'\\',this)">Enviar guía al cliente</button></div></details>';
 }
 return '<div class="card"><div class="top"><span class="n">#'+p.numero+' · '+esc(p.nombre||'')+'</span><span class="st">'+esc(p.estadoTexto)+'</span></div>'+
 '<div class="s">📱 '+esc(p.telefono||'sin teléfono')+(p.tipoEnvio?' · '+(p.tipoEnvio==='aliclik'?'Contraentrega':'Shalom'):'')+'</div>'+
 ((p.pagos||[]).find(x=>x.etapa==='pendiente_adelanto')?'<div class="s">🕒 Adelanto: '+new Date(p.pagos.find(x=>x.etapa==='pendiente_adelanto').confirmado).toLocaleString('es-PE',{timeZone:'America/Lima',day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit'})+'</div>':'')+
 '<div>'+esc((p.productos||[]).join(', '))+'</div>'+
 '<div class="money">Total '+S(p.total)+(p.espera!==null?' · <span style="color:var(--w)">espera '+S(p.espera)+'</span>':'')+(p.tipoEnvio==='aliclik'?' · cobra courier '+S(p.saldoContraentrega):p.tipoEnvio==='shalom'?' · saldo '+S(p.saldoShalom):'')+'</div>'+
 (p.dni?'<div class="s">🪪 DNI '+esc(p.dni)+'</div>':'')+(p.faltan&&p.faltan.length?'<div class="s" style="color:var(--w)">Faltan datos: '+esc(p.faltan.join(', '))+'</div>':'')+
 (dir?'<div class="s">📍 '+esc(dir)+(p.ubicacion?' · <a href="'+esc(p.ubicacion)+'" target="_blank">Ver en Maps</a>':'')+'</div>':'')+(p.agenciaShalom?'<div class="s">🏪 Agencia: '+esc(p.agenciaShalom)+'</div>':'')+
 ((p.pagos||[]).length?'<div class="s">💳 '+p.pagos.map(x=>S(x.monto)+' de '+esc(x.nombre)).join(' · ')+'</div>':'')+
 ((comp||guia)?'<div class="thumbs">'+comp+guia+'</div>':'')+
 '<div class="row">'+b+'</div>'+form+'</div>';
}
async function subirGuia(n,btn){
 const f=document.getElementById('f'+n).files[0];btn.disabled=true;btn.textContent='Enviando…';
 let foto=null;if(f)foto=await achicar(f);
 const r=await fetch('/api/guia',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({numero:n,foto,flete:document.getElementById('t'+n).value,codigo:document.getElementById('c'+n).value,clave:document.getElementById('k'+n).value})});
 const j=await r.json();if(!r.ok)alertar(j.error);else if(j.mensaje)alertar(j.mensaje);cargar()}
function achicar(file){return new Promise(ok=>{const img=new Image();img.onload=()=>{const k=Math.min(1,1600/Math.max(img.width,img.height));const c=document.createElement('canvas');c.width=img.width*k;c.height=img.height*k;c.getContext('2d').drawImage(img,0,0,c.width,c.height);ok(c.toDataURL('image/jpeg',.85))};img.src=URL.createObjectURL(file)})}
cargar();setInterval(cargar,30000);
</script></body></html>`;
