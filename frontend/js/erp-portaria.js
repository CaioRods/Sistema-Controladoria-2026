// =========================================================================
// CONTROLADORIA AW — PORTARIA DE PESSOAS (v1.0)
//
//   Visitantes, prestadores, motoristas e entregadores: documento, empresa,
//   quem autorizou, entrada e saída, crachá/etiqueta para imprimir.
//   Checagem de documentos de SST (ASO, integração, NR-10, NR-12, NR-33,
//   NR-35) com validade: vencido ou faltando BLOQUEIA a entrada conforme a
//   atividade (só o administrador libera, com justificativa registrada).
//   QR do motorista: link público só de leitura com a posição do caminhão na
//   fila (pages/fila.html), sem nenhum dado sensível.
//
// Coleções: aw_pessoas, aw_visitas, aw_fila_tokens (+ aw_setores_cfg.portaria).
// Módulo do plano: 'portaria'. Precisa de erp-setores.js antes.
//
// Desenvolvido por Caio Victor Rodrigues.
// =========================================================================
(function () {
    'use strict';
    const AW = window.AW = window.AW || {};
    const S = AW.setores;
    if (!S || AW.portaria) return;
    const { $, esc, nowBR, today, fmtDate, fmtDT, mins, fmtMin, norm, addDays, user, toast, newId, all, get, upsert, remove, modal, closeModal, opts, val, chip, datalist, valida, arr } = S;

    S.colecao('pessoas', 'aw_pessoas', 'pessoasData');
    S.colecao('visitas', 'aw_visitas', 'visitasData');
    S.colecao('filaTokens', 'aw_fila_tokens', 'filaTokensData');

    const TIPOS = { VISITANTE: 'Visitante', PRESTADOR: 'Prestador de serviço', MOTORISTA: 'Motorista / ajudante', ENTREGADOR: 'Entregador', CANDIDATO: 'Candidato / entrevista' };
    const DOCS = { ASO: 'ASO (atestado de saúde)', INTEGRACAO: 'Integração de segurança', NR10: 'NR-10 Eletricidade', NR12: 'NR-12 Máquinas', NR33: 'NR-33 Espaço confinado', NR35: 'NR-35 Trabalho em altura', NR11: 'NR-11 Empilhadeira', CNH: 'CNH', OUTRO: 'Outro' };
    const ATIV_PADRAO = {
        VISITA: { t: 'Visita / reunião', docs: [] },
        ENTREGA: { t: 'Entrega / coleta', docs: [] },
        DESCARGA: { t: 'Descarga (motorista/chapa)', docs: [] },
        SERVICO: { t: 'Serviço geral', docs: ['ASO', 'INTEGRACAO'] },
        ALTURA: { t: 'Trabalho em altura', docs: ['ASO', 'INTEGRACAO', 'NR35'] },
        ELETRICA: { t: 'Serviço em eletricidade', docs: ['ASO', 'INTEGRACAO', 'NR10'] },
        MAQUINAS: { t: 'Máquinas e equipamentos', docs: ['ASO', 'INTEGRACAO', 'NR12'] },
        CONFINADO: { t: 'Espaço confinado', docs: ['ASO', 'INTEGRACAO', 'NR33'] },
        EMPILHADEIRA: { t: 'Operar empilhadeira', docs: ['ASO', 'INTEGRACAO', 'NR11'] }
    };
    const AVISO_DIAS = 15;
    const ativs = () => S.cfg('portariaAtividades', ATIV_PADRAO);

    S.registrarPermissoes('portaria', 'Portaria de pessoas', ['ver', 'registrar', 'liberar_bloqueio', 'cadastrar', 'excluir']);
    const podeRegistrar = () => S.pode('portaria', 'registrar', () => true);
    const podeLiberar = () => S.pode('portaria', 'liberar_bloqueio', () => S.isAdmin());
    const podeExcluir = () => S.pode('portaria', 'excluir', () => S.isAdmin());

    // ---------- documentos ----------
    const fmtD = (d) => String(d || '').slice(0, 10).split('-').reverse().join('/');
    const docKey = (d) => String(d || '').toUpperCase().replace(/[^0-9A-Z]/g, '');
    const pessoaPorDoc = (doc) => { const k = docKey(doc); return k ? all('pessoas').find(p => docKey(p.documento) === k) || null : null; };
    function docValido(p, tipo) {
        const list = ((p && p.docs) || []).filter(d => d.tipo === tipo && d.validade);
        if (!list.length) return null;
        return list.sort((a, b) => String(b.validade).localeCompare(String(a.validade)))[0];
    }
    // Resultado: { ok, bloqueios: [], avisos: [] }
    function checar(p, atividade) {
        const out = { ok: true, bloqueios: [], avisos: [] };
        if (p && p.bloqueado) out.bloqueios.push('Pessoa bloqueada' + (p.motivoBloqueio ? ': ' + p.motivoBloqueio : ''));
        const req = ((ativs()[atividade] || {}).docs) || [];
        const hoje = today(), limite = addDays(hoje, AVISO_DIAS);
        req.forEach(t => {
            const d = docValido(p, t);
            if (!d) out.bloqueios.push((DOCS[t] || t) + ': não apresentado');
            else if (d.validade < hoje) out.bloqueios.push(`${DOCS[t] || t}: vencido em ${fmtD(d.validade)}`);
            else if (d.validade <= limite) out.avisos.push(`${DOCS[t] || t}: vence em ${fmtD(d.validade)}`);
        });
        out.ok = !out.bloqueios.length;
        return out;
    }
    function checarHtml(r, atividade) {
        const req = ((ativs()[atividade] || {}).docs) || [];
        if (!r.bloqueios.length && !r.avisos.length) return `<div class="st-alert ok"><b>Liberado.</b> ${req.length ? 'Documentos exigidos em dia: ' + req.map(t => esc(DOCS[t] || t)).join(', ') + '.' : 'Esta atividade não exige documentos de SST.'}</div>`;
        return (r.bloqueios.length ? `<div class="st-alert danger"><b>Entrada bloqueada.</b><ul>${r.bloqueios.map(b => `<li>${esc(b)}</li>`).join('')}</ul></div>` : '')
            + (r.avisos.length ? `<div class="st-alert warn"><b>Atenção:</b><ul>${r.avisos.map(b => `<li>${esc(b)}</li>`).join('')}</ul></div>` : '');
    }
    function situacaoDocs(p) {
        const hoje = today(), limite = addDays(hoje, AVISO_DIAS);
        const ult = {};
        (p.docs || []).forEach(d => { if (d.validade && (!ult[d.tipo] || d.validade > ult[d.tipo])) ult[d.tipo] = d.validade; });
        const v = Object.values(ult);
        if (p.bloqueado) return { cls: 'danger', t: 'Bloqueado' };
        if (!v.length) return { cls: 'muted', t: 'Sem documentos' };
        if (v.some(x => x < hoje)) return { cls: 'danger', t: 'Documento vencido' };
        if (v.some(x => x <= limite)) return { cls: 'warn', t: 'Vence em breve' };
        return { cls: 'ok', t: 'Em dia' };
    }

    // ---------- entrada ----------
    const dentro = () => all('visitas').filter(v => !v.saida && v.status !== 'CANCELADA');
    function entradaForm(preset) {
        if (!podeRegistrar()) return toast('Sem permissão para registrar entradas.', 'warn');
        const v = Object.assign({ tipo: 'VISITANTE', atividade: 'VISITA', documento: '', nome: '', empresa: '', setorDestino: '', autorizadoPor: '', placa: '', motivo: '', obs: '' }, preset || {});
        const pessoas = all('pessoas');
        const fotos = S.campoFotos('ptF', [], 1, 'portaria');
        const ok = modal('Registrar entrada', `
            <div class="sk-form">
                <label class="sk-field"><span>Documento (CPF ou RG)</span><input id="ptDoc" value="${esc(v.documento)}" list="ptDocList" autocomplete="off" placeholder="Digite e a pessoa aparece">${datalist('ptDocList', pessoas.map(p => p.documento))}</label>
                <label class="sk-field"><span>Nome</span><input id="ptNome" value="${esc(v.nome)}" list="ptNomeList" autocomplete="off">${datalist('ptNomeList', pessoas.map(p => p.nome))}</label>
                <label class="sk-field"><span>Tipo</span><select id="ptTipo">${opts(TIPOS, v.tipo)}</select></label>
                <label class="sk-field"><span>Atividade</span><select id="ptAtiv">${opts(ativs(), v.atividade)}</select></label>
                <label class="sk-field"><span>Empresa</span><input id="ptEmp" value="${esc(v.empresa)}" list="ptEmpList">${datalist('ptEmpList', S.fornecedores().concat(arr('carriersData').map(c => c.nome), pessoas.map(p => p.empresa)))}</label>
                <label class="sk-field"><span>Setor de destino</span><input id="ptSetor" value="${esc(v.setorDestino)}" list="ptSetorList">${datalist('ptSetorList', S.SETORES)}</label>
                <label class="sk-field"><span>Quem autorizou / vai receber</span><input id="ptAut" value="${esc(v.autorizadoPor)}" list="ptAutList">${datalist('ptAutList', S.usuarios())}</label>
                <label class="sk-field"><span>Placa do veículo (se houver)</span><input id="ptPlaca" value="${esc(v.placa)}" maxlength="8" placeholder="ABC1D23"></label>
                <label class="sk-field sk-span2"><span>Motivo</span><input id="ptMotivo" value="${esc(v.motivo)}" maxlength="200"></label>
                ${fotos.html}
                <div class="sk-span2" id="ptCheck"></div>
                <label class="sk-field sk-span2" id="ptJustW" hidden><span>Justificativa para liberar mesmo bloqueado (fica registrada)</span><input id="ptJust" maxlength="300"></label>
            </div>`,
            '<span style="flex:1"></span><button class="sk-btn" id="ptX">Cancelar</button><button class="sk-btn" id="ptOkPrint"><i class="fas fa-id-card"></i> Registrar e imprimir crachá</button><button class="sk-btn primary" id="ptOk"><i class="fas fa-right-to-bracket"></i> Registrar entrada</button>', true);
        if (!ok) return;
        fotos.bind();
        let pessoa = pessoaPorDoc(v.documento);
        const fill = (p) => {
            pessoa = p;
            if (!p) return;
            $('ptDoc').value = p.documento || '';
            $('ptNome').value = p.nome || '';
            if (p.empresa) $('ptEmp').value = p.empresa;
            if (p.tipo) $('ptTipo').value = p.tipo;
            if (p.tipo === 'PRESTADOR' && $('ptAtiv').value === 'VISITA') $('ptAtiv').value = 'SERVICO';
        };
        const check = () => {
            const r = checar(pessoa, val('ptAtiv'));
            const dentroJa = pessoa && dentro().some(x => x.pessoaId === pessoa.id);
            $('ptCheck').innerHTML = (pessoa ? '' : '<div class="st-alert">Pessoa nova: o cadastro é criado ao registrar. Documentos de SST se cadastram na aba Pessoas.</div>')
                + (dentroJa ? '<div class="st-alert warn">Esta pessoa já está dentro da empresa (sem saída registrada).</div>' : '') + checarHtml(r, val('ptAtiv'));
            $('ptJustW').hidden = r.ok || !podeLiberar();
            $('ptOk').disabled = $('ptOkPrint').disabled = !r.ok && !podeLiberar();
            return r;
        };
        if (pessoa) fill(pessoa);
        check();
        $('ptDoc').addEventListener('change', () => { fill(pessoaPorDoc(val('ptDoc'))); check(); });
        $('ptNome').addEventListener('change', () => { if (!pessoa || norm(pessoa.nome) !== norm(val('ptNome'))) { const p = all('pessoas').find(x => norm(x.nome) === norm(val('ptNome'))); if (p) fill(p); } check(); });
        $('ptAtiv').onchange = check;
        $('ptTipo').onchange = () => { if (val('ptTipo') === 'PRESTADOR' && val('ptAtiv') === 'VISITA') $('ptAtiv').value = 'SERVICO'; check(); };
        $('ptX').onclick = closeModal;
        const salvar = (imprimir) => {
            const nome = val('ptNome').toUpperCase(), doc = val('ptDoc');
            if (!nome) return toast('Informe o nome.', 'warn');
            if (!doc) return toast('Informe o documento.', 'warn');
            const dd = S.onlyDigits(doc);
            if (dd.length === 11 && doc.replace(/[\d.\-\s]/g, '') === '' && !valida.cpf(dd)) return toast('CPF inválido. Confira os números.', 'warn');
            const placa = val('ptPlaca').toUpperCase().replace(/[^A-Z0-9]/g, '');
            if (placa && !valida.placa(placa)) return toast('Placa inválida (use ABC1234 ou ABC1D23).', 'warn');
            const r = check();
            const just = val('ptJust');
            if (!r.ok) { if (!podeLiberar()) return toast('Entrada bloqueada pelos documentos.', 'danger'); if (!just) return toast('Escreva a justificativa da liberação.', 'warn'); }
            if (!pessoa) {
                pessoa = { id: newId('PE'), nome, documento: dd.length === 11 ? valida.fmtCpf(dd) : doc.toUpperCase(), tipo: val('ptTipo'), empresa: val('ptEmp').toUpperCase(), telefone: '', docs: [], bloqueado: false, criadoEm: nowBR(), criadoPor: user() };
                if (!upsert('pessoas', pessoa)) return;
            }
            const visita = {
                id: newId('VI'), numero: S.proximoNumero('visitas'), pessoaId: pessoa.id, nome, documento: pessoa.documento, tipo: val('ptTipo'), atividade: val('ptAtiv'),
                empresa: val('ptEmp').toUpperCase(), setorDestino: val('ptSetor').toUpperCase(), autorizadoPor: val('ptAut').toUpperCase(), placa: placa ? valida.fmtPlaca(placa) : '',
                motivo: val('ptMotivo'), entrada: nowBR(), entradaPor: user(), saida: null, fotos: fotos.fotos, docsOk: r.ok, pendencias: r.bloqueios.slice(),
                liberadoPor: r.ok ? '' : user(), justificativa: r.ok ? '' : just, status: 'DENTRO'
            };
            if (!upsert('visitas', visita)) return;
            closeModal(); T.forcar();
            toast(`Entrada de ${nome} registrada (crachá ${visita.numero}).`, 'ok');
            if (imprimir) cracha(visita);
        };
        $('ptOk').onclick = () => salvar(false);
        $('ptOkPrint').onclick = () => salvar(true);
    }
    function saida(v) {
        if (!v || v.saida) return;
        if (!confirm(`Registrar a saída de ${v.nome}?`)) return;
        if (upsert('visitas', Object.assign({}, v, { saida: nowBR(), saidaPor: user(), status: 'SAIU' }))) { T.forcar(); toast('Saída registrada.', 'ok'); }
    }
    function cracha(v) {
        const titulo = (TIPOS[v.tipo] || 'Visitante').split(' ')[0].toUpperCase();
        S.imprimir('Crachá ' + v.numero, S.tpl(`
            <div class="cr">
                <div class="top">{{empresaMarca}}</div>
                <div class="tp">{{titulo}}</div>
                <div class="mid"><div class="dados"><b>{{nome}}</b><span>{{empresa}}</span><span>Destino: {{destino}}</span><span>Entrada: {{entrada}}</span>{{#if restrito}}<span class="r">Liberado com ressalva</span>{{/if}}</div><div class="q">{{{qr}}}</div></div>
                <div class="bot">Nº {{numero}} · válido somente em {{dia}} · devolva na saída</div>
            </div>`, {
            empresaMarca: S.marca().empresa, titulo, nome: v.nome, empresa: v.empresa || '---', destino: v.setorDestino || '---', entrada: String(v.entrada || '').slice(11, 16),
            restrito: !v.docsOk, qr: S.qr('AWV:' + v.id, { px: 2 }), numero: v.numero, dia: S.fmtDate(v.entrada)
        }), {
            formato: 'etiqueta', cabecalho: false, rodape: false,
            css: '@page{size:90mm 55mm;margin:0}body.etiqueta{width:90mm;height:55mm;margin:0}.cr{width:88mm;height:53mm;margin:1mm;border:1px solid #333;border-radius:2mm;padding:2mm 3mm;display:flex;flex-direction:column;font-size:10px}.top{font-size:9px;color:#555}.tp{font-size:20px;font-weight:800;letter-spacing:.08em;color:var(--c)}.mid{display:flex;gap:2mm;flex:1;align-items:center}.dados{display:flex;flex-direction:column;gap:.6mm;flex:1;min-width:0}.dados b{font-size:13px;line-height:1.1}.dados .r{color:#b91c1c;font-weight:700}.q svg{width:24mm;height:24mm}.bot{font-size:8.5px;color:#444;border-top:1px solid #ccc;padding-top:1mm}'
        });
    }

    // ---------- pessoas ----------
    function pessoaForm(p) {
        const isNew = !p;
        p = p ? JSON.parse(JSON.stringify(p)) : { id: '', nome: '', documento: '', tipo: 'PRESTADOR', empresa: '', cnpjEmpresa: '', telefone: '', docs: [], bloqueado: false, motivoBloqueio: '' };
        let docs = (p.docs || []).slice();
        const ok = modal(isNew ? 'Nova pessoa' : p.nome, `
            <div class="sk-form">
                <label class="sk-field"><span>Nome</span><input id="peNome" value="${esc(p.nome)}"></label>
                <label class="sk-field"><span>Documento (CPF ou RG)</span><input id="peDoc" value="${esc(p.documento)}"></label>
                <label class="sk-field"><span>Tipo</span><select id="peTipo">${opts(TIPOS, p.tipo)}</select></label>
                <label class="sk-field"><span>Telefone</span><input id="peTel" value="${esc(p.telefone)}" inputmode="tel"></label>
                <label class="sk-field"><span>Empresa</span><input id="peEmp" value="${esc(p.empresa)}" list="peEmpList">${datalist('peEmpList', S.fornecedores().concat(all('pessoas').map(x => x.empresa)))}</label>
                <label class="sk-field"><span>CNPJ da empresa</span><input id="peCnpj" value="${esc(p.cnpjEmpresa)}"></label>
                <div class="sk-span2"><b class="st-sub">Documentos de SST</b><div class="st-itemswrap"><table class="st-items" id="peDocs"></table></div>
                    <button type="button" class="sk-btn sm st-addrow" id="peAdd"><i class="fas fa-plus"></i> Documento</button></div>
                <label class="sk-field"><span>Bloqueio</span><select id="peBloq"><option value="0"${!p.bloqueado ? ' selected' : ''}>Liberado</option><option value="1"${p.bloqueado ? ' selected' : ''}>Bloqueado</option></select></label>
                <label class="sk-field"><span>Motivo do bloqueio</span><input id="peMot" value="${esc(p.motivoBloqueio)}"></label>
                ${!isNew ? `<div class="sk-span2 sk-note">Visitas registradas: ${all('visitas').filter(v => v.pessoaId === p.id).length}. Cadastrado em ${fmtDT(p.criadoEm)}.</div>` : ''}
            </div>`,
            `${!isNew && podeExcluir() ? '<button class="sk-btn danger" id="peDel"><i class="fas fa-trash"></i> Excluir</button>' : ''}<span style="flex:1"></span><button class="sk-btn" id="peX">Cancelar</button><button class="sk-btn primary" id="peOk"><i class="fas fa-floppy-disk"></i> Salvar</button>`, true);
        if (!ok) return;
        const hoje = today();
        const paint = () => {
            $('peDocs').innerHTML = '<tr><th>Documento</th><th>Número / observação</th><th>Emissão</th><th>Validade</th><th></th></tr>' + (docs.length ? docs.map((d, i) => `<tr class="${d.validade && d.validade < hoje ? 'bad' : ''}">
                <td><select data-dc="tipo" data-i="${i}">${opts(DOCS, d.tipo)}</select></td><td><input data-dc="obs" data-i="${i}" value="${esc(d.obs || '')}"></td>
                <td><input type="date" data-dc="emissao" data-i="${i}" value="${esc(d.emissao || '')}"></td><td><input type="date" data-dc="validade" data-i="${i}" value="${esc(d.validade || '')}"></td>
                <td><button type="button" class="sk-icon" data-rm="${i}" title="Remover"><i class="fas fa-xmark"></i></button></td></tr>`).join('') : '<tr><td colspan="5" class="st-empty">Nenhum documento.</td></tr>');
        };
        paint();
        $('peDocs').addEventListener('change', (e) => { const el = e.target.closest('[data-dc]'); if (!el) return; docs[Number(el.dataset.i)][el.dataset.dc] = el.value; if (el.dataset.dc === 'validade') paint(); });
        $('peDocs').addEventListener('click', (e) => { const b = e.target.closest('[data-rm]'); if (b) { docs.splice(Number(b.dataset.rm), 1); paint(); } });
        $('peAdd').onclick = () => { docs.push({ tipo: docs.some(d => d.tipo === 'ASO') ? 'INTEGRACAO' : 'ASO', obs: '', emissao: hoje, validade: addDays(hoje, 365) }); paint(); };
        $('peX').onclick = closeModal;
        if ($('peDel')) $('peDel').onclick = () => { if (all('visitas').some(v => v.pessoaId === p.id)) return toast('Esta pessoa tem visitas registradas. Bloqueie em vez de excluir.', 'warn'); if (confirm('Excluir o cadastro?')) { remove('pessoas', p.id); closeModal(); T.forcar(); } };
        $('peOk').onclick = () => {
            const nome = val('peNome').toUpperCase(), doc = val('peDoc');
            if (!nome || !doc) return toast('Informe nome e documento.', 'warn');
            const dd = S.onlyDigits(doc);
            if (dd.length === 11 && doc.replace(/[\d.\-\s]/g, '') === '' && !valida.cpf(dd)) return toast('CPF inválido.', 'warn');
            const outro = pessoaPorDoc(doc);
            if (outro && outro.id !== p.id) return toast('Já existe uma pessoa com esse documento.', 'warn');
            const cnpj = val('peCnpj');
            if (cnpj && !valida.cnpj(cnpj)) return toast('CNPJ da empresa inválido.', 'warn');
            if (docs.some(d => !d.validade)) return toast('Informe a validade de cada documento.', 'warn');
            const it = Object.assign(p, {
                id: p.id || newId('PE'), nome, documento: dd.length === 11 && /^[\d.\-\s]+$/.test(doc) ? valida.fmtCpf(dd) : doc.toUpperCase(), tipo: val('peTipo'), telefone: val('peTel'),
                empresa: val('peEmp').toUpperCase(), cnpjEmpresa: cnpj ? valida.fmtCnpj(cnpj) : '', docs, bloqueado: val('peBloq') === '1', motivoBloqueio: val('peMot'),
                criadoEm: p.criadoEm || nowBR(), criadoPor: p.criadoPor || user()
            });
            if (upsert('pessoas', it)) { closeModal(); T.forcar(); toast('Cadastro salvo.', 'ok'); }
        };
    }

    // ---------- fila do motorista (QR público) ----------
    const EM_FILA = ['FILA', 'LIBERADO', 'ENTROU'];
    function filaRows() {
        const hojeMin = addDays(today(), -2);
        const list = arr('patioData').filter(t => EM_FILA.includes(t.status) && String(t.chegada || '').slice(0, 10) >= hojeMin);
        const porLocal = {};
        list.filter(t => t.status === 'FILA').sort((a, b) => String(a.chegada).localeCompare(String(b.chegada))).forEach(t => { const k = t.local || ''; (porLocal[k] = porLocal[k] || []).push(t.id); });
        return list.map(t => {
            const fila = porLocal[t.local || ''] || [];
            const tok = all('filaTokens').filter(x => x.patioId === t.id).sort((a, b) => String(b.criadoEm).localeCompare(String(a.criadoEm)))[0] || null;
            return Object.assign({}, t, { _pos: t.status === 'FILA' ? fila.indexOf(t.id) + 1 : 0, _tot: fila.length, _tok: tok });
        }).sort((a, b) => EM_FILA.indexOf(a.status) - EM_FILA.indexOf(b.status) || (a._pos - b._pos) || String(a.chegada).localeCompare(String(b.chegada)));
    }
    const mascaraPlaca = (p) => { const s = String(p || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); return s.length === 7 ? s.slice(0, 3) + '-' + s[3] + '**' + s[6] : '***'; };
    const linkFila = (tok) => { const u = new URL('fila.html', location.href); u.search = ''; u.searchParams.set('t', tok); return u.toString(); };
    function gerarQr(t) {
        if (!t) return;
        let tok = all('filaTokens').find(x => x.patioId === t.id && String(x.expiraEm || '') > nowBR());
        if (!tok) {
            let id;
            try { id = crypto.randomUUID(); } catch (e) { id = newId('FT') + Math.random().toString(36).slice(2); }
            tok = { id, patioId: t.id, placaMasc: mascaraPlaca(t.placa), local: t.local || '', criadoEm: nowBR(), criadoPor: user(), expiraEm: S.addMin(nowBR(), 36 * 60) };
            // limpa os vencidos para a lista não crescer
            all('filaTokens').filter(x => String(x.expiraEm || '') < addDays(today(), -1)).forEach(x => remove('filaTokens', x.id));
            if (!upsert('filaTokens', tok)) return;
        }
        const link = linkFila(tok.id);
        const ok = modal('QR do motorista · ' + (t.placa || ''), `
            <div class="st-qrbox"><div class="q">${S.qr(link, { px: 4 })}</div>
            <div class="t"><b>O motorista aponta a câmera do celular e acompanha a posição na fila.</b>
            <span>A página mostra só a posição, a situação e a doca. Não mostra nome, empresa nem nota.</span>
            <span>Vale por 36 horas.</span><code>${esc(link)}</code></div></div>`,
            '<button class="sk-btn" id="fqCopy"><i class="fas fa-copy"></i> Copiar link</button><button class="sk-btn" id="fqOpen"><i class="fas fa-up-right-from-square"></i> Abrir página</button><span style="flex:1"></span><button class="sk-btn" id="fqX">Fechar</button><button class="sk-btn primary" id="fqPrint"><i class="fas fa-print"></i> Imprimir</button>');
        if (!ok) return;
        $('fqX').onclick = closeModal;
        $('fqCopy').onclick = () => { try { navigator.clipboard.writeText(link).then(() => toast('Link copiado.', 'ok'), () => toast('Não foi possível copiar.', 'warn')); } catch (e) { toast('Não foi possível copiar.', 'warn'); } };
        $('fqOpen').onclick = () => window.open(link, '_blank', 'noopener');
        $('fqPrint').onclick = () => S.imprimir('Acompanhe sua vez', `<div style="text-align:center"><p style="font-size:13px">Placa ${esc(tok.placaMasc)}</p>${S.qr(link, { px: 5 })}<p>Aponte a câmera do celular para ver sua posição na fila.</p></div>`, { formato: 'bobina' });
        T.forcar();
    }

    // ---------- tela ----------
    const T = S.tela({
        id: 'portaria', modulo: 'portaria', title: 'Portaria de Pessoas', menu: 'Portaria de Pessoas', group: 'Setores', icon: 'fa-id-badge',
        desc: 'Visitantes e prestadores, documentos de SST, crachá e QR da fila', base: ['patio', 'perfil'],
        colecoes: ['pessoas', 'visitas', 'filaTokens', 'setoresCfg'], relogio: true,
        modos: [{ id: 'dentro', t: 'Dentro agora' }, { id: 'visitas', t: 'Entradas e saídas' }, { id: 'pessoas', t: 'Pessoas e documentos' }, { id: 'fila', t: 'Fila do motorista' }],
        padrao: { tipo: '', de: '', ate: '', docst: '' },
        filtros(modo) {
            if (modo === 'fila') return '<div class="mk-note">Caminhões na fila, chamados e em descarga. Gere o QR e entregue ao motorista (impresso ou na tela): ele acompanha a posição pelo celular, sem login.</div>';
            if (modo === 'pessoas') return `<label>Tipo</label><select class="sx-in" data-f="tipo"><option value="">Todos</option>${opts(TIPOS, '')}</select>
                <label>Documentos</label><select class="sx-in" data-f="docst"><option value="">Todos</option><option value="danger">Vencidos ou bloqueados</option><option value="warn">Vencem em ${AVISO_DIAS} dias</option><option value="ok">Em dia</option><option value="muted">Sem documentos</option></select>`;
            return `<label>Tipo</label><select class="sx-in" data-f="tipo"><option value="">Todos</option>${opts(TIPOS, '')}</select>
                ${modo === 'visitas' ? '<label>Período</label><div class="sx-range"><input type="date" class="sx-in" data-f="de"><span>a</span><input type="date" class="sx-in" data-f="ate"></div>' : ''}
                <div class="mk-note">A atividade define os documentos exigidos. Vencido ou faltando bloqueia a entrada; só o administrador libera, com justificativa.</div>`;
        },
        antesRender() { const st = T.def.st; if (st.modo === 'visitas' && !st.f.de) { st.f.ate = today(); st.f.de = addDays(st.f.ate, -6); } },
        linhas(modo, f) {
            if (modo === 'fila') return filaRows();
            if (modo === 'pessoas') return all('pessoas').filter(p => (!f.tipo || p.tipo === f.tipo) && (!f.docst || situacaoDocs(p).cls === f.docst)).sort((a, b) => String(a.nome).localeCompare(String(b.nome)));
            const base = modo === 'dentro' ? dentro() : all('visitas').filter(v => { const d = String(v.entrada || '').slice(0, 10); return (!f.de || d >= f.de) && (!f.ate || d <= f.ate); });
            return base.filter(v => !f.tipo || v.tipo === f.tipo).sort((a, b) => String(b.entrada).localeCompare(String(a.entrada)));
        },
        colunas(modo) {
            if (modo === 'fila') return [
                { h: 'Posição', num: true, w: '70px', v: t => (t._pos ? `<b>${t._pos}º</b> <small class="mk-sub">de ${t._tot}</small>` : '---'), csv: t => t._pos || '' },
                { h: 'Placa', v: t => `<b>${esc(t.placa || '---')}</b>`, csv: t => t.placa },
                { h: 'Setor', v: t => esc(t.localSpec || t.local || '---'), csv: t => t.localSpec || t.local },
                { h: 'Motorista', v: t => esc(t.motorista || '---'), csv: t => t.motorista },
                { h: 'Chegada', v: t => fmtDT(t.chegada), csv: t => String(t.chegada || '').slice(0, 16).replace('T', ' ') },
                { h: 'Espera', v: t => fmtMin(mins(t.chegada, t.status === 'FILA' ? nowBR() : (t.chamadoEm || t.entrada || nowBR()))), csv: t => mins(t.chegada, nowBR()) },
                { h: 'Situação', v: t => chip(t.status, { FILA: { t: 'Na fila', cls: 'warn' }, LIBERADO: { t: 'Chamado', cls: 'info' }, ENTROU: { t: 'Em descarga', cls: 'ok' } }), csv: t => t.status },
                { h: 'QR do motorista', v: t => (t._tok ? `<span class="sx-st ok"><i class="fas fa-qrcode"></i> Gerado ${S.hm(t._tok.criadoEm)}</span>` : '<span class="mk-sub">---</span>'), csv: t => (t._tok ? 'Sim' : '') }
            ];
            if (modo === 'pessoas') return [
                { h: 'Nome', v: p => `<b>${esc(p.nome)}</b>`, csv: p => p.nome },
                { h: 'Documento', v: p => esc(p.documento), csv: p => p.documento },
                { h: 'Tipo', v: p => esc(TIPOS[p.tipo] || p.tipo), csv: p => TIPOS[p.tipo] || p.tipo },
                { h: 'Empresa', cls: 'mk-clip', v: p => esc(p.empresa || '---'), csv: p => p.empresa },
                { h: 'Documentos', cls: 'mk-clip', v: p => { const ult = {}; (p.docs || []).forEach(d => { if (!ult[d.tipo] || d.validade > ult[d.tipo]) ult[d.tipo] = d.validade; }); const h = today(); return Object.keys(ult).map(k => `<span class="sx-st ${ult[k] < h ? 'danger' : ult[k] <= addDays(h, AVISO_DIAS) ? 'warn' : 'ok'}" title="validade ${fmtDate(ult[k])}">${esc(k)}</span>`).join(' ') || '<span class="mk-sub">---</span>'; }, csv: p => (p.docs || []).map(d => d.tipo + ' ' + d.validade).join(', ') },
                { h: 'Situação', v: p => { const s = situacaoDocs(p); return `<span class="sx-st ${s.cls}">${esc(s.t)}</span>`; }, csv: p => situacaoDocs(p).t },
                { h: 'Última visita', v: p => { const v = all('visitas').filter(x => x.pessoaId === p.id).sort((a, b) => String(b.entrada).localeCompare(String(a.entrada)))[0]; return v ? fmtDT(v.entrada) : '---'; }, csv: () => '' }
            ];
            return [
                { h: 'Crachá', num: true, w: '64px', v: v => `<b>${esc(v.numero)}</b>`, csv: v => Number(v.numero) },
                { h: 'Nome', v: v => `<b>${esc(v.nome)}</b>${v.docsOk === false ? ' <i class="fas fa-triangle-exclamation sx-st danger" title="Liberado com pendência de documento"></i>' : ''}`, csv: v => v.nome },
                { h: 'Documento', v: v => esc(v.documento), csv: v => v.documento },
                { h: 'Tipo', v: v => esc((TIPOS[v.tipo] || v.tipo).split(' ')[0]), csv: v => TIPOS[v.tipo] || v.tipo },
                { h: 'Empresa', cls: 'mk-clip', v: v => esc(v.empresa || '---'), csv: v => v.empresa },
                { h: 'Destino', v: v => esc(v.setorDestino || '---'), csv: v => v.setorDestino },
                { h: 'Autorizado por', v: v => esc(v.autorizadoPor || '---'), csv: v => v.autorizadoPor },
                { h: 'Placa', v: v => esc(v.placa || '---'), csv: v => v.placa },
                { h: 'Entrada', v: v => fmtDT(v.entrada), csv: v => String(v.entrada || '').slice(0, 16).replace('T', ' ') },
                { h: modo === 'dentro' ? 'Tempo dentro' : 'Saída', v: v => (modo === 'dentro' ? fmtMin(mins(v.entrada, nowBR())) : v.saida ? fmtDT(v.saida) : '<span class="sx-st warn">Dentro</span>'), csv: v => (v.saida ? String(v.saida).slice(0, 16).replace('T', ' ') : '') }
            ];
        },
        rowCls: (r, modo) => (modo === 'dentro' && mins(r.entrada, nowBR()) > 600 ? 'st-row-warn' : modo === 'pessoas' && situacaoDocs(r).cls === 'danger' ? 'st-row-late' : ''),
        acoes(modo) {
            if (modo === 'fila') return [
                { id: 'qr', txt: 'Gerar QR do motorista', icon: 'fa-qrcode', sel: true, fn: (r) => gerarQr(arr('patioData').find(t => t.id === r.id)) },
                { id: 'patio', txt: 'Abrir pátio', fn: () => window.navTo('patio') }
            ];
            if (modo === 'pessoas') return [
                { id: 'novo', icon: 'fa-plus', t: 'Nova pessoa', cls: 'green', fn: () => pessoaForm(null) },
                { id: 'abrir', txt: 'Abrir', sel: true, fn: (r) => pessoaForm(get('pessoas', r.id)) },
                { id: 'entrar', txt: 'Registrar entrada', icon: 'fa-right-to-bracket', sel: true, fn: (r) => entradaForm({ documento: r.documento, nome: r.nome, empresa: r.empresa, tipo: r.tipo, atividade: r.tipo === 'PRESTADOR' ? 'SERVICO' : 'VISITA' }) }
            ];
            return [
                { id: 'novo', icon: 'fa-plus', t: 'Registrar entrada', cls: 'green', fn: () => entradaForm(null) },
                { id: 'saida', txt: 'Registrar saída', icon: 'fa-right-from-bracket', sel: true, ativo: (r) => r && !r.saida, fn: saida },
                { id: 'cracha', icon: 'fa-id-card', t: 'Imprimir crachá', sel: true, fn: (r) => cracha(get('visitas', r.id)) },
                { id: 'ver', txt: 'Detalhes', sel: true, fn: (r) => detalhe(get('visitas', r.id)) },
                { id: 'del', icon: 'fa-trash-can', t: 'Excluir registro', sel: true, so: podeExcluir, fn: (r) => { if (confirm('Excluir este registro de entrada?')) { remove('visitas', r.id); T.forcar(); } } }
            ];
        },
        abrir: (r, modo) => (modo === 'pessoas' ? pessoaForm(get('pessoas', r.id)) : modo === 'fila' ? gerarQr(arr('patioData').find(t => t.id === r.id)) : detalhe(get('visitas', r.id))),
        topo(rows, modo) {
            if (modo === 'fila' || modo === 'pessoas') {
                if (modo !== 'pessoas') return '';
                const ps = all('pessoas'); const sit = ps.map(situacaoDocs);
                const k = (cls, ic, l, v) => `<div class="awx-kpi ${cls}"><i class="fas ${ic}"></i><div><span>${l}</span><b>${v}</b></div></div>`;
                const ven = sit.filter(s => s.cls === 'danger').length, br = sit.filter(s => s.cls === 'warn').length;
                return `<div class="awx-kpis st-kpis">${k('', 'fa-users', 'Pessoas cadastradas', ps.length)}${k(ven ? 'danger' : '', 'fa-ban', 'Vencidos ou bloqueados', ven)}${k(br ? 'warn' : '', 'fa-hourglass-half', `Vencem em ${AVISO_DIAS} dias`, br)}</div>`;
            }
            const d = dentro(); const hoje = all('visitas').filter(v => String(v.entrada || '').slice(0, 10) === today());
            const k = (cls, ic, l, v) => `<div class="awx-kpi ${cls}"><i class="fas ${ic}"></i><div><span>${l}</span><b>${v}</b></div></div>`;
            return `<div class="awx-kpis st-kpis">${k(d.length ? 'warn' : '', 'fa-building-user', 'Dentro agora', d.length)}${k('', 'fa-helmet-safety', 'Prestadores dentro', d.filter(v => v.tipo === 'PRESTADOR').length)}${k('', 'fa-right-to-bracket', 'Entradas hoje', hoje.length)}${k(hoje.some(v => v.docsOk === false) ? 'danger' : '', 'fa-triangle-exclamation', 'Liberados com pendência (hoje)', hoje.filter(v => v.docsOk === false).length)}</div>`;
        },
        vazio: (modo) => (modo === 'dentro' ? 'Ninguém dentro agora.' : modo === 'fila' ? 'Nenhum caminhão na fila.' : modo === 'pessoas' ? 'Nenhuma pessoa cadastrada.' : 'Nenhuma entrada no período.')
    });

    function detalhe(v) {
        if (!v) return;
        const ok = modal(`Entrada nº ${v.numero} · ${v.nome}`, `<div class="sk-form">
            ${[['Documento', v.documento], ['Tipo', TIPOS[v.tipo] || v.tipo], ['Atividade', (ativs()[v.atividade] || {}).t || v.atividade], ['Empresa', v.empresa], ['Destino', v.setorDestino], ['Autorizado por', v.autorizadoPor], ['Placa', v.placa], ['Motivo', v.motivo]]
                .map(([k, x]) => `<label class="sk-field"><span>${esc(k)}</span><input value="${esc(x || '---')}" disabled></label>`).join('')}
            <div class="sk-span2 sk-note">Entrada ${fmtDT(v.entrada)} por ${esc(String(v.entradaPor || '').toUpperCase())}${v.saida ? ` · saída ${fmtDT(v.saida)} por ${esc(String(v.saidaPor || '').toUpperCase())}` : ' · ainda dentro'}</div>
            ${v.docsOk === false ? `<div class="sk-span2 st-alert danger"><b>Liberado com pendência</b> por ${esc(v.liberadoPor)}: ${esc(v.justificativa)}<ul>${(v.pendencias || []).map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}
            ${(v.fotos || []).map(S.fotoSegura).filter(Boolean).map(f => `<div class="st-photo"><img src="${esc(f)}" alt="Foto"></div>`).join('')}
            </div>`, `<span style="flex:1"></span><button class="sk-btn" id="pdX">Fechar</button><button class="sk-btn" id="pdCr"><i class="fas fa-id-card"></i> Crachá</button>${!v.saida ? '<button class="sk-btn primary" id="pdSai"><i class="fas fa-right-from-bracket"></i> Registrar saída</button>' : ''}`, true);
        if (!ok) return;
        $('pdX').onclick = closeModal;
        $('pdCr').onclick = () => cracha(v);
        if ($('pdSai')) $('pdSai').onclick = () => { closeModal(); saida(get('visitas', v.id)); };
    }

    // ---------- demonstração ----------
    function demo() {
        if (!S.isDemo() || all('pessoas').length || localStorage.getItem('aw_setores_demo_pt')) return;
        localStorage.setItem('aw_setores_demo_pt', '1');
        const h = today();
        const cpf = (b) => { const d = b.split('').map(Number); const dv = (n) => { let s = 0; for (let i = 0; i < n; i++) s += d[i] * (n + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r; }; d.push(dv(9)); d.push(dv(10)); return valida.fmtCpf(d.join('')); };
        const P = [
            ['CARLOS EDUARDO NUNES', '123456789', 'PRESTADOR', 'ELETRO SERVICE LTDA', [['ASO', 200], ['INTEGRACAO', 120], ['NR10', 300]]],
            ['MARCOS VINICIUS LOPES', '234567891', 'PRESTADOR', 'ALTURA SEGURA MONTAGENS', [['ASO', 90], ['INTEGRACAO', 10], ['NR35', -5]]],
            ['FERNANDA SOUZA LIMA', '345678912', 'VISITANTE', 'BOA SAFRA S.A.', []],
            ['ROBERTO ALVES PINTO', '456789123', 'PRESTADOR', 'LIMPEZA TOTAL SERVICOS', [['ASO', 12], ['INTEGRACAO', 200]]],
            ['JULIANA COSTA', '567891234', 'CANDIDATO', '', []]
        ].map((p, i) => ({ id: 'DEMO_PE' + (i + 1), nome: p[0], documento: cpf(p[1]), tipo: p[2], empresa: p[3], docs: p[4].map(d => ({ tipo: d[0], obs: '', emissao: addDays(h, d[1] - 365), validade: addDays(h, d[1]) })), bloqueado: false, criadoEm: nowBR(), criadoPor: 'DEMO' }));
        P.forEach(p => upsert('pessoas', p));
        const ent = (back) => new Date(Date.parse(nowBR()) - back * 60000).toISOString();
        [[0, 'SERVICO', 'MANUTENÇÃO', 95, null], [2, 'VISITA', 'COMPRAS', 40, null], [3, 'SERVICO', 'ADMINISTRATIVO', 300, 120], [4, 'VISITA', 'RH', 60, 20], [0, 'ELETRICA', 'MANUTENÇÃO', 1500, 1380]]
            .forEach((x, i) => { const p = P[x[0]]; upsert('visitas', { id: 'DEMO_VI' + (i + 1), numero: i + 1, pessoaId: p.id, nome: p.nome, documento: p.documento, tipo: p.tipo, atividade: x[1], empresa: p.empresa, setorDestino: x[2], autorizadoPor: 'ADMIN', placa: '', motivo: '', entrada: ent(x[3]), entradaPor: 'PORTARIA DEMO', saida: x[4] == null ? null : ent(x[4]), saidaPor: x[4] == null ? '' : 'PORTARIA DEMO', fotos: [], docsOk: true, pendencias: [], status: x[4] == null ? 'DENTRO' : 'SAIU' }); });
    }

    AW.portaria = { checar, entradaForm, cracha, gerarQr, filaRows, DOCS, TIPOS };

    function init() {
        let tries = 0;
        const t = setInterval(() => { tries++; if (window.isDataLoadedFromServer || tries > 20) { clearInterval(t); try { demo(); } catch (e) { console.warn('[Portaria] demo', e); } } }, 1000);
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
