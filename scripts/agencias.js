// Actualiza contenido/agencias-shalom.json con las agencias que Shalom publica en https://shalom.com.pe/agencias
// Uso: node scripts/agencias.js   (revisa la diferencia antes de publicar: Shalom abre y cierra locales)
const fs = require('fs'), path = require('path');
const BASE = 'https://shalom.com.pe/data/agencias/';
const ARCHIVO = path.join(__dirname, '..', 'contenido', 'agencias-shalom.json');
const limpio = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const MENORES = new Set(['de', 'del', 'la', 'las', 'los', 'y', 'el']);
const titulo = (s) => limpio(s).toLowerCase().split(' ').map((w, i) => (i && MENORES.has(w) ? w : w.replace(/^\p{L}/u, (c) => c.toUpperCase()))).join(' ');
// Nombres que Shalom publica cortados o sin la letra correcta
const ARREGLOS = { 'San Vicente de Canet': 'San Vicente de Cañete', 'Ate-vitarte': 'Ate', 'Cercado Lima': 'Cercado de Lima', Brena: 'Breña', 'Jose Crespo y Castil': 'Jose Crespo y Castillo', 'Contralmirante Villa': 'Contralmirante Villar' };
const lugar = (s) => ARREGLOS[titulo(s)] || titulo(s);
const sinReferencia = (s) => limpio(s).split(/[,.\-–(\s]+\(?REF(?:ERENCIA)?\b/i)[0].trim();
const num = (x) => { const n = Number(x); return n ? Math.round(n * 1e4) / 1e4 : 0; };

(async () => {
  const bajar = async (x) => { const r = await fetch(BASE + x); if (!r.ok) throw new Error(`${x}: ${r.status}`); return r.json(); };
  const todas = await bajar((await bajar('manifest.json')).base.archivo);
  // Solo las que Shalom muestra en su web y reciben envíos
  const filas = todas.filter((a) => a.web === 1 && a.destino === 1 && limpio(a.direccion) && a.departamento)
    .map((a) => [a.ter_id, lugar(a.departamento), lugar(a.provincia), lugar(a.zona), limpio(a.lugar_over), sinReferencia(a.direccion), num(a.latitud), num(a.longitud)])
    .sort((a, b) => [1, 2, 3, 4].map((i) => a[i].localeCompare(b[i], 'es')).find(Boolean) || a[0] - b[0]);
  if (filas.length < 300) throw new Error(`Solo llegaron ${filas.length} agencias: no se cambió nada`);
  fs.writeFileSync(ARCHIVO, `[\n${filas.map((f) => JSON.stringify(f)).join(',\n')}\n]\n`);
  console.log(`${filas.length} agencias guardadas`);
})().catch((e) => { console.error(e.message); process.exit(1); });
