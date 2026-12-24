// =========================================================================
// CONTROLADORIA AW — CADASTROS BASE (rodada 4)
//
// Unidades (filiais), centros de custo e locais de estoque, numa tela só
// (módulo "cadastros"), com três modos. Grava por AW.dados.salvar: com a
// migração 009, um registro por vez; sem ela, a lista como sempre.
// Carregar DEPOIS de erp-setores.js e services/aw-dados.js.
//
// Desenvolvido por Caio Victor Rodrigues.
// =========================================================================
(function () {
    'use strict';
    const AW = window.AW = window.AW || {};
    const S = AW.setores;
    if (!S || AW.cadastrosBase) return;
    const { $, esc, norm, toast, newId, all, get, modal, closeModal, val, fmtDT } = S;

    S.colecao('unidades', 'aw_unidades', 'unidadesData');
    S.colecao('centrosCusto', 'aw_centros_custo', 'centrosCustoData');
    S.colecao('estoqueLocais', 'aw_estoque_locais', 'estoqueLocaisData');
    S.registrarPermissoes('cadastros', 'Cadastros', ['ver', 'criar', 'editar', 'excluir']);

    const MODOS = {
        unidades: { t: 'Unidades', um: 'unidade', col: 'unidades', icon: 'fa-building' },
        centros: { t: 'Centros de custo', um: 'centro de custo', col: 'centrosCusto', icon: 'fa-sitemap' },
        locais: { t: 'Locais de estoque', um: 'local de estoque', col: 'estoqueLocais', icon: 'fa-warehouse' }
    };
    const podeEditar = () => S.pode('cadastros', 'editar', () => S.isGestor());
    const podeExcluir = () => S.pode('cadastros', 'excluir', () => S.isAdmin());
    const nomeUnidade = (id) => { const u = get('unidades', id); return u ? u.nome : ''; };

    async function gravar(colecao, reg) {
        if (S.bloqueioGravacao()) return false;
        try {
            if (AW.dados && typeof AW.dados.salvar === 'function') await AW.dados.salvar(colecao, reg);
            else if (!S.upsert(colecao, reg)) return false;
            return true;
        } catch (e) {
            toast((e && e.message) || 'Não foi possível salvar.', e && e.codigo === 'rede' ? 'danger' : 'warn');
            return false;
        }
    }
    async function apagar(colecao, id) {
        if (S.bloqueioGravacao()) return false;
        try {
            if (AW.dados && typeof AW.dados.excluir === 'function') await AW.dados.excluir(colecao, id);
            else S.remove(colecao, id);
            return true;
        } catch (e) {
            toast((e && e.message) || 'Não foi possível excluir.', 'warn');
            return false;
        }
    }

    function form(modo, r) {
        const m = MODOS[modo];
        const isNew = !r;
        const o = r ? JSON.parse(JSON.stringify(r)) : { id: '', codigo: '', nome: '', cnpj: '', unidadeId: '', ativo: true };
        const unidades = all('unidades').filter(u => u.ativo !== false || u.id === o.unidadeId);
        const ok = modal((isNew ? 'Novo ' : 'Editar ') + m.um,
            `<div class="sk-form">
                ${modo !== 'unidades' ? `<label class="sk-field"><span>Código</span><input id="cbCod" maxlength="30" value="${esc(o.codigo)}"></label>` : ''}
                <label class="sk-field${modo === 'unidades' ? ' sk-span2' : ''}"><span>Nome</span><input id="cbNome" maxlength="120" value="${esc(o.nome)}"></label>
                ${modo === 'unidades' ? `<label class="sk-field"><span>CNPJ</span><input id="cbCnpj" maxlength="20" value="${esc(o.cnpj)}"></label>` : ''}
                ${modo !== 'centros' ? `<label class="sk-field"><span>${modo === 'unidades' ? 'Situação' : 'Unidade'}</span>${modo === 'unidades'
                    ? `<select id="cbAtivo"><option value="1"${o.ativo !== false ? ' selected' : ''}>Ativa</option><option value="0"${o.ativo === false ? ' selected' : ''}>Inativa</option></select>`
                    : `<select id="cbUn"><option value="">---</option>${unidades.map(u => `<option value="${esc(u.id)}"${u.id === o.unidadeId ? ' selected' : ''}>${esc(u.nome)}</option>`).join('')}</select>`}</label>` : ''}
                ${modo !== 'unidades' ? `<label class="sk-field"><span>Situação</span><select id="cbAtivo"><option value="1"${o.ativo !== false ? ' selected' : ''}>Ativo</option><option value="0"${o.ativo === false ? ' selected' : ''}>Inativo</option></select></label>` : ''}
                ${!isNew && o.atualizadoEm ? `<div class="sk-span2 sk-note">Alterado em ${fmtDT(o.atualizadoEm)}</div>` : ''}
            </div>`,
            `${!isNew && podeExcluir() ? '<button class="sk-btn danger" id="cbDel"><i class="fas fa-trash"></i> Excluir</button>' : ''}<span style="flex:1"></span><button class="sk-btn" id="cbX">Fechar</button>${podeEditar() ? '<button class="sk-btn primary" id="cbOk"><i class="fas fa-floppy-disk"></i> Salvar</button>' : ''}`);
        if (!ok) return;
        $('cbX').onclick = closeModal;
        if ($('cbDel')) $('cbDel').onclick = async () => {
            if (!confirm('Excluir este cadastro? Prefira deixar inativo se já foi usado.')) return;
            if (await apagar(m.col, o.id)) { closeModal(); T.forcar(); toast('Cadastro excluído.', 'ok'); }
        };
        if ($('cbOk')) $('cbOk').onclick = async () => {
            const nome = val('cbNome').toUpperCase();
            if (!nome) return toast('Informe o nome.', 'warn');
            const codigo = $('cbCod') ? val('cbCod').toUpperCase() : '';
            if (modo === 'centros' && !codigo) return toast('Informe o código do centro de custo.', 'warn');
            const cnpj = $('cbCnpj') ? val('cbCnpj') : '';
            if (cnpj && S.valida && typeof S.valida.cnpj === 'function' && !S.valida.cnpj(cnpj)) return toast('CNPJ inválido.', 'warn');
            const repetido = all(m.col).some(x => x.id !== o.id && ((codigo && norm(x.codigo) === norm(codigo)) || (!codigo && norm(x.nome) === norm(nome))));
            if (repetido) return toast('Já existe um cadastro com esse ' + (codigo ? 'código.' : 'nome.'), 'warn');
            const reg = Object.assign({}, isNew ? {} : (get(m.col, o.id) || o), { nome, ativo: val('cbAtivo') !== '0' });
            if (!isNew) reg.id = o.id; else reg.id = newId(modo === 'unidades' ? 'UN' : modo === 'centros' ? 'CC' : 'LE');
            if ($('cbCod')) reg.codigo = codigo;
            if ($('cbCnpj')) reg.cnpj = cnpj;
            if ($('cbUn')) reg.unidadeId = val('cbUn') || null;
            if (isNew) { reg.criadoEm = S.nowBR(); reg.criadoPor = S.user(); }
            $('cbOk').disabled = true;
            const okG = await gravar(m.col, reg);
            if ($('cbOk')) $('cbOk').disabled = false;
            if (okG) { closeModal(); T.forcar(); toast('Cadastro salvo.', 'ok'); }
        };
    }

    const T = S.tela({
        id: 'cadastros-base', modulo: 'cadastros', title: 'Unidades, centros de custo e locais', menu: 'Unidades e centros de custo',
        group: 'Setores', icon: 'fa-building', desc: 'Filiais, centros de custo e locais de estoque', base: ['cadastros'],
        colecoes: ['unidades', 'centrosCusto', 'estoqueLocais'],
        modos: Object.keys(MODOS).map(k => ({ id: k, t: MODOS[k].t, icon: MODOS[k].icon })),
        padrao: { ativo: '1' },
        filtros() {
            return `<label>Situação</label><select class="sx-in" data-f="ativo"><option value="1">Ativos</option><option value="0">Inativos</option><option value="">Todos</option></select>
                <div class="mk-note">A unidade escolhida aqui aparece nos locais de estoque. Requisições e compras usam o centro de custo pelo código.</div>`;
        },
        linhas(modo, f) {
            const m = MODOS[modo] || MODOS.unidades;
            return all(m.col).filter(x => !f.ativo || (f.ativo === '1' ? x.ativo !== false : x.ativo === false))
                .sort((a, b) => String(a.codigo || a.nome || '').localeCompare(String(b.codigo || b.nome || ''), 'pt-BR', { numeric: true }));
        },
        colunas(modo) {
            const sit = { h: 'Situação', v: r => (r.ativo === false ? '<span class="sx-st muted">Inativo</span>' : '<span class="sx-st ok">Ativo</span>'), csv: r => (r.ativo === false ? 'Inativo' : 'Ativo') };
            if (modo === 'centros') return [
                { h: 'Código', w: '120px', v: r => `<b>${esc(r.codigo || '')}</b>`, csv: r => r.codigo },
                { h: 'Nome', cls: 'mk-clip', v: r => esc(r.nome), csv: r => r.nome }, sit];
            if (modo === 'locais') return [
                { h: 'Código', w: '120px', v: r => `<b>${esc(r.codigo || '---')}</b>`, csv: r => r.codigo },
                { h: 'Nome', cls: 'mk-clip', v: r => esc(r.nome), csv: r => r.nome },
                { h: 'Unidade', v: r => esc(nomeUnidade(r.unidadeId) || '---'), csv: r => nomeUnidade(r.unidadeId) }, sit];
            return [
                { h: 'Nome', cls: 'mk-clip', v: r => `<b>${esc(r.nome)}</b>`, csv: r => r.nome },
                { h: 'CNPJ', v: r => esc(r.cnpj || '---'), csv: r => r.cnpj },
                { h: 'Locais de estoque', num: true, v: r => all('estoqueLocais').filter(l => l.unidadeId === r.id).length, csv: r => all('estoqueLocais').filter(l => l.unidadeId === r.id).length }, sit];
        },
        acoes(modo) {
            return [
                { id: 'novo', icon: 'fa-plus', t: 'Novo cadastro', cls: 'green', so: podeEditar, fn: () => form(modo, null) },
                { id: 'abrir', txt: 'Abrir', sel: true, fn: (r) => form(modo, get(MODOS[modo].col, r.id)) }
            ];
        },
        abrir: (r, modo) => form(modo, get(MODOS[modo].col, r.id)),
        rodape(rows, modo) {
            const fonte = AW.dados && AW.dados.modo === 'espelho' ? 'gravação por registro (servidor atualizado)' : 'gravação da lista';
            return `${esc((MODOS[modo] || MODOS.unidades).t)}: <b>${rows.length}</b> &nbsp; <span class="mk-sub">${fonte}</span>`;
        }
    });

    AW.cadastrosBase = { tela: T, form };
})();
