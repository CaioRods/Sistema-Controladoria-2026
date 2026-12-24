// =========================================================================
// CONTROLADORIA — MODO CAMPO: CASCA DA PÁGINA /campo (v1)
//
// Página leve para o celular: porteiro, almoxarife e técnico de manutenção.
//   - Sessão: a mesma do sistema (Supabase Auth). Sem sessão -> login com
//     volta para /campo. Sem sinal, usa o último usuário confirmado neste
//     aparelho (só nome, papel e setor; nunca senha nem token).
//   - Menu por papel (admin e encarregado veem tudo) e por módulo do plano.
//   - Contador de pendências sempre visível; painel para revisar, tentar de
//     novo ou descartar o que não foi enviado.
//   - Service worker próprio (/campo-sw.js, escopo /campo).
//
// As tarefas se registram em AWCampo.registrar({ id, titulo, descricao,
// papel, modulo, abrir(ctx) }) (campo/portaria.js, almox.js, manutencao.js).
//
// Desenvolvido por Caio Victor Rodrigues.
// =========================================================================
(function () {
    'use strict';
    const C = window.AWCampo = window.AWCampo || {};
    if (C.iniciado) return;
    C.iniciado = true;
    const F = C.filaLib, U = C.ui, D = C.dados;
    const { esc, $, norm } = U;

    const LS_USUARIO = 'aw_campo_usuario';
    const LOGIN = '/login?volta=%2Fcampo';
    const ehPrevia = () => location.port === '5181' || location.protocol === 'file:';

    C.tarefas = C.tarefas || [];
    C.registrar = (def) => { if (def && def.id && !C.tarefas.some((t) => t.id === def.id)) C.tarefas.push(def); };

    // ---------------------------------------------------------------------
    // Sessão
    // ---------------------------------------------------------------------
    const lerJson = (store, k) => { try { return JSON.parse(store.getItem(k) || 'null'); } catch (e) { return null; } };
    function usuarioDoPerfil(p) {
        return {
            id: p.id, username: p.username, role: p.role, sector: p.sector, subType: p.sub_type || null,
            label: p.label || '', fullname: p.full_name || ''
        };
    }
    function guardarUsuario(u) {
        const min = { id: u.id || null, username: u.username, role: u.role, sector: u.sector, subType: u.subType || null, label: u.label || '', fullname: u.fullname || '' };
        try { localStorage.setItem(LS_USUARIO, JSON.stringify(min)); } catch (e) { /* sem espaço */ }
        try {
            const atual = lerJson(sessionStorage, 'loggedInUser');
            if (!atual || atual.username !== min.username) sessionStorage.setItem('loggedInUser', JSON.stringify(min));
        } catch (e) { /* sem sessão */ }
        return min;
    }
    const comTempo = (p, ms) => Promise.race([Promise.resolve(p), new Promise((_, ko) => setTimeout(() => ko(new Error('Tempo esgotado')), ms))]);

    async function obterSessao() {
        const guardado = lerJson(sessionStorage, 'loggedInUser') || lerJson(localStorage, LS_USUARIO);
        const c = window.supabaseClient;
        if (!c || !c.auth) {
            if (ehPrevia() && guardado) return { usuario: guardado, offline: true };
            return null;
        }
        let sess = null, erroSessao = null;
        try {
            const r = await comTempo(c.auth.getSession(), 6000);
            sess = r && r.data && r.data.session;
            erroSessao = r && r.error;
        } catch (e) { erroSessao = e; }
        if (!sess) {
            // prévia local (porta 5181): sessão falsa do /__seed, banco bloqueado
            if (ehPrevia() && guardado) return { usuario: guardado, offline: true };
            if (erroSessao && F.codigoErro(erroSessao) === 'rede' && guardado) return { usuario: guardado, offline: true };
            return null;
        }
        if (navigator.onLine === false) {
            if (guardado && (!guardado.id || guardado.id === sess.user.id)) return { usuario: guardado, offline: true };
        }
        try {
            const r = await comTempo(c.from('profiles').select('*').eq('id', sess.user.id).maybeSingle(), 10000);
            if (r && r.error) throw r.error;
            const p = r && r.data;
            if (!p || !p.active) {
                try { await c.auth.signOut(); } catch (e) { /* segue */ }
                return { negado: 'Conta desativada ou sem perfil. Fale com o administrador.' };
            }
            return { usuario: guardarUsuario(Object.assign({}, guardado || {}, usuarioDoPerfil(p))), offline: false };
        } catch (e) {
            if (guardado && (!guardado.id || guardado.id === sess.user.id)) return { usuario: guardado, offline: true };
            return { negado: 'Sem conexão com o servidor. Abra o Modo campo uma vez com internet para guardar seu acesso neste aparelho.' };
        }
    }

    // ---------------------------------------------------------------------
    // Papéis
    // ---------------------------------------------------------------------
    function papeisDo(u) {
        const r = norm(u.role), s = norm(u.sector), st = String(u.subType || '').toUpperCase(), lbl = norm(u.label);
        if (r.includes('admin') || r.includes('encarreg') || s === 'recebimento' || norm(u.username) === 'admin') return new Set(['portaria', 'almox', 'manutencao']);
        const out = new Set();
        if (s === 'portaria' || st === 'GAVA' || /portaria/.test(lbl)) out.add('portaria');
        if (st === 'ALM' || /almox/.test(s + ' ' + lbl)) out.add('almox');
        if (st === 'MANUT' || st === 'INFRA' || /manuten|infra/.test(s + ' ' + lbl)) out.add('manutencao');
        return out;
    }
    const ehGestor = (u) => { const r = norm(u.role); return r.includes('admin') || r.includes('encarreg') || norm(u.sector) === 'recebimento' || norm(u.username) === 'admin'; };
    const ehAdmin = (u) => norm(u.role).includes('admin') || norm(u.username) === 'admin';
    function temModulo(id) {
        const t = window.AWTenant;
        if (!t || typeof t.temModulo !== 'function') return true;
        try { return t.temModulo(id) !== false; } catch (e) { return true; }
    }
    function podeGravar() {
        const t = window.AWTenant;
        if (!t || typeof t.podeGravar !== 'function') return true;
        try { return t.podeGravar() !== false; } catch (e) { return true; }
    }

    // ---------------------------------------------------------------------
    // Estado da página
    // ---------------------------------------------------------------------
    let ctx = null, armazem = null, fila = null, usuario = null;
    const memo = {}; // listas lidas nesta visita (evita reler a cada toque)

    function pintarRede(estado) {
        const el = $('cpRede');
        if (!el) return;
        const on = estado != null ? estado : navigator.onLine !== false;
        el.textContent = on ? 'Conectado' : 'Sem sinal';
        el.className = 'cp-rede ' + (on ? 'on' : 'off');
    }
    function pintarPendencias(r) {
        const b = $('cpPend');
        if (!b) return;
        const n = r.total;
        b.textContent = n ? (n === 1 ? '1 pendência' : n + ' pendências') : 'Tudo enviado';
        b.className = 'cp-pend' + (r.revisar || r.erro ? ' alerta' : n ? ' espera' : ' ok');
        b.setAttribute('aria-label', n ? `${n} operação(ões) não enviada(s)` + (r.revisar ? `, ${r.revisar} para revisar` : '') + '. Abrir a lista.' : 'Tudo enviado. Abrir a lista.');
    }

    async function lista(colecao, opts) {
        const o = opts || {};
        const k = 'lista:' + colecao;
        let base = null;
        const fresco = memo[k] && Date.now() - memo[k].em < 20000;
        if (fresco && !o.forcar) base = memo[k].linhas;
        else if (navigator.onLine !== false && !ctx.offlineForcado) {
            try {
                base = await D.listar(colecao);
                memo[k] = { em: Date.now(), linhas: base };
                pintarRede(true);
                armazem.gravarCache(k, base).catch(() => null);
            } catch (e) {
                if (F.codigoErro(e) === 'rede') pintarRede(false);
                base = null;
            }
        }
        if (!base) base = await armazem.lerCache(k).catch(() => null);
        if (!base) {
            // mesma cópia que a home guarda neste aparelho (e a da prévia local)
            try { base = JSON.parse(localStorage.getItem(D.chave(colecao)) || '[]'); } catch (e) { base = []; }
            if (!Array.isArray(base)) base = [];
        }
        const ops = await fila.listar();
        return F.aplicarPendencias(base, ops, colecao);
    }

    async function enfileirar(desc) {
        if (!podeGravar()) {
            U.toast('A empresa está em modo somente leitura. Nada foi gravado.', 'erro');
            return null;
        }
        const op = await fila.adicionar(Object.assign({ dono: usuario.username }, desc));
        // tenta já; sem sinal fica guardado
        fila.processar().then((r) => {
            if (r && r.parouPorRede) pintarRede(false);
            else if (r && r.enviados) { pintarRede(true); Object.keys(memo).forEach((k) => delete memo[k]); }
            if (r && r.revisar) U.toast('Uma operação precisa de revisão: outra pessoa alterou o registro.', 'erro');
        }).catch(() => null);
        return op;
    }

    // ---------------------------------------------------------------------
    // Telas
    // ---------------------------------------------------------------------
    function tela(o) {
        const main = $('cpMain');
        const voltar = o.voltar === false ? '' : '<button type="button" class="cp-btn cp-voltar" id="cpVoltar">Voltar</button>';
        main.innerHTML = `<div class="cp-tela-topo">${voltar}<h1 class="cp-tela-titulo" id="cpTitulo" tabindex="-1">${esc(o.titulo || '')}</h1></div>`
            + (o.sub ? `<p class="cp-sub">${esc(o.sub)}</p>` : '') + `<div class="cp-tela">${o.html || ''}</div>`;
        const vb = $('cpVoltar');
        if (vb) vb.onclick = () => (typeof o.voltar === 'function' ? o.voltar() : inicio());
        const t = $('cpTitulo');
        if (t) t.focus({ preventScroll: false });
        window.scrollTo(0, 0);
        return main.querySelector('.cp-tela');
    }

    function inicio() {
        const papeis = papeisDo(usuario);
        const visiveis = C.tarefas.filter((t) => papeis.has(t.papel) && temModulo(t.modulo));
        const nome = String(usuario.fullname || usuario.username || '').split(' ')[0];
        const html = visiveis.length
            ? `<div class="cp-menu">${visiveis.map((t) => `<button type="button" class="cp-cartao" data-tarefa="${esc(t.id)}"><span class="cp-cartao-t">${esc(t.titulo)}</span><span class="cp-cartao-d">${esc(t.descricao || '')}</span></button>`).join('')}</div>`
            : `<div class="cp-vazio"><p>Seu usuário não tem tarefas no Modo campo.</p><p>O Modo campo é para portaria, almoxarifado e manutenção. Peça ao administrador para ajustar o seu setor, ou use o <a href="/home">sistema completo</a>.</p></div>`;
        const corpo = tela({ titulo: 'Olá, ' + nome, sub: podeGravar() ? 'Escolha a tarefa.' : 'A empresa está em modo somente leitura: dá para consultar, não para gravar.', html, voltar: false });
        corpo.querySelectorAll('[data-tarefa]').forEach((b) => {
            b.onclick = () => {
                const t = C.tarefas.find((x) => x.id === b.dataset.tarefa);
                if (t) { try { t.abrir(ctx); } catch (e) { console.error('[Campo]', e); U.toast('Não foi possível abrir esta tarefa.', 'erro'); } }
            };
        });
    }

    const ESTADOS = { pendente: 'Esperando envio', revisar: 'Precisa revisar', erro: 'Não enviado' };
    async function painelPendencias() {
        const ops = await fila.listar();
        const linhas = ops.map((op) => {
            const outro = op.dono && op.dono !== usuario.username;
            return `<li class="cp-op ${esc(op.estado)}">
                <div class="cp-op-t">${esc(op.resumo || op.nome || (op.tipo + ' ' + (op.colecao || '')))}</div>
                <div class="cp-op-s">${esc(ESTADOS[op.estado] || op.estado)} · feito às ${esc(new Date(op.criadoEm).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }))}${op.tentativas ? ' · ' + esc(op.tentativas) + ' tentativa(s)' : ''}${outro ? ' · de ' + esc(String(op.dono).toUpperCase()) + ' (entre com esse usuário para enviar)' : ''}</div>
                ${op.erro ? `<div class="cp-op-e">${esc(op.erro)}</div>` : ''}
                ${op.estado !== 'pendente' ? `<div class="cp-op-b"><button type="button" class="cp-btn" data-de-novo="${esc(op.op)}">Tentar de novo</button><button type="button" class="cp-btn perigo" data-descartar="${esc(op.op)}">Descartar</button></div>` : ''}
            </li>`;
        }).join('');
        const corpo = tela({
            titulo: 'Pendências deste aparelho',
            sub: ops.length ? 'O que ainda não chegou ao servidor. Sai sozinho quando houver sinal.' : 'Tudo o que foi feito aqui já chegou ao servidor.',
            html: (ops.length ? `<ul class="cp-ops">${linhas}</ul>` : '') + `<div class="cp-acoes"><button type="button" class="cp-btn primario" id="cpEnviarAgora">Enviar agora</button></div>`
                + '<p class="cp-nota">"Precisa revisar": outra pessoa mudou o mesmo registro antes do envio. Nada foi sobrescrito. Confira no sistema e, se ainda fizer sentido, toque em "Tentar de novo" (ele compara de novo) ou descarte e refaça.</p>'
        });
        corpo.onclick = async (e) => {
            const d = e.target.closest('[data-de-novo]'), x = e.target.closest('[data-descartar]');
            if (d) {
                const op = (await fila.listar()).find((o) => o.op === d.dataset.deNovo);
                if (op && op.estado === 'revisar') {
                    const ok = await U.confirmar('Tentar de novo compara outra vez com o servidor. Se o registro ainda estiver diferente, continua em revisão. Continuar?', { titulo: 'Tentar de novo', ok: 'Tentar de novo' });
                    if (!ok) return;
                }
                await fila.tentarDeNovo(d.dataset.deNovo);
                await fila.processar().catch(() => null);
                painelPendencias();
            }
            if (x) {
                const ok = await U.confirmar('Descartar esta operação? Ela não será enviada e não dá para desfazer.', { titulo: 'Descartar', ok: 'Descartar', perigo: true });
                if (!ok) return;
                await fila.descartar(x.dataset.descartar);
                painelPendencias();
            }
        };
        $('cpEnviarAgora').onclick = async () => {
            if (navigator.onLine === false) { U.toast('Sem sinal agora. Envia sozinho quando a conexão voltar.', 'aviso'); return; }
            const r = await fila.processar().catch(() => null);
            if (r && r.parouPorRede) { pintarRede(false); U.toast('Sem conexão com o servidor. Tentamos de novo em 30 segundos.', 'aviso'); }
            else if (r) U.toast(r.enviados ? `${r.enviados} enviada(s).` : 'Nada novo para enviar.', 'ok');
            painelPendencias();
        };
    }

    // ---------------------------------------------------------------------
    // Saída
    // ---------------------------------------------------------------------
    async function aoSair() {
        if (!fila) return { apagou: true };
        const r = await fila.aoSair().catch(() => ({ apagou: false, total: 0 }));
        if (r.apagou) { try { localStorage.removeItem(LS_USUARIO); } catch (e) { /* ignora */ } }
        return r;
    }
    // Disparado pelo sistema (ACESSO) antes de sair ou trocar de empresa
    document.addEventListener('aw:sair', (e) => {
        const p = aoSair().then((r) => {
            if (!r.apagou) {
                const nome = armazem && armazem.nome;
                try { if (e && e.detail && typeof e.detail.manter === 'function' && nome) e.detail.manter(nome); } catch (x) { /* contrato opcional */ }
                U.toast(`Há ${r.total} operação(ões) do Modo campo não enviada(s). Elas ficam guardadas neste aparelho e saem na próxima entrada.`, 'aviso');
            }
        });
        try { if (e && e.detail && typeof e.detail.esperar === 'function') e.detail.esperar(p); } catch (x) { /* contrato opcional */ }
    });
    async function sair() {
        const r = fila ? await fila.resumo() : { total: 0 };
        if (r.total) {
            const ok = await U.confirmar(`Há ${r.total} operação(ões) ainda não enviada(s). Se sair agora, elas ficam guardadas neste aparelho e são enviadas quando ${String(usuario.username).toUpperCase()} entrar de novo. Sair mesmo assim?`, { titulo: 'Sair do Modo campo', ok: 'Sair' });
            if (!ok) return;
        }
        try { document.dispatchEvent(new CustomEvent('aw:sair', { detail: { origem: 'campo' } })); } catch (e) { /* navegador antigo */ }
        await aoSair();
        try { if (window.AWAuth && typeof window.AWAuth.signOut === 'function') await window.AWAuth.signOut(); } catch (e) { /* segue */ }
        try { sessionStorage.removeItem('loggedInUser'); } catch (e) { /* ignora */ }
        location.href = LOGIN;
    }

    // ---------------------------------------------------------------------
    // Service worker (cache da casca para abrir sem sinal)
    // ---------------------------------------------------------------------
    function registrarSW() {
        if (!('serviceWorker' in navigator)) return;
        const seguro = location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1';
        if (!seguro || ehPrevia()) return;
        navigator.serviceWorker.register('/campo-sw.js', { scope: '/campo' }).then((reg) => {
            const urls = [location.pathname].concat((performance.getEntriesByType ? performance.getEntriesByType('resource') : [])
                .map((x) => x.name).filter((u) => u.startsWith(location.origin) && !/\/api\//.test(u)));
            const mandar = (sw) => { try { sw.postMessage({ tipo: 'guardar', urls }); } catch (e) { /* segue */ } };
            if (reg.active) mandar(reg.active);
            else navigator.serviceWorker.ready.then((r) => r.active && mandar(r.active)).catch(() => null);
        }).catch((e) => console.warn('[Campo] service worker não registrado:', e && e.message));
    }

    // ---------------------------------------------------------------------
    // Início
    // ---------------------------------------------------------------------
    async function iniciar() {
        pintarRede();
        window.addEventListener('online', () => pintarRede(true));
        window.addEventListener('offline', () => pintarRede(false));
        try { const n = window.AW_PRODUTO && window.AW_PRODUTO.nome; if (n) $('cpProduto').textContent = n; } catch (e) { /* segue */ }

        const s = await obterSessao();
        if (!s) { location.href = LOGIN; return; }
        if (s.negado) {
            $('cpMain').innerHTML = `<div class="cp-vazio" role="alert"><p>${esc(s.negado)}</p><p><a class="cp-btn primario" href="${LOGIN}">Entrar</a></p></div>`;
            return;
        }
        usuario = s.usuario;
        window.loggedUser = usuario;
        try { if (window.AWTenant && window.AWTenant.ready) await comTempo(window.AWTenant.ready, 6000); } catch (e) { /* segue com o que tiver */ }

        const nomeDb = F.nomeBanco(window.AWTenant);
        armazem = F.armazemIndexedDB(nomeDb) || F.armazemMemoria();
        if (armazem.nome === 'memoria') U.toast('Este navegador não guarda dados offline. Mantenha a conexão.', 'aviso');
        const enviar = F.criarEnviador({
            obter: (c, id) => D.obter(c, id),
            salvar: (c, r, o) => D.salvar(c, r, o),
            excluir: (c, id) => D.excluir(c, id),
            numero: (c) => D.numero(c),
            acao: D.acao
        });
        fila = F.criarFila({
            armazem, enviar,
            podeEnviar: (op) => !op.dono || op.dono === usuario.username,
            aoMudar: pintarPendencias
        });
        await fila.avisar();
        fila.iniciar({ intervalo: 30000 });

        ctx = {
            usuario, ui: U, dados: D, fila, filaLib: F,
            papeis: papeisDo(usuario), ehGestor: () => ehGestor(usuario), ehAdmin: () => ehAdmin(usuario),
            temModulo, podeGravar, lista, enfileirar, tela, inicio,
            offline: s.offline, offlineForcado: false,
            esquecer: (colecao) => { delete memo['lista:' + colecao]; },
            cache: { ler: (k) => armazem.lerCache(k).catch(() => null), gravar: (k, v) => armazem.gravarCache(k, v).catch(() => null) },
            nomeUsuario: () => String(usuario.username || 'sistema')
        };
        C.ctx = ctx;

        $('cpUsuario').textContent = String(usuario.fullname || usuario.username || '');
        $('cpPend').onclick = painelPendencias;
        $('cpSair').onclick = sair;
        $('cpInicio').onclick = inicio;
        inicio();
        registrarSW();
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar);
    else iniciar();
})();
