// =========================================================================
// CONTROLADORIA — MODO CAMPO: MANUTENÇÃO (v1)
//
// Chamados do técnico pelo celular: ver os seus e os que estão sem
// responsável, iniciar o atendimento, marcar que aguarda peça e concluir com
// o serviço executado e foto. Mesmo formato e mesmo histórico da tela
// "Chamados e OS" (erp-chamados.js), inclusive a pausa do prazo (SLA)
// enquanto aguarda peça.
//
// Desenvolvido por Caio Victor Rodrigues.
// =========================================================================
(function () {
    'use strict';
    const C = window.AWCampo = window.AWCampo || {};
    if (!C.ui || !C.filaLib) return;
    const U = C.ui;
    const { esc, norm } = U;

    const AREAS = { MANUTENCAO: 'Manutenção', INFRA: 'Infraestrutura', TI: 'TI', FACILITIES: 'Facilities / limpeza', SST: 'Segurança do trabalho' };
    const PRIOR = { URGENTE: { t: 'Urgente', cls: 'perigo', o: 0 }, ALTA: { t: 'Alta', cls: 'aviso', o: 1 }, MEDIA: { t: 'Média', cls: 'info', o: 2 }, BAIXA: { t: 'Baixa', cls: 'mudo', o: 3 } };
    const STATUS = {
        ABERTO: { t: 'Aberto', cls: 'perigo' }, EM_ATENDIMENTO: { t: 'Em atendimento', cls: 'aviso' }, AGUARDANDO: { t: 'Aguardando peça/terceiro', cls: 'info' },
        CONCLUIDO: { t: 'Concluído', cls: 'ok' }, CANCELADO: { t: 'Cancelado', cls: 'mudo' }
    };
    const SLA_PADRAO = { URGENTE: 4, ALTA: 8, MEDIA: 24, BAIXA: 72 };
    const FECHADO = (s) => s === 'CONCLUIDO' || s === 'CANCELADO';
    const MAX_FOTOS = 4;
    const limpo = (r) => { const o = Object.assign({}, r); delete o._pendente; return o; };
    const mins = (a, b) => { const x = Date.parse(a), y = Date.parse(b); return isNaN(x) || isNaN(y) ? null : Math.round((y - x) / 60000); };
    const fmtMin = (m) => { if (m == null || isNaN(m)) return '---'; m = Math.abs(Math.round(m)); if (m >= 1440) return Math.floor(m / 1440) + 'd ' + Math.floor((m % 1440) / 60) + 'h'; const h = Math.floor(m / 60); return h ? `${h}h ${m % 60}min` : `${m}min`; };

    function historico(item, texto, quem) {
        item.historico = Array.isArray(item.historico) ? item.historico.slice() : [];
        item.historico.push({ em: U.agoraBR(), por: quem, texto: String(texto || '').slice(0, 600) });
        return item;
    }
    // Igual ao mudarStatus de erp-chamados.js (pausa do prazo enquanto aguarda)
    function mudarStatus(c, novo, texto, quem) {
        const agora = U.agoraBR();
        if (c.status === novo) return c;
        if (c.status === 'AGUARDANDO' && c.pausaDesde) { c.pausaMin = Number(c.pausaMin || 0) + Math.max(0, mins(c.pausaDesde, agora) || 0); c.pausaDesde = null; }
        if (novo === 'AGUARDANDO') c.pausaDesde = agora;
        if (novo === 'EM_ATENDIMENTO' && !c.inicioEm) c.inicioEm = agora;
        if (FECHADO(novo)) { c.concluidoEm = agora; c.concluidoPor = quem; } else { c.concluidoEm = null; }
        historico(c, (texto ? texto + ' · ' : '') + 'Situação: ' + (STATUS[novo] || {}).t, quem);
        c.status = novo;
        return c;
    }
    function prazo(c) {
        if (FECHADO(c.status)) return '';
        const horas = Number(c.slaHoras || SLA_PADRAO[c.prioridade] || 24);
        const agora = U.agoraBR();
        let pausa = Number(c.pausaMin || 0);
        if (c.status === 'AGUARDANDO' && c.pausaDesde) pausa += Math.max(0, mins(c.pausaDesde, agora) || 0);
        const resta = horas * 60 - Math.max(0, (mins(c.abertoEm, agora) || 0) - pausa);
        if (c.status === 'AGUARDANDO') return `<span class="cp-st info">prazo pausado (${esc(fmtMin(resta))})</span>`;
        if (resta < 0) return `<span class="cp-st perigo">prazo estourou há ${esc(fmtMin(-resta))}</span>`;
        return `<span class="cp-st ${resta <= 120 ? 'aviso' : 'ok'}">faltam ${esc(fmtMin(resta))}</span>`;
    }

    const minha = (c, eu) => norm(c.responsavel) === norm(eu);
    const daArea = (c, ctx) => {
        if (ctx.ehGestor()) return true;
        const st = String(ctx.usuario.subType || '').toUpperCase();
        if (st === 'INFRA') return c.area === 'INFRA';
        return c.area === 'MANUTENCAO' || c.area === 'INFRA' || !c.area;
    };

    // ---------------- lista ----------------
    async function lista(ctx) {
        const corpo = ctx.tela({ titulo: 'Manutenção', html: '<p class="cp-carregando">Carregando...</p>' });
        const eu = ctx.nomeUsuario();
        const [todos, equipamentos] = await Promise.all([ctx.lista('chamados'), ctx.lista('equipamentos').catch(() => [])]);
        const nomeEq = (id) => { const e = equipamentos.find((x) => x.id === id); return e ? [e.codigo, e.nome].filter(Boolean).join(' · ') : ''; };
        const abertos = todos.filter((c) => !FECHADO(c.status));
        const ord = (a, b) => ((PRIOR[a.prioridade] || {}).o ?? 9) - ((PRIOR[b.prioridade] || {}).o ?? 9) || String(a.abertoEm || '').localeCompare(String(b.abertoEm || ''));
        const meus = abertos.filter((c) => minha(c, eu)).sort(ord);
        const livres = abertos.filter((c) => !c.responsavel && daArea(c, ctx)).sort(ord);
        const item = (c) => `<li><button type="button" class="cp-item cp-item-btn" data-ch="${esc(c.id)}">
            <span class="cp-item-t">Nº ${esc(c.numero != null ? c.numero : '---')} · ${esc(c.titulo || 'Sem título')}${c._pendente ? ' <span class="cp-tag">não enviado</span>' : ''}</span>
            <span class="cp-item-s"><span class="cp-st ${esc((PRIOR[c.prioridade] || {}).cls || '')}">${esc((PRIOR[c.prioridade] || {}).t || c.prioridade || '')}</span> · ${esc((STATUS[c.status] || {}).t || c.status)} · ${prazo(c)}</span>
            <span class="cp-item-s">${esc(c.local || c.setor || '---')}${c.equipamentoId && nomeEq(c.equipamentoId) ? ' · ' + esc(nomeEq(c.equipamentoId)) : ''}</span>
        </button></li>`;
        corpo.innerHTML = `<h2 class="cp-h2">Comigo (${meus.length})</h2>
            <ul class="cp-lista">${meus.length ? meus.map(item).join('') : '<li class="cp-vazio">Nenhum chamado com você.</li>'}</ul>
            <h2 class="cp-h2">Sem responsável (${livres.length})</h2>
            <ul class="cp-lista">${livres.length ? livres.map(item).join('') : '<li class="cp-vazio">Nenhum chamado esperando técnico.</li>'}</ul>`;
        corpo.onclick = (e) => {
            const b = e.target.closest('[data-ch]');
            if (b) { const c = todos.find((x) => x.id === b.dataset.ch); if (c) detalhe(ctx, c, nomeEq(c.equipamentoId)); }
        };
    }

    // ---------------- detalhe ----------------
    function detalhe(ctx, c, equipamento) {
        const eu = ctx.nomeUsuario();
        const quemMaiusc = String(eu).toUpperCase();
        const base = limpo(c);
        const hist = (c.historico || []).slice(-6).reverse();
        const fotos = (c.fotos || []).map(U.fotoSegura).filter(Boolean);
        const corpo = ctx.tela({
            titulo: `Chamado nº ${c.numero != null ? c.numero : '---'}`, voltar: () => lista(ctx),
            html: `<div class="cp-ficha">
                <div class="cp-ficha-t">${esc(c.titulo || 'Sem título')}</div>
                <div class="cp-item-s"><span class="cp-st ${esc((PRIOR[c.prioridade] || {}).cls || '')}">${esc((PRIOR[c.prioridade] || {}).t || '')}</span> · ${esc((STATUS[c.status] || {}).t || c.status)} · ${prazo(c)}</div>
                <dl class="cp-kv">
                    <dt>Área</dt><dd>${esc(AREAS[c.area] || c.area || '---')}</dd>
                    <dt>Local</dt><dd>${esc(c.local || '---')}</dd>
                    ${equipamento ? `<dt>Equipamento</dt><dd>${esc(equipamento)}</dd>` : ''}
                    <dt>Aberto</dt><dd>${esc(U.fmtDT(c.abertoEm))} por ${esc(String(c.solicitante || '').toUpperCase())}</dd>
                    <dt>Responsável</dt><dd>${esc(c.responsavel || '---')}</dd>
                </dl>
                ${c.descricao ? `<p class="cp-desc">${esc(c.descricao)}</p>` : ''}
                ${fotos.length ? `<div class="cp-fotos">${fotos.map((f, i) => `<img src="${esc(f)}" alt="Foto ${i + 1} do chamado">`).join('')}</div>` : ''}
            </div>
            <div class="cp-acoes" id="chAcoes"></div>
            <h2 class="cp-h2">Histórico</h2>
            <ol class="cp-hist">${hist.length ? hist.map((h) => `<li><span class="cp-item-s">${esc(U.fmtDT(h.em))} · ${esc(String(h.por || '').toUpperCase())}</span>${esc(h.texto)}</li>`).join('') : '<li class="cp-vazio">Sem histórico ainda.</li>'}</ol>`
        });
        const acoes = corpo.querySelector('#chAcoes');
        const botoes = [];
        if (!FECHADO(c.status)) {
            if (!c.responsavel || !minha(c, eu)) botoes.push(['chAssumir', 'primario grande', c.responsavel ? 'Assumir e iniciar' : 'Iniciar atendimento']);
            else if (c.status !== 'EM_ATENDIMENTO') botoes.push(['chIniciar', 'primario grande', c.status === 'AGUARDANDO' ? 'Retomar atendimento' : 'Iniciar atendimento']);
            if (minha(c, eu)) {
                botoes.push(['chConcluir', minha(c, eu) && c.status === 'EM_ATENDIMENTO' ? 'primario grande' : '', 'Concluir']);
                if (c.status !== 'AGUARDANDO') botoes.push(['chAguardar', '', 'Aguardando peça/terceiro']);
            }
        }
        acoes.innerHTML = botoes.length ? botoes.map(([id, cls, t]) => `<button type="button" class="cp-btn ${cls}" id="${id}">${esc(t)}</button>`).join('') : '<p class="cp-nota">Chamado encerrado.</p>';
        const gravar = async (novo, resumo, msg) => {
            const op = await ctx.enfileirar({ tipo: 'salvar', colecao: 'chamados', dados: novo, base, resumo });
            if (op) { U.toast(msg, 'ok'); lista(ctx); }
        };
        const b = (id) => corpo.querySelector('#' + id);
        if (b('chAssumir')) b('chAssumir').onclick = async () => {
            if (c.responsavel && !(await U.confirmar(`Este chamado está com ${c.responsavel}. Assumir mesmo assim?`, { titulo: 'Assumir chamado', ok: 'Assumir' }))) return;
            const a = Object.assign({}, base, { responsavel: quemMaiusc });
            mudarStatus(a, 'EM_ATENDIMENTO', 'Assumido por ' + quemMaiusc, eu);
            if (a.status === base.status) historico(a, 'Responsável: ' + quemMaiusc, eu);
            gravar(a, `Chamado nº ${c.numero}: assumido`, `Chamado nº ${c.numero} com você.`);
        };
        if (b('chIniciar')) b('chIniciar').onclick = () => {
            const a = mudarStatus(Object.assign({}, base), 'EM_ATENDIMENTO', 'Atendimento iniciado', eu);
            gravar(a, `Chamado nº ${c.numero}: em atendimento`, 'Atendimento iniciado.');
        };
        if (b('chAguardar')) b('chAguardar').onclick = async () => {
            let motivo = '';
            const v = await U.dialogo({
                titulo: 'Aguardando peça ou terceiro',
                html: '<label class="cp-campo"><span>O que está faltando</span><input id="chMot" maxlength="300" autocomplete="off"></label><p class="cp-nota">O prazo fica pausado enquanto aguarda.</p>',
                botoes: [{ texto: 'Cancelar', valor: null }, { texto: 'Confirmar', tipo: 'primario', valor: 'ok', antes: (cp) => { motivo = String(cp.querySelector('#chMot').value || '').trim(); if (!motivo) { U.toast('Escreva o que está faltando.', 'aviso'); return false; } return true; } }]
            });
            if (v !== 'ok') return;
            const a = mudarStatus(Object.assign({}, base), 'AGUARDANDO', 'Aguardando: ' + motivo, eu);
            gravar(a, `Chamado nº ${c.numero}: aguardando`, 'Chamado marcado como aguardando.');
        };
        if (b('chConcluir')) b('chConcluir').onclick = () => concluir(ctx, c, base);
    }

    // ---------------- concluir ----------------
    function concluir(ctx, c, base) {
        const eu = ctx.nomeUsuario();
        const fotos = (base.fotos || []).map(U.fotoSegura).filter(Boolean);
        const novas = [];
        ctx.tela({
            titulo: `Concluir chamado nº ${c.numero != null ? c.numero : '---'}`, voltar: () => detalhe(ctx, c, ''),
            html: `<form class="cp-form" id="chcForm" novalidate>
                <label class="cp-campo"><span>Serviço executado</span><textarea id="chcSol" rows="4" maxlength="2000">${esc(base.solucao || '')}</textarea></label>
                <label class="cp-campo"><span>Observação (opcional)</span><input id="chcObs" maxlength="300" autocomplete="off"></label>
                <label class="cp-campo"><span>Foto do serviço (até ${MAX_FOTOS} no chamado)</span><input type="file" id="chcFoto" accept="image/*" capture="environment" multiple></label>
                <div class="cp-fotos" id="chcThumbs" aria-live="polite"></div>
                <div class="cp-acoes"><button type="submit" class="cp-btn primario grande" id="chcOk">Concluir chamado</button></div>
            </form>`
        });
        const $ = U.$;
        const pintar = () => {
            $('chcThumbs').innerHTML = novas.map((f, i) => `<div class="cp-foto"><img src="${esc(f)}" alt="Foto nova ${i + 1}"><button type="button" class="cp-btn" data-rm="${i}" aria-label="Remover foto ${i + 1}">Remover</button></div>`).join('');
        };
        $('chcThumbs').onclick = (e) => { const x = e.target.closest('[data-rm]'); if (x) { novas.splice(Number(x.dataset.rm), 1); pintar(); } };
        $('chcFoto').onchange = async (e) => {
            const livres = Math.max(0, MAX_FOTOS - fotos.length - novas.length);
            const files = [...e.target.files].slice(0, livres);
            if (e.target.files.length > files.length) U.toast(`No máximo ${MAX_FOTOS} fotos por chamado.`, 'aviso');
            for (const f of files) {
                try { const u = U.fotoSegura(await U.lerFoto(f)); if (u) novas.push(u); } catch (err) { U.toast('Não foi possível ler a foto ' + f.name, 'aviso'); }
            }
            e.target.value = '';
            pintar();
        };
        $('chcForm').onsubmit = async (e) => {
            e.preventDefault();
            const sol = String($('chcSol').value || '').trim();
            if (!sol) { U.toast('Descreva o serviço executado.', 'aviso'); $('chcSol').focus(); return; }
            const obs = String($('chcObs').value || '').trim();
            const a = Object.assign({}, base, { solucao: sol, responsavel: base.responsavel || String(eu).toUpperCase(), fotos: fotos.concat(novas) });
            if (obs) historico(a, 'Observação: ' + obs, eu);
            if (novas.length) historico(a, novas.length === 1 ? '1 foto anexada pelo celular' : novas.length + ' fotos anexadas pelo celular', eu);
            mudarStatus(a, 'CONCLUIDO', 'Concluído', eu);
            $('chcOk').disabled = true;
            const op = await ctx.enfileirar({ tipo: 'salvar', colecao: 'chamados', dados: a, base, resumo: `Chamado nº ${c.numero}: concluído` });
            if (!op) { $('chcOk').disabled = false; return; }
            U.toast('Chamado concluído.', 'ok');
            lista(ctx);
        };
    }

    (C.tarefas = C.tarefas || []).push({
        id: 'manutencao', papel: 'manutencao', modulo: 'chamados',
        titulo: 'Manutenção', descricao: 'Seus chamados: iniciar, aguardar peça e concluir com foto.',
        abrir: lista
    });
})();
