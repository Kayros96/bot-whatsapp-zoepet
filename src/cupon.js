// Cupón del sorteo como imagen, con el código, el nombre y el final del celular de cada cliente.
// El número va incompleto porque la gente comparte su cupón; el completo queda en la lista del equipo.
const path = require('path');
const fuentes = ['600', '800'].map((w) => path.join(__dirname, '..', 'assets', 'fuentes', `Poppins-${w}.ttf`));
const xml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// Letras que la fuente sí tiene (un emoji en el nombre saldría como cuadro)
const limpio = (s) => String(s || '').normalize('NFC').replace(/[^\p{Script=Latin}\d .'-]/gu, '').replace(/\s+/g, ' ').trim();
// Si el nombre completo no entra, se quitan palabras del final (sin terminar en "de la")
function corto(nombre) {
  const p = limpio(nombre).split(' ');
  while (p.length > 1 && (p.join(' ').length > 28 || /^(de|del|la|las|los|y)$/i.test(p.at(-1)))) p.pop();
  return p.join(' ').slice(0, 28);
}
const Y = '#FFC72C', K = '#141414';
function svg({ codigo, nombre, tel, fecha }) {
  const t = (x, y, size, color, texto, w = 600, mas = '') => `<text x="${x}" y="${y}" font-family="${w === 800 ? 'Poppins ExtraBold' : 'Poppins SemiBold'}" font-size="${size}" fill="${color}" ${mas}>${xml(texto)}</text>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="628" viewBox="0 0 1200 628"><rect width="1200" height="628" fill="${Y}"/>
<rect x="44" y="44" width="1112" height="540" rx="36" fill="${K}"/><circle cx="880" cy="44" r="30" fill="${Y}"/><circle cx="880" cy="584" r="30" fill="${Y}"/><path d="M880 88V542" stroke="${Y}" stroke-width="6" stroke-dasharray="16 12"/>
${t(92, 122, 34, Y, 'ZÖE-PET')}${t(90, 188, 54, '#fff', 'Cupón del sorteo', 800, 'letter-spacing="-1"')}
<rect x="92" y="222" width="740" height="132" rx="22" fill="${Y}"/>${t(462, 318, 88, K, codigo, 800, 'text-anchor="middle" letter-spacing="4"')}
${t(92, 420, 42, '#fff', corto(nombre), 800)}${t(92, 468, 30, '#fff', `Celular terminado en ${String(tel).slice(-3)}`)}
${t(92, 534, 25, '#cfcfcf', 'Código personal, vinculado a tu número registrado')}
<circle cx="1018" cy="232" r="104" fill="${Y}"/><g transform="translate(1018 228) scale(3.2)" fill="${K}"><ellipse cy="14" rx="19" ry="15"/><circle cx="-21" cy="-3" r="8"/><circle cx="-8" cy="-15" r="8"/><circle cx="8" cy="-15" r="8"/><circle cx="21" cy="-3" r="8"/></g>
${fecha.map((l, i) => t(1018, 408 + i * 44, i ? 30 : 36, i ? '#fff' : Y, l, i ? 600 : 800, 'text-anchor="middle"')).join('')}</svg>`;
}
function png(datos) {
  const { Resvg } = require('@resvg/resvg-js');
  return new Resvg(svg(datos), { font: { fontFiles: fuentes, loadSystemFonts: false, defaultFontFamily: 'Poppins SemiBold' } }).render().asPng();
}
module.exports = { png, corto, limpio };
