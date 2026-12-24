// Injeta no build (dist/js/config.js) os valores que vêm das variáveis de ambiente da Vercel:
//   AW_SENTRY_DSN  -> window.AW_SENTRY_DSN (DSN do Sentry; é público por natureza, não é segredo)
//   VERCEL_ENV     -> window.AW_AMBIENTE_BUILD ('producao' | 'homologacao' | 'local')
// Sem as variáveis, o arquivo fica como está (Sentry desligado, ambiente decidido pelo domínio).
// Roda no fim do "npm run build:vercel". Também exporta injetar() para os testes.
// Desenvolvido por Caio Victor Rodrigues.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const LINHA_DSN = /window\.AW_SENTRY_DSN\s*=\s*window\.AW_SENTRY_DSN\s*\|\|\s*(["'])[^"']*\1\s*;/;
const LINHA_AMB = /window\.AW_AMBIENTE_BUILD\s*=\s*window\.AW_AMBIENTE_BUILD\s*\|\|\s*(["'])[^"']*\1\s*;/;

export function ambientePorVercel(vercelEnv) {
    const v = String(vercelEnv || '').toLowerCase();
    if (v === 'production') return 'producao';
    if (v === 'preview') return 'homologacao';
    if (v === 'development') return 'local';
    return '';
}

// Só aceita DSN no formato do Sentry (https://chave@host/projeto); qualquer outra coisa é ignorada.
export function dsnValido(dsn) {
    return /^https:\/\/[A-Za-z0-9]+@[A-Za-z0-9.-]+\/\d+$/.test(String(dsn || '').trim());
}

export function injetar(texto, { dsn = '', ambiente = '' } = {}) {
    let out = String(texto);
    const avisos = [];
    if (dsn) {
        if (!dsnValido(dsn)) avisos.push('AW_SENTRY_DSN com formato inesperado: ignorado.');
        else if (!LINHA_DSN.test(out)) avisos.push('linha do AW_SENTRY_DSN não encontrada em config.js.');
        else out = out.replace(LINHA_DSN, `window.AW_SENTRY_DSN = window.AW_SENTRY_DSN || ${JSON.stringify(dsn.trim())};`);
    }
    if (ambiente) {
        if (!LINHA_AMB.test(out)) avisos.push('linha do AW_AMBIENTE_BUILD não encontrada em config.js.');
        else out = out.replace(LINHA_AMB, `window.AW_AMBIENTE_BUILD = window.AW_AMBIENTE_BUILD || ${JSON.stringify(ambiente)};`);
    }
    return { texto: out, avisos };
}

const principal = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (principal) {
    const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
    const arq = path.join(raiz, 'dist', 'js', 'config.js');
    if (!fs.existsSync(arq)) {
        console.error('dist/js/config.js não existe: rode o build antes.');
        process.exit(1);
    }
    const dsn = process.env.AW_SENTRY_DSN || '';
    const ambiente = ambientePorVercel(process.env.VERCEL_ENV);
    const { texto, avisos } = injetar(fs.readFileSync(arq, 'utf8'), { dsn, ambiente });
    fs.writeFileSync(arq, texto);
    avisos.forEach((a) => console.warn('aviso: ' + a));
    console.log(`config.js: Sentry ${dsn && dsnValido(dsn) ? 'ligado' : 'desligado'}, ambiente ${ambiente || 'pelo domínio'}.`);
}
