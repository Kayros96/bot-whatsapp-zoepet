// Convierte una lista de celulares (uno por línea, por la entrada estándar) en el valor de VALE_ANTIGUOS. No guarda ni muestra números.
// Uso: VALE_ANTIGUOS_SAL=... node scripts/huellas.js < celulares.txt
const { huella } = require('../src/vale');
const sal = process.env.VALE_ANTIGUOS_SAL;
if (!sal) { console.error('Falta VALE_ANTIGUOS_SAL'); process.exit(1); }
const nums = require('fs').readFileSync(0, 'utf8').split(/\r?\n/).map((x) => x.replace(/\D/g, '').replace(/^51(?=9\d{8}$)/, '')).filter((x) => /^9\d{8}$/.test(x));
process.stdout.write([...new Set(nums)].map((x) => huella(x, sal)).join(''));
