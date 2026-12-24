// =========================================================================
// CONTROLADORIA AW — TELAS FISCAIS
//
//   Conferência fiscal : notas com alertas (impostos, CFOP, totais, pedido,
//                        cadastro e duplicatas), filtro por gravidade, resolver.
//   Regras fiscais     : tolerâncias, ICMS por UF, ST e IPI por NCM, CFOP não
//                        aceito. Sem tabela legal embutida: cada empresa cadastra
//                        as suas, e tudo é ALERTA para conferência.
//
// Usa AW.fiscal (services/nfe-fiscal.js) e AW.setores.tela (erp-setores.js).
// Registra o relatório "Divergências fiscais" em AW.relatorios, se existir.
//
// Desenvolvido por Caio Victor Rodrigues.
// =========================================================================
(function () {
    'use strict';

    const AW = window.AW;
    const S = AW && AW.setores;
    const F = AW && AW.fiscal;
    if (!S || !F || !AW.store || AW.fiscalTelas) return;
    const { esc, fmtDate, fmtDT, norm, addDays, today, toast, modal, closeModal, opts, val, chip, num, fmtN, fmtMoeda } = S;

    const GRAV = { alta: { t: 'Alta', cls: 'danger' }, media: { t: 'Média', cls: 'warn' }, baixa: { t: 'Baixa', cls: 'info' } };
    const FONTE = { nota: 'Nota', pedido: 'Pedido', cadastro: 'Cadastro', regra: 'Regra da empresa' };
    const TIPOS = {
        tolerancia: { t: 'Tolerância' }, icms: { t: 'ICMS por UF de origem' }, st: { t: 'Substituição tributária (NCM)' },
        ipi: { t: 'IPI por NCM' }, cfop: { t: 'CFOP não aceito' }
    };

    S.registrarPermissoes('fiscal', 'Fiscal (conferência de NF-e)', ['ver', 'regras', 'resolver']);
    const podeRegras = () => S.pode('fiscal', 'regras', () => S.isAdmin());
    const podeResolver = () => S.pode('fiscal', 'resolver', () => S.isGestor());

    const notas = () => AW.store.all('nfe').filter(n => n && n.status !== 'SEM_XML');
    const cont = (n) => F.contagem(n);
    const pior = (n) => { const c = cont(n); return c.alta ? 'alta' : c.media ? 'media' : c.baixa ? 'baixa' : ''; };
    const emit = (n) => (n.emitente && (n.emitente.fantasia || n.emitente.nome)) || '---';
    const gravar = (n) => { if (S.bloqueioGravacao()) return false; AW.store.upsert('nfe', n); return true; };

    function conferirENotificar(n) {
        const alertas = F.aplicar(n);
        if (!gravar(n)) return alertas;
        F.salvarConferencia(n.chave, F.abertos(n)).catch(() => {});
        return alertas;
    }

    // ---------------------------------------------------------------------
    // Detalhe da nota (janela)
    // ---------------------------------------------------------------------
    function blocoAlertas(n, comAcoes) {
        const l = (n && n.fiscalAlertas) || [];
        if (!l.length) return `<div class="fx-vazio"><i class="fas fa-circle-check"></i> ${n && n.fiscalConferidaEm ? 'Nenhum alerta fiscal nesta nota.' : 'Nota ainda não conferida.'}</div>`;
        return `<table class="sx-grid fx-alertas"><thead><tr><th>Gravidade</th><th>Item</th><th>Alerta</th><th>Esperado</th><th>Na nota</th><th>Fonte</th><th>Situação</th>${comAcoes ? '<th></th>' : ''}</tr></thead><tbody>${l.map((a, i) => `
            <tr class="${a.resolvido ? 'fx-resolvido' : ''}">
                <td>${chip(a.gravidade, GRAV)}</td><td class="num">${a.item == null ? '---' : esc(a.item)}</td>
                <td class="fx-msg">${esc(a.mensagem)}</td><td>${esc(a.esperado == null ? '' : a.esperado)}</td><td>${esc(a.encontrado == null ? '' : a.encontrado)}</td>
                <td>${esc(FONTE[a.fonte] || a.fonte || '')}</td>
                <td>${a.resolvido ? `<span class="sx-st ok" title="${esc(a.resolvido.obs || '')}">Resolvido</span><small class="fx-sub">${esc(a.resolvido.por || '')} · ${fmtDT(a.resolvido.em)}</small>` : '<span class="sx-st muted">Aberto</span>'}</td>
                ${comAcoes ? `<td>${!a.resolvido && podeResolver() ? `<button class="sk-btn sm" data-fxres="${i}">Resolver</button>` : ''}</td>` : ''}
            </tr>`).join('')}</tbody></table>`;
    }

    function blocoImpostos(n) {
        const t = (n.fiscal && n.fiscal.totais) || null;
        const d = (n.fiscal && n.fiscal.duplicatas) || [];
        if (!t) return '<div class="fx-sub">Nota sem o XML completo: impostos não lidos.</div>';
        const k = (lb, v) => `<div><span>${esc(lb)}</span><b>${fmtMoeda(v || 0)}</b></div>`;
        return `<div class="fx-imp">${k('Base ICMS', t.vBC)}${k('ICMS', t.vICMS)}${k('Base ST', t.vBCST)}${k('ICMS-ST', t.vST)}${k('IPI', t.vIPI)}${k('PIS', t.vPIS)}${k('COFINS', t.vCOFINS)}${k('Frete', t.vFrete)}${k('Desconto', t.vDesc)}${k('Total da nota', t.vNF)}</div>
            ${d.length ? `<div class="fx-dups"><b>Duplicatas:</b> ${d.map(x => `${esc(x.n || '')} · ${fmtDate(x.venc)} · ${fmtMoeda(x.v)}`).join(' &nbsp;|&nbsp; ')}</div>` : '<div class="fx-sub">Sem duplicatas na nota.</div>'}`;
    }

    function abrir(id) {
        const n = AW.store.get('nfe', id);
        if (!n) return toast('Nota não encontrada.', 'warn');
        const ok = modal(`Conferência fiscal · NF ${esc(n.numero)} · ${esc(emit(n))}`, `
            <div class="fx-topo"><span>Emissão <b>${fmtDate(n.emissao)}</b></span><span>${esc(n.emitente && n.emitente.uf || '')} &rarr; ${esc(n.fiscal && n.fiscal.destUF || '---')}</span><span>Valor <b>${fmtMoeda(n.totais && n.totais.nota)}</b></span><span>Conferida ${n.fiscalConferidaEm ? fmtDT(n.fiscalConferidaEm) : 'nunca'}</span></div>
            <div class="sk-note fx-aviso">Os alertas são para conferência. Não substituem a análise do contador nem são cálculo oficial de imposto.</div>
            ${blocoAlertas(n, true)}
            <b class="st-sub">Impostos e duplicatas</b>
            ${blocoImpostos(n)}`,
            `${n.xmlCaminho && AW.anexos && typeof AW.anexos.url === 'function' ? '<button class="sk-btn" id="fxXml"><i class="fas fa-file-code"></i> XML original</button>' : ''}${podeResolver() && F.abertos(n).length ? '<button class="sk-btn" id="fxResTodos">Resolver todos</button>' : ''}<span style="flex:1"></span><button class="sk-btn" id="fxRefaz"><i class="fas fa-rotate"></i> Conferir de novo</button><button class="sk-btn" id="fxNota">Ver nota</button><button class="sk-btn primary" id="fxFechar">Fechar</button>`, true);
        if (!ok) return;
        const box = document.getElementById('skModal');
        S.$('fxFechar').onclick = closeModal;
        S.$('fxNota').onclick = () => { closeModal(); if (typeof AW.showNfe === 'function') AW.showNfe(n.id); };
        S.$('fxRefaz').onclick = () => { conferirENotificar(n); closeModal(); T.forcar(); abrir(n.id); toast('Nota conferida de novo.', 'ok'); };
        if (S.$('fxXml')) S.$('fxXml').onclick = async () => { try { const u = await AW.anexos.url(n.xmlCaminho, 300); window.open(u, '_blank', 'noopener'); } catch (e) { toast('Não foi possível abrir o XML: ' + e.message, 'danger'); } };
        if (S.$('fxResTodos')) S.$('fxResTodos').onclick = () => resolverForm(n, null);
        box.querySelectorAll('[data-fxres]').forEach(b => { b.onclick = () => resolverForm(n, n.fiscalAlertas[+b.dataset.fxres]); });
    }

    function resolverForm(n, alvo) {
        const ok = modal(alvo ? 'Resolver alerta fiscal' : `Resolver ${F.abertos(n).length} alerta(s) da NF ${esc(n.numero)}`, `
            <div class="sk-form">
                ${alvo ? `<div class="sk-span2 sk-note">${chip(alvo.gravidade, GRAV)} ${esc(alvo.mensagem)}</div>` : ''}
                <label class="sk-field sk-span2"><span>O que foi feito (obrigatório)</span><textarea id="fxObs" rows="3" class="awx-ta" placeholder="Ex.: contador confirmou; fornecedor enviou carta de correção; preço renegociado"></textarea></label>
            </div>`, '<span style="flex:1"></span><button class="sk-btn" id="fxCancel">Cancelar</button><button class="sk-btn primary" id="fxSalvar">Marcar como resolvido</button>');
        if (!ok) return;
        S.$('fxCancel').onclick = () => { closeModal(); abrir(n.id); };
        S.$('fxSalvar').onclick = () => {
            const obs = val('fxObs');
            if (obs.length < 3) return toast('Descreva o que foi feito.', 'warn');
            const k = F.resolver(n, alvo, obs);
            if (k && gravar(n)) toast(k > 1 ? `${k} alertas resolvidos.` : 'Alerta resolvido.', 'ok');
            closeModal(); T.forcar(); abrir(n.id);
        };
    }

    // ---------------------------------------------------------------------
    // Tela: Conferência fiscal
    // ---------------------------------------------------------------------
    const T = S.tela({
        id: 'fiscal-conferencia', modulo: 'portal-xml', title: 'Conferência fiscal', menu: 'Conferência fiscal', group: 'Recebimento', icon: 'fa-file-shield',
        desc: 'Alertas de impostos, CFOP, totais e pedido nas NF-e importadas', base: ['portal-xml'], after: 'menuPedidos',
        colecoes: ['nfe', 'pedidos', F.colecao.nome],
        padrao: { grav: '', sit: 'ABERTOS', de: '', ate: '', forn: '' },
        filtros() {
            return `<label>Gravidade</label><select class="sx-in" data-f="grav"><option value="">Todas</option>${opts(Object.fromEntries(Object.entries(GRAV).map(([k, v]) => [k, v.t + ' (ou pior)'])), '')}</select>
                <label>Situação</label><select class="sx-in" data-f="sit"><option value="ABERTOS">Com alerta aberto</option><option value="RESOLVIDOS">Tudo resolvido</option><option value="SEM">Sem alerta</option><option value="NUNCA">Ainda não conferidas</option><option value="">Todas as notas</option></select>
                <label>Emissão entre</label><div class="sx-range"><input type="date" class="sx-in" data-f="de"><span>a</span><input type="date" class="sx-in" data-f="ate"></div>
                <label>Fornecedor</label><input class="sx-in" data-f="forn">
                <div class="mk-note">A conferência roda sozinha ao importar o XML. Use "Conferir todas" depois de mudar as regras ou os pedidos. Os alertas são para conferência, não cálculo oficial.</div>`;
        },
        linhas(modo, f) {
            const q = norm(f.forn);
            const lim = { alta: 0, media: 1, baixa: 2 };
            return notas().filter(n => {
                const c = cont(n), d = String(n.emissao || '').slice(0, 10);
                const abert = c.alta + c.media + c.baixa;
                if (f.sit === 'ABERTOS' && !abert) return false;
                if (f.sit === 'RESOLVIDOS' && (abert || !c.resolvidos)) return false;
                if (f.sit === 'SEM' && (c.total || !n.fiscalConferidaEm)) return false;
                if (f.sit === 'NUNCA' && n.fiscalConferidaEm) return false;
                if (f.grav) { const p = pior(n); if (!p || lim[p] > lim[f.grav]) return false; }
                if (f.de && d < f.de) return false;
                if (f.ate && d > f.ate) return false;
                if (q && !norm(emit(n) + ' ' + (n.emitente && n.emitente.cnpj)).includes(q)) return false;
                return true;
            }).sort((a, b) => { const o = { alta: 0, media: 1, baixa: 2, '': 3 }; return o[pior(a)] - o[pior(b)] || String(b.emissao || '').localeCompare(String(a.emissao || '')); });
        },
        colunas() {
            const resumoAlerta = (n) => { const a = F.abertos(n)[0]; return a ? a.mensagem : ''; };
            return [
                { h: 'Emissão', w: '86px', v: n => fmtDate(n.emissao), csv: n => String(n.emissao || '').slice(0, 10) },
                { h: 'NF', num: true, w: '70px', v: n => `<b>${esc(n.numero)}</b>`, csv: n => n.numero },
                { h: 'Fornecedor', cls: 'mk-clip', v: n => esc(emit(n)), csv: n => emit(n) },
                { h: 'UF', w: '64px', v: n => esc((n.emitente && n.emitente.uf || '') + (n.fiscal && n.fiscal.destUF ? '>' + n.fiscal.destUF : '')), csv: n => (n.emitente && n.emitente.uf) || '' },
                { h: 'Valor', num: true, v: n => fmtMoeda(n.totais && n.totais.nota), csv: n => num(n.totais && n.totais.nota) },
                { h: 'Alta', num: true, w: '52px', v: n => { const c = cont(n).alta; return c ? `<span class="sx-st danger">${c}</span>` : '0'; }, csv: n => cont(n).alta },
                { h: 'Média', num: true, w: '56px', v: n => { const c = cont(n).media; return c ? `<span class="sx-st warn">${c}</span>` : '0'; }, csv: n => cont(n).media },
                { h: 'Baixa', num: true, w: '52px', v: n => cont(n).baixa, csv: n => cont(n).baixa },
                { h: 'Principal alerta', cls: 'mk-clip', v: n => esc(resumoAlerta(n) || (n.fiscalConferidaEm ? (cont(n).resolvidos ? 'Todos resolvidos' : 'Sem alerta') : 'Não conferida')), csv: n => resumoAlerta(n) },
                { h: 'Conferida', w: '120px', v: n => (n.fiscalConferidaEm ? fmtDT(n.fiscalConferidaEm) : '---'), csv: n => n.fiscalConferidaEm || '' }
            ];
        },
        rowCls: (n) => (pior(n) === 'alta' ? 'st-row-late' : ''),
        acoes() {
            return [
                { id: 'abrir', txt: 'Abrir', sel: true, fn: (r) => abrir(r.id) },
                { id: 'refaz', txt: 'Conferir de novo', icon: 'fa-rotate', sel: true, fn: (r) => { const n = AW.store.get('nfe', r.id); if (n) { conferirENotificar(n); T.forcar(); toast('Nota conferida de novo.', 'ok'); } } },
                { id: 'todas', txt: 'Conferir todas', icon: 'fa-list-check', fn: () => conferirTodas() },
                { id: 'regras', icon: 'fa-sliders', t: 'Regras fiscais', fn: () => { if (typeof window.navTo === 'function') window.navTo('fiscal-regras'); } }
            ];
        },
        abrir: (r) => abrir(r.id),
        antesRender() { F.carregarRegras().catch(() => {}); },
        topo() {
            const l = notas();
            const k = (cls, ic, lb, v, s) => `<div class="awx-kpi ${cls}"><i class="fas ${ic}"></i><div><span>${lb}</span><b>${v}</b>${s ? `<small>${s}</small>` : ''}</div></div>`;
            const altas = l.filter(n => cont(n).alta).length, medias = l.filter(n => !cont(n).alta && cont(n).media).length;
            const nunca = l.filter(n => !n.fiscalConferidaEm).length;
            const modo = F.disponivel() ? 'gravado também no servidor' : 'gravado na lista de notas';
            return `<div class="awx-kpis st-kpis">${k(altas ? 'danger' : '', 'fa-triangle-exclamation', 'Notas com alerta alto', altas)}${k(medias ? 'warn' : '', 'fa-circle-exclamation', 'Notas com alerta médio', medias)}${k('', 'fa-clock', 'Ainda não conferidas', nunca, nunca ? 'use "Conferir todas"' : '')}${k('', 'fa-database', 'Histórico', l.filter(n => n.fiscalConferidaEm).length + ' conferida(s)', modo)}</div>`;
        },
        vazio: () => 'Nenhuma nota com estes filtros. As notas aparecem aqui ao importar o XML no Portal de XML.'
    });

    async function conferirTodas() {
        if (S.bloqueioGravacao()) return;
        await F.carregarRegras(true).catch(() => {});
        let n = 0, alt = 0;
        notas().forEach(x => { const a = F.aplicar(x); n++; if (a.some(y => !y.resolvido && y.gravidade === 'alta')) alt++; AW.store.upsert('nfe', x); F.salvarConferencia(x.chave, F.abertos(x)).catch(() => {}); });
        T.forcar();
        toast(`${n} nota(s) conferida(s); ${alt} com alerta alto.`, alt ? 'warn' : 'ok');
    }

    // ---------------------------------------------------------------------
    // Tela: Regras fiscais
    // ---------------------------------------------------------------------
    function descreverValor(r) {
        const v = r.valor || {};
        if (r.tipo === 'tolerancia') return r.chave === 'total' ? `até ${fmtMoeda(v.valor)}` : r.chave === 'vencimento' ? `até ${fmtN(v.dias)} dia(s)` : `até ${fmtN(v.percentual, 2)}%`;
        if (r.tipo === 'icms') return `alíquota ${fmtN(v.aliquota, 2)}%${v.ncm ? ' · NCM ' + v.ncm + '...' : ''}`;
        if (r.tipo === 'ipi') return `alíquota ${fmtN(v.aliquota, 2)}%`;
        if (r.tipo === 'st') return `${v.exige ? 'exige ST' : 'sem ST'}${v.mva != null && v.mva !== '' ? ' · MVA ' + fmtN(v.mva, 2) + '%' : ''}${v.uf ? ' · UF ' + v.uf : ''}`;
        if (r.tipo === 'cfop') return v.mensagem || 'não aceito';
        return '';
    }
    const TOL_NOME = { preco: 'Preço x pedido', quantidade: 'Quantidade x pedido', total: 'Diferença de totais', vencimento: 'Vencimento x condição' };
    function todasRegras() {
        const emp = F.regrasEmCache().filter(r => r && !r.__deleted);
        const pad = F.regrasPadrao().filter(p => !emp.some(r => r.tipo === 'tolerancia' && r.chave === p.chave));
        return emp.concat(pad);
    }

    function regraForm(r) {
        if (!podeRegras()) return toast('Só o administrador altera as regras fiscais.', 'warn');
        const nova = !r || r.padrao;
        r = r ? JSON.parse(JSON.stringify(r)) : { tipo: 'icms', chave: '', valor: {}, ativo: true };
        if (r.padrao) { delete r.id; delete r.padrao; }
        const v = r.valor || {};
        const ok = modal(nova ? 'Nova regra fiscal' : 'Editar regra fiscal', `
            <div class="sk-form">
                <label class="sk-field sk-span2"><span>Tipo</span><select id="frTipo">${opts(Object.fromEntries(Object.entries(TIPOS).map(([k, x]) => [k, x.t])), r.tipo)}</select></label>
                <label class="sk-field"><span id="frChaveLb">Chave</span><input id="frChave" value="${esc(r.chave)}" maxlength="20"></label>
                <label class="sk-field"><span>Situação</span><select id="frAtivo"><option value="1"${r.ativo !== false ? ' selected' : ''}>Ativa</option><option value="0"${r.ativo === false ? ' selected' : ''}>Inativa</option></select></label>
                <label class="sk-field" data-fr="aliq"><span>Alíquota (%)</span><input id="frAliq" type="number" step="0.01" min="0" value="${esc(v.aliquota == null ? '' : v.aliquota)}"></label>
                <label class="sk-field" data-fr="ncm"><span>Só para NCM começando com (opcional)</span><input id="frNcm" maxlength="8" value="${esc(v.ncm || '')}"></label>
                <label class="sk-field" data-fr="exige"><span>Substituição tributária</span><select id="frExige"><option value="1"${v.exige !== false ? ' selected' : ''}>O item deve vir com ST</option><option value="0"${v.exige === false ? ' selected' : ''}>O item não deve ter ST</option></select></label>
                <label class="sk-field" data-fr="mva"><span>MVA esperada (%, opcional)</span><input id="frMva" type="number" step="0.01" min="0" value="${esc(v.mva == null ? '' : v.mva)}"></label>
                <label class="sk-field" data-fr="uf"><span>Só para UF de destino (opcional)</span><input id="frUf" maxlength="2" value="${esc(v.uf || '')}"></label>
                <label class="sk-field" data-fr="tol"><span id="frTolLb">Limite</span><input id="frTol" type="number" step="0.01" min="0" value="${esc(v.percentual != null ? v.percentual : v.valor != null ? v.valor : v.dias != null ? v.dias : '')}"></label>
                <label class="sk-field sk-span2" data-fr="msg"><span>Mensagem do alerta (opcional)</span><input id="frMsg" maxlength="200" value="${esc(v.mensagem || '')}"></label>
                <div class="sk-span2 sk-note" id="frAjuda"></div>
            </div>`, `${!nova ? '<button class="sk-btn danger" id="frDel"><i class="fas fa-trash"></i> Excluir</button>' : ''}<span style="flex:1"></span><button class="sk-btn" id="frCancel">Cancelar</button><button class="sk-btn primary" id="frSave"><i class="fas fa-floppy-disk"></i> Salvar</button>`);
        if (!ok) return;
        const AJUDA = {
            tolerancia: ['Chave: preco, quantidade, total ou vencimento', 'Preço e quantidade em %, total em R$, vencimento em dias.'],
            icms: ['UF de origem (ex.: SP) ou *', 'Alerta quando a alíquota de ICMS do item for diferente. Empresas do Simples (CSOSN) ficam fora.'],
            st: ['NCM ou começo dele (ex.: 2103)', 'Alerta quando o item vier sem ST (ou com ST indevida) e quando a MVA for diferente.'],
            ipi: ['NCM ou começo dele (ex.: 4819)', 'Alerta quando a alíquota de IPI for diferente.'],
            cfop: ['CFOP (4 dígitos)', 'Alerta quando a nota do fornecedor vier com este CFOP.']
        };
        const mostra = { tolerancia: ['tol'], icms: ['aliq', 'ncm'], st: ['exige', 'mva', 'uf'], ipi: ['aliq'], cfop: ['msg'] };
        const pinta = () => {
            const t = S.$('frTipo').value;
            document.querySelectorAll('#skModal [data-fr]').forEach(el => { el.hidden = !mostra[t].includes(el.dataset.fr); });
            S.$('frChaveLb').textContent = AJUDA[t][0];
            S.$('frAjuda').textContent = AJUDA[t][1] + ' A regra é um alerta para conferência, não uma tabela legal.';
            const ch = S.$('frChave').value.trim().toLowerCase();
            S.$('frTolLb').textContent = ch === 'total' ? 'Limite (R$)' : ch === 'vencimento' ? 'Limite (dias)' : 'Limite (%)';
        };
        S.$('frTipo').onchange = pinta; S.$('frChave').oninput = pinta; pinta();
        S.$('frCancel').onclick = closeModal;
        if (S.$('frDel')) S.$('frDel').onclick = async () => {
            try { await F.excluirRegra(r.id); closeModal(); R.forcar(); toast('Regra excluída.', 'ok'); } catch (e) { toast(e.message, 'danger'); }
        };
        S.$('frSave').onclick = async () => {
            const tipo = S.$('frTipo').value, chave = S.$('frChave').value.trim();
            const valor = {};
            const nOuNada = (id) => { const x = val(id); return x === '' ? null : num(x); };
            if (tipo === 'tolerancia') {
                const ch = chave.toLowerCase();
                if (!TOL_NOME[ch]) return toast('A chave da tolerância é preco, quantidade, total ou vencimento.', 'warn');
                const x = nOuNada('frTol'); if (x == null) return toast('Informe o limite.', 'warn');
                if (ch === 'total') valor.valor = x; else if (ch === 'vencimento') valor.dias = x; else valor.percentual = x;
            }
            if (tipo === 'icms' || tipo === 'ipi') { const a = nOuNada('frAliq'); if (a == null) return toast('Informe a alíquota.', 'warn'); valor.aliquota = a; }
            if (tipo === 'icms' && val('frNcm')) valor.ncm = val('frNcm').replace(/\D/g, '');
            if (tipo === 'st') { valor.exige = S.$('frExige').value === '1'; const m = nOuNada('frMva'); if (m != null) valor.mva = m; if (val('frUf')) valor.uf = val('frUf').toUpperCase(); }
            if (tipo === 'cfop') { valor.permitido = false; if (val('frMsg')) valor.mensagem = val('frMsg'); }
            try {
                await F.salvarRegra({ id: r.id, tipo, chave: tipo === 'tolerancia' ? chave.toLowerCase() : chave, valor, ativo: S.$('frAtivo').value === '1' });
                await F.carregarRegras(true);
                closeModal(); R.forcar(); toast('Regra salva. Use "Conferir todas" na Conferência fiscal para aplicar nas notas já importadas.', 'ok');
            } catch (e) { toast(e.message, 'danger'); }
        };
    }

    const R = S.tela({
        id: 'fiscal-regras', modulo: 'portal-xml', title: 'Regras fiscais', menu: 'Regras fiscais', group: 'Recebimento', icon: 'fa-sliders',
        desc: 'Tolerâncias e alíquotas esperadas pela empresa (alertas, não tabela legal)', base: ['portal-xml'], after: 'awxMenu-fiscal-conferencia',
        colecoes: [F.colecao.nome],
        padrao: { tipo: '' },
        filtros() {
            return `<label>Tipo</label><select class="sx-in" data-f="tipo"><option value="">Todos</option>${opts(Object.fromEntries(Object.entries(TIPOS).map(([k, x]) => [k, x.t])), '')}</select>
                <div class="mk-note">O sistema não traz tabela legal de alíquotas. Cadastre aqui o que a sua empresa espera receber (com o seu contador). As tolerâncias padrão valem até você mudar.</div>
                <div class="mk-note">${F.disponivel() ? 'Regras guardadas no servidor (migração 012).' : 'Regras guardadas na lista da empresa (sem a migração 012).'}</div>`;
        },
        linhas(modo, f) { return todasRegras().filter(r => !f.tipo || r.tipo === f.tipo).sort((a, b) => String(a.tipo).localeCompare(String(b.tipo)) || String(a.chave).localeCompare(String(b.chave))); },
        colunas() {
            return [
                { h: 'Tipo', v: r => esc((TIPOS[r.tipo] || {}).t || r.tipo), csv: r => r.tipo },
                { h: 'Chave', v: r => `<b class="mono">${esc(r.tipo === 'tolerancia' ? (TOL_NOME[String(r.chave).toLowerCase()] || r.chave) : r.chave)}</b>`, csv: r => r.chave },
                { h: 'Regra', v: r => esc(descreverValor(r)), csv: r => descreverValor(r) },
                { h: 'Situação', v: r => (r.padrao ? '<span class="sx-st muted">Padrão do sistema</span>' : r.ativo === false ? '<span class="sx-st muted">Inativa</span>' : '<span class="sx-st ok">Ativa</span>'), csv: r => (r.padrao ? 'padrão' : r.ativo === false ? 'inativa' : 'ativa') },
                { h: 'Atualizada', v: r => (r.atualizado_em ? fmtDT(r.atualizado_em) + (r.atualizado_por ? ' · ' + esc(r.atualizado_por) : '') : '---'), csv: r => r.atualizado_em || '' }
            ];
        },
        acoes() {
            return [
                { id: 'nova', icon: 'fa-plus', t: 'Nova regra', cls: 'green', so: podeRegras, fn: () => regraForm(null) },
                { id: 'editar', txt: 'Editar', sel: true, so: podeRegras, fn: (r) => regraForm(r) }
            ];
        },
        abrir: (r) => regraForm(r),
        antesRender() { F.carregarRegras().then(() => { if (R && R.ativa()) R.render(); }).catch(() => {}); },
        vazio: () => 'Nenhuma regra.'
    });
    // o id das linhas padrão é fixo; as da empresa usam o próprio id
    void R;

    // ---------------------------------------------------------------------
    // Relatório "Divergências fiscais" na Central de relatórios (AVISOS)
    // ---------------------------------------------------------------------
    function registrarRelatorio() {
        if (!AW.relatorios || typeof AW.relatorios.registrar !== 'function' || registrarRelatorio.feito) return !!registrarRelatorio.feito;
        registrarRelatorio.feito = true;
        AW.relatorios.registrar({
            id: 'fiscal-divergencias', titulo: 'Divergências fiscais', setor: 'Recebimento', modulo: 'portal-xml',
            filtros: [{ id: 'periodo', rotulo: 'Emissão', tipo: 'periodo' }, { id: 'gravidade', rotulo: 'Gravidade', tipo: 'lista', opcoes: [{ valor: '', rotulo: 'Todas' }, { valor: 'alta', rotulo: 'Alta' }, { valor: 'media', rotulo: 'Média' }, { valor: 'baixa', rotulo: 'Baixa' }] }, { id: 'fornecedor', rotulo: 'Fornecedor', tipo: 'texto' }],
            gerar: async (v) => {
                const per = (v && v.periodo) || {};
                const de = per.de || addDays(today(), -29), ate = per.ate || today();
                const q = norm(v && v.fornecedor);
                const linhas = [];
                notas().forEach(n => {
                    const d = String(n.emissao || '').slice(0, 10);
                    if (d < de || d > ate) return;
                    if (q && !norm(emit(n)).includes(q)) return;
                    (n.fiscalAlertas || []).forEach(a => {
                        if (v && v.gravidade && a.gravidade !== v.gravidade) return;
                        linhas.push({ emissao: d, nf: n.numero, fornecedor: emit(n), gravidade: (GRAV[a.gravidade] || {}).t || a.gravidade, item: a.item == null ? '' : a.item, alerta: a.mensagem, situacao: a.resolvido ? 'Resolvido' : 'Aberto', valor: num(n.totais && n.totais.nota) });
                    });
                });
                return {
                    titulo: 'Divergências fiscais', subtitulo: 'Alertas para conferência (não são cálculo oficial de imposto)',
                    filtros: { 'Emissão': fmtDate(de) + ' a ' + fmtDate(ate), 'Gravidade': (v && v.gravidade && GRAV[v.gravidade] && GRAV[v.gravidade].t) || 'Todas', 'Fornecedor': (v && v.fornecedor) || 'Todos' },
                    colunas: [
                        { id: 'emissao', titulo: 'Emissão', tipo: 'data' }, { id: 'nf', titulo: 'NF', tipo: 'texto', total: 'contagem' },
                        { id: 'fornecedor', titulo: 'Fornecedor', tipo: 'texto' }, { id: 'gravidade', titulo: 'Gravidade', tipo: 'texto' },
                        { id: 'item', titulo: 'Item', tipo: 'texto' }, { id: 'alerta', titulo: 'Alerta', tipo: 'texto' },
                        { id: 'situacao', titulo: 'Situação', tipo: 'texto' }, { id: 'valor', titulo: 'Valor da nota', tipo: 'moeda' }
                    ],
                    linhas: linhas.sort((a, b) => b.emissao.localeCompare(a.emissao))
                };
            }
        });
        return true;
    }
    if (!registrarRelatorio()) { let n = 0; const t = setInterval(() => { if (registrarRelatorio() || ++n > 30) clearInterval(t); }, 1000); }

    AW.fiscalTelas = { abrir, conferirTodas, blocoAlertas, blocoImpostos, conferirENotificar, tela: T, regras: R };
})();
