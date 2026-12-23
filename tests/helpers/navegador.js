// Ajudantes para rodar os scripts do navegador (frontend/js) dentro do Node,
// com um "window" falso. Sem dependências externas.
// Desenvolvido por Caio Victor Rodrigues.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { DOMParser } = require('./mini-dom');

const RAIZ = path.resolve(__dirname, '..', '..');
const FRONT = path.join(RAIZ, 'frontend', 'js');

function lerFonte(rel) {
    return fs.readFileSync(path.join(FRONT, rel), 'utf8');
}

function memoriaLocal() {
    const store = {};
    return {
        getItem: (k) => (k in store ? store[k] : null),
        setItem: (k, v) => { store[k] = String(v); },
        removeItem: (k) => { delete store[k]; },
        clear: () => { Object.keys(store).forEach((k) => delete store[k]); },
        key: (i) => Object.keys(store)[i] || null,
        get length() { return Object.keys(store).length; },
        _store: store
    };
}

function documentoFalso() {
    return {
        readyState: 'complete', hidden: false, body: null, head: null,
        getElementById: () => null, querySelector: () => null, querySelectorAll: () => [],
        addEventListener() {}, removeEventListener() {}, dispatchEvent() { return true; },
        createElement: () => ({ style: {}, setAttribute() {}, appendChild() {}, addEventListener() {}, classList: { add() {}, remove() {}, toggle() {} } })
    };
}

// Cria um contexto de "navegador" e roda os arquivos indicados nele.
// extras: propriedades a mais no window (ex.: supabaseClient).
function navegador(arquivos, extras) {
    const ls = memoriaLocal();
    function Storage() {}
    Storage.prototype.setItem = function (k, v) { ls.setItem(k, v); };
    const win = Object.assign({
        AW: { toast() {} },
        localStorage: ls,
        sessionStorage: memoriaLocal(),
        location: { protocol: 'http:', hostname: '127.0.0.1', host: '127.0.0.1', origin: 'http://127.0.0.1', pathname: '/pages/home.html', href: 'http://127.0.0.1/pages/home.html', search: '' },
        navigator: { onLine: true, userAgent: 'node-test' },
        addEventListener() {}, removeEventListener() {}, dispatchEvent() { return true; },
        alert() {}, confirm: () => true, prompt: () => null
    }, extras || {});
    win.window = win;
    win.self = win;
    const ctx = Object.assign(win, {
        document: documentoFalso(), Storage, DOMParser,
        setTimeout: (fn, ms, ...a) => { const t = setTimeout(fn, ms, ...a); if (t && t.unref) t.unref(); return t; }, clearTimeout, setInterval: () => 0, clearInterval() {},
        console: { log() {}, info() {}, warn() {}, error() {}, debug() {} },
        JSON, Date, Math, Object, Array, String, Number, Boolean, RegExp, Map, Set, WeakMap, Promise, Error, TypeError,
        isNaN, parseInt, parseFloat, encodeURIComponent, decodeURIComponent, URL, Blob: function () {},
        CustomEvent: function (t, o) { this.type = t; this.detail = o && o.detail; },
        fetch: async () => ({ ok: false, status: 0, json: async () => ({}), text: async () => '' })
    }, extras || {});
    vm.createContext(ctx);
    (Array.isArray(arquivos) ? arquivos : [arquivos]).forEach((rel) => {
        vm.runInContext(lerFonte(rel), ctx, { filename: rel });
    });
    return win;
}

// Extrai uma função "privada" (de dentro de um IIFE) pelo nome, contando chaves.
// Serve para testar regras que não são exportadas sem mexer no arquivo original.
function extrairFuncao(fonte, nome) {
    const ini = fonte.search(new RegExp('function\\s+' + nome + '\\s*\\('));
    if (ini < 0) throw new Error('Função ' + nome + ' não encontrada no arquivo.');
    let i = fonte.indexOf('{', ini), nivel = 0;
    for (; i < fonte.length; i++) {
        const c = fonte[i];
        if (c === '{') nivel++;
        else if (c === '}') { nivel--; if (nivel === 0) break; }
    }
    return fonte.slice(ini, i + 1);
}

function compilar(codigo, retorno) {
    const ctx = vm.createContext({});
    return vm.runInContext('(function(){ ' + codigo + '\n return ' + retorno + '; })()', ctx);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

module.exports = { RAIZ, FRONT, lerFonte, navegador, extrairFuncao, compilar, memoriaLocal, sleep };
