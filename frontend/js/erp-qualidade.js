// =========================================================================
// CONTROLADORIA AW — QUALIDADE: RNC, LAUDOS E FORNECEDORES (v1.0)
//
//   RNC (registro de não conformidade) ligado a fornecedor, NF, lote e
//   produto, com disposição, causa raiz (5 porquês), plano de ação 5W2H,
//   verificação de eficácia, fotos e histórico. Gera a partir de uma
//   ocorrência do recebimento (tela "Qualidade no Recebimento").
//   Laudo de recebimento por produto: critérios vindos da especificação do
//   produto (faixa mín./máx. ou texto), conforme/não conforme automático,
//   situação do lote (quarentena, liberado, reprovado).
//   Indicadores por fornecedor (IQF): RNC, laudos reprovados, divergências
//   do mapa cego/pesagem e ocorrências por entrega, com ranking A/B/C.
//
// A tela 'qualidade' (checklist do veículo) continua igual; esta é a
// 'qualidade-rnc'. Coleções: aw_rnc, aw_laudos, aw_qual_specs.
// Módulo do plano: 'qualidade'. Precisa de erp-setores.js antes.
//
// Desenvolvido por Caio Victor Rodrigues.
// =========================================================================
(function () {
    'use strict';
    const AW = window.AW = window.AW || {};
    const S = AW.setores;
    if (!S || AW.qualidadeRnc) return;
    const { $, esc, nowBR, today, fmtDate, fmtDT, norm, addDays, user, toast, newId, all, get, upsert, remove, modal, closeModal, opts, val, chip, datalist, arr, num, fmtN, fmtMoeda } = S;

    S.colecao('rnc', 'aw_rnc', 'rncData');
    S.colecao('laudos', 'aw_laudos', 'laudosData');
    S.colecao('qualSpecs', 'aw_qual_specs', 'qualSpecsData');

    const ORIGEM = { RECEBIMENTO: 'Recebimento', PROCESSO: 'Processo interno', CLIENTE: 'Reclamação de cliente', AUDITORIA: 'Auditoria', TRANSPORTE: 'Transporte' };
    const GRAV = { BAIXA: { t: 'Baixa', cls: 'muted' }, MEDIA: { t: 'Média', cls: 'warn' }, ALTA: { t: 'Alta', cls: 'danger' }, CRITICA: { t: 'Crítica', cls: 'danger' } };
    const DISP = { QUARENTENA: 'Manter em quarentena', DEVOLVER: 'Devolver ao fornecedor', RETRABALHAR: 'Retrabalhar / selecionar', CONCESSAO: 'Aceitar por concessão', SUCATEAR: 'Sucatear / descartar', ABATIMENTO: 'Aceitar com abatimento' };
    const ST = {
        ABERTA: { t: 'Aberta', cls: 'danger' }, ANALISE: { t: 'Em análise de causa', cls: 'warn' }, ACAO: { t: 'Plano de ação', cls: 'warn' },
        VERIFICACAO: { t: 'Verificação de eficácia', cls: 'info' }, ENCERRADA: { t: 'Encerrada', cls: 'ok' }, CANCELADA: { t: 'Cancelada', cls: 'muted' }
    };
    const ACAO_ST = { PENDENTE: 'Pendente', ANDAMENTO: 'Em andamento', CONCLUIDA: 'Concluída' };
    const LAUDO_RES = { APROVADO: { t: 'Aprovado', cls: 'ok' }, RESSALVA: { t: 'Aprovado com ressalva', cls: 'warn' }, REPROVADO: { t: 'Reprovado', cls: 'danger' } };
    const LOTE = { QUARENTENA: { t: 'Quarentena', cls: 'warn' }, LIBERADO: { t: 'Liberado', cls: 'ok' }, CONCESSAO: { t: 'Liberado por concessão', cls: 'info' }, REPROVADO: { t: 'Reprovado / bloqueado', cls: 'danger' } };
    const FECH = (s) => s === 'ENCERRADA' || s === 'CANCELADA';

    S.registrarPermissoes('qualidade', 'Qualidade (RNC e laudos)', ['ver', 'registrar', 'encerrar', 'especificar', 'excluir']);
    const podeQual = () => S.pode('qualidade', 'registrar', () => true);
    const podeEncerrar = () => S.pode('qualidade', 'encerrar', () => S.isGestor() || /QUALID/i.test(S.setorUser()));
    const podeEspec = () => S.pode('qualidade', 'especificar', () => S.isGestor() || /QUALID/i.test(S.setorUser()));
    const podeExcluir = () => S.pode('qualidade', 'excluir', () => S.isAdmin());
    const specDe = (produto) => { const p = norm(produto); return p ? all('qualSpecs').find(s => norm(s.produto) === p) || null : null; };
    const fmtD = (d) => String(d || '').slice(0, 10).split('-').reverse().join('/');

    // ---------- RNC ----------
    function acoesTabela(acoes, ed) {
        return '<tr><th>O quê</th><th>Por quê</th><th>Onde</th><th>Quem</th><th style="width:120px">Quando</th><th>Como</th><th class="num" style="width:90px">Quanto (R$)</th><th style="width:120px">Situação</th>' + (ed ? '<th></th>' : '') + '</tr>'
            + (acoes.length ? acoes.map((a, i) => ed
                ? `<tr class="${a.status === 'CONCLUIDA' ? 'good' : a.quando && a.quando < today() ? 'bad' : ''}">${['oque', 'porque', 'onde', 'quem'].map(k => `<td><input data-ac="${k}" data-i="${i}" value="${esc(a[k] || '')}"></td>`).join('')}<td><input type="date" data-ac="quando" data-i="${i}" value="${esc(a.quando || '')}"></td><td><input data-ac="como" data-i="${i}" value="${esc(a.como || '')}"></td><td><input data-ac="quanto" data-i="${i}" inputmode="decimal" value="${esc(a.quanto || '')}"></td><td><select data-ac="status" data-i="${i}">${opts(ACAO_ST, a.status || 'PENDENTE')}</select></td><td><button type="button" class="sk-icon" data-rmac="${i}" title="Remover"><i class="fas fa-xmark"></i></button></td></tr>`
                : `<tr><td>${esc(a.oque)}</td><td>${esc(a.porque)}</td><td>${esc(a.onde)}</td><td>${esc(a.quem)}</td><td>${esc(fmtD(a.quando))}</td><td>${esc(a.como)}</td><td class="num">${a.quanto ? esc(fmtMoeda(num(a.quanto))) : ''}</td><td>${esc(ACAO_ST[a.status] || '')}</td></tr>`).join('')
                : `<tr><td colspan="${ed ? 9 : 8}" class="st-empty">Nenhuma ação ainda.</td></tr>`);
    }
    function rncForm(r, preset) {
        const isNew = !r;
        r = r ? JSON.parse(JSON.stringify(r)) : Object.assign({ id: '', origem: 'RECEBIMENTO', gravidade: 'MEDIA', status: 'ABERTA', fornecedor: '', nf: '', lote: '', produto: '', quantidade: '', unidade: 'UN', descricao: '', disposicao: 'QUARENTENA', causa: '', acoes: [], eficacia: '', eficaz: '', fotos: [], historico: [], custo: '' }, preset || {});
        let acoes = (r.acoes || []).slice();
        const fotos = S.campoFotos('rnF', r.fotos, 4, 'qualidade');
        const ok = modal(isNew ? 'Registrar não conformidade (RNC)' : `RNC nº ${r.numero}`, `
            <div class="sk-form">
                <label class="sk-field"><span>Origem</span><select id="rnOrig">${opts(ORIGEM, r.origem)}</select></label>
                <label class="sk-field"><span>Gravidade</span><select id="rnGrav">${opts(GRAV, r.gravidade)}</select></label>
                <label class="sk-field sk-span2"><span>Fornecedor</span><input id="rnForn" list="rnFornList" value="${esc(r.fornecedor)}" autocomplete="off">${datalist('rnFornList', S.fornecedores())}</label>
                <label class="sk-field"><span>Nota fiscal</span><input id="rnNf" value="${esc(r.nf)}"></label>
                <label class="sk-field"><span>Lote</span><input id="rnLote" value="${esc(r.lote)}"></label>
                <label class="sk-field sk-span2"><span>Produto</span><input id="rnProd" list="rnProdList" value="${esc(r.produto)}" autocomplete="off">${datalist('rnProdList', S.produtos())}</label>
                <label class="sk-field"><span>Quantidade afetada</span><div class="awx-inline"><input id="rnQtd" inputmode="decimal" value="${esc(r.quantidade)}"><select id="rnUn">${['UN', 'CX', 'KG', 'SC', 'FD', 'PCT', 'L', 'PLT'].map(u => `<option${u === r.unidade ? ' selected' : ''}>${u}</option>`).join('')}</select></div></label>
                <label class="sk-field"><span>Disposição do material</span><select id="rnDisp">${opts(DISP, r.disposicao)}</select></label>
                <label class="sk-field sk-span2"><span>Descrição da não conformidade</span><textarea id="rnDesc" rows="3" class="awx-ta">${esc(r.descricao)}</textarea></label>
                ${fotos.html}
                <label class="sk-field sk-span2"><span>Causa raiz (5 porquês)</span><textarea id="rnCausa" rows="3" class="awx-ta" placeholder="1. Por que aconteceu?&#10;2. Por quê?&#10;3. ...">${esc(r.causa)}</textarea></label>
                <div class="sk-span2"><b class="st-sub">Plano de ação (5W2H)</b><div class="st-itemswrap"><table class="st-items" id="rnAcoes"></table></div>
                    <button type="button" class="sk-btn sm st-addrow" id="rnAddAc"><i class="fas fa-plus"></i> Ação</button></div>
                <label class="sk-field"><span>Custo da não conformidade (R$)</span><input id="rnCusto" inputmode="decimal" value="${esc(r.custo)}"></label>
                <label class="sk-field"><span>Situação</span><select id="rnSt">${opts(ST, r.status)}</select></label>
                <label class="sk-field"><span>Ação foi eficaz?</span><select id="rnEf"><option value="">Não verificado</option><option value="S"${r.eficaz === 'S' ? ' selected' : ''}>Sim, não voltou a ocorrer</option><option value="N"${r.eficaz === 'N' ? ' selected' : ''}>Não, reabrir plano</option></select></label>
                <label class="sk-field"><span>Evidência da verificação</span><input id="rnEfTxt" value="${esc(r.eficacia)}"></label>
                ${!isNew ? `<label class="sk-field sk-span2"><span>Comentário (vai para o histórico)</span><input id="rnCom" maxlength="400"></label><div class="sk-span2"><b class="st-sub">Histórico</b>${S.histHtml(r)}</div>` : ''}
            </div>`,
            `${!isNew && podeExcluir() ? '<button class="sk-btn danger" id="rnDel"><i class="fas fa-trash"></i> Excluir</button>' : ''}${!isNew ? '<button class="sk-btn" id="rnPrint"><i class="fas fa-print"></i> Imprimir / enviar ao fornecedor</button>' : ''}<span style="flex:1"></span><button class="sk-btn" id="rnX">Cancelar</button><button class="sk-btn primary" id="rnOk"><i class="fas fa-floppy-disk"></i> Salvar</button>`, true);
        if (!ok) return;
        fotos.bind();
        const paint = () => { $('rnAcoes').innerHTML = acoesTabela(acoes, true); };
        paint();
        $('rnAcoes').addEventListener('change', (e) => { const el = e.target.closest('[data-ac]'); if (el) { acoes[Number(el.dataset.i)][el.dataset.ac] = el.value; if (el.dataset.ac === 'status' || el.dataset.ac === 'quando') paint(); } });
        $('rnAcoes').addEventListener('click', (e) => { const b = e.target.closest('[data-rmac]'); if (b) { acoes.splice(Number(b.dataset.rmac), 1); paint(); } });
        $('rnAddAc').onclick = () => { acoes.push({ oque: '', porque: '', onde: '', quem: '', quando: addDays(today(), 15), como: '', quanto: '', status: 'PENDENTE' }); paint(); };
        $('rnX').onclick = closeModal;
        if ($('rnPrint')) $('rnPrint').onclick = () => imprimirRnc(get('rnc', r.id) || r);
        if ($('rnDel')) $('rnDel').onclick = () => { if (confirm('Excluir esta RNC? Não dá para desfazer.')) { remove('rnc', r.id); closeModal(); T.forcar(); } };
        $('rnOk').onclick = () => {
            const desc = val('rnDesc');
            if (!desc) return toast('Descreva a não conformidade.', 'warn');
            const st = val('rnSt');
            if (st === 'ENCERRADA') {
                if (!podeEncerrar()) return toast('Sem permissão para encerrar RNC.', 'warn');
                if (acoes.some(a => a.status !== 'CONCLUIDA')) return toast('Conclua todas as ações antes de encerrar.', 'warn');
                if (val('rnEf') !== 'S') return toast('Para encerrar, confirme que a ação foi eficaz.', 'warn');
            }
            if (acoes.some(a => !a.oque || !a.quem || !a.quando)) return toast('Cada ação precisa de "O quê", "Quem" e "Quando".', 'warn');
            const atual = isNew ? r : Object.assign({}, get('rnc', r.id) || r);
            const antes = atual.status;
            Object.assign(atual, {
                origem: val('rnOrig'), gravidade: val('rnGrav'), fornecedor: val('rnForn').toUpperCase(), nf: val('rnNf'), lote: val('rnLote'), produto: val('rnProd').toUpperCase(),
                quantidade: val('rnQtd'), unidade: val('rnUn'), disposicao: val('rnDisp'), descricao: desc, causa: val('rnCausa'), acoes, custo: val('rnCusto'),
                status: st, eficaz: val('rnEf'), eficacia: val('rnEfTxt'), fotos: fotos.fotos
            });
            if (isNew) { Object.assign(atual, { id: newId('RNC'), numero: S.proximoNumero('rnc'), data: nowBR(), criadoPor: user() }); S.historico(atual, 'RNC registrada'); }
            else if (antes !== st) S.historico(atual, 'Situação: ' + ST[st].t);
            if (st === 'ENCERRADA' && antes !== 'ENCERRADA') { atual.encerradaEm = nowBR(); atual.encerradaPor = user(); }
            if (val('rnEf') === 'N' && st === 'VERIFICACAO') { atual.status = 'ACAO'; S.historico(atual, 'Ação não foi eficaz: plano reaberto'); }
            const com = $('rnCom') ? val('rnCom') : ''; if (com) S.historico(atual, 'Comentário: ' + com);
            if (!upsert('rnc', atual)) return;
            closeModal(); T.forcar(); toast(isNew ? `RNC nº ${atual.numero} registrada.` : 'RNC salva.', 'ok');
        };
    }
    function deOcorrencia() {
        const ocs = (S.all('ocorrencias').length ? S.all('ocorrencias') : arr('ocorrenciasData')).filter(o => o.status !== 'ENCERRADA' && !all('rnc').some(r => r.ocorrenciaId === o.id))
            .sort((a, b) => String(b.data).localeCompare(String(a.data)));
        if (!ocs.length) return toast('Nenhuma ocorrência aberta sem RNC.', 'warn');
        const ok = modal('Gerar RNC a partir de ocorrência', `<div class="sk-form one"><label class="sk-field"><span>Ocorrência do recebimento</span><select id="rnOc">${ocs.map(o => `<option value="${esc(o.id)}">Nº ${esc(o.numero || '')} · ${esc(fmtD(o.data))} · ${esc(o.fornecedor || '---')} · ${esc(String(o.descricao || '').slice(0, 60))}</option>`).join('')}</select></label></div>`,
            '<span style="flex:1"></span><button class="sk-btn" id="rnOcX">Cancelar</button><button class="sk-btn primary" id="rnOcOk">Continuar</button>');
        if (!ok) return;
        $('rnOcX').onclick = closeModal;
        $('rnOcOk').onclick = () => {
            const o = ocs.find(x => x.id === val('rnOc'));
            closeModal();
            setTimeout(() => rncForm(null, { ocorrenciaId: o.id, origem: 'RECEBIMENTO', fornecedor: o.fornecedor || '', nf: o.nf || '', lote: o.lote || '', produto: o.produto || '', quantidade: o.qtd || '', unidade: o.unidade || 'UN', gravidade: o.gravidade === 'ALTA' ? 'ALTA' : o.gravidade === 'BAIXA' ? 'BAIXA' : 'MEDIA', descricao: `Ocorrência nº ${o.numero || ''} (${o.tipo || ''}): ${o.descricao || ''}`, fotos: (o.fotos || []).slice(0, 4) }), 50);
        };
    }
    function imprimirRnc(r) {
        S.imprimir(`Relatório de não conformidade nº ${r.numero}`, S.tpl(`
            <div class="kv"><div><b>Data</b>{{data}}</div><div><b>Origem</b>{{origem}}</div><div><b>Fornecedor</b>{{fornecedor}}</div><div><b>Nota fiscal</b>{{nf}}</div>
            <div><b>Produto</b>{{produto}}</div><div><b>Lote</b>{{lote}}</div><div><b>Quantidade</b>{{qtd}}</div><div><b>Gravidade</b>{{grav}}</div>
            <div><b>Disposição</b>{{disp}}</div><div><b>Situação</b>{{st}}</div></div>
            <h2>Descrição</h2><div class="box">{{descricao}}</div>
            <h2>Causa raiz</h2><div class="box">{{causa}}</div>
            <h2>Plano de ação (5W2H)</h2><table>{{{acoes}}}</table>
            {{#if eficacia}}<h2>Verificação de eficácia</h2><div class="box">{{eficacia}}</div>{{/if}}
            <p class="muted">Solicitamos ao fornecedor a análise de causa e o plano de ação em até 10 dias.</p>
            <div class="sign"><div>Qualidade</div><div>Fornecedor (ciente)</div></div>`, {
            data: fmtD(r.data), origem: ORIGEM[r.origem] || r.origem, fornecedor: r.fornecedor || '---', nf: r.nf || '---', produto: r.produto || '---', lote: r.lote || '---',
            qtd: r.quantidade ? r.quantidade + ' ' + (r.unidade || '') : '---', grav: (GRAV[r.gravidade] || {}).t, disp: DISP[r.disposicao] || '---', st: (ST[r.status] || {}).t,
            descricao: r.descricao, causa: r.causa || 'Em análise.', acoes: acoesTabela(r.acoes || [], false), eficacia: r.eficacia
        }));
    }

    // ---------- especificação ----------
    function specForm(s) {
        const isNew = !s;
        s = s ? JSON.parse(JSON.stringify(s)) : { id: '', produto: '', exigeLaudo: true, criterios: [{ nome: 'Aspecto visual', tipo: 'texto', esperado: 'Conforme padrão', min: '', max: '', unidade: '' }] };
        let crit = (s.criterios || []).slice();
        const ok = modal(isNew ? 'Nova especificação de produto' : 'Especificação: ' + s.produto, `
            <div class="sk-form">
                <label class="sk-field sk-span2"><span>Produto</span><input id="spProd" list="spProdList" value="${esc(s.produto)}" autocomplete="off">${datalist('spProdList', S.produtos())}</label>
                <label class="sk-field"><span>Exige laudo no recebimento</span><select id="spEx"><option value="1"${s.exigeLaudo !== false ? ' selected' : ''}>Sim</option><option value="0"${s.exigeLaudo === false ? ' selected' : ''}>Não</option></select></label>
                <div class="sk-span2"><b class="st-sub">Critérios de inspeção</b><div class="st-itemswrap"><table class="st-items" id="spCrit"></table></div>
                <button type="button" class="sk-btn sm st-addrow" id="spAdd"><i class="fas fa-plus"></i> Critério</button></div>
                <div class="sk-note sk-span2">Faixa: o resultado numérico entre o mínimo e o máximo fica conforme sozinho. Texto: quem inspeciona marca conforme ou não.</div>
            </div>`,
            `${!isNew && podeExcluir() ? '<button class="sk-btn danger" id="spDel"><i class="fas fa-trash"></i> Excluir</button>' : ''}<span style="flex:1"></span><button class="sk-btn" id="spX">Cancelar</button><button class="sk-btn primary" id="spOk"><i class="fas fa-floppy-disk"></i> Salvar</button>`, true);
        if (!ok) return;
        const paint = () => {
            $('spCrit').innerHTML = '<tr><th>Critério</th><th style="width:110px">Tipo</th><th>Esperado</th><th class="num" style="width:90px">Mín.</th><th class="num" style="width:90px">Máx.</th><th style="width:80px">Unidade</th><th></th></tr>'
                + crit.map((c, i) => `<tr><td><input data-cr="nome" data-i="${i}" value="${esc(c.nome)}"></td><td><select data-cr="tipo" data-i="${i}">${opts({ faixa: 'Faixa numérica', texto: 'Texto' }, c.tipo)}</select></td><td><input data-cr="esperado" data-i="${i}" value="${esc(c.esperado || '')}"></td><td><input data-cr="min" data-i="${i}" inputmode="decimal" value="${esc(c.min)}"${c.tipo === 'faixa' ? '' : ' disabled'}></td><td><input data-cr="max" data-i="${i}" inputmode="decimal" value="${esc(c.max)}"${c.tipo === 'faixa' ? '' : ' disabled'}></td><td><input data-cr="unidade" data-i="${i}" value="${esc(c.unidade || '')}"></td><td><button type="button" class="sk-icon" data-rmcr="${i}" title="Remover"><i class="fas fa-xmark"></i></button></td></tr>`).join('');
        };
        paint();
        $('spCrit').addEventListener('change', (e) => { const el = e.target.closest('[data-cr]'); if (el) { crit[Number(el.dataset.i)][el.dataset.cr] = el.value; if (el.dataset.cr === 'tipo') paint(); } });
        $('spCrit').addEventListener('click', (e) => { const b = e.target.closest('[data-rmcr]'); if (b) { crit.splice(Number(b.dataset.rmcr), 1); paint(); } });
        $('spAdd').onclick = () => { crit.push({ nome: '', tipo: 'faixa', esperado: '', min: '', max: '', unidade: '' }); paint(); };
        $('spX').onclick = closeModal;
        if ($('spDel')) $('spDel').onclick = () => { if (confirm('Excluir a especificação?')) { remove('qualSpecs', s.id); closeModal(); T.forcar(); } };
        $('spOk').onclick = () => {
            const produto = val('spProd').toUpperCase();
            if (!produto) return toast('Informe o produto.', 'warn');
            const outro = specDe(produto); if (outro && outro.id !== s.id) return toast('Este produto já tem especificação.', 'warn');
            crit = crit.filter(c => String(c.nome || '').trim());
            if (crit.some(c => c.tipo === 'faixa' && String(c.min).trim() === '' && String(c.max).trim() === '')) return toast('Informe o mínimo ou o máximo das faixas.', 'warn');
            if (upsert('qualSpecs', Object.assign(s, { id: s.id || newId('SP'), produto, exigeLaudo: val('spEx') === '1', criterios: crit }))) { closeModal(); T.forcar(); toast('Especificação salva.', 'ok'); }
        };
    }

    // ---------- laudo ----------
    function conforme(c) {
        if (c.tipo !== 'faixa') return c.conforme || '';
        if (String(c.resultado).trim() === '') return '';
        const v = num(c.resultado);
        if (String(c.min).trim() !== '' && v < num(c.min)) return 'N';
        if (String(c.max).trim() !== '' && v > num(c.max)) return 'N';
        return 'S';
    }
    function laudoForm(l, preset) {
        const isNew = !l;
        l = l ? JSON.parse(JSON.stringify(l)) : Object.assign({ id: '', fornecedor: '', nf: '', produto: '', lote: '', fabricacao: '', validade: '', quantidade: '', certificado: 'S', criterios: [], resultado: '', statusLote: 'QUARENTENA', obs: '', responsavel: String(user()).toUpperCase(), patioId: '' }, preset || {});
        let crit = (l.criterios || []).slice();
        const trucks = arr('patioData').filter(t => String(t.chegada || '') >= addDays(today(), -3)).sort((a, b) => String(b.chegada).localeCompare(String(a.chegada)));
        const ok = modal(isNew ? 'Laudo de recebimento' : `Laudo nº ${l.numero}`, `
            <div class="sk-form">
                <label class="sk-field sk-span2"><span>Veículo do pátio (opcional)</span><select id="laTruck"><option value="">---</option>${trucks.map(t => `<option value="${esc(t.id)}"${t.id === l.patioId ? ' selected' : ''}>${esc((t.placa || '') + ' · ' + (t.empresa || t.transportadora || '') + ' · ' + String(t.chegada || '').slice(0, 16).replace('T', ' '))}</option>`).join('')}</select></label>
                <label class="sk-field sk-span2"><span>Produto</span><input id="laProd" list="laProdList" value="${esc(l.produto)}" autocomplete="off">${datalist('laProdList', all('qualSpecs').map(s => s.produto).concat(S.produtos()))}</label>
                <label class="sk-field sk-span2"><span>Fornecedor</span><input id="laForn" list="laFornList" value="${esc(l.fornecedor)}" autocomplete="off">${datalist('laFornList', S.fornecedores())}</label>
                <label class="sk-field"><span>Nota fiscal</span><input id="laNf" value="${esc(l.nf)}"></label>
                <label class="sk-field"><span>Lote</span><input id="laLote" value="${esc(l.lote)}"></label>
                <label class="sk-field"><span>Fabricação</span><input type="date" id="laFab" value="${esc(l.fabricacao)}"></label>
                <label class="sk-field"><span>Validade</span><input type="date" id="laVal" value="${esc(l.validade)}"></label>
                <label class="sk-field"><span>Quantidade</span><input id="laQtd" value="${esc(l.quantidade)}"></label>
                <label class="sk-field"><span>Certificado do fornecedor (COA)</span><select id="laCert"><option value="S"${l.certificado === 'S' ? ' selected' : ''}>Recebido</option><option value="N"${l.certificado === 'N' ? ' selected' : ''}>Não veio</option></select></label>
                <div class="sk-span2"><b class="st-sub">Inspeção</b><div class="st-itemswrap"><table class="st-items" id="laCrit"></table></div><button type="button" class="sk-btn sm st-addrow" id="laAdd"><i class="fas fa-plus"></i> Critério</button></div>
                <div class="sk-span2" id="laRes"></div>
                <label class="sk-field"><span>Resultado</span><select id="laResSel">${opts(LAUDO_RES, l.resultado || 'APROVADO')}</select></label>
                <label class="sk-field"><span>Situação do lote</span><select id="laLoteSt">${opts(LOTE, l.statusLote)}</select></label>
                <label class="sk-field"><span>Responsável</span><input id="laResp" value="${esc(l.responsavel)}"></label>
                <label class="sk-field"><span>Observação</span><input id="laObs" value="${esc(l.obs)}"></label>
            </div>`,
            `${!isNew && podeExcluir() ? '<button class="sk-btn danger" id="laDel"><i class="fas fa-trash"></i> Excluir</button>' : ''}${!isNew ? '<button class="sk-btn" id="laPrint"><i class="fas fa-print"></i> Imprimir</button>' : ''}<span style="flex:1"></span><button class="sk-btn" id="laX">Cancelar</button><button class="sk-btn primary" id="laOk"><i class="fas fa-floppy-disk"></i> Salvar laudo</button>`, true);
        if (!ok) return;
        let auto = isNew;
        const paint = () => {
            $('laCrit').innerHTML = '<tr><th>Critério</th><th>Especificação</th><th style="width:140px">Resultado</th><th style="width:130px">Conforme</th><th></th></tr>'
                + (crit.length ? crit.map((c, i) => { const cf = conforme(c); const espec = c.tipo === 'faixa' ? [String(c.min).trim() !== '' ? 'mín. ' + c.min : '', String(c.max).trim() !== '' ? 'máx. ' + c.max : ''].filter(Boolean).join(' · ') + ' ' + (c.unidade || '') : (c.esperado || '');
                    return `<tr class="${cf === 'N' ? 'bad' : cf === 'S' ? 'good' : ''}"><td>${c.livre ? `<input data-lc="nome" data-i="${i}" value="${esc(c.nome)}">` : esc(c.nome)}</td><td>${c.livre ? `<input data-lc="esperado" data-i="${i}" value="${esc(c.esperado || '')}">` : esc(espec)}</td><td><input data-lc="resultado" data-i="${i}" value="${esc(c.resultado || '')}"${c.tipo === 'faixa' ? ' inputmode="decimal"' : ''}></td>
                    <td>${c.tipo === 'faixa' ? (cf === 'S' ? '<span class="sx-st ok">Conforme</span>' : cf === 'N' ? '<span class="sx-st danger">Fora da faixa</span>' : '<span class="mk-sub">---</span>') : `<select data-lc="conforme" data-i="${i}">${opts({ '': '---', S: 'Conforme', N: 'Não conforme' }, c.conforme || '')}</select>`}</td>
                    <td>${c.livre ? `<button type="button" class="sk-icon" data-rmlc="${i}" title="Remover"><i class="fas fa-xmark"></i></button>` : ''}</td></tr>`; }).join('')
                    : '<tr><td colspan="5" class="st-empty">Sem especificação para este produto. Adicione critérios ou cadastre a especificação.</td></tr>');
            const nc = crit.filter(c => conforme(c) === 'N').length, pend = crit.filter(c => !conforme(c)).length;
            if (auto) { $('laResSel').value = nc ? 'REPROVADO' : 'APROVADO'; $('laLoteSt').value = nc ? 'REPROVADO' : pend ? 'QUARENTENA' : 'LIBERADO'; }
            $('laRes').innerHTML = nc ? `<div class="st-alert danger"><b>${nc} critério(s) não conforme(s).</b> O lote fica bloqueado. Ao salvar dá para abrir a RNC.</div>` : pend ? `<div class="st-alert warn">${pend} critério(s) sem resultado.</div>` : crit.length ? '<div class="st-alert ok">Todos os critérios conformes.</div>' : '';
        };
        const carregarSpec = () => {
            const sp = specDe(val('laProd'));
            if (!sp) return;
            crit = (sp.criterios || []).map(c => ({ nome: c.nome, tipo: c.tipo, esperado: c.esperado || '', min: c.min, max: c.max, unidade: c.unidade || '', resultado: '', conforme: '' }));
            paint();
        };
        paint();
        $('laProd').addEventListener('change', () => { if (!crit.some(c => String(c.resultado || '').trim()) || confirm('Trocar os critérios pelos da especificação deste produto?')) carregarSpec(); });
        $('laTruck').onchange = () => {
            const t = arr('patioData').find(x => x.id === val('laTruck')); if (!t) return;
            const nf = (S.all('nfe') || []).find(n => n.truckId === t.id || (t.nfeChaves || []).includes(n.chave));
            if (nf) { $('laForn').value = (nf.emitente && nf.emitente.nome) || ''; $('laNf').value = nf.numero || ''; const it = (nf.itens || [])[0]; if (it) { $('laProd').value = it.descricao || ''; $('laLote').value = it.lote || ''; $('laVal').value = it.validade || ''; $('laQtd').value = (it.quantidade || '') + ' ' + (it.unidade || ''); carregarSpec(); } }
            else if (t.empresa) $('laForn').value = t.empresa;
        };
        $('laCrit').addEventListener('input', (e) => { const el = e.target.closest('[data-lc]'); if (el) crit[Number(el.dataset.i)][el.dataset.lc] = el.value; });
        $('laCrit').addEventListener('change', (e) => { const el = e.target.closest('[data-lc]'); if (el) { crit[Number(el.dataset.i)][el.dataset.lc] = el.value; paint(); } });
        $('laCrit').addEventListener('click', (e) => { const b = e.target.closest('[data-rmlc]'); if (b) { crit.splice(Number(b.dataset.rmlc), 1); paint(); } });
        $('laAdd').onclick = () => { crit.push({ nome: '', tipo: 'texto', esperado: '', resultado: '', conforme: '', livre: true }); paint(); };
        $('laResSel').onchange = $('laLoteSt').onchange = () => { auto = false; };
        $('laX').onclick = closeModal;
        if ($('laPrint')) $('laPrint').onclick = () => imprimirLaudo(get('laudos', l.id) || l);
        if ($('laDel')) $('laDel').onclick = () => { if (confirm('Excluir o laudo?')) { remove('laudos', l.id); closeModal(); T.forcar(); } };
        $('laOk').onclick = () => {
            const produto = val('laProd').toUpperCase();
            if (!produto) return toast('Informe o produto.', 'warn');
            if (!crit.length) return toast('Inclua pelo menos um critério de inspeção.', 'warn');
            const res = val('laResSel');
            if (res === 'APROVADO' && crit.some(c => conforme(c) === 'N')) return toast('Há critério não conforme: use "Aprovado com ressalva" ou "Reprovado".', 'warn');
            crit.forEach(c => { if (c.tipo === 'faixa') c.conforme = conforme(c); });
            const it = Object.assign(l, {
                id: l.id || newId('LA'), numero: l.numero || S.proximoNumero('laudos'), data: l.data || nowBR(), patioId: val('laTruck'), produto, fornecedor: val('laForn').toUpperCase(), nf: val('laNf'),
                lote: val('laLote'), fabricacao: val('laFab'), validade: val('laVal'), quantidade: val('laQtd'), certificado: val('laCert'), criterios: crit, resultado: res,
                statusLote: val('laLoteSt'), responsavel: val('laResp').toUpperCase(), obs: val('laObs'), criadoPor: l.criadoPor || user()
            });
            if (!upsert('laudos', it)) return;
            closeModal(); T.forcar(); toast(`Laudo nº ${it.numero} salvo: ${LAUDO_RES[res].t}.`, res === 'REPROVADO' ? 'warn' : 'ok');
            if (res !== 'APROVADO' && !all('rnc').some(r => r.laudoId === it.id) && confirm('Abrir uma RNC para este laudo?')) {
                setTimeout(() => rncForm(null, { laudoId: it.id, origem: 'RECEBIMENTO', fornecedor: it.fornecedor, nf: it.nf, lote: it.lote, produto: it.produto, quantidade: it.quantidade, gravidade: res === 'REPROVADO' ? 'ALTA' : 'MEDIA', disposicao: res === 'REPROVADO' ? 'DEVOLVER' : 'CONCESSAO', descricao: 'Laudo de recebimento nº ' + it.numero + ' com critério(s) não conforme(s): ' + crit.filter(c => c.conforme === 'N').map(c => c.nome + ' = ' + c.resultado).join('; ') }), 80);
            }
        };
    }
    function imprimirLaudo(l) {
        S.imprimir(`Laudo de recebimento nº ${l.numero}`, S.tpl(`
            <div class="kv"><div><b>Data</b>{{data}}</div><div><b>Fornecedor</b>{{fornecedor}}</div><div><b>Produto</b>{{produto}}</div><div><b>Nota fiscal</b>{{nf}}</div>
            <div><b>Lote</b>{{lote}}</div><div><b>Fabricação / validade</b>{{fab}} / {{val}}</div><div><b>Quantidade</b>{{qtd}}</div><div><b>Certificado (COA)</b>{{cert}}</div></div>
            <h2>Inspeção</h2><table><tr><th>Critério</th><th>Especificação</th><th>Resultado</th><th>Conforme</th></tr>
            {{#each crit}}<tr><td>{{nome}}</td><td>{{espec}}</td><td>{{resultado}}</td><td class="{{cls}}">{{cf}}</td></tr>{{/each}}</table>
            <h2>Parecer</h2><div class="kv"><div><b>Resultado</b>{{res}}</div><div><b>Situação do lote</b>{{lote_st}}</div></div>
            {{#if obs}}<div class="box">{{obs}}</div>{{/if}}
            <div class="sign"><div>{{resp}}<br>Qualidade</div></div>`, {
            data: fmtD(l.data), fornecedor: l.fornecedor || '---', produto: l.produto, nf: l.nf || '---', lote: l.lote || '---', fab: fmtD(l.fabricacao) || '---', val: fmtD(l.validade) || '---',
            qtd: l.quantidade || '---', cert: l.certificado === 'S' ? 'Recebido' : 'Não veio',
            crit: (l.criterios || []).map(c => ({ nome: c.nome, espec: c.tipo === 'faixa' ? [c.min !== '' ? 'mín. ' + c.min : '', c.max !== '' ? 'máx. ' + c.max : ''].filter(Boolean).join(' / ') + ' ' + (c.unidade || '') : c.esperado, resultado: c.resultado, cf: c.conforme === 'S' ? 'Sim' : c.conforme === 'N' ? 'Não' : '---', cls: c.conforme === 'N' ? 'bad' : c.conforme === 'S' ? 'ok' : '' })),
            res: (LAUDO_RES[l.resultado] || {}).t, lote_st: (LOTE[l.statusLote] || {}).t, obs: l.obs, resp: l.responsavel
        }));
    }

    // ---------- indicadores por fornecedor (IQF) ----------
    function indicadores(de, ate) {
        const inP = (d) => { const x = String(d || '').slice(0, 10); return (!de || x >= de) && (!ate || x <= ate); };
        const M = new Map();
        const k = (nome) => { const n = norm(nome); if (!n) return null; if (!M.has(n)) M.set(n, { id: 'F_' + n, nome: String(nome).toUpperCase(), entregas: new Set(), rnc: 0, rncAbertas: 0, laudos: 0, reprov: 0, div: 0, oc: 0, custo: 0 }); return M.get(n); };
        arr('mapData').forEach(m => { if (!inP(m.date)) return; new Set((m.rows || []).map(r => r.forn).filter(Boolean)).forEach(f => { const x = k(f); if (x) x.entregas.add('M' + m.id); }); });
        (S.all('nfe') || []).forEach(n => { if (n.mapId || !inP(n.chegadaEm || n.importadoEm)) return; const x = k(n.emitente && n.emitente.nome); if (x && n.truckId) x.entregas.add('N' + n.chave); });
        all('rnc').forEach(r => { if (!inP(r.data) || r.status === 'CANCELADA') return; const x = k(r.fornecedor); if (!x) return; x.rnc++; if (!FECH(r.status)) x.rncAbertas++; x.custo += num(r.custo); });
        all('laudos').forEach(l => { if (!inP(l.data)) return; const x = k(l.fornecedor); if (!x) return; x.laudos++; if (l.resultado === 'REPROVADO') x.reprov++; });
        (S.all('ocorrencias') || []).forEach(o => { if (!inP(o.data)) return; const x = k(o.fornecedor); if (x) x.oc++; });
        try { if (AW.mercado && AW.mercado.divItems) AW.mercado.divItems().forEach(d => { if (!inP(d.data)) return; const x = k(d.fornecedor); if (x) x.div++; }); } catch (e) { /* sem divergências */ }
        return [...M.values()].map(x => {
            const ent = Math.max(1, x.entregas.size);
            const pen = Math.min(35, x.rnc / ent * 100 * 0.7) + Math.min(25, x.laudos ? x.reprov / x.laudos * 100 * 0.5 : 0) + Math.min(25, x.div / ent * 100 * 0.25) + Math.min(15, x.oc / ent * 100 * 0.3);
            const iqf = Math.max(0, Math.round(100 - pen));
            return Object.assign(x, { nEnt: x.entregas.size, iqf, classe: iqf >= 90 ? 'A' : iqf >= 75 ? 'B' : 'C' });
        }).filter(x => x.nEnt || x.rnc || x.laudos || x.oc).sort((a, b) => a.iqf - b.iqf || b.nEnt - a.nEnt);
    }

    // ---------- tela ----------
    const T = S.tela({
        id: 'qualidade-rnc', modulo: 'qualidade', title: 'Qualidade: RNC e Laudos', menu: 'Qualidade (RNC e laudos)', group: 'Setores', icon: 'fa-award',
        desc: 'Não conformidades, plano de ação 5W2H, laudos e ranking de fornecedores', base: ['patio', 'mapas', 'relatorios'],
        colecoes: ['rnc', 'laudos', 'qualSpecs', 'ocorrencias'],
        modos: [{ id: 'rnc', t: 'RNC' }, { id: 'laudos', t: 'Laudos de recebimento' }, { id: 'specs', t: 'Especificações' }, { id: 'ind', t: 'Fornecedores (IQF)' }],
        padrao: { st: 'ABERTAS', forn: '', de: '', ate: '', res: '' },
        antesRender() { const f = T.def.st.f; if (!f.de) { f.ate = today(); f.de = addDays(f.ate, -89); } },
        filtros(modo) {
            if (modo === 'specs') return '<div class="mk-note">A especificação define os critérios do laudo de cada produto (faixa numérica ou texto).</div>';
            const per = '<label>Período</label><div class="sx-range"><input type="date" class="sx-in" data-f="de"><span>a</span><input type="date" class="sx-in" data-f="ate"></div>';
            if (modo === 'ind') return per + '<label>Fornecedor</label><input class="sx-in" data-f="forn"><div class="mk-note">IQF de 0 a 100: desconta RNC, laudos reprovados, itens divergentes no mapa cego/pesagem e ocorrências, sempre por entrega. A: 90 ou mais; B: 75 a 89; C: abaixo de 75.</div>';
            if (modo === 'laudos') return per + `<label>Resultado</label><select class="sx-in" data-f="res"><option value="">Todos</option>${opts(LAUDO_RES, '')}</select><label>Fornecedor</label><input class="sx-in" data-f="forn">`;
            return per + `<label>Situação</label><select class="sx-in" data-f="st"><option value="ABERTAS">Em aberto</option>${opts(ST, '')}<option value="">Todas</option></select><label>Fornecedor</label><input class="sx-in" data-f="forn">`;
        },
        linhas(modo, f) {
            const inP = (d) => { const x = String(d || '').slice(0, 10); return (!f.de || x >= f.de) && (!f.ate || x <= f.ate); };
            const fq = norm(f.forn);
            if (modo === 'specs') return all('qualSpecs').slice().sort((a, b) => String(a.produto).localeCompare(String(b.produto)));
            if (modo === 'ind') return indicadores(f.de, f.ate).filter(x => !fq || norm(x.nome).includes(fq));
            if (modo === 'laudos') return all('laudos').filter(l => inP(l.data) && (!f.res || l.resultado === f.res) && (!fq || norm(l.fornecedor).includes(fq))).sort((a, b) => String(b.data).localeCompare(String(a.data)));
            return all('rnc').filter(r => (f.st === 'ABERTAS' ? !FECH(r.status) : !f.st || r.status === f.st) && (f.st === 'ABERTAS' || inP(r.data)) && (!fq || norm(r.fornecedor).includes(fq))).sort((a, b) => String(b.data).localeCompare(String(a.data)));
        },
        colunas(modo) {
            if (modo === 'specs') return [
                { h: 'Produto', v: s => `<b>${esc(s.produto)}</b>`, csv: s => s.produto },
                { h: 'Exige laudo', v: s => (s.exigeLaudo !== false ? '<span class="sx-st ok">Sim</span>' : 'Não'), csv: s => (s.exigeLaudo !== false ? 'Sim' : 'Não') },
                { h: 'Critérios', cls: 'mk-clip', v: s => esc((s.criterios || []).map(c => c.nome).join(', ')), csv: s => (s.criterios || []).map(c => c.nome + (c.tipo === 'faixa' ? ` (${c.min}-${c.max} ${c.unidade || ''})` : '')).join('; ') },
                { h: 'Laudos', num: true, v: s => all('laudos').filter(l => norm(l.produto) === norm(s.produto)).length, csv: s => all('laudos').filter(l => norm(l.produto) === norm(s.produto)).length }
            ];
            if (modo === 'ind') return [
                { h: 'Fornecedor', cls: 'mk-clip', v: x => `<b>${esc(x.nome)}</b>`, csv: x => x.nome },
                { h: 'IQF', num: true, v: x => `<span class="st-bar ${x.classe === 'C' ? 'danger' : x.classe === 'B' ? 'warn' : ''}" style="width:${Math.max(2, x.iqf * 0.6)}px"></span><b>${x.iqf}</b>`, csv: x => x.iqf },
                { h: 'Classe', v: x => `<span class="sx-st ${x.classe === 'A' ? 'ok' : x.classe === 'B' ? 'warn' : 'danger'}">${x.classe}</span>`, csv: x => x.classe },
                { h: 'Entregas', num: true, v: x => x.nEnt, csv: x => x.nEnt },
                { h: 'RNC (abertas)', num: true, v: x => `${x.rnc}${x.rncAbertas ? ` <small class="mk-sub">(${x.rncAbertas})</small>` : ''}`, csv: x => x.rnc },
                { h: 'Laudos reprovados', num: true, v: x => `${x.reprov} / ${x.laudos}`, csv: x => x.reprov },
                { h: 'Itens divergentes', num: true, v: x => x.div, csv: x => x.div },
                { h: 'Ocorrências', num: true, v: x => x.oc, csv: x => x.oc },
                { h: 'Custo da não qualidade', num: true, v: x => (x.custo ? esc(fmtMoeda(x.custo)) : '---'), csv: x => x.custo }
            ];
            if (modo === 'laudos') return [
                { h: 'Nº', num: true, w: '56px', v: l => `<b>${esc(l.numero)}</b>`, csv: l => Number(l.numero) },
                { h: 'Data', v: l => fmtDT(l.data), csv: l => String(l.data || '').slice(0, 10) },
                { h: 'Produto', cls: 'mk-clip', v: l => esc(l.produto), csv: l => l.produto },
                { h: 'Fornecedor', cls: 'mk-clip', v: l => esc(l.fornecedor || '---'), csv: l => l.fornecedor },
                { h: 'NF', v: l => esc(l.nf || '---'), csv: l => l.nf },
                { h: 'Lote', v: l => esc(l.lote || '---'), csv: l => l.lote },
                { h: 'Validade', v: l => fmtDate(l.validade), csv: l => l.validade },
                { h: 'Resultado', v: l => chip(l.resultado, LAUDO_RES), csv: l => (LAUDO_RES[l.resultado] || {}).t },
                { h: 'Lote', v: l => chip(l.statusLote, LOTE), csv: l => (LOTE[l.statusLote] || {}).t },
                { h: 'Responsável', v: l => esc(l.responsavel || '---'), csv: l => l.responsavel }
            ];
            return [
                { h: 'Nº', num: true, w: '56px', v: r => `<b>${esc(r.numero)}</b>`, csv: r => Number(r.numero) },
                { h: 'Data', v: r => fmtDT(r.data), csv: r => String(r.data || '').slice(0, 10) },
                { h: 'Origem', v: r => esc(ORIGEM[r.origem] || r.origem), csv: r => ORIGEM[r.origem] || r.origem },
                { h: 'Gravidade', v: r => chip(r.gravidade, GRAV), csv: r => (GRAV[r.gravidade] || {}).t },
                { h: 'Fornecedor', cls: 'mk-clip', v: r => esc(r.fornecedor || '---'), csv: r => r.fornecedor },
                { h: 'Produto / lote', cls: 'mk-clip', v: r => `${esc(r.produto || '---')}${r.lote ? `<small class="mk-sub"> lote ${esc(r.lote)}</small>` : ''}`, csv: r => r.produto + (r.lote ? ' lote ' + r.lote : '') },
                { h: 'NF', v: r => esc(r.nf || '---'), csv: r => r.nf },
                { h: 'Disposição', v: r => esc(DISP[r.disposicao] || '---'), csv: r => DISP[r.disposicao] || '' },
                { h: 'Ações', v: r => { const a = r.acoes || []; const c = a.filter(x => x.status === 'CONCLUIDA').length; const at = a.filter(x => x.status !== 'CONCLUIDA' && x.quando && x.quando < today()).length; return a.length ? `${c}/${a.length}${at ? ` <span class="sx-st danger">${at} atrasada(s)</span>` : ''}` : '<span class="mk-sub">sem plano</span>'; }, csv: r => (r.acoes || []).length },
                { h: 'Situação', v: r => chip(r.status, ST), csv: r => (ST[r.status] || {}).t }
            ];
        },
        rowCls: (r, modo) => (modo === 'rnc' && !FECH(r.status) && (r.acoes || []).some(a => a.status !== 'CONCLUIDA' && a.quando && a.quando < today()) ? 'st-row-late' : modo === 'laudos' && r.resultado === 'REPROVADO' ? 'st-row-late' : modo === 'ind' && r.classe === 'C' ? 'st-row-late' : ''),
        acoes(modo) {
            if (modo === 'specs') return [
                { id: 'novo', icon: 'fa-plus', t: 'Nova especificação', cls: 'green', so: podeEspec, fn: () => specForm(null) },
                { id: 'abrir', txt: 'Abrir', sel: true, so: podeEspec, fn: (r) => specForm(get('qualSpecs', r.id)) },
                { id: 'laudo', txt: 'Novo laudo', sel: true, fn: (r) => laudoForm(null, { produto: r.produto, criterios: (r.criterios || []).map(c => Object.assign({ resultado: '', conforme: '' }, c)) }) }
            ];
            if (modo === 'ind') return [
                { id: 'rncs', txt: 'Ver RNC', sel: true, fn: (r) => { T.def.st.modo = 'rnc'; T.def.st.f.st = ''; T.def.st.f.forn = r.nome; const fb = document.querySelector('#view-qualidade-rnc [data-stfiltros]'); if (fb) fb.dataset.modo = ''; T.forcar(); } },
                { id: 'print', icon: 'fa-print', t: 'Imprimir o ranking', fn: () => { const rows = T.def.cache || []; S.imprimir('Ranking de fornecedores (IQF)', `<p class="sub">Período ${esc(fmtD(T.def.st.f.de))} a ${esc(fmtD(T.def.st.f.ate))}</p><table><tr><th>Fornecedor</th><th class="num">IQF</th><th>Classe</th><th class="num">Entregas</th><th class="num">RNC</th><th class="num">Laudos reprov.</th><th class="num">Itens diverg.</th><th class="num">Ocorrências</th></tr>${rows.map(x => `<tr><td>${esc(x.nome)}</td><td class="num">${x.iqf}</td><td>${x.classe}</td><td class="num">${x.nEnt}</td><td class="num">${x.rnc}</td><td class="num">${x.reprov}/${x.laudos}</td><td class="num">${x.div}</td><td class="num">${x.oc}</td></tr>`).join('')}</table>`); } }
            ];
            if (modo === 'laudos') return [
                { id: 'novo', icon: 'fa-plus', t: 'Novo laudo', cls: 'green', so: podeQual, fn: () => laudoForm(null) },
                { id: 'abrir', txt: 'Abrir', sel: true, fn: (r) => laudoForm(get('laudos', r.id)) },
                { id: 'print', icon: 'fa-print', t: 'Imprimir laudo', sel: true, fn: (r) => imprimirLaudo(get('laudos', r.id)) }
            ];
            return [
                { id: 'novo', icon: 'fa-plus', t: 'Nova RNC', cls: 'green', so: podeQual, fn: () => rncForm(null) },
                { id: 'oc', txt: 'Gerar de ocorrência', icon: 'fa-triangle-exclamation', so: podeQual, fn: deOcorrencia },
                { id: 'abrir', txt: 'Abrir', sel: true, fn: (r) => rncForm(get('rnc', r.id)) },
                { id: 'print', icon: 'fa-print', t: 'Imprimir RNC para o fornecedor', sel: true, fn: (r) => imprimirRnc(get('rnc', r.id)) }
            ];
        },
        abrir: (r, modo) => (modo === 'specs' ? specForm(get('qualSpecs', r.id)) : modo === 'laudos' ? laudoForm(get('laudos', r.id)) : modo === 'ind' ? null : rncForm(get('rnc', r.id))),
        topo(rows, modo) {
            const k = (cls, ic, l, v, s) => `<div class="awx-kpi ${cls}"><i class="fas ${ic}"></i><div><span>${l}</span><b>${v}</b>${s ? `<small>${s}</small>` : ''}</div></div>`;
            if (modo === 'rnc') {
                const ab = all('rnc').filter(r => !FECH(r.status));
                const atr = ab.filter(r => (r.acoes || []).some(a => a.status !== 'CONCLUIDA' && a.quando && a.quando < today())).length;
                const ini = addDays(today(), -89); const enc = all('rnc').filter(r => r.status === 'ENCERRADA' && String(r.encerradaEm || '') >= ini);
                const dias = enc.map(r => S.mins(r.data, r.encerradaEm) / 1440).filter(x => x != null);
                return `<div class="awx-kpis st-kpis">${k(ab.length ? 'warn' : '', 'fa-folder-open', 'RNC em aberto', ab.length, ab.filter(r => !(r.acoes || []).length).length + ' sem plano de ação')}${k(atr ? 'danger' : '', 'fa-clock', 'Com ação atrasada', atr)}${k('', 'fa-flag-checkered', 'Encerradas (90 dias)', enc.length, dias.length ? 'média ' + fmtN(dias.reduce((a, b) => a + b, 0) / dias.length, 0) + ' dias' : '')}</div>`;
            }
            if (modo === 'laudos') {
                const q = all('laudos').filter(l => l.statusLote === 'QUARENTENA').length;
                const rep = rows.filter(l => l.resultado === 'REPROVADO').length;
                return `<div class="awx-kpis st-kpis">${k('', 'fa-vials', 'Laudos no período', rows.length)}${k(rep ? 'danger' : '', 'fa-ban', 'Reprovados', rep, rows.length ? fmtN(rep / rows.length * 100, 1) + '%' : '')}${k(q ? 'warn' : '', 'fa-box-archive', 'Lotes em quarentena', q)}</div>`;
            }
            if (modo === 'ind') {
                const c = rows.filter(x => x.classe === 'C').length;
                return `<div class="awx-kpis st-kpis">${k('', 'fa-truck-field', 'Fornecedores avaliados', rows.length)}${k(c ? 'danger' : '', 'fa-arrow-trend-down', 'Classe C', c)}${k('', 'fa-coins', 'Custo da não qualidade', fmtMoeda(rows.reduce((s, x) => s + x.custo, 0)))}</div>`;
            }
            return '';
        },
        vazio: (modo) => (modo === 'rnc' ? 'Nenhuma RNC. Use + ou "Gerar de ocorrência".' : modo === 'laudos' ? 'Nenhum laudo no período.' : modo === 'specs' ? 'Nenhuma especificação cadastrada.' : 'Sem dados de fornecedores no período.')
    });

    // ---------- demonstração ----------
    function demo() {
        if (!S.isDemo() || all('qualSpecs').length || localStorage.getItem('aw_setores_demo_qa')) return;
        localStorage.setItem('aw_setores_demo_qa', '1');
        const prods = S.produtos();
        const p1 = prods.find(p => /POLPA/.test(p)) || 'POLPA DE TOMATE CONCENTRADA 28 BRIX TAMBOR 220KG';
        const p2 = prods.find(p => /ACUCAR CRISTAL/.test(p)) || 'ACUCAR CRISTAL SACO 50KG';
        upsert('qualSpecs', { id: 'DEMO_SP1', produto: p1, exigeLaudo: true, criterios: [{ nome: 'Brix', tipo: 'faixa', min: '27.5', max: '29', unidade: '°Bx' }, { nome: 'pH', tipo: 'faixa', min: '4.0', max: '4.4', unidade: '' }, { nome: 'Temperatura', tipo: 'faixa', min: '', max: '7', unidade: '°C' }, { nome: 'Cor e odor', tipo: 'texto', esperado: 'Característicos' }] });
        upsert('qualSpecs', { id: 'DEMO_SP2', produto: p2, exigeLaudo: true, criterios: [{ nome: 'Umidade', tipo: 'faixa', min: '', max: '0.1', unidade: '%' }, { nome: 'Cor ICUMSA', tipo: 'faixa', min: '', max: '150', unidade: 'UI' }, { nome: 'Embalagem íntegra', tipo: 'texto', esperado: 'Sem furos' }] });
        const fs = S.fornecedores();
        const f1 = fs.find(f => /TOMATES/.test(f)) || 'TOMATES DO VALE INDUSTRIA DE ALIMENTOS LTDA';
        const f2 = fs.find(f => /PET NORTE/.test(f)) || 'PET NORTE EMBALAGENS PLASTICAS LTDA';
        const f3 = fs.find(f => /BOA SAFRA/.test(f)) || 'ACUCAR BOA SAFRA S.A.';
        const back = (d) => new Date(Date.parse(nowBR()) - d * 86400e3).toISOString();
        upsert('laudos', { id: 'DEMO_LA1', numero: 1, data: back(6), produto: p1, fornecedor: f1, nf: '45012', lote: 'L261217', validade: addDays(today(), 200), quantidade: '20 TB', certificado: 'S', resultado: 'APROVADO', statusLote: 'LIBERADO', responsavel: 'QUALIDADE DEMO', criterios: [{ nome: 'Brix', tipo: 'faixa', min: '27.5', max: '29', unidade: '°Bx', resultado: '28.2', conforme: 'S' }, { nome: 'pH', tipo: 'faixa', min: '4.0', max: '4.4', resultado: '4.2', conforme: 'S' }, { nome: 'Temperatura', tipo: 'faixa', min: '', max: '7', unidade: '°C', resultado: '4.5', conforme: 'S' }, { nome: 'Cor e odor', tipo: 'texto', esperado: 'Característicos', resultado: 'OK', conforme: 'S' }] });
        upsert('laudos', { id: 'DEMO_LA2', numero: 2, data: back(2), produto: p1, fornecedor: f1, nf: '45031', lote: 'L261221', validade: addDays(today(), 210), quantidade: '18 TB', certificado: 'S', resultado: 'REPROVADO', statusLote: 'REPROVADO', responsavel: 'QUALIDADE DEMO', criterios: [{ nome: 'Brix', tipo: 'faixa', min: '27.5', max: '29', unidade: '°Bx', resultado: '28.0', conforme: 'S' }, { nome: 'Temperatura', tipo: 'faixa', min: '', max: '7', unidade: '°C', resultado: '9.5', conforme: 'N' }] });
        upsert('laudos', { id: 'DEMO_LA3', numero: 3, data: back(0), produto: p2, fornecedor: f3, nf: '45040', lote: 'AC2612', validade: addDays(today(), 700), quantidade: '600 SC', certificado: 'N', resultado: 'APROVADO', statusLote: 'QUARENTENA', responsavel: 'QUALIDADE DEMO', criterios: [{ nome: 'Umidade', tipo: 'faixa', min: '', max: '0.1', unidade: '%', resultado: '0.06', conforme: 'S' }, { nome: 'Cor ICUMSA', tipo: 'faixa', min: '', max: '150', unidade: 'UI', resultado: '', conforme: '' }] });
        upsert('rnc', { id: 'DEMO_RNC1', numero: 1, data: back(2), origem: 'RECEBIMENTO', gravidade: 'ALTA', status: 'ACAO', fornecedor: f1, nf: '45031', lote: 'L261221', produto: p1, quantidade: '18', unidade: 'UN', disposicao: 'DEVOLVER', laudoId: 'DEMO_LA2', descricao: 'Polpa chegou a 9,5 °C (máximo 7 °C). Lote devolvido.', causa: '1. Baú chegou quente.\n2. Equipamento de frio desligado na parada do motorista.\n3. Transportadora sem procedimento de checagem.', custo: '850', acoes: [{ oque: 'Exigir registro de temperatura da viagem', porque: 'Comprovar cadeia de frio', onde: 'Transportadora', quem: 'FORNECEDOR', quando: addDays(today(), 8), como: 'Termógrafo em toda carga', quanto: '0', status: 'ANDAMENTO' }, { oque: 'Medir temperatura antes de abrir o baú', porque: 'Recusar antes de descarregar', onde: 'Recebimento', quem: 'QUALIDADE', quando: addDays(today(), -1), como: 'Item obrigatório no checklist', quanto: '', status: 'PENDENTE' }], fotos: [], historico: [{ em: back(2), por: 'QUALIDADE DEMO', texto: 'RNC registrada' }], criadoPor: 'QUALIDADE DEMO' });
        upsert('rnc', { id: 'DEMO_RNC2', numero: 2, data: back(20), origem: 'RECEBIMENTO', gravidade: 'MEDIA', status: 'ENCERRADA', encerradaEm: back(5), fornecedor: f2, nf: '44980', lote: '', produto: 'FRASCO PET KETCHUP 400G', quantidade: '240', unidade: 'UN', disposicao: 'ABATIMENTO', descricao: 'Fardos amassados na lateral do baú.', causa: 'Amarração insuficiente.', custo: '120', eficaz: 'S', eficacia: 'Três entregas seguintes sem avaria.', acoes: [{ oque: 'Usar cantoneiras e cinta', porque: 'Evitar deslocamento', onde: 'Expedição do fornecedor', quem: 'FORNECEDOR', quando: back(12).slice(0, 10), como: 'Padrão de carga revisado', quanto: '300', status: 'CONCLUIDA' }], fotos: [], historico: [], criadoPor: 'QUALIDADE DEMO' });
    }

    AW.qualidadeRnc = { rncForm, laudoForm, specForm, indicadores, conforme, specDe };

    function init() {
        let tries = 0;
        const t = setInterval(() => { tries++; if (window.isDataLoadedFromServer || tries > 20) { clearInterval(t); try { demo(); } catch (e) { console.warn('[Qualidade] demo', e); } } }, 1000);
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
