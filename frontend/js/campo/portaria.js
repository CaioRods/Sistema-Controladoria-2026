// =========================================================================
// CONTROLADORIA — MODO CAMPO: PORTARIA (v1)
//
// Entrada e saída de pessoas pelo celular, nas mesmas listas e no mesmo
// formato da tela "Portaria de pessoas" (erp-portaria.js): aw_visitas e
// aw_pessoas. Confere os documentos de SST exigidos pela atividade (ASO,
// integração, NRs); vencido ou faltando bloqueia, e só o administrador libera
// com justificativa, como na tela do sistema.
//
// Desenvolvido por Caio Victor Rodrigues.
// =========================================================================
(function () {
    'use strict';
    const C = window.AWCampo = window.AWCampo || {};
    if (!C.ui || !C.filaLib) return;
    const U = C.ui, F = C.filaLib;
    const { esc, norm } = U;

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
    const limpo = (r) => { const o = Object.assign({}, r); delete o._pendente; return o; };
    const addDias = (d, n) => { const x = new Date(String(d).slice(0, 10) + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
    const fmtD = (d) => String(d || '').slice(0, 10).split('-').reverse().join('/');
    const docKey = (d) => String(d || '').toUpperCase().replace(/[^0-9A-Z]/g, '');
    const opts = (map, sel) => Object.entries(map).map(([k, v]) => `<option value="${esc(k)}"${k === sel ? ' selected' : ''}>${esc(typeof v === 'object' ? v.t : v)}</option>`).join('');

    function docValido(p, tipo) {
        const l = ((p && p.docs) || []).filter((d) => d.tipo === tipo && d.validade);
        if (!l.length) return null;
        return l.sort((a, b) => String(b.validade).localeCompare(String(a.validade)))[0];
    }
    function checar(p, atividade, ativs) {
        const out = { ok: true, bloqueios: [], avisos: [] };
        if (p && p.bloqueado) out.bloqueios.push('Pessoa bloqueada' + (p.motivoBloqueio ? ': ' + p.motivoBloqueio : ''));
        const req = ((ativs[atividade] || {}).docs) || [];
        const hoje = U.hoje(), limite = addDias(hoje, AVISO_DIAS);
        req.forEach((t) => {
            const d = docValido(p, t);
            if (!d) out.bloqueios.push((DOCS[t] || t) + ': não apresentado');
            else if (d.validade < hoje) out.bloqueios.push(`${DOCS[t] || t}: vencido em ${fmtD(d.validade)}`);
            else if (d.validade <= limite) out.avisos.push(`${DOCS[t] || t}: vence em ${fmtD(d.validade)}`);
        });
        out.ok = !out.bloqueios.length;
        return out;
    }
    function checarHtml(r) {
        if (!r.bloqueios.length && !r.avisos.length) return '<div class="cp-alerta ok"><b>Liberado.</b> Documentos exigidos em dia.</div>';
        return (r.bloqueios.length ? `<div class="cp-alerta perigo" role="alert"><b>Entrada bloqueada.</b><ul>${r.bloqueios.map((b) => `<li>${esc(b)}</li>`).join('')}</ul></div>` : '')
            + (r.avisos.length ? `<div class="cp-alerta aviso"><b>Atenção:</b><ul>${r.avisos.map((b) => `<li>${esc(b)}</li>`).join('')}</ul></div>` : '');
    }

    async function atividades(ctx) {
        try {
            const cfg = (await ctx.lista('setoresCfg')).find((x) => x.id === 'cfg') || {};
            const v = cfg.portariaAtividades;
            return v && typeof v === 'object' ? Object.assign({}, ATIV_PADRAO, v) : ATIV_PADRAO;
        } catch (e) { return ATIV_PADRAO; }
    }

    // ---------------- quem está dentro ----------------
    async function dentro(ctx) {
        const corpo = ctx.tela({ titulo: 'Portaria', html: '<p class="cp-carregando">Carregando...</p>' });
        const visitas = (await ctx.lista('visitas')).filter((v) => !v.saida && v.status !== 'CANCELADA')
            .sort((a, b) => String(b.entrada || '').localeCompare(String(a.entrada || '')));
        const busca = '<label class="cp-campo"><span>Procurar quem está dentro</span><input id="ptBusca" type="search" autocomplete="off" placeholder="Nome, documento ou empresa"></label>';
        corpo.innerHTML = `<div class="cp-acoes"><button type="button" class="cp-btn primario grande" id="ptNova">Registrar entrada</button></div>
            <h2 class="cp-h2">Dentro da empresa agora (${visitas.length})</h2>${busca}<ul class="cp-lista" id="ptLista"></ul>`;
        const pintar = () => {
            const q = norm(U.$('ptBusca').value);
            const l = visitas.filter((v) => !q || norm([v.nome, v.documento, v.empresa, v.numero].join(' ')).includes(q));
            U.$('ptLista').innerHTML = l.length ? l.map((v) => `<li class="cp-item">
                <div class="cp-item-t">${esc(v.nome)}${v._pendente ? ' <span class="cp-tag">não enviado</span>' : ''}</div>
                <div class="cp-item-s">${esc(TIPOS[v.tipo] || v.tipo || '')} · ${esc(v.empresa || 'sem empresa')} · entrou ${esc(U.fmtDT(v.entrada))}</div>
                <div class="cp-item-s">Destino: ${esc(v.setorDestino || '---')} · crachá ${v.numero != null ? esc(v.numero) : 'a definir'}${v.docsOk === false ? ' · <b class="cp-txt-perigo">liberado com ressalva</b>' : ''}</div>
                <button type="button" class="cp-btn" data-saida="${esc(v.id)}">Registrar saída</button></li>`).join('')
                : '<li class="cp-vazio">Ninguém dentro com esse filtro.</li>';
        };
        pintar();
        U.$('ptBusca').oninput = pintar;
        U.$('ptNova').onclick = () => entrada(ctx);
        U.$('ptLista').onclick = async (e) => {
            const b = e.target.closest('[data-saida]');
            if (!b) return;
            const v = visitas.find((x) => x.id === b.dataset.saida);
            if (!v) return;
            const ok = await U.confirmar(`Registrar a saída de ${v.nome}?`, { titulo: 'Saída', ok: 'Registrar saída' });
            if (!ok) return;
            const base = limpo(v);
            const novo = Object.assign({}, base, { saida: U.agoraBR(), saidaPor: ctx.nomeUsuario(), status: 'SAIU' });
            const op = await ctx.enfileirar({ tipo: 'salvar', colecao: 'visitas', dados: novo, base, resumo: 'Saída de ' + v.nome });
            if (op) { U.toast('Saída de ' + v.nome + ' registrada.', 'ok'); dentro(ctx); }
        };
    }

    // ---------------- entrada ----------------
    async function entrada(ctx) {
        const [pessoas, ativs] = await Promise.all([ctx.lista('pessoas'), atividades(ctx)]);
        const corpo = ctx.tela({
            titulo: 'Registrar entrada', voltar: () => dentro(ctx), html: `
            <form class="cp-form" id="ptForm" novalidate>
                <label class="cp-campo"><span>Documento (CPF ou RG)</span><input id="ptDoc" list="ptDocL" autocomplete="off" inputmode="text" required></label>
                <datalist id="ptDocL">${[...new Set(pessoas.map((p) => p.documento).filter(Boolean))].slice(0, 800).map((d) => `<option value="${esc(d)}">`).join('')}</datalist>
                <label class="cp-campo"><span>Nome</span><input id="ptNome" autocomplete="off" required></label>
                <label class="cp-campo"><span>Tipo</span><select id="ptTipo">${opts(TIPOS, 'VISITANTE')}</select></label>
                <label class="cp-campo"><span>Atividade</span><select id="ptAtiv">${opts(ativs, 'VISITA')}</select></label>
                <label class="cp-campo"><span>Empresa</span><input id="ptEmp" autocomplete="off"></label>
                <label class="cp-campo"><span>Setor de destino</span><input id="ptSetor" autocomplete="off"></label>
                <label class="cp-campo"><span>Quem autorizou / vai receber</span><input id="ptAut" autocomplete="off"></label>
                <label class="cp-campo"><span>Placa do veículo (se houver)</span><input id="ptPlaca" maxlength="8" autocomplete="off" autocapitalize="characters"></label>
                <label class="cp-campo"><span>Motivo</span><input id="ptMotivo" maxlength="200" autocomplete="off"></label>
                <div id="ptCheck" aria-live="polite"></div>
                <label class="cp-campo" id="ptJustW" hidden><span>Justificativa para liberar mesmo bloqueado (fica registrada)</span><input id="ptJust" maxlength="300"></label>
                <div class="cp-acoes"><button type="submit" class="cp-btn primario grande" id="ptOk">Registrar entrada</button></div>
            </form>`
        });
        const $ = U.$;
        const podeLiberar = ctx.ehAdmin();
        let pessoa = null;
        const porDoc = (d) => { const k = docKey(d); return k ? pessoas.find((p) => docKey(p.documento) === k) || null : null; };
        const preencher = (p) => {
            pessoa = p;
            if (!p) return;
            $('ptDoc').value = p.documento || '';
            $('ptNome').value = p.nome || '';
            if (p.empresa) $('ptEmp').value = p.empresa;
            if (p.tipo && TIPOS[p.tipo]) $('ptTipo').value = p.tipo;
            if (p.tipo === 'PRESTADOR' && $('ptAtiv').value === 'VISITA') $('ptAtiv').value = 'SERVICO';
        };
        const conferir = () => {
            const r = checar(pessoa, $('ptAtiv').value, ativs);
            $('ptCheck').innerHTML = (pessoa ? '' : '<div class="cp-alerta">Pessoa nova: o cadastro é criado ao registrar. Documentos de SST se cadastram no sistema completo.</div>') + checarHtml(r);
            $('ptJustW').hidden = r.ok || !podeLiberar;
            $('ptOk').disabled = !r.ok && !podeLiberar;
            return r;
        };
        conferir();
        $('ptDoc').addEventListener('change', () => { preencher(porDoc($('ptDoc').value)); conferir(); });
        $('ptNome').addEventListener('change', () => {
            if (!pessoa || norm(pessoa.nome) !== norm($('ptNome').value)) {
                const p = pessoas.find((x) => norm(x.nome) === norm($('ptNome').value));
                if (p) preencher(p);
            }
            conferir();
        });
        $('ptAtiv').onchange = conferir;
        $('ptTipo').onchange = () => { if ($('ptTipo').value === 'PRESTADOR' && $('ptAtiv').value === 'VISITA') $('ptAtiv').value = 'SERVICO'; conferir(); };
        $('ptForm').onsubmit = async (e) => {
            e.preventDefault();
            const v = (id) => String($(id).value || '').trim();
            const nome = v('ptNome').toUpperCase(), doc = v('ptDoc');
            if (!nome) { U.toast('Informe o nome.', 'aviso'); $('ptNome').focus(); return; }
            if (!doc) { U.toast('Informe o documento.', 'aviso'); $('ptDoc').focus(); return; }
            const dd = U.valida.onlyDigits(doc);
            if (dd.length === 11 && doc.replace(/[\d.\-\s]/g, '') === '' && !U.valida.cpf(dd)) { U.toast('CPF inválido. Confira os números.', 'aviso'); $('ptDoc').focus(); return; }
            const placa = v('ptPlaca').toUpperCase().replace(/[^A-Z0-9]/g, '');
            if (placa && !U.valida.placa(placa)) { U.toast('Placa inválida (use ABC1234 ou ABC1D23).', 'aviso'); $('ptPlaca').focus(); return; }
            const r = conferir();
            const just = v('ptJust');
            if (!r.ok) {
                if (!podeLiberar) { U.toast('Entrada bloqueada pelos documentos.', 'erro'); return; }
                if (!just) { U.toast('Escreva a justificativa da liberação.', 'aviso'); $('ptJust').focus(); return; }
            }
            $('ptOk').disabled = true;
            const quem = ctx.nomeUsuario();
            const agora = U.agoraBR();
            if (!pessoa) {
                pessoa = {
                    id: F.novoIdRegistro('PE'), nome, documento: dd.length === 11 ? U.valida.fmtCpf(dd) : doc.toUpperCase(), tipo: v('ptTipo'),
                    empresa: v('ptEmp').toUpperCase(), telefone: '', docs: [], bloqueado: false, criadoEm: agora, criadoPor: quem
                };
                const o1 = await ctx.enfileirar({ tipo: 'salvar', colecao: 'pessoas', dados: pessoa, base: null, resumo: 'Cadastro de ' + nome });
                if (!o1) { $('ptOk').disabled = false; return; }
            }
            const visita = {
                id: F.novoIdRegistro('VI'), numero: null, pessoaId: pessoa.id, nome, documento: pessoa.documento, tipo: v('ptTipo'), atividade: v('ptAtiv'),
                empresa: v('ptEmp').toUpperCase(), setorDestino: v('ptSetor').toUpperCase(), autorizadoPor: v('ptAut').toUpperCase(),
                placa: placa ? U.valida.fmtPlaca(placa) : '', motivo: v('ptMotivo'), entrada: agora, entradaPor: quem, saida: null, fotos: [],
                docsOk: r.ok, pendencias: r.bloqueios.slice(), liberadoPor: r.ok ? '' : quem, justificativa: r.ok ? '' : just, status: 'DENTRO', origem: 'campo'
            };
            // o número do crachá sai na hora do envio (servidor ou maior + 1), para dois celulares sem sinal não repetirem
            const o2 = await ctx.enfileirar({ tipo: 'salvar', colecao: 'visitas', dados: visita, base: null, numerar: 'visitas', resumo: 'Entrada de ' + nome });
            if (!o2) { $('ptOk').disabled = false; return; }
            U.toast(`Entrada de ${nome} registrada.`, 'ok');
            dentro(ctx);
        };
    }

    (C.tarefas = C.tarefas || []).push({
        id: 'portaria', papel: 'portaria', modulo: 'portaria',
        titulo: 'Portaria', descricao: 'Entrada e saída de visitantes, prestadores e motoristas.',
        abrir: dentro
    });
})();
