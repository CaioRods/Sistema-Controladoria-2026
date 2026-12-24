// Confere a sintaxe (node --check) de todo JavaScript do produto:
// frontend/js (scripts clássicos e módulos), frontend/public/*.js (service workers), api/, scripts/ e tests/.
// Uso: npm run check
// Desenvolvido por Caio Victor Rodrigues.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pastas = ['frontend/js', 'api', 'scripts', 'tests'];
const soltos = ['frontend/public/sw.js', 'frontend/public/campo-sw.js', 'frontend/main.js', 'vite.config.js'];
const IGNORAR = new Set(['node_modules', 'dist', 'backup', 'fixtures']);

function listar(dir, out) {
    if (!fs.existsSync(dir)) return out;
    for (const nome of fs.readdirSync(dir)) {
        if (IGNORAR.has(nome)) continue;
        const p = path.join(dir, nome);
        const st = fs.statSync(p);
        if (st.isDirectory()) listar(p, out);
        else if (/\.(m?js|cjs)$/.test(nome)) out.push(p);
    }
    return out;
}

const arquivos = [];
pastas.forEach((d) => listar(path.join(raiz, d), arquivos));
soltos.forEach((f) => { const p = path.join(raiz, f); if (fs.existsSync(p)) arquivos.push(p); });

let falhas = 0;
for (const f of arquivos) {
    const r = spawnSync(process.execPath, ['--check', f], { encoding: 'utf8' });
    if (r.status !== 0) {
        falhas++;
        console.error('ERRO  ' + path.relative(raiz, f) + '\n' + (r.stderr || '').split('\n').slice(0, 6).join('\n'));
    }
}
console.log(`${arquivos.length} arquivo(s) conferido(s), ${falhas} com erro de sintaxe.`);
process.exit(falhas ? 1 : 0);
