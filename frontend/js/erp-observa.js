// =========================================================================
// CONTROLADORIA — OBSERVABILIDADE DO NAVEGADOR (v1)
//
// Carregar o mais cedo possível no <head> de cada página (script clássico).
//
//   - Captura erros não tratados (window.onerror) e promessas rejeitadas sem
//     tratamento (unhandledrejection).
//   - Guarda os últimos 50 erros neste navegador (localStorage) e mostra na
//     tela "Erros do navegador" (grupo Sistema), com atalho a partir da
//     tela "Saúde do sistema".
//   - Se window.AW_SENTRY_DSN estiver definido, envia também para o Sentry
//     (sem SDK: um POST no endpoint de "envelope"). Nada de dado pessoal:
//     não manda usuário, e-mail, IP, nem o conteúdo das listas; mensagens são
//     limpas de e-mails, tokens, CPF/CNPJ/chaves de NF-e, placas e parâmetros
//     de URL.
//   - Versão única do produto (window.AW_VERSAO), exibida na barra de status.
//   - Registra o service worker (PWA) e o manifest quando a página é https.
//
// API: window.AWObserva = { versao, lista(), limpar(), capturar(erro, onde),
//                           testar(), envioExterno() }
//
// Desenvolvido por Caio Victor Rodrigues.
// =========================================================================
(function () {
    'use strict';
    if (window.AWObserva) return;

    const VERSAO = '4.1.0';
    window.AW_VERSAO = VERSAO;

    const KEY = 'aw_observa_erros';
    const MAX = 50;
    const MAX_ENVIOS = 10;           // por carregamento de página
    const IGNORAR = [/ResizeObserver loop/i, /^Script error\.?$/i, /extension:\/\//i, /^Non-Error promise rejection captured/i];
    const SO_LOCAL = [/Failed to fetch/i, /NetworkError/i, /Load failed/i, /AbortError/i, /network request failed/i];

    // ---------------------------------------------------------------------
    // Limpeza de dados pessoais / sensíveis
    // ---------------------------------------------------------------------
    function limpar(v, max) {
        let s = String(v == null ? '' : v);
        s = s.replace(/(https?:\/\/[^\s?#'"()]+)[?#][^\s'"()]*/gi, '$1')                    // parâmetros de URL
            .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[e-mail]')
            .replace(/\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]*/g, '[token]')                    // JWT
            .replace(/\bBearer\s+[^\s,;'"]+/gi, 'Bearer [oculto]')
            .replace(/\b(apikey|api_key|access_token|refresh_token|token|senha|password)\s*[:=]\s*[^\s,;'"&]+/gi, '$1=[oculto]')
            .replace(/\d{2,3}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}/g, '[documento]')          // CNPJ
            .replace(/\d{3}\.\d{3}\.\d{3}-\d{2}/g, '[documento]')                       // CPF
            .replace(/\d{11,}/g, '[número]')                                              // chave NF-e, telefone, CPF sem máscara
            .replace(/\b[A-Z]{3}-?\d[A-Z0-9]\d{2}\b/g, '[placa]');
        return s.length > (max || 400) ? s.slice(0, max || 400) + '...' : s;
    }
    function arquivo(u) {
        const s = limpar(u || '', 300);
        try { const x = new URL(s, location.href); return x.origin === location.origin ? x.pathname : x.host + x.pathname; } catch (e) { return s; }
    }

    // pilha -> quadros { arquivo, funcao, linha, coluna } (mais recente primeiro)
    function quadros(stack) {
        const out = [];
        String(stack || '').split('\n').forEach((l) => {
            let m = l.match(/^\s*at (?:(.*?) \()?(.*?):(\d+):(\d+)\)?\s*$/);          // Chrome / Edge
            if (!m) { const f = l.match(/^\s*(.*?)@(.*?):(\d+):(\d+)\s*$/); if (f) m = [f[0], f[1], f[2], f[3], f[4]]; } // Firefox / Safari
            if (!m) return;
            out.push({ arquivo: arquivo(m[2]), funcao: limpar(m[1] || '?', 80), linha: +m[3], coluna: +m[4] });
        });
        return out.slice(0, 12);
    }

    function telaAtual() {
        try {
            const a = document.querySelector('.view-section.active[id^="view-"]');
            return a ? a.id.slice(5) : (location.pathname.split('/').pop() || '').replace(/\.html$/, '');
        } catch (e) { return ''; }
    }
    function empresa() {
        try { return (window.AWTenant && window.AWTenant.slug) || ''; } catch (e) { return ''; }
    }
    function ambiente() {
        if (window.AW_AMBIENTE) return String(window.AW_AMBIENTE);
        const h = location.hostname;
        if (!h || h === 'localhost' || h === '127.0.0.1' || h.endsWith('.localhost') || h.endsWith('.test')) return 'desenvolvimento';
        if (/(^|[.-])(staging|homolog|preview|dev|teste)([.-]|$)/i.test(h) || /-git-/.test(h)) return 'homologacao';
        return 'producao';
    }

    // ---------------------------------------------------------------------
    // Lista local
    // ---------------------------------------------------------------------
    let lista = [];
    try { lista = JSON.parse(localStorage.getItem(KEY) || '[]') || []; if (!Array.isArray(lista)) lista = []; } catch (e) { lista = []; }
    let gravarTimer = null;
    function gravar() {
        clearTimeout(gravarTimer);
        gravarTimer = setTimeout(() => {
            try { localStorage.setItem(KEY, JSON.stringify(lista.slice(0, MAX))); } catch (e) { /* sem espaço: fica só na memória */ }
        }, 300);
    }
    const ouvintes = [];
    function avisar() { ouvintes.forEach((fn) => { try { fn(lista); } catch (e) { /* nada */ } }); }

    // ---------------------------------------------------------------------
    // Sentry (opcional, sem SDK)
    // ---------------------------------------------------------------------
    let enviados = 0;
    const jaEnviado = new Set();
    function dsn() {
        const d = String(window.AW_SENTRY_DSN || '').trim();
        const m = d.match(/^https:\/\/([0-9a-f]+)(?::[0-9a-f]+)?@([a-z0-9.-]+)(?::\d+)?\/(?:.*\/)?(\d+)\/?$/i);
        return m ? { chave: m[1], host: m[2], projeto: m[3], bruto: d } : null;
    }
    function uuid() {
        if (window.crypto && crypto.randomUUID) return crypto.randomUUID().replace(/-/g, '');
        let s = ''; for (let i = 0; i < 32; i++) s += Math.floor(Math.random() * 16).toString(16); return s;
    }
    // erros que aconteceram antes de o DSN ser definido (ex.: config.js carrega depois)
    const semDsn = [];
    function enviarSentry(reg) {
        const d = dsn();
        if (!d) { if (semDsn.length < MAX_ENVIOS && !semDsn.includes(reg)) semDsn.push(reg); return; }
        if (enviados >= MAX_ENVIOS || jaEnviado.has(reg.id)) return;
        if (SO_LOCAL.some((rx) => rx.test(reg.msg))) return;          // queda de rede não é defeito
        if (navigator.onLine === false) return;
        jaEnviado.add(reg.id); enviados++;
        const eventId = uuid();
        const ev = {
            event_id: eventId,
            timestamp: Date.now() / 1000,
            platform: 'javascript',
            level: reg.tipo === 'aviso' ? 'warning' : 'error',
            logger: 'controladoria.navegador',
            release: 'controladoria@' + VERSAO,
            environment: ambiente(),
            tags: { empresa: reg.empresa || '(sem empresa)', tela: reg.tela || '', tipo: reg.tipo, onde: reg.onde || '' },
            request: { url: location.origin + location.pathname },
            exception: { values: [{
                type: reg.nome || 'Error',
                value: reg.msg,
                stacktrace: reg.pilha && reg.pilha.length ? { frames: reg.pilha.slice().reverse().map((f) => ({ filename: f.arquivo, function: f.funcao, lineno: f.linha, colno: f.coluna, in_app: !/^[a-z0-9.-]+\.[a-z]{2,}\//i.test(f.arquivo) })) } : undefined
            }] }
        };
        const corpo = JSON.stringify({ event_id: eventId, sent_at: new Date().toISOString(), dsn: d.bruto }) + '\n' +
            JSON.stringify({ type: 'event' }) + '\n' + JSON.stringify(ev);
        const url = 'https://' + d.host + '/api/' + d.projeto + '/envelope/?sentry_key=' + encodeURIComponent(d.chave) + '&sentry_version=7&sentry_client=controladoria-observa%2F1.0';
        try {
            fetch(url, { method: 'POST', body: corpo, keepalive: true, credentials: 'omit', headers: { 'Content-Type': 'text/plain;charset=UTF-8' } }).catch(() => { /* sem rede */ });
        } catch (e) { /* navegador antigo */ }
    }

    // ---------------------------------------------------------------------
    // Registro
    // ---------------------------------------------------------------------
    function registrar(tipo, erro, extra) {
        try {
            extra = extra || {};
            let msg = '', nome = '', stack = '';
            if (erro && typeof erro === 'object') {
                msg = erro.message || (erro.reason && erro.reason.message) || '';
                nome = erro.name || '';
                stack = erro.stack || '';
                if (!msg) { try { msg = JSON.stringify(erro).slice(0, 300); } catch (e) { msg = String(erro); } }
            } else msg = String(erro == null ? '' : erro);
            msg = limpar(msg || extra.msg || 'Erro sem mensagem');
            if (IGNORAR.some((rx) => rx.test(msg)) || IGNORAR.some((rx) => rx.test(stack || extra.arquivo || ''))) return null;
            const pilha = quadros(stack);
            if (!pilha.length && extra.arquivo) pilha.push({ arquivo: arquivo(extra.arquivo), funcao: '?', linha: extra.linha || 0, coluna: extra.coluna || 0 });
            const origem = pilha[0] ? pilha[0].arquivo + ':' + pilha[0].linha : '';
            const id = (tipo + '|' + msg + '|' + origem).slice(0, 300);
            const agora = new Date().toISOString();
            let reg = lista.find((r) => r.id === id);
            if (reg) {
                reg.n = (reg.n || 1) + 1; reg.ultima = agora; reg.tela = telaAtual() || reg.tela; reg.versao = VERSAO;
                lista = [reg].concat(lista.filter((r) => r !== reg));
            } else {
                reg = { id, tipo, nome: limpar(nome, 60), msg, origem, pilha, onde: limpar(extra.onde || '', 80), tela: telaAtual(), empresa: empresa(), versao: VERSAO, primeira: agora, ultima: agora, n: 1 };
                lista.unshift(reg);
                if (lista.length > MAX) lista.length = MAX;
            }
            gravar();
            enviarSentry(reg);
            avisar();
            return reg;
        } catch (e) { return null; } // a captura de erros nunca pode quebrar a página
    }

    window.addEventListener('error', (e) => {
        // erro de carregamento de recurso (<img>, <script>): só registra arquivos do próprio site
        if (e && e.target && e.target !== window && (e.target.src || e.target.href)) {
            const u = e.target.src || e.target.href;
            if (String(u).indexOf(location.origin) === 0) registrar('recurso', 'Não carregou: ' + arquivo(u), { arquivo: u });
            return;
        }
        registrar('erro', (e && e.error) || (e && e.message) || 'Erro', { arquivo: e && e.filename, linha: e && e.lineno, coluna: e && e.colno });
    }, true);
    window.addEventListener('unhandledrejection', (e) => {
        const r = e && e.reason;
        registrar('promessa', r instanceof Error ? r : (r && r.message ? r : String(r)));
    });

    // ---------------------------------------------------------------------
    // Versão na barra de status, manifest e service worker
    // ---------------------------------------------------------------------
    function nomeProduto() { return (window.AW_PRODUTO && window.AW_PRODUTO.nome) || 'Controladoria'; }
    function pintarVersao() {
        const alvo = document.getElementById('sbVersao');
        if (alvo) { alvo.textContent = nomeProduto() + ' v' + VERSAO; alvo.title = 'Versão do sistema'; return; }
        // página antiga: troca só o número de versão escrito à mão na barra de status
        // (os itens com data-marca são do erp-marca.js, que lê AW_PRODUTO.versao)
        document.querySelectorAll('.erp-statusbar .sb-item').forEach((el) => {
            if (el.children.length === 0 && !el.hasAttribute('data-marca') && /\bv\d+(\.\d+)*\b/.test(el.textContent)) el.textContent = el.textContent.replace(/\bv\d+(\.\d+)*\b/, 'v' + VERSAO);
        });
    }
    function garantirManifest() {
        const head = document.head;
        if (!head) return;
        if (!head.querySelector('link[rel="manifest"]')) {
            const l = document.createElement('link'); l.rel = 'manifest'; l.href = '/manifest.webmanifest'; head.appendChild(l);
        }
        if (!head.querySelector('meta[name="theme-color"]')) {
            const m = document.createElement('meta'); m.name = 'theme-color'; m.content = '#c2413b'; head.appendChild(m);
        }
        if (!head.querySelector('link[rel="apple-touch-icon"]')) {
            const a = document.createElement('link'); a.rel = 'apple-touch-icon'; a.href = '/icons/apple-touch-icon.png'; head.appendChild(a);
        }
    }
    function registrarSW() {
        if (window.AW_SEM_SW || !('serviceWorker' in navigator)) return;
        if (location.protocol !== 'https:') return;   // no desenvolvimento (http) não usa cache nenhum
        navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch((e) => registrar('aviso', 'Service worker não registrado: ' + (e && e.message), { onde: 'pwa' }));
    }

    // ---------------------------------------------------------------------
    // Tela "Erros do navegador"
    // ---------------------------------------------------------------------
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const $ = (id) => document.getElementById(id);
    const TIPOS = { erro: ['danger', 'Erro'], promessa: ['danger', 'Promessa'], recurso: ['warn', 'Arquivo'], manual: ['warn', 'Registrado'], aviso: ['muted', 'Aviso'] };
    const ui = { q: '', sel: null };
    function fmtDT(iso) {
        try { return new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }); } catch (e) { return iso || ''; }
    }
    function viewHtml() {
        return `
        <div class="sx-screen">
            <div class="sk-pane active">
                <div class="sx-layout" id="obLayout">
                    <aside class="sx-filter">
                        <div class="sx-filter-top">
                            <button class="sx-fbtn" data-ftoggle><i class="fas fa-filter"></i> Resumo</button>
                        </div>
                        <div class="sx-filter-head"><b>Este navegador</b></div>
                        <div class="sx-fbody fu-sum" id="obSum"></div>
                    </aside>
                    <section class="sx-main">
                        <div class="sx-toolbar">
                            <button class="sx-tb" data-ftoggle title="Mostrar/esconder o resumo"><i class="fas fa-table-list"></i></button>
                            <button class="sx-tb" id="obRefresh" title="Atualizar"><i class="fas fa-rotate"></i></button>
                            <button class="sx-tb" id="obCopy" title="Copiar o erro selecionado (para mandar ao suporte)"><i class="fas fa-copy"></i></button>
                            <button class="sx-tb" id="obExport" title="Exportar a grade (CSV)"><i class="fas fa-file-export"></i></button>
                            <button class="sx-tb" id="obTest" title="Gerar um erro de teste (confere se o monitoramento recebe)"><i class="fas fa-vial"></i></button>
                            <button class="sx-tb" id="obClear" title="Limpar a lista deste navegador"><i class="fas fa-broom"></i></button>
                            <span class="sx-count" id="obCount">0</span>
                            <span class="sx-grow"></span>
                            <div class="sx-search"><i class="fas fa-magnifying-glass"></i><input id="obBusca" placeholder="Pesquisar na grade"></div>
                        </div>
                        <div class="sx-gridwrap"><table class="sx-grid" id="obGrid"><thead></thead><tbody></tbody></table></div>
                        <div class="sx-foot" id="obFoot"></div>
                    </section>
                </div>
            </div>
        </div>`;
    }
    function linhas() {
        const q = (ui.q || '').toLowerCase();
        return lista.filter((r) => !q || [r.msg, r.origem, r.tela, r.tipo].join(' ').toLowerCase().includes(q));
    }
    function renderView() {
        const g = $('obGrid');
        if (!g) return;
        const rows = linhas();
        g.querySelector('thead').innerHTML = '<tr><th>Tipo</th><th>Última vez</th><th class="num">Vezes</th><th>Mensagem</th><th>Onde</th><th>Tela</th><th>Versão</th></tr>';
        g.querySelector('tbody').innerHTML = rows.length
            ? rows.map((r) => {
                const t = TIPOS[r.tipo] || TIPOS.erro;
                return `<tr data-obid="${esc(r.id)}" class="${r.id === ui.sel ? 'sel' : ''}"><td><span class="sk-chip ${t[0]}">${esc(t[1])}</span></td><td>${esc(fmtDT(r.ultima))}</td><td class="num">${esc(r.n || 1)}</td><td title="${esc(r.msg)}">${esc(r.msg)}</td><td><span class="mono">${esc(r.origem || '---')}</span></td><td>${esc(r.tela || '---')}</td><td>${esc(r.versao || '')}</td></tr>`;
            }).join('')
            : '<tr class="empty"><td colspan="7">Nenhum erro registrado neste navegador.</td></tr>';
        $('obCount').textContent = rows.length;
        const d = dsn();
        const sum = $('obSum');
        if (sum) {
            const ult = lista[0];
            sum.innerHTML = `
                <dl class="fu-dl">
                    <dt>Versão</dt><dd><b>${esc(VERSAO)}</b></dd>
                    <dt>Ambiente</dt><dd>${esc(ambiente())}</dd>
                    <dt>Empresa</dt><dd>${esc(empresa() || '---')}</dd>
                    <dt>Monitoramento</dt><dd>${d ? '<span class="sk-chip ok">Ligado</span>' : '<span class="sk-chip muted">Desligado</span>'}</dd>
                    <dt>Erros guardados</dt><dd>${lista.length} de ${MAX}</dd>
                    <dt>Último</dt><dd>${ult ? esc(fmtDT(ult.ultima)) : '---'}</dd>
                </dl>
                <div class="fu-note">Os erros ficam só neste navegador${d ? ' e vão para o monitoramento do suporte' : ''}, sem nome de usuário, e-mail, documentos, placas ou dados das listas.</div>`;
        }
        const foot = $('obFoot');
        if (foot) {
            const sel = lista.find((r) => r.id === ui.sel);
            foot.innerHTML = sel
                ? 'Pilha: <span class="mono">' + esc((sel.pilha || []).slice(0, 4).map((f) => f.funcao + ' ' + f.arquivo + ':' + f.linha).join('  <  ') || 'sem pilha') + '</span>'
                : `Total de ocorrências: <b>${lista.reduce((a, r) => a + (r.n || 1), 0)}</b>`;
        }
    }
    function texto(r) {
        return [nomeProduto() + ' v' + (r.versao || VERSAO), 'Tipo: ' + r.tipo, 'Mensagem: ' + r.msg, 'Onde: ' + (r.origem || '-'), 'Tela: ' + (r.tela || '-'),
            'Vezes: ' + (r.n || 1) + ' (primeira ' + fmtDT(r.primeira) + ', última ' + fmtDT(r.ultima) + ')',
            'Pilha:'].concat((r.pilha || []).map((f) => '  ' + f.funcao + ' ' + f.arquivo + ':' + f.linha + ':' + f.coluna)).join('\n');
    }
    function toast(m, t) { if (window.AW && typeof window.AW.toast === 'function') window.AW.toast(m, t); }
    function bindView(sec) {
        sec = sec || $('view-erros-sistema');
        if (!sec || sec.__obBound) return;
        sec.__obBound = true;
        sec.addEventListener('click', (e) => {
            const tr = e.target.closest('tr[data-obid]');
            if (tr) { ui.sel = tr.dataset.obid; renderView(); return; }
            const b = e.target.closest('button');
            const id = b && b.id;
            if (id === 'obRefresh') renderView();
            else if (id === 'obClear') { if (confirm('Limpar a lista de erros deste navegador?')) { api.limpar(); renderView(); } }
            else if (id === 'obTest') { api.testar(); setTimeout(renderView, 50); toast(dsn() ? 'Erro de teste gerado e enviado ao monitoramento.' : 'Erro de teste gerado (envio externo desligado).', 'info'); }
            else if (id === 'obCopy') {
                const r = lista.find((x) => x.id === ui.sel) || lista[0];
                if (!r) return toast('Nenhum erro para copiar.', 'warn');
                const t = texto(r);
                (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject()).then(() => toast('Erro copiado. Cole na mensagem ao suporte.', 'ok')).catch(() => { window.prompt('Copie o texto abaixo:', t); });
            } else if (id === 'obExport') {
                const sep = ';', q = (v) => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
                const csv = '\uFEFF' + ['Tipo', 'Primeira', 'Última', 'Vezes', 'Mensagem', 'Onde', 'Tela', 'Versão'].map(q).join(sep) + '\n' +
                    linhas().map((r) => [r.tipo, r.primeira, r.ultima, r.n || 1, r.msg, r.origem, r.tela, r.versao].map(q).join(sep)).join('\n');
                const a = document.createElement('a');
                a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
                a.download = 'erros-navegador.csv';
                document.body.appendChild(a); a.click(); a.remove();
                setTimeout(() => URL.revokeObjectURL(a.href), 4000);
            }
        });
        const inp = sec.querySelector('#obBusca');
        if (inp) inp.addEventListener('input', () => { ui.q = inp.value; renderView(); });
    }
    const VIEW = {
        title: 'Erros do navegador', group: 'Sistema', icon: 'fa-bug',
        desc: 'Erros de tela capturados neste computador, para o suporte',
        base: ['admin', 'configuracoes'],
        html: viewHtml,
        bind: bindView,
        render: () => { bindView(); renderView(); }
    };
    function registrarTela() {
        const AW = window.AW;
        if (AW && AW.extras && AW.extras.views && !AW.extras.views['erros-sistema']) AW.extras.views['erros-sistema'] = VIEW;
    }
    ouvintes.push(() => { const sec = $('view-erros-sistema'); if (sec && sec.classList.contains('active')) renderView(); });

    // ---------------------------------------------------------------------
    // API pública
    // ---------------------------------------------------------------------
    const api = {
        versao: VERSAO,
        lista: () => JSON.parse(JSON.stringify(lista)),
        limpar() { lista = []; try { localStorage.removeItem(KEY); } catch (e) { /* nada */ } avisar(); },
        // para erros já tratados que merecem aparecer: AWObserva.capturar(e, 'salvar pesagem')
        capturar: (erro, onde) => registrar('manual', erro, { onde }),
        aviso: (msg, onde) => registrar('aviso', msg, { onde }),
        testar() { setTimeout(() => { throw new Error('Erro de teste do monitoramento (pode ignorar)'); }, 0); },
        envioExterno: () => !!dsn(),
        abrir() { if (typeof window.navTo === 'function') window.navTo('erros-sistema'); },
        ouvir(fn) { if (typeof fn === 'function') ouvintes.push(fn); },
        _limpar: limpar,
        _quadros: quadros
    };
    window.AWObserva = api;

    function iniciar() { registrarTela(); pintarVersao(); garantirManifest(); }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar);
    else iniciar();
    window.addEventListener('load', () => {
        registrarTela(); pintarVersao(); registrarSW(); setTimeout(pintarVersao, 1500);
        if (dsn() && semDsn.length) semDsn.splice(0).forEach(enviarSentry);
    });
})();
