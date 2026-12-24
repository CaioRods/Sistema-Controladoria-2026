/* =====================================================================
 * Solquio — painel do dono do SaaS (pages/superadmin.html)
 *
 * Empresas (status, plano, valor, uso), MRR, inadimplência, chamados,
 * pedidos de demonstração (leads), acessos do suporte, avisos de cobrança
 * com erro e preços dos planos. Ações passam por /api/super/acao e ficam
 * registradas (super_acoes). Só para quem está em platform_admins.
 * Sem servidor (prévia) ou com ?demo=1: dados de exemplo.
 * Desenvolvido por Caio Victor Rodrigues.
 * ===================================================================== */
(function () {
    'use strict';
    const $ = (id) => document.getElementById(id);
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const brl = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
    const dataBR = (v) => { if (!v) return '---'; const s = String(v); if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s.split('-').reverse().join('/'); const d = new Date(s); return isNaN(d) ? '---' : d.toLocaleDateString('pt-BR'); };
    const dataHora = (v) => { const d = new Date(v); return isNaN(d) ? '---' : d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }); };
    const client = () => window.supabaseClient || null;
    const C = () => window.AW && window.AW.conta;
    const toast = (m, t) => { const el = $('awsMsg'); if (!el) return; el.hidden = false; el.className = 'awp-msg ' + (t === 'err' ? 'erro' : t === 'ok' ? 'ok' : 'info'); el.textContent = m; clearTimeout(toast.t); toast.t = setTimeout(() => { el.hidden = true; }, 6000); };

    const ST = { teste: ['Teste', 'info'], ativo: ['Ativa', 'ok'], atrasado: ['Atrasada', 'warn'], somente_leitura: ['Somente leitura', 'danger'], suspenso: ['Suspensa', 'danger'] };
    const ST_CH = { aberto: ['Aberto', 'info'], em_andamento: ['Em andamento', 'warn'], aguardando_cliente: ['Aguardando cliente', 'red'], resolvido: ['Resolvido', 'ok'], fechado: ['Fechado', ''] };
    const ST_LEAD = ['novo', 'contatado', 'demo_agendada', 'piloto', 'ganho', 'perdido'];
    const chip = (m, k) => { const s = m[k] || [k || '---', '']; return `<span class="awp-chip ${s[1]}">${esc(s[0])}</span>`; };
    const ui = { d: null, aba: 'empresas', sel: null, q: '', st: '', exemplo: false, novo: false, criada: null };

    function exemplo() {
        const h = new Date(); const d = (n) => { const x = new Date(h); x.setDate(x.getDate() + n); return x.toISOString().slice(0, 10); };
        const e = (id, slug, nome, status, plano, ass, valor, extra) => Object.assign({ id, slug, nome, status, plano, assinatura: ass, valor, usuarios: Math.round(valor / 120) || 3, em_atraso: 0, criado_em: d(-60), email: 'contato@' + slug + '.com.br', cnpj: '11222333000181' }, extra || {});
        const empresas = [
            e('w', 'wilson', 'Cliente fundador', 'ativo', 'corporativo', 'isenta', 7900, { isento: true, travado: true, usuarios: 64 }),
            e('a', 'graos-vale', 'Grãos do Vale', 'ativo', 'profissional', 'ativa', 3490),
            e('b', 'laticinios-serra', 'Laticínios Serra', 'atrasado', 'profissional', 'vencida', 3490, { vencida_desde: d(-12), em_atraso: 3490 }),
            e('c', 'embalagens-sul', 'Embalagens Sul', 'ativo', 'essencial', 'ativa', 1490),
            e('f', 'quimica-norte', 'Química Norte', 'teste', 'profissional', 'teste', 3490, { teste_ate: d(6) }),
            e('g', 'cd-leste', 'CD Leste Logística', 'somente_leitura', 'essencial', 'vencida', 1490, { vencida_desde: d(-23), em_atraso: 2980 })
        ];
        return {
            exemplo: true, empresas,
            metricas: { total: 6, por_status: { teste: 1, ativo: 3, atrasado: 1, somente_leitura: 1, suspenso: 0 }, isentas: 1, pagantes: 4, mrr: 9960, arr: 119520, mrr_em_teste: 3490, inadimplencia: 6470, inadimplencia_pct: 65, ticket_medio: 2490 },
            planos: (window.AWPublico && window.AWPublico.PLANOS_PADRAO) || [],
            chamados: [{ id: 102, tenant_id: 'f', assunto: 'Como importar fornecedores pela planilha?', categoria: 'duvida', prioridade: 'normal', status: 'aberto', criado_em: h.toISOString(), descricao: 'Tenho 800 fornecedores no ERP.', mensagens: [] },
                { id: 99, tenant_id: 'b', assunto: 'Boleto não chegou', categoria: 'financeiro', prioridade: 'alta', status: 'em_andamento', criado_em: d(-1) + 'T14:00:00', descricao: 'Não recebemos o boleto de dezembro.', mensagens: [] }],
            leads: [{ id: 31, nome: 'Marcos Lima', empresa: 'Frigorífico Oeste', email: 'marcos@exemplo.com.br', telefone: '(11) 90000-0000', interesse: 'piloto', unidades: '2 a 3', status: 'novo', criado_em: h.toISOString(), mensagem: '30 caminhões por dia, ERP TOTVS.' },
                { id: 30, nome: 'Paula Reis', empresa: 'Atacado Central', email: 'paula@exemplo.com.br', interesse: 'demonstracao', unidades: '1', status: 'demo_agendada', criado_em: d(-2) + 'T09:00:00' }],
            acessos: [{ tenant_id: 'f', admin_email: 'voce@fornecedor', motivo: 'Chamado 102', inicio: d(-1) + 'T10:00:00', fim: d(-1) + 'T10:30:00' }],
            eventos_com_erro: []
        };
    }

    // Sem o servidor (variáveis do Vercel ausentes): lê as empresas direto do banco.
    // As regras da 004 deixam o dono do sistema ver todas e entrar/criar pelas funções
    // platform_entrar_empresa e platform_criar_empresa.
    async function carregarDireto() {
        const c = client();
        if (!c || !c.auth) return false;
        try {
            const s = await c.auth.getSession();
            if (!s || !s.data || !s.data.session) return false;
            const dono = await c.rpc('is_platform_admin');
            if (dono.error || dono.data !== true) return false;
            const r = await c.from('tenants').select('id, slug, nome, cnpj, status, plano, teste_ate, criado_em, marca, padrao').order('nome');
            if (r.error) return false;
            const empresas = (r.data || []).map(t => ({ id: t.id, slug: t.slug, nome: t.nome, cnpj: t.cnpj, status: t.status, plano: t.plano, teste_ate: t.teste_ate,
                criado_em: t.criado_em, padrao: t.padrao, travado: t.padrao, isento: t.padrao, assinatura: t.padrao ? 'isenta' : '---', valor: 0, usuarios: 0, cor: (t.marca || {}).cor || '', logo: (t.marca || {}).logoUrl || '' }));
            const ps = {}; empresas.forEach(e => { ps[e.status] = (ps[e.status] || 0) + 1; });
            ui.d = { empresas, metricas: { total: empresas.length, por_status: ps, isentas: empresas.filter(e => e.isento).length }, planos: [], chamados: [], leads: [], acessos: [], eventos_com_erro: [] };
            return true;
        } catch (e) { return false; }
    }

    async function carregar() {
        const demo = /[?&]demo=1\b/.test(location.search);
        ui.direto = false;
        if (!demo) {
            try { ui.d = await C().api('/api/super/painel'); ui.exemplo = false; return; }
            catch (e) {
                if (await carregarDireto()) {
                    ui.exemplo = false; ui.direto = true;
                    ui.motivo = 'Conectado direto ao banco: dá para ver, entrar e criar empresas. Cobrança, chamados e demonstrações aparecem quando as variáveis do Supabase estiverem no Vercel.';
                    return;
                }
                ui.motivo = /Entre no sistema/.test(e.message) ? 'Entre com a conta de dono do sistema para ver os dados reais.' : 'Servidor indisponível (' + e.message + '). Mostrando dados de exemplo.';
            }
        } else ui.motivo = 'Modo demonstração: dados de exemplo.';
        ui.d = exemplo(); ui.exemplo = true;
    }

    const slugDe = (nome) => String(nome || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .replace(/\b(ltda|me|epp|s\/?a|eireli|industria|comercio)\b/g, ' ')
        .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24).replace(/-+$/, '') || 'empresa';

    // Ações pelo banco (sem o servidor)
    async function acaoDireta(corpo) {
        const c = client();
        if (corpo.acao === 'suporte') {
            const emp = (ui.d.empresas || []).find(x => String(x.id) === String(corpo.tenant_id));
            if (!emp) throw new Error('Empresa não encontrada.');
            const r = await c.rpc('platform_entrar_empresa', { p_slug: emp.padrao ? null : emp.slug });
            if (r.error) throw new Error(r.error.message);
            return { ok: true, url: '/pages/home.html' + (emp.padrao ? '' : '?suporte=' + encodeURIComponent(emp.slug)) };
        }
        if (corpo.acao === 'criar_empresa') {
            const senha = String(corpo.senha || '');
            if (senha.length < 8 || !/[A-Za-z]/.test(senha) || !/\d/.test(senha)) throw new Error('A senha precisa ter pelo menos 8 caracteres, com letras e números.');
            if (!/^[A-Za-z0-9._-]{3,30}$/.test(corpo.usuario || '')) throw new Error('Usuário: 3 a 30 letras, números, ponto, hífen ou sublinhado, sem espaço.');
            if (String(corpo.empresa || '').trim().length < 2) throw new Error('Informe o nome da empresa.');
            let slug = slugDe(corpo.empresa);
            const usados = new Set((ui.d.empresas || []).map(e => e.slug));
            for (let i = 2; usados.has(slug) && i < 50; i++) slug = slugDe(corpo.empresa).slice(0, 21) + '-' + i;
            const dias = corpo.modalidade === 'piloto' ? 30 : 14;
            const r = await c.rpc('platform_criar_empresa', { p_slug: slug, p_nome: String(corpo.empresa).trim(), p_admin_usuario: corpo.usuario, p_admin_senha: senha, p_plano: corpo.plano || 'essencial', p_dias_teste: dias });
            if (r.error) throw new Error(/duplicate|unique/i.test(r.error.message) ? 'Já existe uma empresa ou usuário com esse nome.' : r.error.message);
            const ate = new Date(); ate.setDate(ate.getDate() + dias);
            return { ok: true, slug, usuario: corpo.usuario, modalidade: corpo.modalidade || 'teste', teste_ate: ate.toISOString().slice(0, 10) };
        }
        throw new Error('Esta ação precisa das variáveis do Supabase no Vercel (SUPABASE_SERVICE_ROLE_KEY).');
    }

    function kpis() {
        const m = ui.d.metricas || {}; const ps = m.por_status || {};
        return `<div class="awc-kpis seis">
            <div class="awc-kpi"><span>MRR</span><b>${brl(m.mrr)}</b><small>ARR ${brl(m.arr)}</small></div>
            <div class="awc-kpi"><span>Pagantes</span><b>${esc(m.pagantes || 0)}</b><small>ticket médio ${brl(m.ticket_medio)}</small></div>
            <div class="awc-kpi"><span>Em teste</span><b>${esc(ps.teste || 0)}</b><small>potencial ${brl(m.mrr_em_teste)}/mês</small></div>
            <div class="awc-kpi"><span>Inadimplência</span><b style="color:var(--danger)">${brl(m.inadimplencia)}</b><small>${esc(m.inadimplencia_pct || 0)}% do MRR</small></div>
            <div class="awc-kpi"><span>Atrasadas / leitura</span><b>${esc((ps.atrasado || 0) + ' / ' + (ps.somente_leitura || 0))}</b><small>suspensas: ${esc(ps.suspenso || 0)}</small></div>
            <div class="awc-kpi"><span>Empresas</span><b>${esc(m.total || 0)}</b><small>isentas: ${esc(m.isentas || 0)}</small></div>
        </div>`;
    }

    function abas() {
        const n = (a) => (ui.d[a] || []).length;
        const abertos = (ui.d.chamados || []).filter(c => !['resolvido', 'fechado'].includes(c.status)).length;
        const novos = (ui.d.leads || []).filter(l => l.status === 'novo').length;
        const lista = [['empresas', 'Empresas', n('empresas')], ['chamados', 'Chamados', abertos], ['leads', 'Demonstrações', novos], ['acessos', 'Acessos do suporte', n('acessos')], ['cobranca', 'Avisos de cobrança', n('eventos_com_erro')], ['planos', 'Planos e preços', n('planos')]];
        return `<div class="aws-abas">${lista.map(([k, r, c]) => `<button data-aba="${k}" class="${ui.aba === k ? 'on' : ''}">${esc(r)}${c ? `<span class="n">${esc(c)}</span>` : ''}</button>`).join('')}</div>`;
    }

    const nomeEmpresa = (id) => { const e = (ui.d.empresas || []).find(x => x.id === id); return e ? e.nome : '---'; };

    function telaEmpresas() {
        const q = ui.q.toLowerCase();
        const lista = (ui.d.empresas || []).filter(e => (!ui.st || e.status === ui.st) && (!q || [e.nome, e.slug, e.cnpj, e.email].join(' ').toLowerCase().includes(q)));
        const linhas = lista.map(e => `<tr data-sel="${esc(e.id)}" class="${ui.sel === e.id ? 'sel' : ''}" style="cursor:pointer">
            <td><span style="display:inline-flex;align-items:center;gap:8px">${e.logo && /^\/[A-Za-z0-9/_.-]+$/.test(e.logo) ? `<img src="${esc(e.logo)}" alt="" width="26" height="26" style="border-radius:6px">` : `<span style="width:26px;height:26px;border-radius:6px;display:inline-block;background:${/^#[0-9a-f]{6}$/i.test(e.cor || '') ? e.cor : 'var(--border-strong)'}"></span>`}<span><b>${esc(e.nome)}</b><br><small style="color:var(--text-muted)">${esc(e.slug)}</small></span></span></td><td>${chip(ST, e.status)}${e.travado ? ' <i class="fas fa-lock" title="Status travado pelo dono" style="color:var(--text-faint)"></i>' : ''}</td>
            <td>${esc(e.plano)}</td><td>${esc(e.assinatura || '---')}</td><td class="num">${e.isento ? 'Isenta' : brl(e.valor)}</td><td class="num">${esc(e.usuarios || 0)}</td>
            <td class="num" style="${e.em_atraso ? 'color:var(--danger);font-weight:600' : ''}">${e.em_atraso ? brl(e.em_atraso) : '---'}</td><td>${e.teste_ate ? dataBR(e.teste_ate) : '---'}</td>
            <td class="num"><button class="awp-btn sec sm" data-acao="entrar" data-id="${esc(e.id)}" title="Entrar na empresa (acesso de suporte registrado)"><i class="fas fa-right-to-bracket"></i> Entrar</button></td></tr>`).join('');
        const sel = (ui.d.empresas || []).find(e => e.id === ui.sel);
        return `<div class="aws-barra"><input id="awsBusca" placeholder="Buscar empresa, código, CNPJ ou e-mail" value="${esc(ui.q)}">
            <select id="awsSt"><option value="">Todas as situações</option>${Object.keys(ST).map(k => `<option value="${k}"${ui.st === k ? ' selected' : ''}>${esc(ST[k][0])}</option>`).join('')}</select>
            <button class="awp-btn sm" data-acao="nova-empresa"><i class="fas fa-plus"></i> Nova empresa</button></div>
            <div class="aws-lado"><div class="aws-grade-wrap"><table class="awc-tab"><thead><tr><th>Empresa</th><th>Situação</th><th>Plano</th><th>Assinatura</th><th class="num">Mensalidade</th><th class="num">Usuários</th><th class="num">Em atraso</th><th>Teste até</th><th></th></tr></thead>
            <tbody>${linhas || '<tr><td colspan="9"><div class="awc-vazio">Nenhuma empresa.</div></td></tr>'}</tbody></table></div>
            <div class="aws-det">${ui.novo ? formNova() : sel ? detalheEmpresa(sel) : '<div class="awc-bloco l12"><div class="awc-vazio"><i class="fas fa-hand-pointer"></i>Escolha uma empresa para ver os detalhes e as ações.</div></div>'}</div></div>`;
    }

    function formNova() {
        const planos = (ui.d.planos || []).length ? ui.d.planos : [{ id: 'essencial', nome: 'Essencial' }, { id: 'profissional', nome: 'Profissional' }, { id: 'corporativo', nome: 'Corporativo' }];
        const c = ui.criada;
        const campo = (id, rot, attrs) => `<div class="awp-campo"><label for="${id}">${rot}</label><input id="${id}" ${attrs || ''}></div>`;
        return `<div class="awc-bloco l12"><div class="awc-bloco-cab"><i class="fas fa-building-circle-check"></i> Nova empresa</div><div class="awc-bloco-corpo" style="display:grid;gap:8px">
            ${c ? `<div class="awp-msg ok">Empresa criada. Código da empresa: <b>${esc(c.slug)}</b> · administrador: <b>${esc(c.usuario)}</b> · ${esc(c.modalidade)} até ${dataBR(c.teste_ate)}. Passe o código, o usuário e a senha ao cliente.</div>` : ''}
            <form id="awsNovaForm" autocomplete="off" style="display:grid;gap:8px">
            ${campo('awsNEmpresa', 'Nome da empresa', 'required minlength="2" maxlength="120"')}
            ${campo('awsNCnpj', 'CNPJ', 'required inputmode="numeric" maxlength="18" placeholder="00.000.000/0000-00"')}
            ${campo('awsNSetor', 'Setor (opcional)', 'maxlength="80" placeholder="Ex.: alimentos, logística"')}
            ${campo('awsNResp', 'Responsável', 'required minlength="3" maxlength="120"')}
            ${campo('awsNEmail', 'E-mail do responsável', 'type="email" required')}
            ${campo('awsNTel', 'Telefone (opcional)', 'maxlength="30"')}
            <h3 style="font-size:13px;margin:6px 0 0">Primeiro administrador</h3>
            ${campo('awsNUsuario', 'Usuário', 'required pattern="[A-Za-z0-9._-]{3,30}" placeholder="Ex.: admin"')}
            ${campo('awsNSenha', 'Senha inicial', 'type="password" required minlength="8" autocomplete="new-password" placeholder="8+ caracteres, letras e números"')}
            <div class="awc-acoes"><select id="awsNPlano" style="padding:6px">${planos.map(p => `<option value="${esc(p.id)}"${p.id === 'profissional' ? ' selected' : ''}>${esc(p.nome)}</option>`).join('')}</select>
                <select id="awsNModal" style="padding:6px"><option value="teste">Teste grátis</option><option value="piloto">Piloto</option></select></div>
            <p class="awc-nota">A empresa começa em teste, sem cobrança. O administrador aceita os termos de uso no primeiro acesso.</p>
            <div class="awc-acoes"><button type="submit" class="awp-btn sm"><i class="fas fa-check"></i> Criar empresa</button><button type="button" class="awp-btn sec sm" data-acao="cancelar-nova">Fechar</button></div>
            </form></div></div>`;
    }

    function detalheEmpresa(e) {
        const planos = ui.d.planos || [];
        return `<div class="awc-bloco l12"><div class="awc-bloco-cab"><i class="fas fa-building"></i> ${esc(e.nome)}</div><div class="awc-bloco-corpo">
            <div class="awc-linha"><span>Código</span><b>${esc(e.slug)}</b></div>
            <div class="awc-linha"><span>CNPJ</span><b>${esc(e.cnpj || '---')}</b></div>
            <div class="awc-linha"><span>Responsável</span><b>${esc(e.responsavel || '---')}</b></div>
            <div class="awc-linha"><span>E-mail</span><b>${esc(e.email || '---')}</b></div>
            <div class="awc-linha"><span>Criada em</span><b>${dataBR(e.criado_em)}</b></div>
            <div class="awc-linha"><span>Pago (90 dias)</span><b>${brl(e.pago_total)}</b></div>
            ${e.vencida_desde ? `<div class="awc-linha"><span>Em atraso desde</span><b style="color:var(--danger)">${dataBR(e.vencida_desde)}</b></div>` : ''}
            <h3 style="font-size:13px;margin:14px 0 6px">Situação</h3>
            <div class="awp-campo"><select id="awsNovoSt">${Object.keys(ST).map(k => `<option value="${k}"${e.status === k ? ' selected' : ''}>${esc(ST[k][0])}</option>`).join('')}</select></div>
            <label class="awp-check" style="margin:6px 0"><input type="checkbox" id="awsTravar"${e.travado ? ' checked' : ''}> <span>Travar (a régua automática não muda)</span></label>
            <div class="awp-campo"><input id="awsMotivo" placeholder="Motivo (obrigatório, fica registrado)"></div>
            <div class="awc-acoes" style="margin-top:6px"><button class="awp-btn sm" data-acao="status">Aplicar situação</button></div>
            <h3 style="font-size:13px;margin:14px 0 6px">Plano</h3>
            <div class="awc-acoes"><select id="awsPlano" style="padding:6px">${planos.map(p => `<option value="${esc(p.id)}"${e.plano === p.id ? ' selected' : ''}>${esc(p.nome)}</option>`).join('')}</select>
                <input id="awsValor" type="number" min="0" step="10" placeholder="Valor (vazio = tabela)" style="width:150px;padding:6px"><button class="awp-btn sec sm" data-acao="plano">Trocar plano</button></div>
            <h3 style="font-size:13px;margin:14px 0 6px">Teste e isenção</h3>
            <div class="awc-acoes"><input id="awsDias" type="number" min="1" max="90" value="7" style="width:70px;padding:6px"><button class="awp-btn sec sm" data-acao="estender_teste">Estender teste (dias)</button>
                <button class="awp-btn sec sm" data-acao="isentar" data-isento="${e.isento ? '0' : '1'}">${e.isento ? 'Remover isenção' : 'Isentar'}</button></div>
            <h3 style="font-size:13px;margin:14px 0 6px">Suporte</h3>
            <div class="awc-acoes"><button class="awp-btn sm" data-acao="suporte"><i class="fas fa-headset"></i> Entrar como suporte</button></div>
            <p class="awc-nota">O acesso de suporte fica registrado com o motivo e aparece para o administrador da empresa.</p>
            ${e.slug === 'wilson' || e.padrao ? '' : `<h3 style="font-size:13px;margin:14px 0 6px">Excluir empresa</h3>
            ${e.exclusao_em ? `<div class="awc-linha"><span>Exclusão pedida para</span><b style="color:var(--danger)">${dataBR(e.exclusao_em)}</b></div>` : ''}
            <div class="awc-acoes"><input id="awsExcluirSlug" autocomplete="off" placeholder="Digite ${esc(e.slug)} para confirmar" style="width:200px;padding:6px">
                <button class="awp-btn perigo sm" data-acao="excluir"><i class="fas fa-trash-can"></i> Excluir dados agora</button></div>
            <p class="awc-nota">Apaga de forma definitiva todos os dados da empresa (precisa da migração 014). Ficam só faturas, assinatura, avisos de cobrança e aceites. Cancela a assinatura no Asaas antes.</p>`}
        </div></div>`;
    }

    function telaChamados() {
        const linhas = (ui.d.chamados || []).map(c => `<tr data-ch="${esc(c.id)}" class="${ui.selCh === c.id ? 'sel' : ''}" style="cursor:pointer"><td>#${esc(c.id)}</td><td>${esc(nomeEmpresa(c.tenant_id))}</td><td class="quebra">${esc(c.assunto)}</td><td>${esc(c.categoria)}</td><td>${esc(c.prioridade)}</td><td>${chip(ST_CH, c.status)}</td><td>${dataHora(c.criado_em)}</td></tr>`).join('');
        const c = (ui.d.chamados || []).find(x => x.id === ui.selCh);
        const msgs = c ? [{ de: 'cliente', nome: c.aberto_por_nome || 'Cliente', texto: c.descricao, em: c.criado_em }].concat(c.mensagens || []) : [];
        return `<div class="aws-lado"><div class="aws-grade-wrap"><table class="awc-tab"><thead><tr><th>Nº</th><th>Empresa</th><th>Assunto</th><th>Categoria</th><th>Prioridade</th><th>Situação</th><th>Aberto</th></tr></thead>
            <tbody>${linhas || '<tr><td colspan="7"><div class="awc-vazio">Nenhum chamado.</div></td></tr>'}</tbody></table></div>
            <div class="aws-det">${c ? `<div class="awc-bloco l12"><div class="awc-bloco-cab"><i class="fas fa-life-ring"></i> #${esc(c.id)} ${esc(c.assunto)}</div><div class="awc-bloco-corpo" style="display:grid;gap:10px">
                ${c.categoria === 'exclusao_dados' ? '<div class="awp-msg erro">Pedido de exclusão de dados: confirme por escrito com o administrador, garanta a exportação e conclua em até 30 dias.</div>' : ''}
                <div class="awc-msgs">${msgs.filter(x => x.texto).map(x => `<div class="${x.de === 'suporte' ? 'suporte' : ''}"><small>${esc(x.de === 'suporte' ? 'Suporte' : x.nome || 'Cliente')} · ${dataHora(x.em)}</small>${esc(x.texto)}</div>`).join('')}</div>
                <div class="awp-campo"><textarea id="awsResp" placeholder="Resposta ao cliente" style="width:100%;min-height:90px;padding:8px;border:1px solid var(--border-strong);border-radius:3px;background:var(--bg-input);color:var(--text-main)"></textarea></div>
                <div class="awc-acoes"><select id="awsChSt" style="padding:6px">${Object.keys(ST_CH).map(k => `<option value="${k}"${(c.status === 'aberto' ? 'aguardando_cliente' : c.status) === k ? ' selected' : ''}>${esc(ST_CH[k][0])}</option>`).join('')}</select>
                    <button class="awp-btn sm" data-acao="responder">Responder</button><button class="awp-btn sec sm" data-acao="suporte-ch">Entrar na empresa</button></div>
            </div></div>` : '<div class="awc-bloco l12"><div class="awc-vazio">Escolha um chamado.</div></div>'}</div></div>`;
    }

    function telaLeads() {
        const linhas = (ui.d.leads || []).map(l => `<tr><td>${dataHora(l.criado_em)}</td><td><b>${esc(l.empresa)}</b><br><small style="color:var(--text-muted)">${esc(l.setor || '')} ${l.unidades ? '· ' + esc(l.unidades) + ' unid.' : ''}</small></td>
            <td>${esc(l.nome)}<br><a href="mailto:${esc(l.email)}">${esc(l.email)}</a> ${esc(l.telefone || '')}</td><td>${esc(l.interesse)}</td><td class="quebra">${esc(l.mensagem || '')}</td>
            <td><select data-lead="${esc(l.id)}" style="padding:4px">${ST_LEAD.map(s => `<option${l.status === s ? ' selected' : ''}>${s}</option>`).join('')}</select></td></tr>`).join('');
        return `<div class="aws-grade-wrap"><table class="awc-tab"><thead><tr><th>Quando</th><th>Empresa</th><th>Contato</th><th>Interesse</th><th>Mensagem</th><th>Etapa</th></tr></thead>
            <tbody>${linhas || '<tr><td colspan="6"><div class="awc-vazio">Nenhum pedido de demonstração.</div></td></tr>'}</tbody></table></div>`;
    }

    function telaAcessos() {
        const linhas = (ui.d.acessos || []).map(a => `<tr><td>${dataHora(a.inicio)}</td><td>${dataHora(a.fim)}</td><td>${esc(nomeEmpresa(a.tenant_id))}</td><td>${esc(a.admin_email || '---')}</td><td class="quebra">${esc(a.motivo)}</td></tr>`).join('');
        return `<div class="aws-grade-wrap"><table class="awc-tab"><thead><tr><th>Início</th><th>Até</th><th>Empresa</th><th>Quem</th><th>Motivo</th></tr></thead><tbody>${linhas || '<tr><td colspan="5"><div class="awc-vazio">Nenhum acesso registrado.</div></td></tr>'}</tbody></table></div>`;
    }

    function telaCobranca() {
        const linhas = (ui.d.eventos_com_erro || []).map(e => `<tr><td>${dataHora(e.recebido_em)}</td><td>${esc(e.evento)}</td><td>${esc(nomeEmpresa(e.tenant_id))}</td><td>${esc(e.tentativas)}</td><td class="quebra">${esc(e.erro)}</td></tr>`).join('');
        return `<p class="awc-nota" style="margin:0 0 8px">Avisos do Asaas que não foram aplicados (empresa não encontrada ou falha). O Asaas reenvia os que falharam; os demais exigem conferência manual.</p>
            <div class="aws-grade-wrap"><table class="awc-tab"><thead><tr><th>Recebido</th><th>Evento</th><th>Empresa</th><th>Tentativas</th><th>Erro</th></tr></thead><tbody>${linhas || '<tr><td colspan="5"><div class="awc-vazio"><i class="fas fa-circle-check"></i>Nenhum aviso com erro.</div></td></tr>'}</tbody></table></div>`;
    }

    function telaPlanos() {
        const linhas = (ui.d.planos || []).map(p => `<tr><td><b>${esc(p.nome)}</b><br><small style="color:var(--text-muted)">${esc(p.id)}</small></td>
            <td class="num"><input type="number" step="10" min="0" data-preco="${esc(p.id)}" value="${esc(p.preco_mensal)}" style="width:110px;padding:4px;text-align:right"></td>
            <td class="num">${brl(p.preco_implantacao)}</td><td>${esc(p.limites && p.limites.usuarios != null ? p.limites.usuarios : 'ilimitado')} / ${esc(p.limites && p.limites.docas != null ? p.limites.docas : 'ilimitado')} / ${esc(p.limites && p.limites.unidades || 1)}</td>
            <td>${esc((p.modulos || []).length)} módulos</td></tr>`).join('');
        return `<p class="awc-nota" style="margin:0 0 8px">O preço vale para novas assinaturas e trocas de plano. Assinaturas existentes mantêm o valor até você trocar o plano da empresa. Limites e módulos: edite na tabela "planos" do Supabase.</p>
            <div class="aws-grade-wrap"><table class="awc-tab"><thead><tr><th>Plano</th><th class="num">Mensalidade</th><th class="num">Implantação</th><th>Usuários / docas / unidades</th><th>Módulos</th></tr></thead><tbody>${linhas}</tbody></table></div>
            <div class="awc-acoes" style="margin-top:10px"><button class="awp-btn sm" data-acao="salvar-precos">Salvar preços</button></div>`;
    }

    function desenhar() {
        const raiz = $('awsApp');
        if (!raiz || !ui.d) return;
        const corpo = { empresas: telaEmpresas, chamados: telaChamados, leads: telaLeads, acessos: telaAcessos, cobranca: telaCobranca, planos: telaPlanos }[ui.aba]();
        raiz.innerHTML = `${ui.exemplo || ui.direto ? `<div class="awp-msg info" style="margin-bottom:12px">${esc(ui.motivo || 'Dados de exemplo.')}</div>` : ''}${kpis()}${abas()}${corpo}`;
        const b = $('awsBusca');
        if (b) b.addEventListener('input', () => { ui.q = b.value; const pos = b.selectionStart; desenhar(); const nb = $('awsBusca'); if (nb) { nb.focus(); nb.setSelectionRange(pos, pos); } });
        const s = $('awsSt'); if (s) s.addEventListener('change', () => { ui.st = s.value; desenhar(); });
    }

    async function acao(corpo) {
        if (ui.exemplo) { toast('Modo de exemplo: nada foi alterado.', 'info'); return null; }
        try { const r = ui.direto ? await acaoDireta(corpo) : await C().api('/api/super/acao', corpo); toast('Feito.', 'ok'); return r; }
        catch (e) { toast(e.message, 'err'); return null; }
    }

    function ligar() {
        const raiz = $('awsApp');
        raiz.addEventListener('click', async (e) => {
            const ab = e.target.closest('[data-aba]');
            if (ab) { ui.aba = ab.getAttribute('data-aba'); desenhar(); return; }
            const btn = e.target.closest('[data-acao]');
            if (btn && btn.getAttribute('data-acao') === 'nova-empresa') { ui.novo = true; ui.criada = null; desenhar(); const n = $('awsNEmpresa'); if (n) n.focus(); return; }
            if (btn && btn.getAttribute('data-acao') === 'cancelar-nova') { ui.novo = false; ui.criada = null; desenhar(); return; }
            if (btn && btn.getAttribute('data-acao') === 'entrar') { await entrarSuporte(btn.getAttribute('data-id')); return; }
            const tr = e.target.closest('tr[data-sel]');
            if (tr) { ui.sel = tr.getAttribute('data-sel'); ui.novo = false; desenhar(); return; }
            const ch = e.target.closest('tr[data-ch]');
            if (ch) { ui.selCh = Number(ch.getAttribute('data-ch')) || ch.getAttribute('data-ch'); desenhar(); return; }
            const b = e.target.closest('[data-acao]');
            if (!b) return;
            const a = b.getAttribute('data-acao');
            const motivo = ($('awsMotivo') && $('awsMotivo').value.trim()) || '';
            const tid = ui.sel;
            if (a === 'status') { if (await acao({ acao: 'status', tenant_id: tid, status: $('awsNovoSt').value, travar: $('awsTravar').checked, motivo })) recarregar(); }
            else if (a === 'plano') { if (await acao({ acao: 'plano', tenant_id: tid, plano_id: $('awsPlano').value, valor_mensal: $('awsValor').value, motivo })) recarregar(); }
            else if (a === 'estender_teste') { if (await acao({ acao: 'estender_teste', tenant_id: tid, dias: $('awsDias').value, motivo })) recarregar(); }
            else if (a === 'excluir') {
                const conf = (($('awsExcluirSlug') && $('awsExcluirSlug').value) || '').trim().toLowerCase();
                const emp = (ui.d.empresas || []).find(x => String(x.id) === String(tid)) || {};
                if (!conf || conf !== String(emp.slug || '').toLowerCase()) return toast('Digite o código da empresa exatamente para confirmar.', 'warn');
                if (await acao({ acao: 'excluir', tenant_id: tid, confirmar_slug: conf, motivo })) { toast('Dados da empresa excluídos.', 'ok'); recarregar(); }
            }
            else if (a === 'isentar') { const m = motivo || prompt('Motivo da alteração de isenção:'); if (m && await acao({ acao: 'isentar', tenant_id: tid, isento: b.getAttribute('data-isento') === '1', motivo: m })) recarregar(); }
            else if (a === 'suporte' || a === 'suporte-ch') {
                const c = a === 'suporte-ch' ? (ui.d.chamados || []).find(x => x.id === ui.selCh) : null;
                const alvo = c ? c.tenant_id : tid;
                const m = prompt('Motivo do acesso de suporte (fica visível para a empresa):', c ? `Chamado #${c.id}: ${c.assunto}` : '');
                if (!m) return;
                const r = await acao({ acao: 'suporte', tenant_id: alvo, motivo: m, chamado_id: c ? c.id : null });
                if (r && r.url) { try { sessionStorage.setItem('aw_suporte', (r.url.split('suporte=')[1] || '')); } catch (er) { /* segue */ } location.href = r.url; }
            } else if (a === 'responder') {
                const txt = $('awsResp').value.trim();
                if (!txt) return;
                if (ui.exemplo) return toast('Modo de exemplo: nada foi enviado.', 'info');
                const r = await client().rpc('chamado_mensagem', { p_id: ui.selCh, p_texto: txt, p_status: $('awsChSt').value });
                if (r.error) return toast(r.error.message, 'err');
                toast('Resposta enviada.', 'ok'); recarregar();
            } else if (a === 'salvar-precos') {
                if (ui.exemplo) return toast('Modo de exemplo: nada foi alterado.', 'info');
                const campos = Array.from(raiz.querySelectorAll('[data-preco]'));
                for (const c of campos) {
                    const r = await client().from('planos').update({ preco_mensal: Number(c.value), atualizado_em: new Date().toISOString() }).eq('id', c.getAttribute('data-preco'));
                    if (r.error) return toast(r.error.message, 'err');
                }
                toast('Preços salvos.', 'ok'); recarregar();
            }
        });
        raiz.addEventListener('submit', async (e) => {
            if (e.target.id !== 'awsNovaForm') return;
            e.preventDefault();
            const v = (id) => ($(id) ? $(id).value.trim() : '');
            const corpo = { acao: 'criar_empresa', empresa: v('awsNEmpresa'), cnpj: v('awsNCnpj'), setor: v('awsNSetor'), responsavel: v('awsNResp'),
                email: v('awsNEmail'), telefone: v('awsNTel'), usuario: v('awsNUsuario'), senha: $('awsNSenha').value, plano: v('awsNPlano'), modalidade: v('awsNModal') };
            const bt = e.target.querySelector('button[type="submit"]'); if (bt) bt.disabled = true;
            const r = await acao(corpo);
            if (bt) bt.disabled = false;
            if (r && r.ok) { ui.criada = r; await carregar(); const nova = (ui.d.empresas || []).find(x => x.slug === r.slug); if (nova) ui.sel = nova.id; desenhar(); }
        });
        raiz.addEventListener('change', async (e) => {
            const s = e.target.closest('select[data-lead]');
            if (!s) return;
            if (ui.exemplo) return toast('Modo de exemplo: nada foi alterado.', 'info');
            const r = await client().from('leads').update({ status: s.value, atualizado_em: new Date().toISOString() }).eq('id', Number(s.getAttribute('data-lead')));
            toast(r.error ? r.error.message : 'Etapa atualizada.', r.error ? 'err' : 'ok');
        });
    }

    async function entrarSuporte(tid) {
        const emp = (ui.d.empresas || []).find(x => String(x.id) === String(tid));
        const m = prompt('Entrar em ' + (emp ? emp.nome : 'empresa') + '. Motivo do acesso (fica registrado e visível para a empresa):', 'Atendimento ao cliente');
        if (!m) return;
        const r = await acao({ acao: 'suporte', tenant_id: tid, motivo: m });
        if (r && r.url) { try { sessionStorage.setItem('aw_suporte', (r.url.split('suporte=')[1] || '')); } catch (er) { /* segue */ } location.href = r.url; }
    }

    async function recarregar() { await carregar(); desenhar(); }

    async function iniciar() {
        if (!$('awsApp')) return;
        if (window.AWPublico) window.AWPublico.aplicarTema();
        ligar();
        $('awsApp').innerHTML = '<div class="awc-vazio"><i class="fas fa-spinner fa-spin"></i>Carregando...</div>';
        await recarregar();
        const at = $('awsAtualizar'); if (at) at.addEventListener('click', recarregar);
        const sair = $('awsSair');
        if (sair) sair.addEventListener('click', async () => {
            try { if (window.AWAuth && window.AWAuth.signOut) await window.AWAuth.signOut(); else if (client()) await client().auth.signOut(); } catch (e) { /* segue */ }
            try { sessionStorage.clear(); } catch (e) { /* segue */ }
            location.href = '/pages/login.html';
        });
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar); else iniciar();
})();
