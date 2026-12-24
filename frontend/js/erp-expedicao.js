// =========================================================================
// CONTROLADORIA AW — EXPEDIÇÃO: CONFERÊNCIA CEGA NA SAÍDA E ROMANEIO (v1.0)
//
//   Ordem de expedição por pedido de venda/nota: itens e quantidades.
//   Separação: o separador informa quanto separou.
//   Conferência cega: o conferente conta o que está subindo no caminhão SEM
//   ver as quantidades; o sistema compara separado x carregado, aponta as
//   diferenças e pede recontagem (ou ajuste do gestor, registrado).
//   Romaneio impresso com lacre, placa, motorista e assinaturas, ligado ao
//   registro da tela Carregamento (motorista, cavalo, pesos).
//
// Coleção: aw_expedicao. Módulo do plano: 'expedicao'.
// Precisa de erp-setores.js antes.
//
// Desenvolvido por Caio Victor Rodrigues.
// =========================================================================
(function () {
    'use strict';
    const AW = window.AW = window.AW || {};
    const S = AW.setores;
    if (!S || AW.expedicao) return;
    const { $, esc, nowBR, today, fmtDate, fmtDT, norm, addDays, user, toast, newId, all, get, upsert, remove, modal, closeModal, opts, val, chip, datalist, arr, num, fmtN, valida } = S;

    S.colecao('expedicao', 'aw_expedicao', 'expedicaoData');

    const ST = {
        ABERTA: { t: 'Aguardando separação', cls: 'muted' }, SEPARADA: { t: 'Separada · conferir', cls: 'warn' }, DIVERGENTE: { t: 'Divergente · recontar', cls: 'danger' },
        CONFERIDA: { t: 'Conferida', cls: 'info' }, EXPEDIDA: { t: 'Expedida', cls: 'ok' }, CANCELADA: { t: 'Cancelada', cls: 'muted' }
    };
    const FECH = (s) => s === 'EXPEDIDA' || s === 'CANCELADA';
    const UNS = ['CX', 'UN', 'FD', 'PCT', 'KG', 'PLT', 'SC', 'L'];

    S.registrarPermissoes('expedicao', 'Expedição', ['ver', 'criar', 'separar', 'conferir', 'ajustar', 'expedir', 'excluir']);
    const podeCriar = () => S.pode('expedicao', 'criar', () => true);
    const podeAjustar = () => S.pode('expedicao', 'ajustar', () => S.isGestor());
    const podeExcluir = () => S.pode('expedicao', 'excluir', () => S.isAdmin());
    const carregamentos = () => arr('carregamentoData').filter(c => String(c.date || c.checkin || '').slice(0, 10) >= addDays(today(), -3)).sort((a, b) => String(b.checkin || b.date).localeCompare(String(a.checkin || a.date)));
    const carreg = (id) => arr('carregamentoData').find(c => c.id === id) || null;
    const carregTxt = (c) => (c ? [c.cavalo, c.motorista, c.status].filter(Boolean).join(' · ') : '');

    // ---------- ordem ----------
    function ordemForm(o) {
        const isNew = !o;
        o = o ? JSON.parse(JSON.stringify(o)) : { id: '', cliente: '', destino: '', pedidoVenda: '', notaFiscal: '', transportadora: '', placa: '', motorista: '', carregamentoId: '', previsao: today(), itens: [{ produto: '', un: 'CX', qtdPedido: '' }], obs: '', status: 'ABERTA', historico: [] };
        const itens = (o.itens || []).map(i => Object.assign({}, i));
        const editItens = isNew || o.status === 'ABERTA';
        const cs = carregamentos();
        const ok = modal(isNew ? 'Nova ordem de expedição' : `Expedição nº ${o.numero}`, `
            <div class="sk-form">
                <label class="sk-field sk-span2"><span>Cliente</span><input id="exCli" value="${esc(o.cliente)}"></label>
                <label class="sk-field"><span>Destino (cidade/UF)</span><input id="exDest" value="${esc(o.destino)}"></label>
                <label class="sk-field"><span>Previsão de saída</span><input type="date" id="exPrev" value="${esc(o.previsao)}"></label>
                <label class="sk-field"><span>Pedido de venda</span><input id="exPed" value="${esc(o.pedidoVenda)}"></label>
                <label class="sk-field"><span>Nota fiscal</span><input id="exNf" value="${esc(o.notaFiscal)}"></label>
                <label class="sk-field sk-span2"><span>Carregamento (tela Carregamento)</span><select id="exCar"><option value="">--- ainda não chegou ---</option>${cs.map(c => `<option value="${esc(c.id)}"${c.id === o.carregamentoId ? ' selected' : ''}>${esc(carregTxt(c) + ' · ' + String(c.checkin || c.date || '').slice(0, 16).replace('T', ' '))}</option>`).join('')}</select></label>
                <label class="sk-field"><span>Transportadora</span><input id="exTransp" list="exTList" value="${esc(o.transportadora)}">${datalist('exTList', arr('carriersData').map(c => c.nome))}</label>
                <label class="sk-field"><span>Placa</span><input id="exPlaca" maxlength="8" value="${esc(o.placa)}"></label>
                <label class="sk-field"><span>Motorista</span><input id="exMot" list="exMList" value="${esc(o.motorista)}">${datalist('exMList', arr('driversData').map(d => d.nome))}</label>
                <div class="sk-span2"><b class="st-sub">Itens do pedido</b>${editItens ? `<div class="st-itemswrap"><table class="st-items" id="exItens"></table></div><button type="button" class="sk-btn sm st-addrow" id="exAdd"><i class="fas fa-plus"></i> Item</button>${datalist('exProd', S.produtos())}` : `<table class="st-items">${tabelaItens(o, true)}</table>`}</div>
                <label class="sk-field sk-span2"><span>Observação</span><input id="exObs" value="${esc(o.obs)}"></label>
                ${!isNew ? `<div class="sk-span2"><b class="st-sub">Histórico</b>${S.histHtml(o)}</div>` : ''}
            </div>`,
            `${!isNew && podeExcluir() ? '<button class="sk-btn danger" id="exDel"><i class="fas fa-trash"></i> Excluir</button>' : ''}${!isNew && !FECH(o.status) ? '<button class="sk-btn" id="exCanc"><i class="fas fa-ban"></i> Cancelar ordem</button>' : ''}${!isNew ? '<button class="sk-btn" id="exRom"><i class="fas fa-print"></i> Romaneio</button>' : ''}<span style="flex:1"></span><button class="sk-btn" id="exX">Fechar</button><button class="sk-btn primary" id="exOk"><i class="fas fa-floppy-disk"></i> Salvar</button>`, true);
        if (!ok) return;
        if (editItens) {
            const paint = () => { $('exItens').innerHTML = '<tr><th>Produto</th><th style="width:90px">Un.</th><th class="num" style="width:110px">Qtd. pedida</th><th></th></tr>' + itens.map((i, k) => `<tr><td><input data-ei="produto" data-i="${k}" list="exProd" value="${esc(i.produto)}"></td><td><select data-ei="un" data-i="${k}">${UNS.map(u => `<option${u === i.un ? ' selected' : ''}>${u}</option>`).join('')}</select></td><td><input data-ei="qtdPedido" data-i="${k}" inputmode="decimal" value="${esc(i.qtdPedido)}"></td><td><button type="button" class="sk-icon" data-rmei="${k}" title="Remover"><i class="fas fa-xmark"></i></button></td></tr>`).join(''); };
            paint();
            $('exItens').addEventListener('change', (e) => { const el = e.target.closest('[data-ei]'); if (el) itens[Number(el.dataset.i)][el.dataset.ei] = el.value; });
            $('exItens').addEventListener('click', (e) => { const b = e.target.closest('[data-rmei]'); if (b) { itens.splice(Number(b.dataset.rmei), 1); paint(); } });
            $('exAdd').onclick = () => { itens.push({ produto: '', un: 'CX', qtdPedido: '' }); paint(); };
        }
        $('exCar').onchange = () => { const c = carreg(val('exCar')); if (!c) return; if (c.cavalo) $('exPlaca').value = c.cavalo; if (c.motorista) $('exMot').value = c.motorista; };
        $('exX').onclick = closeModal;
        if ($('exRom')) $('exRom').onclick = () => romaneio(get('expedicao', o.id) || o);
        if ($('exDel')) $('exDel').onclick = () => { if (confirm('Excluir esta ordem de expedição?')) { remove('expedicao', o.id); closeModal(); T.forcar(); } };
        if ($('exCanc')) $('exCanc').onclick = () => { const m = prompt('Motivo do cancelamento:'); if (!m) return; const a = Object.assign({}, get('expedicao', o.id), { status: 'CANCELADA' }); S.historico(a, 'Cancelada: ' + m); if (upsert('expedicao', a)) { closeModal(); T.forcar(); } };
        $('exOk').onclick = async () => {
            const cli = val('exCli').toUpperCase();
            if (!cli) return toast('Informe o cliente.', 'warn');
            if ($('exOk').disabled) return;
            const placa = val('exPlaca').toUpperCase().replace(/[^A-Z0-9]/g, '');
            if (placa && !valida.placa(placa)) return toast('Placa inválida (ABC1234 ou ABC1D23).', 'warn');
            const its = editItens ? itens.filter(i => String(i.produto || '').trim()).map(i => ({ produto: String(i.produto).trim().toUpperCase(), un: i.un, qtdPedido: num(i.qtdPedido) })) : o.itens;
            if (!its.length) return toast('Inclua os itens.', 'warn');
            if (its.some(i => !(num(i.qtdPedido) > 0))) return toast('Informe a quantidade pedida de cada item.', 'warn');
            const a = isNew ? o : Object.assign({}, get('expedicao', o.id) || o);
            Object.assign(a, { cliente: cli, destino: val('exDest').toUpperCase(), previsao: val('exPrev'), pedidoVenda: val('exPed'), notaFiscal: val('exNf'), carregamentoId: val('exCar'), transportadora: val('exTransp').toUpperCase(), placa: placa ? valida.fmtPlaca(placa) : '', motorista: val('exMot').toUpperCase(), itens: its, obs: val('exObs') });
            if (isNew) {
                $('exOk').disabled = true;
                let n = null;
                try { n = await S.numero('expedicao'); } finally { if ($('exOk')) $('exOk').disabled = false; }
                Object.assign(a, { id: newId('EX'), numero: n || S.proximoNumero('expedicao'), data: nowBR(), criadoPor: user(), status: 'ABERTA', tentativas: 0 }); S.historico(a, 'Ordem criada');
            }
            if (upsert('expedicao', a)) { closeModal(); T.forcar(); toast(isNew ? `Expedição nº ${a.numero} criada.` : 'Ordem salva.', 'ok'); }
        };
    }
    function tabelaItens(o, mostrarTudo) {
        return '<tr><th>Produto</th><th>Un.</th><th class="num">Pedido</th>' + (mostrarTudo ? '<th class="num">Separado</th><th class="num">Carregado</th>' : '') + '</tr>'
            + (o.itens || []).map(i => { const dif = i.carregado != null && i.separado != null && num(i.carregado) !== num(i.separado); return `<tr class="${dif ? 'bad' : ''}"><td>${esc(i.produto)}</td><td>${esc(i.un)}</td><td class="num">${esc(fmtN(i.qtdPedido))}</td>${mostrarTudo ? `<td class="num">${i.separado != null ? esc(fmtN(i.separado)) : '---'}</td><td class="num">${i.carregado != null ? esc(fmtN(i.carregado)) : '---'}</td>` : ''}</tr>`; }).join('');
    }

    // ---------- separação ----------
    function separar(o) {
        if (!o) return;
        const itens = (o.itens || []).map(i => Object.assign({}, i, { separado: i.separado != null ? i.separado : i.qtdPedido }));
        const ok = modal(`Separação · expedição nº ${o.numero}`, `<div class="sk-form one">
            <div class="sk-note">${esc(o.cliente)} · ${esc(o.destino || '')}. Informe quanto foi separado de cada item.</div>
            <table class="st-items" id="spIt"><tr><th>Produto</th><th>Un.</th><th class="num">Pedido</th><th class="num" style="width:130px">Separado</th></tr>
            ${itens.map((i, k) => `<tr><td>${esc(i.produto)}</td><td>${esc(i.un)}</td><td class="num">${esc(fmtN(i.qtdPedido))}</td><td><input data-sp="${k}" inputmode="decimal" value="${esc(i.separado)}"></td></tr>`).join('')}</table>
            <label class="sk-field"><span>Separador</span><input id="spPor" value="${esc(String(user()).toUpperCase())}"></label></div>`,
            '<span style="flex:1"></span><button class="sk-btn" id="spX">Cancelar</button><button class="sk-btn primary" id="spOk"><i class="fas fa-check"></i> Separação concluída</button>', true);
        if (!ok) return;
        $('spX').onclick = closeModal;
        $('spIt').addEventListener('change', (e) => { const el = e.target.closest('[data-sp]'); if (el) itens[Number(el.dataset.sp)].separado = num(el.value); });
        $('spOk').onclick = () => {
            if (itens.some(i => num(i.separado) < 0)) return toast('Confira as quantidades.', 'warn');
            const falta = itens.filter(i => num(i.separado) < num(i.qtdPedido));
            if (falta.length && !confirm(`${falta.length} item(ns) separado(s) com menos que o pedido. Continuar mesmo assim?`)) return;
            const a = Object.assign({}, get('expedicao', o.id) || o, { itens: itens.map(i => Object.assign({}, i, { separado: num(i.separado), carregado: null })), status: 'SEPARADA', separadoPor: val('spPor').toUpperCase(), separadoEm: nowBR() });
            S.historico(a, 'Separação concluída por ' + a.separadoPor + (falta.length ? ` (${falta.length} item(ns) com corte)` : ''));
            if (upsert('expedicao', a)) { closeModal(); T.forcar(); toast('Separação registrada. Pronto para a conferência cega.', 'ok'); }
        };
    }

    // ---------- conferência cega ----------
    function conferir(o) {
        if (!o) return;
        if (!['SEPARADA', 'DIVERGENTE'].includes(o.status)) return toast('Conclua a separação antes de conferir.', 'warn');
        const cont = (o.itens || []).map(() => '');
        const ok = modal(`Conferência cega · expedição nº ${o.numero}`, `<div class="st-cega">
            <div class="st-alert">Conte o que está sendo carregado no veículo ${esc(o.placa || '')}. As quantidades separadas não aparecem aqui de propósito.${o.tentativas ? ` <b>Recontagem nº ${o.tentativas + 1}.</b>` : ''}</div>
            <table class="st-items" id="cgIt"><tr><th>Produto</th><th>Un.</th><th class="num" style="width:150px">Contado</th></tr>
            ${(o.itens || []).map((i, k) => `<tr><td><b>${esc(i.produto)}</b></td><td>${esc(i.un)}</td><td><input class="qtd" data-cg="${k}" inputmode="decimal" autocomplete="off"></td></tr>`).join('')}</table>
            <label class="sk-field"><span>Conferente</span><input id="cgPor" value="${esc(String(user()).toUpperCase())}"></label></div>`,
            '<span style="flex:1"></span><button class="sk-btn" id="cgX">Cancelar</button><button class="sk-btn primary" id="cgOk"><i class="fas fa-clipboard-check"></i> Finalizar contagem</button>', true);
        if (!ok) return;
        const ins = [...$('cgIt').querySelectorAll('[data-cg]')];
        if (ins[0]) setTimeout(() => ins[0].focus(), 60);
        $('cgIt').addEventListener('input', (e) => { const el = e.target.closest('[data-cg]'); if (el) cont[Number(el.dataset.cg)] = el.value; });
        $('cgIt').addEventListener('keydown', (e) => { const el = e.target.closest('[data-cg]'); if (el && e.key === 'Enter') { e.preventDefault(); const n = ins[Number(el.dataset.cg) + 1]; if (n) n.focus(); else $('cgOk').focus(); } });
        $('cgX').onclick = closeModal;
        $('cgOk').onclick = () => {
            if (cont.some(c => String(c).trim() === '')) return toast('Conte todos os itens (use 0 se não subiu).', 'warn');
            const a = JSON.parse(JSON.stringify(get('expedicao', o.id) || o));
            a.itens.forEach((i, k) => { i.carregado = num(cont[k]); });
            const difs = a.itens.filter(i => num(i.carregado) !== num(i.separado));
            a.tentativas = (a.tentativas || 0) + 1;
            a.conferente = val('cgPor').toUpperCase(); a.conferidoEm = nowBR();
            a.status = difs.length ? 'DIVERGENTE' : 'CONFERIDA';
            a.divergencias = difs.map(i => ({ produto: i.produto, separado: i.separado, carregado: i.carregado, dif: num(i.carregado) - num(i.separado) }));
            S.historico(a, `Conferência cega nº ${a.tentativas} por ${a.conferente}: ` + (difs.length ? difs.length + ' item(ns) divergente(s)' : 'tudo confere'));
            if (!upsert('expedicao', a)) return;
            closeModal(); T.forcar();
            if (!difs.length) toast('Conferência OK: separado e carregado batem.', 'ok');
            else setTimeout(() => resultado(a), 60);
        };
    }
    function resultado(o) {
        const ok = modal(`Divergência · expedição nº ${o.numero}`, `<div class="sk-form one">
            <div class="st-alert danger"><b>${(o.divergencias || []).length} item(ns) com diferença entre o separado e o contado.</b> Recontar é o normal. O ajuste pelo gestor fica registrado no histórico.</div>
            <table class="st-items"><tr><th>Produto</th><th class="num">Separado</th><th class="num">Contado</th><th class="num">Diferença</th></tr>${(o.divergencias || []).map(d => `<tr class="bad"><td>${esc(d.produto)}</td><td class="num">${esc(fmtN(d.separado))}</td><td class="num">${esc(fmtN(d.carregado))}</td><td class="num"><b>${d.dif > 0 ? '+' : ''}${esc(fmtN(d.dif))}</b></td></tr>`).join('')}</table>
            ${podeAjustar() ? '<label class="sk-field"><span>Justificativa do ajuste (gestor)</span><input id="rsJust" maxlength="300"></label>' : ''}</div>`,
            `${podeAjustar() ? '<button class="sk-btn" id="rsAj"><i class="fas fa-pen"></i> Aceitar o contado</button>' : ''}<span style="flex:1"></span><button class="sk-btn" id="rsX">Fechar</button><button class="sk-btn primary" id="rsRec"><i class="fas fa-rotate"></i> Recontar agora</button>`, true);
        if (!ok) return;
        $('rsX').onclick = closeModal;
        $('rsRec').onclick = () => { closeModal(); setTimeout(() => conferir(get('expedicao', o.id)), 60); };
        if ($('rsAj')) $('rsAj').onclick = () => {
            const j = val('rsJust'); if (!j) return toast('Escreva a justificativa do ajuste.', 'warn');
            const a = JSON.parse(JSON.stringify(get('expedicao', o.id)));
            a.itens.forEach(i => { i.separadoOriginal = i.separado; i.separado = i.carregado; });
            a.status = 'CONFERIDA'; a.ajustadoPor = String(user()).toUpperCase(); a.ajuste = j;
            S.historico(a, 'Ajuste aceito pelo gestor: ' + j);
            if (upsert('expedicao', a)) { closeModal(); T.forcar(); toast('Ajuste registrado. Ordem conferida.', 'ok'); }
        };
    }

    // ---------- expedir e romaneio ----------
    function expedir(o) {
        if (!o) return;
        if (o.status !== 'CONFERIDA') return toast('Só sai depois da conferência cega sem divergência.', 'warn');
        const cs = carregamentos();
        const ok = modal(`Expedir nº ${o.numero}`, `<div class="sk-form">
            <label class="sk-field"><span>Placa</span><input id="eqPlaca" maxlength="8" value="${esc(o.placa)}"></label>
            <label class="sk-field"><span>Motorista</span><input id="eqMot" value="${esc(o.motorista)}"></label>
            <label class="sk-field"><span>Lacre(s)</span><input id="eqLacre" value="${esc(o.lacre || '')}" placeholder="Ex.: 123456, 123457"></label>
            <label class="sk-field"><span>Volumes / paletes</span><input id="eqVol" value="${esc(o.volumes || '')}"></label>
            <label class="sk-field sk-span2"><span>Carregamento</span><select id="eqCar"><option value="">---</option>${cs.map(c => `<option value="${esc(c.id)}"${c.id === o.carregamentoId ? ' selected' : ''}>${esc(carregTxt(c))}</option>`).join('')}</select></label>
            <label class="sk-check st-check sk-span2"><input type="checkbox" id="eqPrint" checked> Imprimir o romaneio</label></div>`,
            '<span style="flex:1"></span><button class="sk-btn" id="eqX">Cancelar</button><button class="sk-btn primary" id="eqOk"><i class="fas fa-truck-fast"></i> Confirmar saída</button>');
        if (!ok) return;
        $('eqX').onclick = closeModal;
        $('eqOk').onclick = () => {
            const placa = val('eqPlaca').toUpperCase().replace(/[^A-Z0-9]/g, '');
            if (!valida.placa(placa)) return toast('Informe a placa (ABC1234 ou ABC1D23).', 'warn');
            if (!val('eqLacre')) return toast('Informe o lacre.', 'warn');
            const a = Object.assign({}, get('expedicao', o.id), { placa: valida.fmtPlaca(placa), motorista: val('eqMot').toUpperCase(), lacre: val('eqLacre'), volumes: val('eqVol'), carregamentoId: val('eqCar'), status: 'EXPEDIDA', expedidoEm: nowBR(), expedidoPor: String(user()).toUpperCase() });
            S.historico(a, 'Expedida · lacre ' + a.lacre);
            if (!upsert('expedicao', a)) return;
            const pr = $('eqPrint').checked;
            closeModal(); T.forcar(); toast('Saída registrada.', 'ok');
            if (pr) romaneio(a);
        };
    }
    function romaneio(o) {
        const c = carreg(o.carregamentoId);
        S.imprimir(`Romaneio de carga nº ${o.numero}`, S.tpl(`
            <div class="kv"><div><b>Cliente</b>{{cliente}}</div><div><b>Destino</b>{{destino}}</div><div><b>Pedido de venda</b>{{ped}}</div><div><b>Nota fiscal</b>{{nf}}</div>
            <div><b>Transportadora</b>{{transp}}</div><div><b>Placa</b>{{placa}}</div><div><b>Motorista</b>{{mot}}</div><div><b>Lacre</b>{{lacre}}</div>
            <div><b>Volumes / paletes</b>{{vol}}</div><div><b>Saída</b>{{saida}}</div>{{#if peso}}<div><b>Peso líquido (balança)</b>{{peso}} kg</div>{{/if}}<div><b>Conferência</b>{{conf}}</div></div>
            <h2>Itens carregados</h2><table><tr><th>Produto</th><th>Un.</th><th class="num">Pedido</th><th class="num">Carregado</th></tr>{{#each itens}}<tr><td>{{produto}}</td><td>{{un}}</td><td class="num">{{ped}}</td><td class="num"><b>{{car}}</b></td></tr>{{/each}}</table>
            {{#if ajuste}}<div class="box">Ajuste na conferência: {{ajuste}}</div>{{/if}}
            <div class="sign"><div>Conferente</div><div>Motorista</div><div>Expedição</div></div>`, {
            cliente: o.cliente, destino: o.destino || '---', ped: o.pedidoVenda || '---', nf: o.notaFiscal || '---', transp: o.transportadora || '---', placa: o.placa || '---', mot: o.motorista || '---',
            lacre: o.lacre || '---', vol: o.volumes || '---', saida: o.expedidoEm ? String(o.expedidoEm).slice(0, 16).replace('T', ' ') : '---', peso: c && c.liq ? fmtN(c.liq) : '',
            conf: o.conferente ? `${o.conferente} (${o.tentativas || 1}a contagem)` : '---', ajuste: o.ajuste ? o.ajuste + ' (' + (o.ajustadoPor || '') + ')' : '',
            itens: (o.itens || []).map(i => ({ produto: i.produto, un: i.un, ped: fmtN(i.qtdPedido), car: i.carregado != null ? fmtN(i.carregado) : '---' }))
        }));
    }

    // ---------- tela ----------
    const proxAcao = (o) => (o.status === 'ABERTA' ? 'sep' : ['SEPARADA', 'DIVERGENTE'].includes(o.status) ? 'conf' : o.status === 'CONFERIDA' ? 'exp' : '');
    const T = S.tela({
        id: 'expedicao', modulo: 'expedicao', title: 'Expedição', menu: 'Expedição (conferência cega)', group: 'Setores', icon: 'fa-truck-ramp-box',
        desc: 'Separação, conferência cega na saída e romaneio', base: ['carregamento'], after: 'menuCarregamento',
        colecoes: ['expedicao'],
        padrao: { st: 'ABERTAS', de: '', ate: '', cli: '' },
        filtros() {
            return `<label>Situação</label><select class="sx-in" data-f="st"><option value="ABERTAS">Em andamento</option>${opts(ST, '')}<option value="">Todas</option></select>
                <label>Previsão entre</label><div class="sx-range"><input type="date" class="sx-in" data-f="de"><span>a</span><input type="date" class="sx-in" data-f="ate"></div>
                <label>Cliente</label><input class="sx-in" data-f="cli">
                <div class="mk-note">Fluxo: criar a ordem, separar, conferência cega (o conferente não vê o separado), expedir com lacre e imprimir o romaneio.</div>`;
        },
        linhas(modo, f) {
            const q = norm(f.cli);
            return all('expedicao').filter(o => (f.st === 'ABERTAS' ? !FECH(o.status) : !f.st || o.status === f.st) && (!f.de || String(o.previsao || '') >= f.de) && (!f.ate || String(o.previsao || '') <= f.ate) && (!q || norm(o.cliente).includes(q)))
                .sort((a, b) => String(a.previsao || '').localeCompare(String(b.previsao || '')) || (a.numero - b.numero));
        },
        colunas() {
            return [
                { h: 'Nº', num: true, w: '56px', v: o => `<b>${esc(o.numero)}</b>`, csv: o => Number(o.numero) },
                { h: 'Previsão', v: o => (o.previsao && o.previsao < today() && !FECH(o.status) ? `<span class="sx-st danger">${fmtDate(o.previsao)}</span>` : fmtDate(o.previsao)), csv: o => o.previsao },
                { h: 'Cliente', cls: 'mk-clip', v: o => `<b>${esc(o.cliente)}</b>`, csv: o => o.cliente },
                { h: 'Destino', v: o => esc(o.destino || '---'), csv: o => o.destino },
                { h: 'Pedido / NF', v: o => esc([o.pedidoVenda, o.notaFiscal].filter(Boolean).join(' / ') || '---'), csv: o => [o.pedidoVenda, o.notaFiscal].filter(Boolean).join(' / ') },
                { h: 'Itens', num: true, v: o => (o.itens || []).length, csv: o => (o.itens || []).length },
                { h: 'Placa', v: o => esc(o.placa || '---'), csv: o => o.placa },
                { h: 'Carregamento', cls: 'mk-clip', v: o => { const c = carreg(o.carregamentoId); return c ? esc(carregTxt(c)) : '<span class="mk-sub">---</span>'; }, csv: o => carregTxt(carreg(o.carregamentoId)) },
                { h: 'Conferência', v: o => (o.tentativas ? `${o.tentativas}x${o.ajuste ? ' <span class="sx-st warn">ajuste</span>' : ''}` : '---'), csv: o => o.tentativas || '' },
                { h: 'Situação', v: o => chip(o.status, ST), csv: o => (ST[o.status] || {}).t }
            ];
        },
        rowCls: (o) => (o.status === 'DIVERGENTE' ? 'st-row-late' : o.status === 'CONFERIDA' ? 'st-row-ok' : ''),
        acoes() {
            return [
                { id: 'novo', icon: 'fa-plus', t: 'Nova ordem de expedição', cls: 'green', so: podeCriar, fn: () => ordemForm(null) },
                { id: 'abrir', txt: 'Abrir', sel: true, fn: (r) => ordemForm(get('expedicao', r.id)) },
                { id: 'sep', txt: 'Separar', icon: 'fa-boxes-stacked', sel: true, so: () => S.pode('expedicao', 'separar', () => true), ativo: (r) => r && ['ABERTA', 'SEPARADA', 'DIVERGENTE'].includes(r.status), fn: (r) => separar(get('expedicao', r.id)) },
                { id: 'conf', txt: 'Conferência cega', icon: 'fa-clipboard-check', sel: true, so: () => S.pode('expedicao', 'conferir', () => true), ativo: (r) => r && ['SEPARADA', 'DIVERGENTE'].includes(r.status), fn: (r) => conferir(get('expedicao', r.id)) },
                { id: 'exp', txt: 'Expedir', icon: 'fa-truck-fast', sel: true, so: () => S.pode('expedicao', 'expedir', () => true), ativo: (r) => r && r.status === 'CONFERIDA', fn: (r) => expedir(get('expedicao', r.id)) },
                { id: 'rom', icon: 'fa-print', t: 'Imprimir romaneio', sel: true, fn: (r) => romaneio(get('expedicao', r.id)) }
            ];
        },
        abrir: (r) => { const o = get('expedicao', r.id); const p = proxAcao(o); if (p === 'sep') separar(o); else if (p === 'conf') conferir(o); else if (p === 'exp') expedir(o); else ordemForm(o); },
        topo() {
            const l = all('expedicao'); const hoje = today();
            const k = (cls, ic, lb, v, s) => `<div class="awx-kpi ${cls}"><i class="fas ${ic}"></i><div><span>${lb}</span><b>${v}</b>${s ? `<small>${s}</small>` : ''}</div></div>`;
            const saiu = l.filter(o => o.status === 'EXPEDIDA' && String(o.expedidoEm || '').slice(0, 10) === hoje);
            const mes = l.filter(o => o.status === 'EXPEDIDA' && String(o.expedidoEm || '').slice(0, 7) === hoje.slice(0, 7));
            const prim = mes.filter(o => (o.tentativas || 1) === 1 && !o.ajuste).length;
            return `<div class="awx-kpis st-kpis">${k('', 'fa-boxes-stacked', 'Aguardando separação', l.filter(o => o.status === 'ABERTA').length)}${k('warn', 'fa-clipboard-check', 'Para conferir', l.filter(o => o.status === 'SEPARADA').length)}${k(l.some(o => o.status === 'DIVERGENTE') ? 'danger' : '', 'fa-triangle-exclamation', 'Divergentes', l.filter(o => o.status === 'DIVERGENTE').length)}${k('', 'fa-truck-fast', 'Expedidas hoje', saiu.length, mes.length ? `acerto na 1a contagem no mês: ${Math.round(prim / mes.length * 100)}%` : '')}</div>`;
        },
        vazio: () => 'Nenhuma ordem de expedição. Use + para criar.'
    });

    // ---------- demonstração ----------
    function demo() {
        if (!S.isDemo() || all('expedicao').length || localStorage.getItem('aw_setores_demo_ex')) return;
        localStorage.setItem('aw_setores_demo_ex', '1');
        const cs = carregamentos();
        const it = (a) => a.map(x => ({ produto: x[0], un: 'CX', qtdPedido: x[1], separado: x[2], carregado: x[3] }));
        const L = [
            ['SUPERMERCADOS BOM PREÇO LTDA', 'VITÓRIA/ES', 'ABERTA', it([['KETCHUP 400G CX 12', 120, null, null], ['MOSTARDA 200G CX 24', 60, null, null]]), 0],
            ['ATACADO CAPIXABA S.A.', 'SERRA/ES', 'SEPARADA', it([['MAIONESE 500G CX 12', 200, 200, null], ['KETCHUP 400G CX 12', 80, 80, null]]), 0],
            ['REDE MAIS VAREJO', 'CARIACICA/ES', 'DIVERGENTE', it([['KETCHUP 400G CX 12', 150, 150, 148], ['VINAGRE 750ML CX 12', 40, 40, 40]]), 1],
            ['DISTRIBUIDORA NORTE LTDA', 'LINHARES/ES', 'EXPEDIDA', it([['MOSTARDA 200G CX 24', 90, 90, 90]]), 1]
        ];
        L.forEach((x, i) => {
            const o = { id: 'DEMO_EX' + (i + 1), numero: i + 1, data: nowBR(), previsao: today(), cliente: x[0], destino: x[1], pedidoVenda: 'PV' + (8100 + i), notaFiscal: x[2] === 'EXPEDIDA' ? String(9100 + i) : '', transportadora: '', placa: '', motorista: '', carregamentoId: cs[i] ? cs[i].id : '', itens: x[3], status: x[2], tentativas: x[4], historico: [], criadoPor: 'DEMO' };
            const c = cs[i]; if (c) { o.placa = c.cavalo || ''; o.motorista = c.motorista || ''; }
            if (x[2] === 'DIVERGENTE') o.divergencias = [{ produto: 'KETCHUP 400G CX 12', separado: 150, carregado: 148, dif: -2 }];
            if (x[2] === 'EXPEDIDA') { o.lacre = '778812'; o.expedidoEm = nowBR(); o.conferente = 'CONFERENTE DEMO 2'; }
            upsert('expedicao', o);
        });
    }

    AW.expedicao = { ordemForm, separar, conferir, expedir, romaneio };

    function init() {
        let tries = 0;
        const t = setInterval(() => { tries++; if (window.isDataLoadedFromServer || tries > 20) { clearInterval(t); try { demo(); } catch (e) { console.warn('[Expedição] demo', e); } } }, 1000);
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
