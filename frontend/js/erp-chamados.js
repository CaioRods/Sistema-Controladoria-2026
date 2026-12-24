// =========================================================================
// CONTROLADORIA AW — CHAMADOS E ORDENS DE SERVIÇO (v1.0)
//
// Qualquer setor abre um chamado para Manutenção, Infraestrutura, TI,
// Facilities ou SST. Prioridade define o prazo (SLA) com contagem; o prazo
// pausa enquanto o chamado aguarda peça/terceiro. Responsável, situação,
// fotos, histórico, OS impressa, cadastro de equipamentos com etiqueta QR
// (abre um chamado já com o equipamento pelo celular) e preventivas
// recorrentes que viram chamado sozinhas na data.
//
// Coleções: aw_chamados, aw_equipamentos, aw_preventivas (+ aw_setores_cfg.sla).
// Módulo do plano: 'chamados'. Precisa de erp-setores.js antes.
//
// Desenvolvido por Caio Victor Rodrigues.
// =========================================================================
(function () {
    'use strict';
    const AW = window.AW = window.AW || {};
    const S = AW.setores;
    if (!S || AW.chamados) return;
    const { $, esc, nowBR, today, fmtDate, fmtDT, mins, fmtMin, norm, addDays, user, toast, newId, all, get, upsert, remove, modal, closeModal, opts, val, chip, datalist } = S;

    S.colecao('chamados', 'aw_chamados', 'chamadosData');
    S.colecao('equipamentos', 'aw_equipamentos', 'equipamentosData');
    S.colecao('preventivas', 'aw_preventivas', 'preventivasData');

    const AREAS = { MANUTENCAO: 'Manutenção', INFRA: 'Infraestrutura', TI: 'TI', FACILITIES: 'Facilities / limpeza', SST: 'Segurança do trabalho' };
    const PRIOR = { URGENTE: { t: 'Urgente', cls: 'danger' }, ALTA: { t: 'Alta', cls: 'warn' }, MEDIA: { t: 'Média', cls: 'info' }, BAIXA: { t: 'Baixa', cls: 'muted' } };
    const STATUS = {
        ABERTO: { t: 'Aberto', cls: 'danger' }, EM_ATENDIMENTO: { t: 'Em atendimento', cls: 'warn' }, AGUARDANDO: { t: 'Aguardando peça/terceiro', cls: 'info' },
        CONCLUIDO: { t: 'Concluído', cls: 'ok' }, CANCELADO: { t: 'Cancelado', cls: 'muted' }
    };
    const TIPOS = { CORRETIVA: 'Corretiva', PREVENTIVA: 'Preventiva', MELHORIA: 'Melhoria', SOLICITACAO: 'Solicitação de serviço' };
    const SLA_PADRAO = { URGENTE: 4, ALTA: 8, MEDIA: 24, BAIXA: 72 };
    const FECHADO = (s) => s === 'CONCLUIDO' || s === 'CANCELADO';

    S.registrarPermissoes('chamados', 'Chamados e OS', ['ver', 'abrir', 'atender', 'excluir', 'configurar']);
    const podeAtender = () => S.pode('chamados', 'atender', () => S.isGestor() || ['MANUT', 'INFRA'].includes(S.subTipo()));
    const podeExcluir = () => S.pode('chamados', 'excluir', () => S.isAdmin());
    const sla = () => S.cfg('sla', SLA_PADRAO);

    // ---------- SLA ----------
    function slaInfo(c, agora) {
        agora = agora || nowBR();
        const horas = Number(c.slaHoras || sla()[c.prioridade] || 24);
        const prazo = horas * 60;
        const fim = FECHADO(c.status) ? (c.concluidoEm || c.atualizadoEmBR || agora) : agora;
        let pausa = Number(c.pausaMin || 0);
        if (c.status === 'AGUARDANDO' && c.pausaDesde) pausa += Math.max(0, mins(c.pausaDesde, agora) || 0);
        const usado = Math.max(0, (mins(c.abertoEm, fim) || 0) - pausa);
        const resta = prazo - usado;
        return { prazo, usado, resta, estourado: resta < 0, pausado: c.status === 'AGUARDANDO', fechado: FECHADO(c.status) };
    }
    function slaHtml(c) {
        if (c.status === 'CANCELADO') return '<span class="mk-sub">---</span>';
        const s = slaInfo(c);
        if (s.fechado) return s.estourado ? `<span class="sx-st danger">Fora do prazo (${fmtMin(-s.resta)})</span>` : '<span class="sx-st ok">No prazo</span>';
        if (s.pausado) return `<span class="sx-st info"><i class="fas fa-pause"></i> ${fmtMin(s.resta)}</span>`;
        if (s.estourado) return `<span class="sx-st danger"><i class="fas fa-clock"></i> Estourou há ${fmtMin(-s.resta)}</span>`;
        const cls = s.resta <= Math.min(120, s.prazo * 0.25) ? 'warn' : 'ok';
        return `<span class="sx-st ${cls}"><i class="fas fa-clock"></i> ${fmtMin(s.resta)}</span>`;
    }

    // ---------- status com pausa ----------
    function mudarStatus(c, novo, texto) {
        const agora = nowBR();
        if (c.status === novo) return c;
        if (c.status === 'AGUARDANDO' && c.pausaDesde) { c.pausaMin = Number(c.pausaMin || 0) + Math.max(0, mins(c.pausaDesde, agora) || 0); c.pausaDesde = null; }
        if (novo === 'AGUARDANDO') c.pausaDesde = agora;
        if (novo === 'EM_ATENDIMENTO' && !c.inicioEm) c.inicioEm = agora;
        if (FECHADO(novo)) { c.concluidoEm = agora; c.concluidoPor = user(); } else { c.concluidoEm = null; }
        S.historico(c, (texto ? texto + ' · ' : '') + 'Situação: ' + (STATUS[novo] || {}).t);
        c.status = novo;
        return c;
    }

    // ---------- visibilidade ----------
    function visiveis() {
        const list = all('chamados');
        if (podeAtender()) return list;
        const u = norm(user()), setor = norm(S.setorUser());
        return list.filter(c => norm(c.solicitante) === u || (setor && norm(c.setor) === setor) || norm(c.responsavel) === u);
    }

    // ---------- formulário do chamado ----------
    function form(c, preset) {
        const isNew = !c;
        c = c ? JSON.parse(JSON.stringify(c)) : Object.assign({
            id: '', tipo: 'CORRETIVA', area: 'MANUTENCAO', prioridade: 'MEDIA', status: 'ABERTO', titulo: '', descricao: '', setor: S.setorUser() || '',
            local: '', equipamentoId: '', responsavel: '', solucao: '', fotos: [], historico: [], solicitante: user()
        }, preset || {});
        const atende = podeAtender();
        const eqs = all('equipamentos').filter(e => e.ativo !== false);
        const fotos = S.campoFotos('chF', c.fotos, 4, 'chamados');
        const slaH = sla();
        const ok = modal(isNew ? 'Abrir chamado' : `Chamado nº ${c.numero}`, `
            <div class="sk-form">
                <label class="sk-field sk-span2"><span>Título (o que precisa)</span><input id="chTitulo" maxlength="120" value="${esc(c.titulo)}" placeholder="Ex.: Esteira 2 parando sozinha"></label>
                <label class="sk-field"><span>Área que atende</span><select id="chArea">${opts(AREAS, c.area)}</select></label>
                <label class="sk-field"><span>Tipo</span><select id="chTipo">${opts(TIPOS, c.tipo)}</select></label>
                <label class="sk-field"><span>Prioridade</span><select id="chPrior">${Object.keys(PRIOR).map(k => `<option value="${k}"${k === c.prioridade ? ' selected' : ''}>${esc(PRIOR[k].t)} (prazo ${slaH[k] || SLA_PADRAO[k]} h)</option>`).join('')}</select></label>
                <label class="sk-field"><span>Setor solicitante</span><input id="chSetor" list="chSetorList" value="${esc(c.setor)}">${datalist('chSetorList', S.SETORES)}</label>
                <label class="sk-field"><span>Equipamento</span><select id="chEq"><option value="">---</option>${eqs.map(e => `<option value="${esc(e.id)}"${e.id === c.equipamentoId ? ' selected' : ''}>${esc((e.codigo ? e.codigo + ' · ' : '') + e.nome)}</option>`).join('')}</select></label>
                <label class="sk-field"><span>Local</span><input id="chLocal" value="${esc(c.local)}" placeholder="Prédio, sala, linha"></label>
                <label class="sk-field sk-span2"><span>Descrição</span><textarea id="chDesc" rows="3" class="awx-ta">${esc(c.descricao)}</textarea></label>
                ${fotos.html}
                ${!isNew ? `
                <label class="sk-field"><span>Responsável</span><input id="chResp" list="chRespList" value="${esc(c.responsavel)}"${atende ? '' : ' disabled'}>${datalist('chRespList', S.usuarios())}</label>
                <label class="sk-field"><span>Situação</span><select id="chSt"${atende ? '' : ' disabled'}>${opts(STATUS, c.status)}</select></label>
                <label class="sk-field sk-span2"><span>Solução / serviço executado</span><textarea id="chSol" rows="2" class="awx-ta"${atende ? '' : ' disabled'}>${esc(c.solucao)}</textarea></label>
                <label class="sk-field sk-span2"><span>Comentário (vai para o histórico)</span><input id="chCom" maxlength="400" placeholder="Escreva e salve"></label>
                <div class="sk-span2 st-sla-line">Prazo: ${slaHtml(c)} · aberto em ${fmtDT(c.abertoEm)} por ${esc(String(c.solicitante || '').toUpperCase())}${c.preventivaId ? ' · gerado pela preventiva' : ''}</div>
                <div class="sk-span2"><b class="st-sub">Histórico</b>${S.histHtml(c)}</div>` : ''}
            </div>`,
            `${!isNew && podeExcluir() ? '<button class="sk-btn danger" id="chDel"><i class="fas fa-trash"></i> Excluir</button>' : ''}${!isNew ? '<button class="sk-btn" id="chPrint"><i class="fas fa-print"></i> Imprimir OS</button>' : ''}<span style="flex:1"></span><button class="sk-btn" id="chCancel">Cancelar</button><button class="sk-btn primary" id="chSave"><i class="fas fa-floppy-disk"></i> ${isNew ? 'Abrir chamado' : 'Salvar'}</button>`, true);
        if (!ok) return;
        fotos.bind();
        $('chEq').onchange = () => { const e = get('equipamentos', $('chEq').value); if (e && !val('chLocal')) $('chLocal').value = e.local || ''; };
        $('chCancel').onclick = closeModal;
        if ($('chPrint')) $('chPrint').onclick = () => imprimirOS(get('chamados', c.id) || c);
        if ($('chDel')) $('chDel').onclick = () => { if (!confirm('Excluir este chamado? Não dá para desfazer.')) return; remove('chamados', c.id); closeModal(); T.forcar(); toast('Chamado excluído.', 'ok'); };
        $('chSave').onclick = async () => {
            const titulo = val('chTitulo');
            if (!titulo) return toast('Escreva o título do chamado.', 'warn');
            const btn = $('chSave');
            if (btn.disabled) return;
            // número do banco (011) antes de montar o chamado novo
            let numero = null;
            if (isNew) { btn.disabled = true; try { numero = await S.numero('chamados'); } finally { btn.disabled = false; } }
            const atual = isNew ? c : Object.assign({}, get('chamados', c.id) || c);
            Object.assign(atual, {
                titulo, area: val('chArea'), tipo: val('chTipo'), prioridade: val('chPrior'), setor: val('chSetor').toUpperCase(),
                equipamentoId: val('chEq'), local: val('chLocal'), descricao: val('chDesc'), fotos: fotos.fotos
            });
            const eq = get('equipamentos', atual.equipamentoId);
            atual.equipamento = eq ? (eq.codigo ? eq.codigo + ' · ' : '') + eq.nome : '';
            if (isNew) {
                Object.assign(atual, { id: newId('CH'), numero: numero || S.proximoNumero('chamados'), abertoEm: nowBR(), solicitante: user(), status: 'ABERTO', slaHoras: Number(sla()[atual.prioridade] || 24) });
                S.historico(atual, 'Chamado aberto');
            } else {
                if (atual.prioridade !== c.prioridade) { atual.slaHoras = Number(sla()[atual.prioridade] || 24); S.historico(atual, 'Prioridade: ' + PRIOR[atual.prioridade].t); }
                if (atende) {
                    const resp = val('chResp').toUpperCase();
                    if (resp !== String(atual.responsavel || '')) { atual.responsavel = resp; S.historico(atual, 'Responsável: ' + (resp || '---')); }
                    atual.solucao = val('chSol');
                    const st = val('chSt');
                    if (st !== atual.status) {
                        if (st === 'CONCLUIDO' && !atual.solucao) return toast('Descreva o serviço executado para concluir.', 'warn');
                        mudarStatus(atual, st);
                    }
                }
                const com = val('chCom'); if (com) S.historico(atual, 'Comentário: ' + com);
            }
            if (!upsert('chamados', atual)) return;
            closeModal(); T.forcar();
            toast(isNew ? `Chamado nº ${atual.numero} aberto. Prazo: ${atual.slaHoras} h.` : 'Chamado salvo.', 'ok');
        };
    }

    function assumir(c) {
        if (!c) return;
        const a = Object.assign({}, c);
        a.responsavel = String(user()).toUpperCase();
        mudarStatus(a, 'EM_ATENDIMENTO', 'Assumido por ' + a.responsavel);
        if (upsert('chamados', a)) { T.forcar(); toast(`Chamado nº ${a.numero} com você.`, 'ok'); }
    }
    function concluir(c) {
        if (!c) return;
        const ok = modal(`Concluir chamado nº ${c.numero}`, `<div class="sk-form one">
            <label class="sk-field"><span>Serviço executado</span><textarea id="chcSol" rows="4" class="awx-ta">${esc(c.solucao || '')}</textarea></label>
            <div class="sk-note">Prazo: ${slaHtml(c)}</div></div>`,
            '<span style="flex:1"></span><button class="sk-btn" id="chcX">Cancelar</button><button class="sk-btn primary" id="chcOk"><i class="fas fa-check"></i> Concluir</button>');
        if (!ok) return;
        $('chcX').onclick = closeModal;
        $('chcOk').onclick = () => {
            const sol = val('chcSol');
            if (!sol) return toast('Descreva o serviço executado.', 'warn');
            const a = Object.assign({}, c, { solucao: sol, responsavel: c.responsavel || String(user()).toUpperCase() });
            mudarStatus(a, 'CONCLUIDO', 'Concluído');
            if (upsert('chamados', a)) { closeModal(); T.forcar(); toast('Chamado concluído.', 'ok'); }
        };
    }

    function imprimirOS(c) {
        const eq = get('equipamentos', c.equipamentoId);
        const plano = c.preventivaId ? get('preventivas', c.preventivaId) : null;
        const s = slaInfo(c);
        const check = plano && plano.checklist ? String(plano.checklist).split(/\r?\n/).map(x => x.trim()).filter(Boolean) : [];
        S.imprimir(`Ordem de serviço nº ${c.numero}`, S.tpl(`
            <div class="kv">
                <div><b>Área</b>{{area}}</div><div><b>Tipo</b>{{tipo}}</div>
                <div><b>Prioridade</b>{{prior}}</div><div><b>Prazo (SLA)</b>{{prazo}} h</div>
                <div><b>Aberto em</b>{{aberto}}</div><div><b>Solicitante</b>{{solicitante}} ({{setor}})</div>
                <div><b>Equipamento</b>{{equip}}</div><div><b>Local</b>{{local}}</div>
                <div><b>Responsável</b>{{resp}}</div><div><b>Situação</b>{{status}}</div>
            </div>
            <h2>{{titulo}}</h2><div class="box">{{descricao}}</div>
            {{#if check}}<h2>Checklist da preventiva</h2><table><tr><th>Item</th><th style="width:70px">OK</th><th style="width:70px">Não OK</th><th>Observação</th></tr>{{#each check}}<tr><td>{{valor}}</td><td></td><td></td><td></td></tr>{{/each}}</table>{{/if}}
            <h2>Serviço executado</h2><div class="box" style="min-height:70px">{{solucao}}</div>
            <table><tr><th>Início</th><th>Fim</th><th>Horas trabalhadas</th><th>Peças / materiais</th></tr><tr><td style="height:28px"></td><td></td><td></td><td></td></tr></table>
            <div class="sign"><div>Executante</div><div>Solicitante</div></div>`, {
            area: AREAS[c.area] || c.area, tipo: TIPOS[c.tipo] || c.tipo, prior: (PRIOR[c.prioridade] || {}).t, prazo: c.slaHoras || '', aberto: S.fmtDT(c.abertoEm).replace(/&#39;/g, "'"),
            solicitante: String(c.solicitante || '').toUpperCase(), setor: c.setor || '---', equip: eq ? (eq.codigo ? eq.codigo + ' · ' : '') + eq.nome : (c.equipamento || '---'),
            local: c.local || '---', resp: c.responsavel || '---', status: (STATUS[c.status] || {}).t + (s.fechado ? '' : s.estourado ? ' (prazo estourado)' : ''),
            titulo: c.titulo, descricao: c.descricao || '---', check, solucao: c.solucao || ''
        }), { sub: esc(c.titulo) });
    }

    // ---------- equipamentos ----------
    function eqForm(e) {
        const isNew = !e;
        e = e ? JSON.parse(JSON.stringify(e)) : { id: '', codigo: '', nome: '', local: '', setor: '', fabricante: '', modelo: '', serie: '', ativo: true, obs: '' };
        const ok = modal(isNew ? 'Novo equipamento' : 'Equipamento ' + (e.codigo || e.nome), `
            <div class="sk-form">
                <label class="sk-field"><span>Código / patrimônio</span><input id="eqCod" value="${esc(e.codigo)}"></label>
                <label class="sk-field"><span>Nome</span><input id="eqNome" value="${esc(e.nome)}"></label>
                <label class="sk-field"><span>Local</span><input id="eqLocal" value="${esc(e.local)}"></label>
                <label class="sk-field"><span>Setor</span><input id="eqSetor" list="eqSetorList" value="${esc(e.setor)}">${datalist('eqSetorList', S.SETORES)}</label>
                <label class="sk-field"><span>Fabricante</span><input id="eqFab" value="${esc(e.fabricante)}"></label>
                <label class="sk-field"><span>Modelo</span><input id="eqMod" value="${esc(e.modelo)}"></label>
                <label class="sk-field"><span>Nº de série</span><input id="eqSerie" value="${esc(e.serie)}"></label>
                <label class="sk-field"><span>Situação</span><select id="eqAtivo"><option value="1"${e.ativo !== false ? ' selected' : ''}>Ativo</option><option value="0"${e.ativo === false ? ' selected' : ''}>Desativado</option></select></label>
                <label class="sk-field sk-span2"><span>Observação</span><textarea id="eqObs" rows="2" class="awx-ta">${esc(e.obs)}</textarea></label>
            </div>`,
            `${!isNew ? '<button class="sk-btn" id="eqQr"><i class="fas fa-qrcode"></i> Etiqueta QR</button>' : ''}<span style="flex:1"></span><button class="sk-btn" id="eqX">Cancelar</button><button class="sk-btn primary" id="eqOk"><i class="fas fa-floppy-disk"></i> Salvar</button>`);
        if (!ok) return;
        $('eqX').onclick = closeModal;
        if ($('eqQr')) $('eqQr').onclick = () => etiquetaQr(e);
        $('eqOk').onclick = () => {
            const nome = val('eqNome').toUpperCase();
            if (!nome) return toast('Informe o nome do equipamento.', 'warn');
            const cod = val('eqCod').toUpperCase();
            if (cod && all('equipamentos').some(x => x.id !== e.id && String(x.codigo || '').toUpperCase() === cod)) return toast('Já existe um equipamento com esse código.', 'warn');
            const it = Object.assign(e, { id: e.id || newId('EQ'), codigo: cod, nome, local: val('eqLocal'), setor: val('eqSetor').toUpperCase(), fabricante: val('eqFab'), modelo: val('eqMod'), serie: val('eqSerie'), ativo: val('eqAtivo') === '1', obs: val('eqObs') });
            if (upsert('equipamentos', it)) { closeModal(); T.forcar(); toast('Equipamento salvo.', 'ok'); }
        };
    }
    const linkAbrir = (eqId) => { const u = new URL(location.href); u.search = ''; u.hash = ''; u.searchParams.set('abrir', 'chamado'); u.searchParams.set('eq', eqId); return u.toString(); };
    function etiquetaQr(e) {
        const lista = Array.isArray(e) ? e : [e];
        S.imprimir('Etiquetas de equipamento', `<div class="st-etqs">${lista.map(x => `
            <div class="st-etq"><div class="q">${S.qr(linkAbrir(x.id), { px: 3 })}</div>
            <div class="t"><b>${esc(x.codigo || '')}</b><span>${esc(x.nome)}</span><small>${esc(x.local || '')}</small><small>Problema? Aponte a câmera e abra um chamado.</small></div></div>`).join('')}</div>`,
            { css: '.st-etqs{display:flex;flex-wrap:wrap;gap:6mm}.st-etq{width:85mm;height:42mm;border:1px dashed #999;display:flex;gap:3mm;padding:3mm;align-items:center;page-break-inside:avoid}.st-etq .q svg{width:34mm;height:34mm}.st-etq .t{display:flex;flex-direction:column;gap:1mm;font-size:11px}.st-etq b{font-size:15px}.st-etq small{color:#555;font-size:9.5px}', rodape: false });
    }

    // ---------- preventivas ----------
    function prevForm(p) {
        const isNew = !p;
        p = p ? JSON.parse(JSON.stringify(p)) : { id: '', titulo: '', equipamentoId: '', area: 'MANUTENCAO', prioridade: 'MEDIA', frequenciaDias: 30, proxima: today(), responsavel: '', checklist: '', ativo: true };
        const eqs = all('equipamentos');
        const ok = modal(isNew ? 'Nova preventiva' : 'Preventiva: ' + p.titulo, `
            <div class="sk-form">
                <label class="sk-field sk-span2"><span>Serviço</span><input id="pvTit" value="${esc(p.titulo)}" placeholder="Ex.: Lubrificação e inspeção da esteira"></label>
                <label class="sk-field"><span>Equipamento</span><select id="pvEq"><option value="">---</option>${eqs.map(e => `<option value="${esc(e.id)}"${e.id === p.equipamentoId ? ' selected' : ''}>${esc((e.codigo ? e.codigo + ' · ' : '') + e.nome)}</option>`).join('')}</select></label>
                <label class="sk-field"><span>Área</span><select id="pvArea">${opts(AREAS, p.area)}</select></label>
                <label class="sk-field"><span>A cada (dias)</span><input id="pvFreq" type="number" min="1" max="730" value="${esc(p.frequenciaDias)}"></label>
                <label class="sk-field"><span>Próxima execução</span><input id="pvProx" type="date" value="${esc(p.proxima)}"></label>
                <label class="sk-field"><span>Prioridade do chamado</span><select id="pvPrior">${opts(PRIOR, p.prioridade)}</select></label>
                <label class="sk-field"><span>Responsável</span><input id="pvResp" list="pvRespList" value="${esc(p.responsavel)}">${datalist('pvRespList', S.usuarios())}</label>
                <label class="sk-field sk-span2"><span>Checklist (um item por linha, sai na OS impressa)</span><textarea id="pvCk" rows="4" class="awx-ta">${esc(p.checklist)}</textarea></label>
                <label class="sk-field"><span>Situação</span><select id="pvAtivo"><option value="1"${p.ativo !== false ? ' selected' : ''}>Ativa</option><option value="0"${p.ativo === false ? ' selected' : ''}>Pausada</option></select></label>
                <div class="sk-note sk-span2">Na data da próxima execução o sistema abre o chamado sozinho e marca a seguinte.</div>
            </div>`,
            '<span style="flex:1"></span><button class="sk-btn" id="pvX">Cancelar</button><button class="sk-btn primary" id="pvOk"><i class="fas fa-floppy-disk"></i> Salvar</button>');
        if (!ok) return;
        $('pvX').onclick = closeModal;
        $('pvOk').onclick = () => {
            const titulo = val('pvTit');
            if (!titulo) return toast('Informe o serviço.', 'warn');
            if (!S.valida.data(val('pvProx'))) return toast('Informe a data da próxima execução.', 'warn');
            const it = Object.assign(p, { id: p.id || newId('PV'), titulo, equipamentoId: val('pvEq'), area: val('pvArea'), frequenciaDias: Math.max(1, Math.round(S.num(val('pvFreq')) || 30)), proxima: val('pvProx'), prioridade: val('pvPrior'), responsavel: val('pvResp').toUpperCase(), checklist: val('pvCk'), ativo: val('pvAtivo') === '1' });
            if (upsert('preventivas', it)) { closeModal(); gerarPreventivas(); T.forcar(); toast('Preventiva salva.', 'ok'); }
        };
    }
    // Troca o número local pelo do banco (011) quando ele for diferente
    function renumerar(nome, id, local) {
        if (!(AW.acao && typeof AW.acao.disponivel === 'function')) return;
        Promise.resolve(AW.acao.pronto).then(() => {
            if (AW.acao.modo !== 'servidor') return null;
            return S.numero(nome);
        }).then((n) => {
            const atual = get(nome, id);
            if (!n || !atual || Number(atual.numero) !== Number(local) || n === local) return;
            upsert(nome, Object.assign({}, atual, { numero: n }));
        }).catch(() => { /* fica o número local */ });
    }
    // Abre o chamado de cada preventiva vencida. O id é fixo (plano + data), então
    // dois computadores fazendo ao mesmo tempo gravam o mesmo chamado, sem duplicar.
    function gerarPreventivas(forcarId) {
        if (!podeAtender() || !S.podeGravar() || !window.isDataLoadedFromServer && !S.isDemo()) return 0;
        let n = 0;
        const hoje = today();
        all('preventivas').filter(p => p.ativo !== false && (forcarId ? p.id === forcarId : String(p.proxima || '9999') <= hoje)).forEach(p => {
            const ref = forcarId ? hoje : p.proxima;
            const id = 'CH_PV_' + p.id + '_' + ref;
            if (!get('chamados', id)) {
                const eq = get('equipamentos', p.equipamentoId);
                const c = {
                    id, numero: S.proximoNumero('chamados'), tipo: 'PREVENTIVA', area: p.area, prioridade: p.prioridade || 'MEDIA', status: p.responsavel ? 'EM_ATENDIMENTO' : 'ABERTO',
                    titulo: 'Preventiva: ' + p.titulo, descricao: p.checklist ? 'Checklist:\n' + p.checklist : '', setor: eq ? eq.setor || '' : '', local: eq ? eq.local || '' : '',
                    equipamentoId: p.equipamentoId || '', equipamento: eq ? (eq.codigo ? eq.codigo + ' · ' : '') + eq.nome : '', responsavel: p.responsavel || '',
                    abertoEm: nowBR(), solicitante: 'PREVENTIVA', slaHoras: Number(sla()[p.prioridade || 'MEDIA'] || 24), preventivaId: p.id, refData: ref, fotos: [], historico: []
                };
                if (c.status === 'EM_ATENDIMENTO') c.inicioEm = c.abertoEm;
                S.historico(c, 'Aberto pela preventiva programada para ' + S.fmtDate(ref).replace(/&#39;/g, "'"));
                if (upsert('chamados', c)) {
                    n++;
                    renumerar('chamados', id, c.numero);
                }
            }
            if (!forcarId) {
                let prox = p.proxima;
                const f = Math.max(1, Number(p.frequenciaDias) || 30);
                while (prox <= hoje) prox = addDays(prox, f);
                upsert('preventivas', Object.assign({}, p, { proxima: prox, ultimaGeracao: hoje }));
            }
        });
        return n;
    }

    // ---------- tela ----------
    const T = S.tela({
        id: 'chamados', modulo: 'chamados', title: 'Chamados e OS', menu: 'Chamados e OS', group: 'Setores', icon: 'fa-screwdriver-wrench',
        desc: 'Manutenção, infraestrutura, TI e facilities com prazo (SLA)', base: ['perfil'],
        colecoes: ['chamados', 'equipamentos', 'preventivas', 'setoresCfg'], relogio: true,
        modos: [{ id: 'ch', t: 'Chamados' }, { id: 'pv', t: 'Preventivas' }, { id: 'eq', t: 'Equipamentos' }],
        padrao: { st: 'ABERTOS', area: '', prior: '', resp: '', de: '', ate: '', meus: false },
        antesRender: () => { gerarPreventivas(); },
        filtros(modo) {
            if (modo === 'eq') return `<label>Situação</label><select class="sx-in" data-f="eqst"><option value="">Todos</option><option value="1">Ativos</option><option value="0">Desativados</option></select>
                <div class="mk-note">Imprima a etiqueta QR e cole no equipamento: quem tiver o problema aponta a câmera e o chamado já abre com o equipamento.</div>`;
            if (modo === 'pv') return `<label>Área</label><select class="sx-in" data-f="area"><option value="">Todas</option>${opts(AREAS, '')}</select>
                <label>Situação</label><select class="sx-in" data-f="pvst"><option value="">Todas</option><option value="1">Ativas</option><option value="0">Pausadas</option></select>`;
            return `<label>Situação</label><select class="sx-in" data-f="st"><option value="ABERTOS">Em aberto (todas as fases)</option><option value="ESTOURADOS">Prazo estourado</option>${opts(STATUS, '')}<option value="">Todas</option></select>
                <label>Área</label><select class="sx-in" data-f="area"><option value="">Todas</option>${opts(AREAS, '')}</select>
                <label>Prioridade</label><select class="sx-in" data-f="prior"><option value="">Todas</option>${opts(PRIOR, '')}</select>
                <label>Responsável</label><input class="sx-in" data-f="resp">
                <label>Aberto entre</label><div class="sx-range"><input type="date" class="sx-in" data-f="de"><span>a</span><input type="date" class="sx-in" data-f="ate"></div>
                <label class="st-check"><input type="checkbox" data-f="meus"> Só os meus (abri ou atendo)</label>
                <div class="mk-note">Prazo por prioridade: ${Object.keys(PRIOR).map(k => `${esc(PRIOR[k].t)} ${esc(sla()[k] || SLA_PADRAO[k])} h`).join(' · ')}. O prazo pausa enquanto aguarda peça ou terceiro.</div>`;
        },
        linhas(modo, f) {
            if (modo === 'eq') {
                const abertos = {}; all('chamados').forEach(c => { if (!FECHADO(c.status) && c.equipamentoId) abertos[c.equipamentoId] = (abertos[c.equipamentoId] || 0) + 1; });
                return all('equipamentos').filter(e => f.eqst === '' || f.eqst == null || (f.eqst === '1') === (e.ativo !== false)).map(e => Object.assign({}, e, { _abertos: abertos[e.id] || 0 }))
                    .sort((a, b) => String(a.codigo || a.nome).localeCompare(String(b.codigo || b.nome)));
            }
            if (modo === 'pv') return all('preventivas').filter(p => (!f.area || p.area === f.area) && (f.pvst === '' || f.pvst == null || (f.pvst === '1') === (p.ativo !== false))).sort((a, b) => String(a.proxima).localeCompare(String(b.proxima)));
            const u = norm(user()), r = norm(f.resp);
            return visiveis().filter(c => {
                if (f.st === 'ABERTOS' && FECHADO(c.status)) return false;
                if (f.st === 'ESTOURADOS' && (FECHADO(c.status) || !slaInfo(c).estourado)) return false;
                if (f.st && f.st !== 'ABERTOS' && f.st !== 'ESTOURADOS' && c.status !== f.st) return false;
                if (f.area && c.area !== f.area) return false;
                if (f.prior && c.prioridade !== f.prior) return false;
                if (r && !norm(c.responsavel).includes(r)) return false;
                const d = String(c.abertoEm || '').slice(0, 10);
                if (f.de && d < f.de) return false;
                if (f.ate && d > f.ate) return false;
                if (f.meus && norm(c.solicitante) !== u && norm(c.responsavel) !== u) return false;
                return true;
            }).sort((a, b) => {
                const fa = FECHADO(a.status), fb = FECHADO(b.status);
                if (fa !== fb) return fa ? 1 : -1;
                if (!fa) return slaInfo(a).resta - slaInfo(b).resta;
                return String(b.abertoEm).localeCompare(String(a.abertoEm));
            });
        },
        colunas(modo) {
            if (modo === 'eq') return [
                { h: 'Código', v: e => `<b>${esc(e.codigo || '---')}</b>`, csv: e => e.codigo },
                { h: 'Equipamento', v: e => esc(e.nome), csv: e => e.nome },
                { h: 'Local', v: e => esc(e.local || '---'), csv: e => e.local },
                { h: 'Setor', v: e => esc(e.setor || '---'), csv: e => e.setor },
                { h: 'Fabricante / modelo', v: e => esc([e.fabricante, e.modelo].filter(Boolean).join(' · ') || '---'), csv: e => [e.fabricante, e.modelo].filter(Boolean).join(' ') },
                { h: 'Chamados abertos', num: true, v: e => e._abertos ? `<b class="sx-st warn">${e._abertos}</b>` : '0', csv: e => e._abertos },
                { h: 'Situação', v: e => e.ativo !== false ? '<span class="sx-st ok">Ativo</span>' : '<span class="sx-st muted">Desativado</span>', csv: e => (e.ativo !== false ? 'Ativo' : 'Desativado') }
            ];
            if (modo === 'pv') return [
                { h: 'Serviço', v: p => `<b>${esc(p.titulo)}</b>`, csv: p => p.titulo },
                { h: 'Equipamento', v: p => { const e = get('equipamentos', p.equipamentoId); return esc(e ? (e.codigo ? e.codigo + ' · ' : '') + e.nome : '---'); }, csv: p => { const e = get('equipamentos', p.equipamentoId); return e ? e.nome : ''; } },
                { h: 'Área', v: p => esc(AREAS[p.area] || p.area), csv: p => AREAS[p.area] || p.area },
                { h: 'A cada', num: true, v: p => esc(p.frequenciaDias) + ' dias', csv: p => Number(p.frequenciaDias) },
                { h: 'Próxima', v: p => (p.proxima <= today() ? `<span class="sx-st warn">${fmtDate(p.proxima)}</span>` : fmtDate(p.proxima)), csv: p => p.proxima },
                { h: 'Responsável', v: p => esc(p.responsavel || '---'), csv: p => p.responsavel },
                { h: 'Situação', v: p => p.ativo !== false ? '<span class="sx-st ok">Ativa</span>' : '<span class="sx-st muted">Pausada</span>', csv: p => (p.ativo !== false ? 'Ativa' : 'Pausada') }
            ];
            return [
                { h: 'Nº', num: true, w: '56px', v: c => `<b>${esc(c.numero)}</b>`, csv: c => Number(c.numero) },
                { h: 'Aberto em', v: c => fmtDT(c.abertoEm), csv: c => String(c.abertoEm || '').slice(0, 16).replace('T', ' ') },
                { h: 'Área', v: c => esc(AREAS[c.area] || c.area), csv: c => AREAS[c.area] || c.area },
                { h: 'Prioridade', v: c => chip(c.prioridade, PRIOR), csv: c => (PRIOR[c.prioridade] || {}).t },
                { h: 'Título', cls: 'mk-clip', v: c => `<span title="${esc(c.descricao || c.titulo)}">${c.tipo === 'PREVENTIVA' ? '<i class="fas fa-calendar-check st-ico" title="Preventiva"></i> ' : ''}${esc(c.titulo)}</span>${(c.fotos || []).length ? ' <i class="fas fa-camera st-ico" title="Com foto"></i>' : ''}`, csv: c => c.titulo },
                { h: 'Solicitante', v: c => `${esc(String(c.solicitante || '').toUpperCase())}<small class="mk-sub"> ${esc(c.setor || '')}</small>`, csv: c => c.solicitante + (c.setor ? ' / ' + c.setor : '') },
                { h: 'Local / equipamento', cls: 'mk-clip', v: c => esc(c.equipamento || c.local || '---'), csv: c => c.equipamento || c.local },
                { h: 'Responsável', v: c => esc(c.responsavel || '---'), csv: c => c.responsavel },
                { h: 'Situação', v: c => chip(c.status, STATUS), csv: c => (STATUS[c.status] || {}).t },
                { h: 'Prazo (SLA)', v: c => slaHtml(c), csv: c => { const s = slaInfo(c); return c.status === 'CANCELADO' ? '' : s.fechado ? (s.estourado ? 'Fora do prazo' : 'No prazo') : (s.estourado ? 'Estourado ' : 'Restam ') + fmtMin(Math.abs(s.resta)); } }
            ];
        },
        rowCls: (c, modo) => (modo === 'ch' && !FECHADO(c.status) && slaInfo(c).estourado ? 'st-row-late' : ''),
        acoes(modo) {
            if (modo === 'eq') return [
                { id: 'novo', icon: 'fa-plus', t: 'Novo equipamento', cls: 'green', fn: () => eqForm(null), so: podeAtender },
                { id: 'abrir', txt: 'Abrir', sel: true, fn: (r) => eqForm(get('equipamentos', r.id)), so: podeAtender },
                { id: 'qr', icon: 'fa-qrcode', t: 'Imprimir etiqueta QR (selecionado ou todos os ativos)', fn: (r) => etiquetaQr(r ? [get('equipamentos', r.id)] : all('equipamentos').filter(e => e.ativo !== false)) },
                { id: 'chamado', txt: 'Abrir chamado', icon: 'fa-plus', sel: true, fn: (r) => form(null, { equipamentoId: r.id, local: r.local || '', setor: r.setor || S.setorUser() }) },
                { id: 'hist', txt: 'Chamados', sel: true, t: 'Ver os chamados do equipamento', fn: (r) => { T.def.st.modo = 'ch'; T.def.st.f = Object.assign({}, T.def.padrao, { st: '' }); T.def.st.q = r.codigo || r.nome; const b = document.querySelector('#view-chamados [data-stbusca]'); if (b) b.value = T.def.st.q; const fb = document.querySelector('#view-chamados [data-stfiltros]'); if (fb) fb.dataset.modo = ''; T.forcar(); } },
                { id: 'del', icon: 'fa-trash-can', t: 'Excluir', sel: true, so: podeExcluir, fn: (r) => { if (all('chamados').some(c => c.equipamentoId === r.id)) return toast('Este equipamento tem chamados. Desative em vez de excluir.', 'warn'); if (confirm('Excluir o equipamento?')) { remove('equipamentos', r.id); T.forcar(); } } }
            ];
            if (modo === 'pv') return [
                { id: 'novo', icon: 'fa-plus', t: 'Nova preventiva', cls: 'green', fn: () => prevForm(null), so: podeAtender },
                { id: 'abrir', txt: 'Abrir', sel: true, fn: (r) => prevForm(get('preventivas', r.id)), so: podeAtender },
                { id: 'gerar', txt: 'Gerar chamado agora', sel: true, so: podeAtender, fn: (r) => { const n = gerarPreventivas(r.id); toast(n ? 'Chamado da preventiva aberto.' : 'O chamado de hoje desta preventiva já existe.', n ? 'ok' : 'warn'); T.forcar(); } },
                { id: 'del', icon: 'fa-trash-can', t: 'Excluir', sel: true, so: podeExcluir, fn: (r) => { if (confirm('Excluir a preventiva? Os chamados já abertos continuam.')) { remove('preventivas', r.id); T.forcar(); } } }
            ];
            return [
                { id: 'novo', icon: 'fa-plus', t: 'Abrir chamado', cls: 'green', fn: () => form(null) },
                { id: 'abrir', txt: 'Abrir', sel: true, fn: (r) => form(get('chamados', r.id)) },
                { id: 'assumir', txt: 'Assumir', sel: true, so: podeAtender, ativo: (r) => r && !FECHADO(r.status) && norm(r.responsavel) !== norm(user()), fn: assumir },
                { id: 'concluir', txt: 'Concluir', sel: true, so: podeAtender, ativo: (r) => r && !FECHADO(r.status), fn: concluir },
                { id: 'print', icon: 'fa-print', t: 'Imprimir a OS', sel: true, fn: (r) => imprimirOS(get('chamados', r.id)) },
                { id: 'sla', icon: 'fa-sliders', t: 'Prazos (SLA) por prioridade', so: () => S.pode('chamados', 'configurar', S.isAdmin), fn: slaForm }
            ];
        },
        abrir: (r, modo) => (modo === 'eq' ? (podeAtender() ? eqForm(get('equipamentos', r.id)) : form(null, { equipamentoId: r.id })) : modo === 'pv' ? prevForm(get('preventivas', r.id)) : form(get('chamados', r.id))),
        topo(rows, modo) {
            if (modo !== 'ch') return '';
            const base = visiveis();
            const abertos = base.filter(c => !FECHADO(c.status));
            const est = abertos.filter(c => slaInfo(c).estourado).length;
            const vence = abertos.filter(c => { const s = slaInfo(c); return !s.estourado && !s.pausado && s.resta <= 120; }).length;
            const ini = addDays(today(), -29);
            const fech = base.filter(c => c.status === 'CONCLUIDO' && String(c.concluidoEm || '').slice(0, 10) >= ini);
            const noPrazo = fech.filter(c => !slaInfo(c).estourado).length;
            const k = (cls, ic, l, v, s) => `<div class="awx-kpi ${cls}"><i class="fas ${ic}"></i><div><span>${l}</span><b>${v}</b>${s ? `<small>${s}</small>` : ''}</div></div>`;
            return `<div class="awx-kpis st-kpis">${k(abertos.length ? 'warn' : '', 'fa-inbox', 'Em aberto', abertos.length, abertos.filter(c => c.status === 'ABERTO').length + ' sem responsável')}${k(est ? 'danger' : '', 'fa-clock', 'Prazo estourado', est, vence + ' vencem em até 2 h')}${k('', 'fa-check', 'Concluídos (30 dias)', fech.length, '')}${k(fech.length && noPrazo / fech.length < 0.8 ? 'danger' : '', 'fa-bullseye', 'No prazo (30 dias)', fech.length ? Math.round(noPrazo / fech.length * 100) + '%' : '---', 'meta: 90%')}</div>`;
        },
        rodape(rows, modo) {
            if (modo === 'ch') return `Chamados: <b>${rows.length}</b> &nbsp; Urgentes abertos: <b>${rows.filter(c => c.prioridade === 'URGENTE' && !FECHADO(c.status)).length}</b>`;
            return `Registros: <b>${rows.length}</b>`;
        },
        vazio: (modo) => (modo === 'eq' ? 'Nenhum equipamento cadastrado.' : modo === 'pv' ? 'Nenhuma preventiva programada.' : 'Nenhum chamado. Use + para abrir um.')
    });

    function slaForm() {
        const s = sla();
        const ok = modal('Prazos (SLA) por prioridade', `<div class="sk-form">${Object.keys(PRIOR).map(k => `<label class="sk-field"><span>${esc(PRIOR[k].t)} (horas)</span><input type="number" min="1" max="2000" id="slaH_${k}" value="${esc(s[k] || SLA_PADRAO[k])}"></label>`).join('')}
            <div class="sk-note sk-span2">Vale para os chamados abertos daqui em diante. Os já abertos mantêm o prazo da abertura.</div></div>`,
            '<span style="flex:1"></span><button class="sk-btn" id="slaX">Cancelar</button><button class="sk-btn primary" id="slaOk">Salvar</button>');
        if (!ok) return;
        $('slaX').onclick = closeModal;
        $('slaOk').onclick = () => {
            const n = {}; Object.keys(PRIOR).forEach(k => { n[k] = Math.max(1, Math.round(S.num(val('slaH_' + k)) || SLA_PADRAO[k])); });
            if (S.setCfg('sla', n)) { closeModal(); T.forcar(); toast('Prazos salvos.', 'ok'); }
        };
    }

    // Etiqueta QR do equipamento: ?abrir=chamado&eq=ID abre o formulário já preenchido
    function abrirPeloLink() {
        let q;
        try { q = new URLSearchParams(location.search); } catch (e) { return; }
        if (q.get('abrir') !== 'chamado') return;
        const eqId = q.get('eq') || '';
        let tries = 0;
        const t = setInterval(() => {
            tries++;
            const pronto = (window.isDataLoadedFromServer || tries > 8) && window.loggedUser && AW.openModal && $('skModal') && typeof window.navTo === 'function';
            if (!pronto && tries < 40) return;
            clearInterval(t);
            if (!S.permitido('chamados')) return;
            try { const u = new URL(location.href); u.searchParams.delete('abrir'); u.searchParams.delete('eq'); history.replaceState(null, '', u.toString()); } catch (e) { /* segue */ }
            window.navTo('chamados');
            const eq = get('equipamentos', eqId);
            setTimeout(() => form(null, eq ? { equipamentoId: eq.id, local: eq.local || '', setor: S.setorUser() || eq.setor || '' } : {}), 300);
        }, 500);
    }

    // Dados fictícios do modo demonstração (só quando a lista está vazia)
    function demo() {
        if (!S.isDemo() || all('chamados').length || localStorage.getItem('aw_setores_demo_ch')) return;
        localStorage.setItem('aw_setores_demo_ch', '1');
        const agora = nowBR();
        const back = (h) => new Date(Date.parse(agora) - h * 3600e3).toISOString();
        const eqs = [
            ['EQ-001', 'ESTEIRA TRANSPORTADORA 2', 'LINHA DE ENVASE', 'PRODUÇÃO'], ['EQ-002', 'EMPILHADEIRA ELÉTRICA 03', 'ALMOXARIFADO', 'ALMOXARIFADO'],
            ['EQ-003', 'BALANÇA RODOVIÁRIA', 'PORTARIA', 'LOGÍSTICA'], ['EQ-004', 'CÂMARA FRIA 1', 'RECEBIMENTO', 'RECEBIMENTO'], ['EQ-005', 'COMPRESSOR DE AR', 'CASA DE MÁQUINAS', 'MANUTENÇÃO']
        ].map((e, i) => ({ id: 'DEMO_EQ' + (i + 1), codigo: e[0], nome: e[1], local: e[2], setor: e[3], fabricante: '', modelo: '', serie: '', ativo: true }));
        eqs.forEach(e => upsert('equipamentos', e));
        [['DEMO_PV1', 'Lubrificação e inspeção da esteira', 'DEMO_EQ1', 30, 0, 'Lubrificar mancais\nVerificar tensão da correia\nTestar parada de emergência'],
            ['DEMO_PV2', 'Aferição da balança rodoviária', 'DEMO_EQ3', 90, 12, 'Conferir zero\nPesar massa padrão\nRegistrar certificado'],
            ['DEMO_PV3', 'Limpeza dos evaporadores da câmara fria', 'DEMO_EQ4', 15, 4, '']]
            .forEach(p => upsert('preventivas', { id: p[0], titulo: p[1], equipamentoId: p[2], area: 'MANUTENCAO', prioridade: 'MEDIA', frequenciaDias: p[3], proxima: addDays(today(), p[4]), responsavel: 'MANUTENCAO DEMO', checklist: p[5], ativo: true }));
        const L = [
            ['Esteira 2 parando sozinha', 'MANUTENCAO', 'ALTA', 'EM_ATENDIMENTO', 'DEMO_EQ1', 'PRODUÇÃO', 6, 'MANUTENCAO DEMO'],
            ['Empilhadeira com bateria fraca', 'MANUTENCAO', 'URGENTE', 'ABERTO', 'DEMO_EQ2', 'ALMOXARIFADO', 5, ''],
            ['Sem internet na portaria', 'TI', 'ALTA', 'AGUARDANDO', '', 'PORTARIA', 20, 'TI DEMO'],
            ['Lâmpada queimada no pátio', 'INFRA', 'BAIXA', 'ABERTO', '', 'LOGÍSTICA', 30, ''],
            ['Impressora do recebimento sem toner', 'TI', 'MEDIA', 'CONCLUIDO', '', 'RECEBIMENTO', 50, 'TI DEMO'],
            ['Vazamento no banheiro dos motoristas', 'FACILITIES', 'MEDIA', 'CONCLUIDO', '', 'PORTARIA', 80, 'INFRA DEMO'],
            ['Extintor vencido na doca 3', 'SST', 'ALTA', 'ABERTO', '', 'RECEBIMENTO', 3, '']
        ];
        L.forEach((x, i) => {
            const eq = eqs.find(e => e.id === x[4]);
            const c = {
                id: 'DEMO_CH' + (i + 1), numero: i + 1, titulo: x[0], area: x[1], prioridade: x[2], status: x[3], equipamentoId: x[4], equipamento: eq ? eq.codigo + ' · ' + eq.nome : '',
                setor: x[5], local: eq ? eq.local : x[5], abertoEm: back(x[6]), solicitante: 'CONFERENTE DEMO 1', responsavel: x[7], tipo: 'CORRETIVA', descricao: '', fotos: [],
                slaHoras: SLA_PADRAO[x[2]], historico: [{ em: back(x[6]), por: 'CONFERENTE DEMO 1', texto: 'Chamado aberto' }]
            };
            if (x[3] === 'AGUARDANDO') { c.pausaDesde = back(4); c.inicioEm = back(18); }
            if (x[3] === 'EM_ATENDIMENTO') c.inicioEm = back(5);
            if (x[3] === 'CONCLUIDO') { c.concluidoEm = back(x[6] - (i === 4 ? 6 : 30)); c.solucao = 'Serviço executado e testado.'; }
            upsert('chamados', c);
        });
    }

    AW.chamados = { form, slaInfo, gerarPreventivas, imprimirOS, etiquetaQr, AREAS, STATUS, PRIOR };

    function init() {
        abrirPeloLink();
        let tries = 0;
        const t = setInterval(() => {
            tries++;
            if (window.isDataLoadedFromServer || tries > 20) { clearInterval(t); try { demo(); } catch (e) { console.warn('[Chamados] demo', e); } setTimeout(() => { try { gerarPreventivas(); } catch (e) { /* segue */ } }, 1500); }
        }, 1000);
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
