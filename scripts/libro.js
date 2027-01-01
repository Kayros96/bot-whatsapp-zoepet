// El repositorio es público y el libro se vende: aquí solo va cifrado (contenido/*.cifrado) y la clave vive en Railway (LIBRO_CLAVE).
// Uso: LIBRO_CLAVE=<64 letras/números hex> node scripts/libro.js ruta/al/libro.pdf
const fs = require('fs'), path = require('path');
const { cifrar } = require('../src/libro');
const config = require('../src/config');
const [origen] = process.argv.slice(2), clave = process.env.LIBRO_CLAVE || '';
if (!origen || !/^[0-9a-f]{64}$/i.test(clave)) { console.error('Falta la ruta del PDF o LIBRO_CLAVE (64 caracteres hex: openssl rand -hex 32)'); process.exit(1); }
const pdf = fs.readFileSync(origen);
if (pdf.subarray(0, 4).toString() !== '%PDF') { console.error('Ese archivo no es un PDF'); process.exit(1); }
const destino = path.join(__dirname, '..', 'contenido', config.libro.archivo);
fs.writeFileSync(destino, cifrar(pdf, clave));
console.log('Listo:', destino, `${(pdf.length / 1e6).toFixed(1)} MB`);
