// =========================================================================
// CONTROLADORIA AW — API E WEBHOOKS (tela do administrador) (v1.0)
//
// Tokens de leitura da API pública (/api/v1) e webhooks (avisos enviados
// para o sistema do cliente quando um mapa, caminhão, compra, requisição ou
// nota muda). Tudo pelas funções da migração 013:
//   api_token_criar / api_token_revogar / api_tokens_listar
//   webhook_salvar / webhook_excluir / webhooks_listar / webhook_testar
//   webhook_entregas_listar / webhook_reenviar
// O token e o segredo do webhook aparecem UMA vez (o banco guarda o hash do
// token; o segredo só volta quando é trocado).
//
// Sem a 013, na demonstração ou sem Supabase: a tela explica e não grava.
// Módulo do plano: 'api' (tela e tokens) e 'webhooks'. Precisa de
// erp-setores.js antes.
//
// Desenvolvido por Caio Victor Rodrigues.
// =========================================================================
(function () {
    'use strict';
    const AW = window.AW = window.AW || {};
    const S = AW.setores;
    if (!S || AW.integracoes) return;
    const { $, esc, toast, modal, closeModal, val, chip } = S;

    const EVENTOS_PADRAO = ['mapas.status', 'caminhoes.status', 'compra.aprovada', 'requisicao.atendida', 'nota.divergente'];
    const EVENTO_TXT = {
        'mapas.status': 'Mapa cego mudou de situação',
        'caminhoes.status': 'Caminhão mudou de situação no pátio',
        'compra.aprovada': 'Compra aprovada',
        'requisicao.atendida': 'Requisição atendida',
        'nota.divergente': 'Nota fiscal com divergência',
        'teste.ping': 'Teste manual',
        '*': 'Todos os eventos'
    };
    const ST_ENTREGA = { pendente: { t: 'Na fila', cls: 'info' }, entregue: { t: 'Entregue', cls: 'ok' }, falhou: { t: 'Falhou', cls: 'danger' } };

    S.registrarPermissoes('api', 'API e webhooks', ['ver', 'tokens', 'webhooks']);
    const podeGerir = () => S.pode('api', 'tokens', () => S.isAdmin());

    // ---------------------------------------------------------------------
    // Dados (funções da 013)
    // ---------------------------------------------------------------------
    const st = { versao: undefined, tokens: [], webhooks: [], entregas: [], carregando: false, erro: '', em: 0 };
    const cliente = () => window.supabaseClient || null;
    const indisponivel = () => S.isDemo() || !cliente();
    const semFuncao = (e) => !!e && (['PGRST202', '42883', '404'].includes(String(e.code)) || /could not find the function|does not exist/i.test(String(e.message || '')));
    const msg = (e) => String((e && (e.message || e.details)) || 'Não foi possível concluir.').replace(/^ERROR:\s*/, '').slice(0, 300);

    async function rpc(nome, args) {
        const r = await cliente().rpc(nome, args || {});
        if (r.error) throw r.error;
        return r.data;
    }

    async function detectar() {
        if (st.versao !== undefined) return st.versao;
        if (indisponivel()) return null; // não guarda: a demonstração pode ser desligada depois
        try { st.versao = await rpc('aw_integracoes_versao'); }
        catch (e) { st.versao = null; if (!semFuncao(e)) console.warn('[API e webhooks] detecção:', e && e.message); }
        return st.versao;
    }

    async function carregar() {
        if (st.carregando) return;
        st.carregando = true;
        st.em = Date.now();
        try {
            if (!(await detectar()) || !S.isAdmin()) return;
            const [tk, wh, en] = await Promise.all([
                rpc('api_tokens_listar').catch((e) => { st.erro = msg(e); return []; }),
                S.modulo('webhooks') ? rpc('webhooks_listar').catch((e) => { st.erro = msg(e); return []; }) : [],
                S.modulo('webhooks') ? rpc('webhook_entregas_listar', { p_limite: 200 }).catch((e) => { st.erro = msg(e); return []; }) : []
            ]);
            st.tokens = Array.isArray(tk) ? tk : [];
            st.webhooks = Array.isArray(wh) ? wh : [];
            st.entregas = Array.isArray(en) ? en : [];
        } finally {
            st.carregando = false;
        }
    }
    const recarregar = () => carregar().then(() => T.forcar()).catch(() => T.forcar());

    // ---------------------------------------------------------------------
    // Utilidades de tela
    // ---------------------------------------------------------------------
    const dt = (iso) => {
        if (!iso) return '---';
        const d = new Date(iso);
        if (isNaN(d)) return '---';
        return esc(d.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }));
    };
    const eventos = () => (st.versao && Array.isArray(st.versao.eventos) && st.versao.eventos.length ? st.versao.eventos : EVENTOS_PADRAO);
    const listaEventos = (arr) => (arr || []).map((e) => EVENTO_TXT[e] || e).join(', ');
    const baseApi = () => location.origin + '/api/v1';

    function copiar(id) {
        const el = $(id);
        if (!el) return;
        const ok = () => toast('Copiado.', 'ok');
        if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(el.value).then(ok, () => { el.select(); toast('Selecione e copie com Ctrl+C.', 'warn'); });
        else { el.select(); try { document.execCommand('copy'); ok(); } catch (e) { toast('Selecione e copie com Ctrl+C.', 'warn'); } }
    }

    function mostrarSegredo(titulo, rotulo, valor, extra) {
        const ok = modal(titulo, `<div class="sk-form one">
            <div class="sk-note"><b>Guarde agora.</b> Por segurança este valor não aparece de novo; se perder, gere outro.</div>
            <label class="sk-field"><span>${esc(rotulo)}</span><input id="aiSegredo" readonly value="${esc(valor)}" style="font-family:monospace"></label>
            ${extra || ''}</div>`,
            '<span style="flex:1"></span><button class="sk-btn" id="aiCopiar"><i class="fas fa-copy"></i> Copiar</button><button class="sk-btn primary" id="aiFechar">Já guardei</button>');
        if (!ok) return;
        $('aiCopiar').onclick = () => copiar('aiSegredo');
        $('aiFechar').onclick = () => { closeModal(); recarregar(); };
        const i = $('aiSegredo'); if (i) { i.focus(); i.select(); }
    }

    function confirmar(titulo, texto, botao, fn) {
        const ok = modal(titulo, `<div class="sk-form one"><div class="sk-note">${texto}</div></div>`,
            `<span style="flex:1"></span><button class="sk-btn" id="aiNao">Cancelar</button><button class="sk-btn primary" id="aiSim">${esc(botao)}</button>`);
        if (!ok) return;
        $('aiNao').onclick = closeModal;
        $('aiSim').onclick = async () => {
            $('aiSim').disabled = true;
            try { await fn(); closeModal(); } catch (e) { toast(msg(e), 'danger'); $('aiSim').disabled = false; }
            recarregar();
        };
    }

    function bloqueado() {
        if (indisponivel()) { toast('Indisponível na demonstração ou sem conexão com o servidor.', 'warn'); return true; }
        if (!st.versao) { toast('Disponível depois da atualização do banco (migração 013).', 'warn'); return true; }
        if (!podeGerir()) { toast('Só o administrador da empresa mexe na API e nos webhooks.', 'warn'); return true; }
        return S.bloqueioGravacao();
    }

    // ---------------------------------------------------------------------
    // Ações: tokens
    // ---------------------------------------------------------------------
    function novoToken() {
        if (bloqueado()) return;
        const ok = modal('Novo token da API', `<div class="sk-form one">
            <label class="sk-field"><span>Nome (para quem é o token)</span><input id="aiNome" maxlength="80" placeholder="Ex.: BI da diretoria, integração do ERP"></label>
            <div class="sk-note">O token é só de leitura: lê parceiros, produtos, pedidos, notas, caminhões, mapas e estoque desta empresa. Limite de 120 chamadas por minuto.</div></div>`,
            '<span style="flex:1"></span><button class="sk-btn" id="aiX">Cancelar</button><button class="sk-btn primary" id="aiOk"><i class="fas fa-key"></i> Criar token</button>');
        if (!ok) return;
        $('aiX').onclick = closeModal;
        $('aiOk').onclick = async () => {
            const nome = val('aiNome');
            if (!nome) return toast('Dê um nome ao token.', 'warn');
            $('aiOk').disabled = true;
            try {
                const token = await rpc('api_token_criar', { p_nome: nome, p_escopos: ['leitura'] });
                closeModal();
                const exemplo = `curl -H "Authorization: Bearer ${token}" ${baseApi()}/caminhoes?limite=10`;
                mostrarSegredo('Token criado', 'Token da API', token,
                    `<label class="sk-field"><span>Exemplo de uso</span><textarea class="awx-ta" rows="3" readonly style="font-family:monospace">${esc(exemplo)}</textarea></label>
                     <div class="sk-note">Documentação: <a href="/api.json" target="_blank" rel="noopener">/api.json</a> (OpenAPI).</div>`);
            } catch (e) { toast(msg(e), 'danger'); $('aiOk').disabled = false; }
        };
    }

    function revogarToken(t) {
        if (!t || t.revogado_em || bloqueado()) return;
        confirmar('Revogar token', `O token <b>${esc(t.nome)}</b> (${esc(t.prefixo)}...) para de funcionar na hora. Quem usa precisará de um token novo.`, 'Revogar', async () => {
            await rpc('api_token_revogar', { p_id: t.id });
            toast('Token revogado.', 'ok');
        });
    }

    // ---------------------------------------------------------------------
    // Ações: webhooks
    // ---------------------------------------------------------------------
    function formWebhook(w) {
        if (bloqueado()) return;
        if (!S.modulo('webhooks')) return toast('Webhooks não fazem parte do plano desta empresa.', 'warn');
        const novo = !w;
        w = w || { url: '', eventos: ['mapas.status'], descricao: '', ativo: true };
        const marcados = new Set(w.eventos || []);
        const ok = modal(novo ? 'Novo webhook' : 'Editar webhook', `<div class="sk-form one">
            <label class="sk-field"><span>Endereço (https)</span><input id="aiUrl" maxlength="500" value="${esc(w.url)}" placeholder="https://erp.suaempresa.com.br/webhooks/controladoria"></label>
            <label class="sk-field"><span>Descrição</span><input id="aiDesc" maxlength="200" value="${esc(w.descricao || '')}" placeholder="Ex.: ERP da matriz"></label>
            <div class="sk-field"><span>Eventos</span>
                <label class="st-check"><input type="checkbox" data-aiev="*"${marcados.has('*') ? ' checked' : ''}> ${esc(EVENTO_TXT['*'])}</label>
                ${eventos().map((e) => `<label class="st-check"><input type="checkbox" data-aiev="${esc(e)}"${marcados.has(e) ? ' checked' : ''}> ${esc(EVENTO_TXT[e] || e)} <small>(${esc(e)})</small></label>`).join('')}
            </div>
            <label class="st-check"><input type="checkbox" id="aiAtivo"${w.ativo !== false ? ' checked' : ''}> Ativo</label>
            <div class="sk-note">Cada aviso vai por POST com o cabeçalho <b>X-AW-Assinatura: sha256=...</b> (HMAC do corpo com o segredo). Se o seu sistema não responder 2xx, tentamos de novo depois de 1, 5, 30, 120 e 720 minutos. Endereços de rede interna não são aceitos.</div></div>`,
            `<span style="flex:1"></span><button class="sk-btn" id="aiX">Cancelar</button><button class="sk-btn primary" id="aiOk"><i class="fas fa-check"></i> Salvar</button>`);
        if (!ok) return;
        $('aiX').onclick = closeModal;
        $('aiOk').onclick = async () => {
            const url = val('aiUrl');
            const evs = [...document.querySelectorAll('[data-aiev]')].filter((c) => c.checked).map((c) => c.dataset.aiev);
            if (!/^https:\/\//i.test(url)) return toast('Use um endereço https://', 'warn');
            if (!evs.length) return toast('Escolha pelo menos um evento.', 'warn');
            $('aiOk').disabled = true;
            try {
                const r = await rpc('webhook_salvar', { p: { id: novo ? null : w.id, url, eventos: evs.includes('*') ? ['*'] : evs, descricao: val('aiDesc'), ativo: !!($('aiAtivo') && $('aiAtivo').checked) } });
                closeModal();
                if (r && r.segredo) mostrarSegredo('Webhook cadastrado', 'Segredo para conferir a assinatura (HMAC-SHA256)', r.segredo);
                else { toast('Webhook salvo.', 'ok'); recarregar(); }
            } catch (e) { toast(msg(e), 'danger'); $('aiOk').disabled = false; }
        };
    }

    function novoSegredo(w) {
        if (!w || bloqueado()) return;
        confirmar('Gerar novo segredo', `O segredo atual do webhook <b>${esc(w.url)}</b> para de valer: o seu sistema precisa passar a usar o novo para conferir a assinatura.`, 'Gerar novo segredo', async () => {
            const r = await rpc('webhook_salvar', { p: { id: w.id, url: w.url, eventos: w.eventos, descricao: w.descricao, ativo: w.ativo, novo_segredo: true } });
            if (r && r.segredo) setTimeout(() => mostrarSegredo('Novo segredo', 'Segredo para conferir a assinatura (HMAC-SHA256)', r.segredo), 50);
        });
    }

    function testarWebhook(w) {
        if (!w || bloqueado()) return;
        rpc('webhook_testar', { p_id: w.id })
            .then(() => { toast('Teste na fila. Ele sai na próxima rodada de envios.', 'ok'); recarregar(); })
            .catch((e) => toast(msg(e), 'danger'));
    }

    function excluirWebhook(w) {
        if (!w || bloqueado()) return;
        confirmar('Excluir webhook', `O endereço <b>${esc(w.url)}</b> deixa de receber avisos e o histórico de entregas dele é apagado.`, 'Excluir', async () => {
            await rpc('webhook_excluir', { p_id: w.id });
            toast('Webhook excluído.', 'ok');
        });
    }

    function reenviar(e) {
        if (!e || e.status === 'pendente' || bloqueado()) return;
        rpc('webhook_reenviar', { p_id: e.id })
            .then(() => { toast('Entrega de volta na fila.', 'ok'); recarregar(); })
            .catch((err) => toast(msg(err), 'danger'));
    }

    // ---------------------------------------------------------------------
    // Tela
    // ---------------------------------------------------------------------
    const T = S.tela({
        id: 'api-webhooks', modulo: 'api', title: 'API e webhooks', menu: 'API e webhooks', group: 'Gestão', icon: 'fa-plug',
        desc: 'Tokens de leitura da API e avisos automáticos para o sistema da empresa', base: ['admin'],
        modos: [{ id: 'tk', t: 'Tokens da API' }, { id: 'wh', t: 'Webhooks' }, { id: 'en', t: 'Entregas' }],
        padrao: { st: '' },
        antesRender() {
            if (!st.carregando && Date.now() - st.em > 15000) recarregar();
        },
        filtros(modo) {
            if (modo === 'en') return `<label>Situação</label><select class="sx-in" data-f="st"><option value="">Todas</option><option value="pendente">Na fila</option><option value="entregue">Entregues</option><option value="falhou">Falharam</option></select>
                <div class="mk-note">As entregas saem a cada rodada de tarefas do servidor. Uma entrega que falhou 6 vezes para; use "Reenviar" depois de corrigir o seu sistema.</div>`;
            if (modo === 'wh') return `<div class="mk-note">O seu sistema recebe um POST em JSON a cada evento. Confira o cabeçalho X-AW-Assinatura (HMAC-SHA256 do corpo com o segredo) antes de aceitar.</div>`;
            return `<div class="mk-note">Endereço da API: <b>${esc(baseApi())}</b><br>Envie o token no cabeçalho <b>Authorization: Bearer awk_...</b>. Documentação em <a href="/api.json" target="_blank" rel="noopener">/api.json</a>.</div>`;
        },
        topo() {
            if (indisponivel()) return '<div class="sk-note">Indisponível na demonstração ou sem conexão com o servidor.</div>';
            if (st.versao === null) return '<div class="sk-note">A API e os webhooks ficam disponíveis depois da atualização do banco (migração 013). Peça ao responsável pelo sistema.</div>';
            if (st.erro) return `<div class="sk-note">${esc(st.erro)}</div>`;
            return '';
        },
        colunas(modo) {
            if (modo === 'wh') return [
                { h: 'Endereço', v: (w) => esc(w.url), csv: (w) => w.url },
                { h: 'Descrição', v: (w) => esc(w.descricao || '---'), csv: (w) => w.descricao },
                { h: 'Eventos', v: (w) => esc(listaEventos(w.eventos)), csv: (w) => (w.eventos || []).join(' ') },
                { h: 'Situação', w: '90px', v: (w) => chip(w.ativo ? 'a' : 'i', { a: { t: 'Ativo', cls: 'ok' }, i: { t: 'Pausado', cls: 'muted' } }), csv: (w) => (w.ativo ? 'Ativo' : 'Pausado') },
                { h: 'Na fila', num: true, w: '70px', v: (w) => esc(w.pendentes || 0), csv: (w) => Number(w.pendentes || 0) },
                { h: 'Falhas', num: true, w: '70px', v: (w) => esc(w.falhas || 0), csv: (w) => Number(w.falhas || 0) },
                { h: 'Última entrega', w: '130px', v: (w) => dt(w.ultima_entrega), csv: (w) => w.ultima_entrega || '' }
            ];
            if (modo === 'en') return [
                { h: 'Criada em', w: '130px', v: (e) => dt(e.criado_em), csv: (e) => e.criado_em },
                { h: 'Evento', v: (e) => esc(EVENTO_TXT[e.tipo] || e.tipo), csv: (e) => e.tipo },
                { h: 'Endereço', v: (e) => esc(e.url), csv: (e) => e.url },
                { h: 'Situação', w: '90px', v: (e) => chip(e.status, ST_ENTREGA), csv: (e) => (ST_ENTREGA[e.status] || {}).t || e.status },
                { h: 'Tentativas', num: true, w: '80px', v: (e) => esc(e.tentativas || 0), csv: (e) => Number(e.tentativas || 0) },
                { h: 'HTTP', num: true, w: '60px', v: (e) => esc(e.ultimo_http || '---'), csv: (e) => e.ultimo_http || '' },
                { h: 'Próxima tentativa / entregue', w: '150px', v: (e) => (e.status === 'entregue' ? dt(e.entregue_em) : e.status === 'pendente' ? dt(e.proxima_em) : '---'), csv: (e) => e.entregue_em || e.proxima_em || '' },
                { h: 'Último erro', v: (e) => esc(e.ultimo_erro || ''), csv: (e) => e.ultimo_erro || '' }
            ];
            return [
                { h: 'Nome', v: (t) => esc(t.nome), csv: (t) => t.nome },
                { h: 'Começo do token', w: '130px', v: (t) => `<code>${esc(t.prefixo)}...</code>`, csv: (t) => t.prefixo },
                { h: 'Escopo', w: '80px', v: (t) => esc((t.escopos || []).join(', ')), csv: (t) => (t.escopos || []).join(' ') },
                { h: 'Criado em', w: '130px', v: (t) => dt(t.criado_em), csv: (t) => t.criado_em },
                { h: 'Último uso', w: '130px', v: (t) => dt(t.ultimo_uso_em), csv: (t) => t.ultimo_uso_em || '' },
                { h: 'Situação', w: '90px', v: (t) => chip(t.revogado_em ? 'r' : 'a', { a: { t: 'Ativo', cls: 'ok' }, r: { t: 'Revogado', cls: 'muted' } }), csv: (t) => (t.revogado_em ? 'Revogado' : 'Ativo') }
            ];
        },
        linhas(modo, f) {
            if (modo === 'wh') return st.webhooks;
            if (modo === 'en') return st.entregas.filter((e) => !f.st || e.status === f.st);
            return st.tokens;
        },
        vazio(modo) {
            if (indisponivel() || st.versao === null) return 'Nada para mostrar aqui ainda.';
            if (st.carregando) return 'Carregando...';
            if (modo !== 'tk' && !S.modulo('webhooks')) return 'Webhooks não fazem parte do plano desta empresa.';
            if (modo === 'wh') return 'Nenhum webhook cadastrado. Use "Novo webhook".';
            if (modo === 'en') return 'Nenhuma entrega ainda.';
            return 'Nenhum token criado. Use "Novo token".';
        },
        acoes(modo) {
            const adm = () => podeGerir();
            if (modo === 'wh') return [
                { id: 'aiNovoWh', txt: 'Novo webhook', icon: 'fa-plus', so: adm, fn: () => formWebhook(null) },
                { id: 'aiEditWh', icon: 'fa-pen', t: 'Editar', sel: true, so: adm, fn: (w) => formWebhook(w) },
                { id: 'aiTestWh', icon: 'fa-paper-plane', t: 'Enviar um teste', sel: true, so: adm, ativo: (w) => !!(w && w.ativo), fn: testarWebhook },
                { id: 'aiSegWh', icon: 'fa-key', t: 'Gerar novo segredo', sel: true, so: adm, fn: novoSegredo },
                { id: 'aiDelWh', icon: 'fa-trash', t: 'Excluir', sel: true, so: adm, fn: excluirWebhook }
            ];
            if (modo === 'en') return [
                { id: 'aiReenv', icon: 'fa-rotate-right', t: 'Reenviar', sel: true, so: adm, ativo: (e) => !!(e && e.status !== 'pendente'), fn: reenviar }
            ];
            return [
                { id: 'aiNovoTk', txt: 'Novo token', icon: 'fa-plus', so: adm, fn: novoToken },
                { id: 'aiRevTk', icon: 'fa-ban', t: 'Revogar', sel: true, so: adm, ativo: (t) => !!(t && !t.revogado_em), fn: revogarToken }
            ];
        },
        rodape(rows, modo) {
            if (modo === 'tk') return `Tokens: <b>${rows.length}</b> · ativos: <b>${rows.filter((t) => !t.revogado_em).length}</b>`;
            if (modo === 'en') return `Entregas: <b>${rows.length}</b> · falharam: <b>${rows.filter((e) => e.status === 'falhou').length}</b>`;
            return `Webhooks: <b>${rows.length}</b>`;
        }
    });

    AW.integracoes = { carregar: recarregar, detectar, estado: () => st, EVENTOS_PADRAO };
})();
