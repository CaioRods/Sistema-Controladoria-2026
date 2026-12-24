// Copia frontend/js para dist/js depois do "vite build" (os scripts clássicos das páginas
// não passam pelo Vite). Substitui o antigo "cp -r frontend/js dist/", que não roda no Windows.
// Desenvolvido por Caio Victor Rodrigues.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const origem = path.join(raiz, 'frontend', 'js');
const destino = path.join(raiz, 'dist', 'js');

if (!fs.existsSync(path.join(raiz, 'dist'))) {
    console.error('dist/ não existe: rode "vite build" antes.');
    process.exit(1);
}
fs.cpSync(origem, destino, { recursive: true, force: true });
let n = 0;
(function contar(d) { for (const f of fs.readdirSync(d)) { const p = path.join(d, f); fs.statSync(p).isDirectory() ? contar(p) : n++; } })(destino);
console.log(`frontend/js copiado para dist/js (${n} arquivo(s)).`);
