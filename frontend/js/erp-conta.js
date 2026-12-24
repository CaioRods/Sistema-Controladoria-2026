/* =====================================================================
 * Controladoria — área do cliente (assinatura, faturas, dados, suporte)
 *
 * 1. Faixa no topo do sistema conforme AWTenant.status:
 *      teste (dias que faltam) · atrasado · somente_leitura · suspenso
 *    e "modo suporte" quando o dono do SaaS está atendendo a empresa.
 * 2. Tela "Minha assinatura" (administrador): plano, uso x limites, trocar
 *    plano (Asaas), faturas, cancelar a assinatura, exportar todos os dados
 *    (JSON completo; listas também em CSV), pedir e cancelar a exclusão dos
 *    dados, documentos aceitos, acessos do suporte.
 *    Cancelar, exportar tudo e excluir usam /api/conta (migração 014); sem
 *    ela, a exportação cai para as listas e a exclusão vira um chamado.
 * 3. Tela "Ajuda e suporte" (todos): abrir e acompanhar chamados para o
 *    fornecedor do sistema.
 * Usada na home (telas em AW.extras.views) e em pages/conta.html.
 * Sem a migração 006 ou sem conexão: mostra aviso e dados de exemplo.
 * Desenvolvido por Caio Victor Rodrigues.
 * ===================================================================== */
(function () {
    'use strict';
    window.AW = window.AW || {};
    const $ = (id) => document.getElementById(id);
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const brl = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
    const dataBR = (v) => { if (!v) return '---'; const s = String(v); if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s.split('-').reverse().join('/'); const d = new Date(s); return isNaN(d) ? '---' : d.toLocaleDateString('pt-BR'); };
    const dataHora = (v) => { const d = new Date(v); return isNaN(d) ? '---' : d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }); };
    const bytes = (n) => n >= 1048576 ? (n / 1048576).toFixed(1).replace('.', ',') + ' MB' : n >= 1024 ? Math.round(n / 1024) + ' KB' : (n || 0) + ' B';
    const client = () => window.supabaseClient || null;
    const produto = () => (window.AW_PRODUTO && window.AW_PRODUTO.nome) || 'Controladoria';
    const comTempo = (p, ms) => Promise.race([Promise.resolve(p), new Promise((_, r) => setTimeout(() => r(new Error('o servidor não respondeu')), ms || 8000))]);
    const naHome = () => !!document.querySelector('main.content-area');
    const demoAtivo = () => /[?&]demo=1\b/.test(location.search) || !!(window.AWDemo && window.AWDemo.active);
    function toast(m, t) {
        try { if (AW.toast) return AW.toast(m, t); } catch (e) { /* sem aviso da casca */ }
        let el = $('awcToast');
        if (!el) { el = document.createElement('div'); el.id = 'awcToast'; el.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:4000;max-width:360px'; document.body.appendChild(el); }
        const d = document.createElement('div');
        d.className = 'awp-msg ' + (t === 'err' || t === 'danger' ? 'erro' : t === 'ok' ? 'ok' : 'info');
        d.style.cssText = 'margin-top:8px;box-shadow:0 4px 12px rgba(0,0,0,.15)';
        d.textContent = m;
        el.appendChild(d);
        setTimeout(() => d.remove(), 5000);
    }

    const STATUS = {
        teste: { rot: 'Em teste', chip: 'info' },
        ativo: { rot: 'Ativa', chip: 'ok' },
        atrasado: { rot: 'Pagamento em atraso', chip: 'warn' },
        somente_leitura: { rot: 'Somente leitura', chip: 'danger' },
        suspenso: { rot: 'Suspensa', chip: 'danger' }
    };
    const FATURA = { PENDING: ['Em aberto', 'info'], OVERDUE: ['Vencida', 'danger'], RECEIVED: ['Paga', 'ok'], CONFIRMED: ['Paga', 'ok'], RECEIVED_IN_CASH: ['Paga', 'ok'], REFUNDED: ['Estornada', ''], DELETED: ['Cancelada', ''] };
    const CATEGORIAS = { duvida: 'Dúvida', erro: 'Erro no sistema', melhoria: 'Sugestão de melhoria', financeiro: 'Financeiro', exportacao: 'Exportação de dados', exclusao_dados: 'Exclusão de dados', outro: 'Outro' };
    const ST_CHAMADO = { aberto: ['Aberto', 'info'], em_andamento: ['Em andamento', 'warn'], aguardando_cliente: ['Aguardando você', 'red'], resolvido: ['Resolvido', 'ok'], fechado: ['Fechado', ''] };

    const diasAte = (iso) => { if (!iso) return null; const fim = new Date(String(iso).slice(0, 10) + 'T00:00:00'); const h = new Date(); h.setHours(0, 0, 0, 0); return Math.round((fim - h) / 86400000); };
    const ehAdmin = () => { const u = window.loggedUser || {}; return u.role === 'admin' || window.isAdmin === true; };

    // =================================================================
    // 1. Faixa no topo
    // =================================================================
    function tenantAtual() { return window.AWTenant || null; }
    function modoSuporte() {
        const q = new URLSearchParams(location.search).get('suporte');
        if (q) { try { sessionStorage.setItem('aw_suporte', q); } catch (e) { /* sem sessão */ } }
        try { return sessionStorage.getItem('aw_suporte'); } catch (e) { return null; }
    }
    function faixaHtml(t) {
        const linkConta = naHome() ? '#" data-awc-abrir="minha-assinatura' : '/pages/conta.html';
        const sup = modoSuporte();
        if (sup && t && t.isSuperAdmin) {
            return { cls: 'suporte', html: `<i class="fas fa-headset awc-faixa-ico"></i><span>Modo suporte: você está atendendo <b>${esc(t.nome || sup)}</b>. Este acesso fica registrado e visível para a empresa.</span>
                <span class="awc-faixa-acoes"><button data-awc-sair-suporte><i class="fas fa-right-from-bracket"></i> Sair do suporte</button></span>` };
        }
        if (!t || !t.status) return null;
        const adm = ehAdmin();
        const acao = (txt) => adm ? `<a class="forte" href="${linkConta}"><span>${esc(txt)}</span></a>` : '';
        if (t.status === 'teste') {
            const d = diasAte(t.teste_ate || (t.raw && t.raw.teste_ate));
            if (d == null) return null;
            try { if (sessionStorage.getItem('aw_faixa_teste_x') === String(d)) return null; } catch (e) { /* segue */ }
            return { cls: 'teste', html: `<i class="fas fa-flask awc-faixa-ico"></i><span><b>Período de teste:</b> ${d <= 0 ? 'termina hoje' : `faltam ${d} dia${d === 1 ? '' : 's'}`}. ${adm ? 'Escolha um plano para continuar sem interrupção.' : 'Fale com o administrador da empresa.'}</span>
                <span class="awc-faixa-acoes">${acao('Escolher plano')}<button class="awc-faixa-x" data-awc-fechar="${d}" title="Esconder até amanhã" aria-label="Esconder aviso"><i class="fas fa-xmark"></i></button></span>` };
        }
        if (t.status === 'atrasado') return { cls: 'atrasado', html: `<i class="fas fa-triangle-exclamation awc-faixa-ico"></i><span><b>Há uma fatura em atraso.</b> Com 20 dias de atraso o sistema passa para somente leitura. ${adm ? '' : 'Avise o administrador da empresa.'}</span><span class="awc-faixa-acoes">${acao('Ver faturas')}</span>` };
        if (t.status === 'somente_leitura') return { cls: 'somente_leitura', html: `<i class="fas fa-lock awc-faixa-ico"></i><span><b>Somente leitura:</b> dá para consultar e exportar, mas não gravar. ${adm ? 'Regularize a assinatura para liberar.' : 'Avise o administrador da empresa.'}</span><span class="awc-faixa-acoes">${acao('Regularizar')}</span>` };
        if (t.status === 'suspenso') return { cls: 'suspenso', html: `<i class="fas fa-ban awc-faixa-ico"></i><span><b>Acesso suspenso.</b> Os dados continuam guardados. ${adm ? 'Regularize para voltar a usar ou exporte os dados.' : 'Fale com o administrador da empresa.'}</span><span class="awc-faixa-acoes">${acao('Regularizar')}</span>` };
        return null;
    }
    function desenharFaixa() {
        const f = faixaHtml(tenantAtual());
        let el = $('awcFaixa');
        if (!f) { if (el) el.remove(); return; }
        if (!el) {
            el = document.createElement('div');
            el.id = 'awcFaixa';
            el.setAttribute('role', 'status');
            const alvo = document.querySelector('main.content-area') || document.querySelector('.awc-pagina') || document.body;
            alvo.insertBefore(el, alvo.firstChild);
            el.addEventListener('click', async (e) => {
                const x = e.target.closest('[data-awc-fechar]');
                if (x) { try { sessionStorage.setItem('aw_faixa_teste_x', x.getAttribute('data-awc-fechar')); } catch (er) { /* segue */ } el.remove(); return; }
                const ab = e.target.closest('[data-awc-abrir]');
                if (ab) { e.preventDefault(); abrirTela(ab.getAttribute('data-awc-abrir')); return; }
                if (e.target.closest('[data-awc-sair-suporte]')) sairSuporte();
            });
        }
        el.className = 'awc-faixa ' + f.cls;
        el.innerHTML = f.html;
    }
    async function sairSuporte() {
        try {
            const sb = client();
            if (sb) await comTempo(sb.rpc('platform_entrar_empresa', { p_slug: null }), 6000);
            await api('/api/super/acao', { acao: 'sair_suporte', tenant_id: (tenantAtual() || {}).id }).catch(() => {});
        } catch (e) { /* segue para o painel */ }
        try { sessionStorage.removeItem('aw_suporte'); } catch (e) { /* segue */ }
        location.href = '/pages/superadmin.html';
    }
    function abrirTela(v) {
        const a = $('awxMenu-' + v);
        if (a) { a.click(); return; }
        if (typeof window.navTo === 'function' && AW.extras && AW.extras.views && AW.extras.views[v]) { try { window.navTo(v); return; } catch (e) { /* segue */ } }
        location.href = '/pages/conta.html';
    }
    function ligarTenant() {
        desenharFaixa();
        const t = tenantAtual();
        if (t && t.ready && typeof t.ready.then === 'function') t.ready.then(desenharFaixa, () => {});
        if (t && typeof t.on === 'function') { try { t.on('mudou', desenharFaixa); } catch (e) { /* sem eventos */ } }
    }
    document.addEventListener('aw:tenant', desenharFaixa);

    // =================================================================
    // Acesso aos dados
    // =================================================================
    async function token() {
        const sb = client();
        if (!sb) return null;
        try { const r = await comTempo(sb.auth.getSession(), 5000); return r && r.data && r.data.session ? r.data.session.access_token : null; } catch (e) { return null; }
    }
    async function api(url, corpo) {
        const tk = await token();
        if (!tk) throw new Error('Entre no sistema para continuar.');
        const r = await comTempo(fetch(url, { method: corpo ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + tk }, body: corpo ? JSON.stringify(corpo) : undefined }), 20000);
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.erro || ('O servidor respondeu ' + r.status));
        return j;
    }

    function exemplo() {
        const hoje = new Date();
        const d = (n) => { const x = new Date(hoje); x.setDate(x.getDate() + n); return x.toISOString().slice(0, 10); };
        const planos = (window.AWPublico && window.AWPublico.PLANOS_PADRAO) || [
            { id: 'essencial', nome: 'Essencial', preco_mensal: 1490, limites: { usuarios: 15, docas: 4, unidades: 1 } },
            { id: 'profissional', nome: 'Profissional', preco_mensal: 3490, limites: { usuarios: 50, docas: 12, unidades: 1 }, destaque: true },
            { id: 'corporativo', nome: 'Corporativo', preco_mensal: 7900, preco_a_partir: true, limites: { usuarios: null, docas: null, unidades: 3 } }];
        return {
            exemplo: true,
            info: {
                tenant: { slug: 'demo', nome: 'Empresa Demonstração', status: 'teste', plano: 'profissional', teste_ate: d(9), razao_social: 'Empresa Demonstração Ltda', cnpj: '11222333000181', email_contato: 'financeiro@exemplo.com.br' },
                admin: true,
                assinatura: { plano_id: 'profissional', status: 'teste', valor_mensal: 3490, proximo_vencimento: d(9), tem_asaas: false },
                plano: planos[1], uso: { usuarios: 18, listas: 27, bytes: 7340032, gravacoes_30d: 4120 }
            },
            planos,
            faturas: [
                { asaas_payment_id: 'pay_ex1', valor: 3490, vencimento: d(9), status: 'PENDING', forma: 'UNDEFINED', link: '#' },
                { asaas_payment_id: 'pay_ex0', valor: 3490, vencimento: d(-21), status: 'RECEIVED', forma: 'PIX', pago_em: d(-22), link: '#' }],
            chamados: [
                { id: 102, assunto: 'Como importar fornecedores pela planilha?', categoria: 'duvida', prioridade: 'normal', status: 'aguardando_cliente', criado_em: hoje.toISOString(), mensagens: [{ de: 'cliente', nome: 'Ana', texto: 'Tenho 800 fornecedores no ERP.', em: hoje.toISOString() }, { de: 'suporte', nome: 'Suporte', texto: 'Use Cadastros > Importar e o modelo de planilha. Mandei o passo a passo por e-mail.', em: hoje.toISOString() }] },
                { id: 97, assunto: 'Impressora da portaria cortando o comprovante', categoria: 'erro', prioridade: 'alta', status: 'resolvido', criado_em: d(-5) + 'T10:00:00', mensagens: [] }],
            acessos: [{ admin_email: 'suporte@fornecedor', motivo: 'Chamado 97: conferir configuração de impressão', inicio: d(-5) + 'T10:20:00', fim: d(-5) + 'T10:45:00' }],
            aceites: [
                { documento: 'termos', versao: '2026-12-23', aceito_em: d(-5) + 'T09:00:00', email: 'ana@exemplo.com.br', ip: '200.0.0.1' },
                { documento: 'privacidade', versao: '2026-12-23', aceito_em: d(-5) + 'T09:00:00', email: 'ana@exemplo.com.br', ip: '200.0.0.1' },
                { documento: 'dpa', versao: '2026-12-23', aceito_em: d(-5) + 'T09:00:00', email: 'ana@exemplo.com.br', ip: '200.0.0.1' }]
        };
    }

    async function carregar() {
        if (demoAtivo()) return exemplo();
        const sb = client();
        if (!sb) return Object.assign(exemplo(), { motivo: 'Sem conexão com o servidor.' });
        if (!(await token())) return { semLogin: true };
        try {
            const r = await comTempo(sb.rpc('minha_assinatura'), 8000);
            if (r.error) throw r.error;
            const [pl, fa, ch, ac, ace] = await Promise.all([
                sb.from('planos').select('*').eq('ativo', true).order('ordem'),
                sb.from('faturas').select('*').order('vencimento', { ascending: false }).limit(36),
                sb.from('chamados_suporte').select('*').order('criado_em', { ascending: false }).limit(100),
                sb.from('suporte_acessos').select('*').order('inicio', { ascending: false }).limit(50),
                sb.from('termos_aceites').select('documento, versao, aceito_em, email, ip').order('aceito_em', { ascending: false }).limit(50)
            ]);
            let ciclo = null;
            try { const c = await comTempo(sb.rpc('comercial_situacao'), 6000); if (!c.error) ciclo = c.data || null; } catch (e) { /* sem a 014: segue sem */ }
            return { info: r.data || {}, planos: pl.data || [], faturas: fa.data || [], chamados: ch.data || [], acessos: ac.data || [], aceites: ace.data || [], ciclo };
        } catch (e) {
            const m = String((e && e.message) || e);
            const semMigracao = /minha_assinatura|does not exist|schema cache|404/i.test(m);
            return Object.assign(exemplo(), { motivo: semMigracao ? 'A parte comercial ainda não foi ativada no servidor (migração 006).' : 'Não foi possível falar com o servidor: ' + m });
        }
    }

    // =================================================================
    // 2. Minha assinatura
    // =================================================================
    const ui = { dados: null, raiz: null, chamadoSel: null };

    function barraUso(rot, usado, limite, fmt) {
        const pct = limite ? Math.min(100, Math.round((usado / limite) * 100)) : 0;
        const cls = pct >= 100 ? 'cheio' : pct >= 80 ? 'alto' : '';
        return `<div class="awc-uso"><div class="awc-uso-cab"><b>${esc(rot)}</b><span>${esc(fmt ? fmt(usado) : usado)} ${limite ? 'de ' + esc(fmt ? fmt(limite) : limite) : '(sem limite)'}</span></div>
            <div class="awc-barra"><i class="${cls}" style="width:${limite ? pct : 4}%"></i></div></div>`;
    }

    function htmlConta(d) {
        const info = d.info || {}; const t = info.tenant || {}; const a = info.assinatura || {}; const uso = info.uso || {};
        const plano = info.plano || (d.planos || []).find(p => p.id === (a.plano_id || t.plano)) || {};
        const lim = t.limites && Object.keys(t.limites).length ? t.limites : (plano.limites || {});
        const st = STATUS[t.status] || { rot: t.status || '---', chip: '' };
        const valor = a.valor_mensal != null ? a.valor_mensal : plano.preco_mensal;
        const dTeste = t.status === 'teste' ? diasAte(t.teste_ate) : null;
        const aviso = d.exemplo ? `<div class="awp-msg info" style="margin-bottom:12px"><i class="fas fa-circle-info"></i> ${esc(d.motivo || 'Dados de exemplo (modo demonstração).')}</div>` : '';
        const adm = info.admin !== false;
        if (!adm) {
            return `${aviso}<div class="awc-bloco l12"><div class="awc-bloco-corpo"><b>Situação da empresa:</b> <span class="awp-chip ${st.chip}">${esc(st.rot)}</span>
                <p class="awc-nota">Os detalhes da assinatura ficam com o administrador da empresa. Para dúvidas sobre o sistema, use "Ajuda e suporte".</p></div></div>`;
        }
        const planosHtml = (d.planos || []).map(p => {
            const atual = p.id === (a.plano_id || t.plano);
            const corp = p.id === 'corporativo';
            const btn = atual ? `<button class="awp-btn sec sm" disabled>Plano atual</button>`
                : corp ? `<button class="awp-btn sec sm" data-awc-acao="corporativo">Falar com o comercial</button>`
                : `<button class="awp-btn sm" data-awc-plano="${esc(p.id)}">${a.tem_asaas ? 'Trocar para este' : 'Assinar este'}</button>`;
            const l = p.limites || {};
            return `<div class="awc-plano${atual ? ' atual' : ''}"><b>${esc(p.nome)}</b><div class="preco">${p.preco_a_partir ? '<small>a partir de</small> ' : ''}${brl(p.preco_mensal)}<small>/mês</small></div>
                <div class="lim">${l.usuarios == null ? 'Usuários ilimitados' : l.usuarios + ' usuários'} · ${l.docas == null ? 'docas ilimitadas' : l.docas + ' docas'} · ${l.unidades || 1} unidade(s)</div>${btn}</div>`;
        }).join('');
        const fat = (d.faturas || []).map(f => {
            const s = FATURA[f.status] || [f.status || '---', ''];
            const aberta = ['PENDING', 'OVERDUE'].includes(f.status);
            return `<tr><td>${dataBR(f.vencimento)}</td><td class="num">${brl(f.valor)}</td><td><span class="awp-chip ${s[1]}">${esc(s[0])}</span></td>
                <td>${esc(f.forma === 'UNDEFINED' ? 'Boleto, Pix ou cartão' : (f.forma || '---'))}</td><td>${f.pago_em ? dataBR(f.pago_em) : '---'}</td>
                <td>${f.link ? `<a class="awp-btn ${aberta ? '' : 'sec '}sm" href="${esc(f.link)}" target="_blank" rel="noopener noreferrer">${aberta ? 'Pagar' : 'Ver'}</a>` : ''}</td></tr>`;
        }).join('');
        const acessos = (d.acessos || []).map(x => `<tr><td>${dataHora(x.inicio)}</td><td>${dataHora(x.fim)}</td><td>${esc(x.admin_email || 'Suporte')}</td><td class="quebra">${esc(x.motivo)}</td></tr>`).join('');
        const DOC = { termos: 'Termos de Uso', privacidade: 'Política de Privacidade', dpa: 'Acordo de Tratamento de Dados' };
        const aceites = (d.aceites || []).map(x => `<tr><td><a href="/pages/${esc(x.documento)}.html" target="_blank" rel="noopener">${esc(DOC[x.documento] || x.documento)}</a></td><td>${esc(x.versao)}</td><td>${dataHora(x.aceito_em)}</td><td>${esc(x.email || '---')}</td><td>${esc(x.ip || '---')}</td></tr>`).join('');

        return `${aviso}
        <div class="awc-kpis">
            <div class="awc-kpi"><span>Situação</span><b><span class="awp-chip ${st.chip}">${esc(st.rot)}</span></b><small>${dTeste != null ? (dTeste <= 0 ? 'teste termina hoje' : `teste até ${dataBR(t.teste_ate)} (${dTeste} dia${dTeste === 1 ? '' : 's'})`) : (a.isento ? 'isenta de cobrança' : esc(t.nome || ''))}</small></div>
            <div class="awc-kpi"><span>Plano</span><b>${esc(plano.nome || t.plano || '---')}</b><small>${a.status ? 'assinatura: ' + esc(a.status) : ''}</small></div>
            <div class="awc-kpi"><span>Mensalidade</span><b>${a.isento ? 'Isenta' : brl(valor)}</b><small>${plano.preco_a_partir ? 'valor negociado' : 'boleto, Pix ou cartão'}</small></div>
            <div class="awc-kpi"><span>Próximo vencimento</span><b>${dataBR(a.proximo_vencimento)}</b><small>${a.vencida_desde ? 'em atraso desde ' + dataBR(a.vencida_desde) : 'em dia'}</small></div>
        </div>
        <div class="awc-grade">
            <div class="awc-bloco l8"><div class="awc-bloco-cab"><i class="fas fa-layer-group"></i> Plano${a.isento ? '' : ' e troca de plano'}</div>
                <div class="awc-bloco-corpo"><div class="awc-planos">${planosHtml}</div>
                <p class="awc-nota">A cobrança é feita pelo Asaas: você paga a fatura por boleto, Pix ou cartão na página dele. Nenhum dado de cartão passa pelo ${esc(produto())}. Subir de plano vale na hora; para descer, o uso precisa caber no plano novo.</p></div></div>
            <div class="awc-bloco l4"><div class="awc-bloco-cab"><i class="fas fa-gauge"></i> Uso x limites</div><div class="awc-bloco-corpo">
                ${barraUso('Usuários ativos', uso.usuarios || 0, lim.usuarios)}
                ${barraUso('Espaço ocupado', uso.bytes || 0, null, bytes)}
                <div class="awc-linha"><span>Listas de dados</span><b>${esc(uso.listas || 0)}</b></div>
                <div class="awc-linha"><span>Gravações (30 dias)</span><b>${esc((uso.gravacoes_30d || 0).toLocaleString('pt-BR'))}</b></div>
                <div class="awc-linha"><span>Docas no plano</span><b>${lim.docas == null ? 'Ilimitadas' : esc(lim.docas)}</b></div>
                <div class="awc-linha"><span>Unidades no plano</span><b>${esc(lim.unidades || 1)}</b></div>
            </div></div>
            <div class="awc-bloco l12"><div class="awc-bloco-cab"><i class="fas fa-file-invoice-dollar"></i> Faturas</div>
                ${fat ? `<div style="overflow:auto"><table class="awc-tab"><thead><tr><th>Vencimento</th><th class="num">Valor</th><th>Situação</th><th>Forma</th><th>Pago em</th><th></th></tr></thead><tbody>${fat}</tbody></table></div>`
                      : `<div class="awc-vazio"><i class="fas fa-receipt"></i>Nenhuma fatura ainda. Ao assinar, a primeira cobrança vence no fim do teste.</div>`}
            </div>
            ${htmlCiclo(d)}
            <div class="awc-bloco"><div class="awc-bloco-cab"><i class="fas fa-database"></i> Seus dados</div><div class="awc-bloco-corpo">
                <p style="margin:0 0 10px">Os dados são da sua empresa. Exporte tudo quando quiser, inclusive em somente leitura ou suspensão.</p>
                <div class="awc-acoes"><button class="awp-btn sm" data-awc-acao="exportar-json"><i class="fas fa-file-code"></i> Exportar tudo (JSON)</button>
                    <button class="awp-btn sec sm" data-awc-acao="exportar-csv"><i class="fas fa-file-csv"></i> Exportar listas (CSV)</button></div>
                <p class="awc-nota">O JSON traz as listas, o histórico de alterações, o chat e todas as tabelas da empresa. O CSV traz só as listas, uma linha por campo.</p>
                ${htmlExclusao(d)}
            </div></div>
            <div class="awc-bloco"><div class="awc-bloco-cab"><i class="fas fa-file-signature"></i> Documentos aceitos</div>
                ${aceites ? `<div style="overflow:auto"><table class="awc-tab"><thead><tr><th>Documento</th><th>Versão</th><th>Aceito em</th><th>Por</th><th>IP</th></tr></thead><tbody>${aceites}</tbody></table></div>`
                          : `<div class="awc-vazio">Nenhum aceite registrado. <a href="/pages/termos.html" target="_blank" rel="noopener">Ler os documentos</a></div>`}
            </div>
            <div class="awc-bloco l12"><div class="awc-bloco-cab"><i class="fas fa-user-shield"></i> Acessos do suporte à sua empresa</div>
                ${acessos ? `<div style="overflow:auto"><table class="awc-tab"><thead><tr><th>Início</th><th>Até</th><th>Quem</th><th>Motivo</th></tr></thead><tbody>${acessos}</tbody></table></div>`
                          : `<div class="awc-vazio"><i class="fas fa-shield-halved"></i>Nenhum acesso do suporte registrado.</div>`}
            </div>
        </div>`;
    }

    // ------------------------------------------- ciclo: cancelar e excluir
    const cicloDe = (d) => (d && d.ciclo) || {};
    function htmlCiclo(d) {
        const info = d.info || {}; const a = info.assinatura || {};
        const c = cicloDe(d); const ca = c.assinatura || {};
        if (!a.status || a.isento) return '';
        if (a.status === 'cancelada' || ca.status === 'cancelada') {
            const fim = ca.fim_em;
            const dFim = fim ? diasAte(fim) : null;
            return `<div class="awc-bloco"><div class="awc-bloco-cab"><i class="fas fa-ban"></i> Assinatura cancelada</div><div class="awc-bloco-corpo">
                <p style="margin:0 0 8px">${fim && dFim != null && dFim >= 0
                    ? `O acesso continua normal até <b>${dataBR(fim)}</b>. Depois o sistema fica em somente leitura: dá para consultar e exportar.`
                    : 'O sistema está em somente leitura: dá para consultar e exportar os dados.'}</p>
                ${ca.cancelada_em ? `<p class="awc-nota">Cancelada em ${dataHora(ca.cancelada_em)}${ca.cancelamento_motivo ? ' · motivo: ' + esc(ca.cancelamento_motivo) : ''}.</p>` : ''}
                <p class="awc-nota">Para voltar, escolha um plano acima: uma assinatura nova é criada.</p></div></div>`;
        }
        return `<div class="awc-bloco"><div class="awc-bloco-cab"><i class="fas fa-door-open"></i> Encerrar a assinatura</div><div class="awc-bloco-corpo">
            <p style="margin:0 0 10px">Você pode cancelar quando quiser, sem ligar para ninguém. Nenhuma nova cobrança é gerada e o acesso continua até o fim do período já pago.</p>
            <div class="awc-acoes"><button class="awp-btn sec sm" data-awc-acao="cancelar-assinatura"><i class="fas fa-circle-xmark"></i> Cancelar assinatura</button></div></div></div>`;
    }
    function htmlExclusao(d) {
        const c = cicloDe(d);
        if (c.padrao) return '<p class="awc-nota" style="margin-top:10px">Esta é a empresa principal do sistema: a exclusão dos dados é feita só pelo suporte.</p>';
        if (c.exclusao_em) {
            return `<div class="awp-msg erro" style="margin-top:10px"><i class="fas fa-triangle-exclamation"></i> Exclusão definitiva agendada para <b>${dataBR(c.exclusao_em)}</b>. Exporte o que precisar até lá.</div>
                <div class="awc-acoes" style="margin-top:8px"><button class="awp-btn sm" data-awc-acao="exclusao-cancelar"><i class="fas fa-rotate-left"></i> Desistir da exclusão</button></div>`;
        }
        return `<p class="awc-nota">Se pedir a exclusão, os dados são apagados de forma definitiva 30 dias depois do pedido (dá para desistir até lá). Ficam só faturas, assinatura e aceites, exigidos por lei.</p>
            <div class="awc-acoes" style="margin-top:10px"><button class="awp-btn perigo sm" data-awc-acao="exclusao"><i class="fas fa-trash-can"></i> Pedir exclusão dos dados</button></div>`;
    }

    function cancelarAssinaturaTela() {
        const d = ui.dados || {};
        const a = (d.info || {}).assinatura || {};
        const m = modal({
            titulo: 'Cancelar a assinatura',
            corpo: `<p style="margin:0 0 10px">Ao cancelar, nenhuma nova cobrança é gerada. O acesso continua normal até o fim do período já pago${a.proximo_vencimento ? ' (próximo vencimento: ' + dataBR(a.proximo_vencimento) + ')' : ''}; depois o sistema fica em somente leitura e você continua podendo consultar e exportar.</p>
                <div class="awp-campo"><label>Por que você está cancelando?</label><textarea id="awcCancMotivo" maxlength="1000" placeholder="Ex.: preço, falta de um recurso, encerramos a operação..."></textarea></div>`,
            botoes: `<button class="awp-btn perigo" id="awcCancOk"><i class="fas fa-circle-xmark"></i> Confirmar cancelamento</button>`
        });
        m.el.querySelector('#awcCancOk').addEventListener('click', async () => {
            const motivo = m.el.querySelector('#awcCancMotivo').value.trim();
            if (motivo.length < 3) return toast('Conte o motivo do cancelamento.', 'warn');
            if (d.exemplo) { m.fechar(); return toast('Modo demonstração: nada foi cancelado.', 'warn'); }
            const b = m.el.querySelector('#awcCancOk'); b.disabled = true;
            try {
                const r = await api('/api/conta?acao=cancelar', { motivo });
                m.fechar();
                toast(r.fim_em ? `Assinatura cancelada. Acesso normal até ${dataBR(r.fim_em)}.` : 'Assinatura cancelada.', 'ok');
                montar(ui.raiz);
            } catch (e) {
                b.disabled = false;
                if (/014|chamado/i.test(e.message)) {
                    m.fechar();
                    novoChamado({ categoria: 'financeiro', assunto: 'Cancelamento da assinatura', descricao: 'Solicito o cancelamento da assinatura. Motivo: ' + motivo, aviso: esc(e.message) });
                } else toast(e.message, 'err');
            }
        });
    }

    function pedirExclusaoTela() {
        const d = ui.dados || {};
        const t = (d.info || {}).tenant || {};
        const m = modal({
            titulo: 'Pedir a exclusão dos dados da empresa',
            corpo: `<div class="awp-msg erro">Os dados serão apagados de forma definitiva 30 dias depois deste pedido e não podem ser recuperados. Exporte tudo antes. Até lá, dá para desistir nesta mesma tela.</div>
                <div class="awp-campo"><label>Motivo</label><textarea id="awcExcMotivo" maxlength="1000"></textarea></div>
                <div class="awp-campo"><label>Digite o código da empresa (${esc(t.slug || 'código')}) para confirmar</label><input id="awcExcSlug" autocomplete="off"></div>`,
            botoes: `<button class="awp-btn perigo" id="awcExcOk"><i class="fas fa-trash-can"></i> Agendar exclusão</button>`
        });
        m.el.querySelector('#awcExcOk').addEventListener('click', async () => {
            const motivo = m.el.querySelector('#awcExcMotivo').value.trim();
            const slug = m.el.querySelector('#awcExcSlug').value.trim().toLowerCase();
            if (motivo.length < 3) return toast('Conte o motivo do pedido.', 'warn');
            if (!slug || slug !== String(t.slug || '').toLowerCase()) return toast('Confirmação incorreta: digite o código da empresa.', 'warn');
            if (d.exemplo) { m.fechar(); return toast('Modo demonstração: nada foi agendado.', 'warn'); }
            const b = m.el.querySelector('#awcExcOk'); b.disabled = true;
            try {
                const r = await api('/api/conta?acao=exclusao', { operacao: 'pedir', motivo, confirmar_slug: slug });
                m.fechar();
                toast(`Exclusão agendada para ${dataBR(r.exclusao_em)}. Enviamos a confirmação por e-mail.`, 'ok');
                montar(ui.raiz);
            } catch (e) {
                b.disabled = false;
                if (/014|chamado/i.test(e.message)) { m.fechar(); pedirExclusao(); }
                else toast(e.message, 'err');
            }
        });
    }

    async function desistirExclusao() {
        if ((ui.dados || {}).exemplo) return toast('Modo demonstração: nada foi alterado.', 'warn');
        try {
            await api('/api/conta?acao=exclusao', { operacao: 'cancelar' });
            toast('Pedido de exclusão cancelado. Nada foi apagado.', 'ok');
            montar(ui.raiz);
        } catch (e) { toast(e.message, 'err'); }
    }

    async function trocarPlano(id) {
        const d = ui.dados || {};
        if (d.exemplo) return toast('Modo demonstração: a assinatura não é enviada ao Asaas.', 'warn');
        const p = (d.planos || []).find(x => x.id === id) || { nome: id };
        const info = d.info || {}; const t = info.tenant || {};
        const corpo = { plano: id };
        if (!t.cnpj) {
            const c = prompt('Informe o CNPJ da empresa para a cobrança e a nota fiscal:');
            if (!c) return;
            corpo.cnpj = c;
        }
        if (!confirm(`Confirmar o plano ${p.nome} por ${brl(p.preco_mensal)} por mês?\n\nA fatura é gerada pelo Asaas e você escolhe boleto, Pix ou cartão na página de pagamento.`)) return;
        try {
            toast('Falando com o sistema de cobrança...', 'info');
            const r = await api('/api/billing/assinar', corpo);
            toast(r.acao === 'criada' ? 'Assinatura criada.' : 'Plano alterado.', 'ok');
            if (r.link && confirm('Abrir a fatura para pagamento agora?')) window.open(r.link, '_blank', 'noopener');
            montar(ui.raiz);
        } catch (e) { toast(e.message, 'err'); }
    }

    // ------------------------------------------------- exportação
    async function todasAsListas() {
        const sb = client();
        if (!sb || (ui.dados && ui.dados.exemplo)) {
            // Exemplo / sem servidor: usa o que está carregado no navegador
            const out = [];
            for (let i = 0; i < localStorage.length; i++) {
                const k = localStorage.key(i);
                if (!/^(aw_|mapa_cego_)/.test(k) || /dark_mode|faixa|marca_cache|session/i.test(k)) continue;
                let v = localStorage.getItem(k); try { v = JSON.parse(v); } catch (e) { /* texto */ }
                out.push({ key: k, value: v, updated_at: null });
            }
            return out;
        }
        const r = await comTempo(sb.from('app_data').select('key, value, updated_at').order('key'), 30000);
        if (r.error) throw r.error;
        return r.data || [];
    }
    function baixar(nome, conteudo, tipo) {
        const blob = new Blob([conteudo], { type: tipo });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob); a.download = nome;
        document.body.appendChild(a); a.click();
        setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    }
    const SENSIVEL = /^(password|senha|firstLogin|token|access_token|refresh_token)$/i;
    function limpar(v) {
        if (Array.isArray(v)) return v.map(limpar);
        if (v && typeof v === 'object') { const o = {}; Object.keys(v).forEach(k => { if (!SENSIVEL.test(k)) o[k] = limpar(v[k]); }); return o; }
        return v;
    }
    function celula(v) {
        if (v == null) return '';
        let s = typeof v === 'object' ? JSON.stringify(v) : String(v);
        if (/^[=+\-@]/.test(s)) s = "'" + s; // evita fórmula ao abrir no Excel
        return /[";\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    }
    // Tabelas da empresa (014): pela API em páginas; sem a API, direto pelas funções do banco.
    const semMig = (e) => /does not exist|schema cache|could not find|PGRST202|42883/i.test(String((e && (e.code || '')) + ' ' + ((e && e.message) || e)));
    async function pedirExportacao(params) {
        try {
            return await api('/api/conta?acao=exportar&' + new URLSearchParams(params).toString());
        } catch (e) {
            const sb = client();
            if (!sb || /administrador/i.test(e.message)) throw e;
            const r = params.tabela
                ? await comTempo(sb.rpc('tenant_exportar_tabela', { p_tabela: params.tabela, p_pagina: Number(params.pagina), p_tamanho: Number(params.tamanho) }), 30000)
                : await comTempo(sb.rpc('tenant_exportar_indice'), 30000);
            if (r.error) { if (semMig(r.error)) return { legado: true }; throw r.error; }
            return r.data || {};
        }
    }
    async function tabelasDaEmpresa(aviso) {
        const ind = await pedirExportacao({ parte: 'indice' });
        if (!ind || ind.legado) return null;
        const tabelas = {};
        const lista = (ind.tabelas || []).filter(x => x && x.tabela && x.tabela !== 'app_data');
        for (let i = 0; i < lista.length; i++) {
            const nome = lista[i].tabela;
            aviso(`Exportando ${nome} (${i + 1} de ${lista.length})...`);
            const linhas = [];
            for (let p = 1; p <= 2000; p++) {
                const r = await pedirExportacao({ tabela: nome, pagina: p, tamanho: 500 });
                if (!r || r.legado) break;
                (r.linhas || []).forEach(x => linhas.push(x));
                if (r.fim || !(r.linhas || []).length) break;
            }
            tabelas[nome] = linhas;
        }
        return { empresa: ind.empresa || null, tabelas };
    }

    async function exportar(fmt) {
        try {
            toast('Preparando a exportação...', 'info');
            const listas = (await todasAsListas()).map(l => ({ lista: l.key, atualizado_em: l.updated_at, dados: limpar(l.value) }));
            const t = ((ui.dados || {}).info || {}).tenant || {};
            const carimbo = new Date().toISOString().slice(0, 10);
            const base = `${(t.slug || 'empresa')}-dados-${carimbo}`;
            if (fmt === 'json') {
                let extra = null;
                if (!(ui.dados && ui.dados.exemplo) && client()) {
                    try { extra = await tabelasDaEmpresa((m) => toast(m, 'info')); }
                    catch (e) { toast('As tabelas não puderam ser exportadas agora (' + e.message + '); seguem só as listas.', 'warn'); }
                }
                const pacote = { formato: 'controladoria-exportacao', versao: extra ? 2 : 1, produto: produto(), exportado_em: new Date().toISOString(),
                    empresa: (extra && extra.empresa) || { slug: t.slug, nome: t.nome, cnpj: t.cnpj }, listas };
                if (extra) pacote.tabelas = extra.tabelas;
                baixar(base + '.json', JSON.stringify(pacote, null, 2), 'application/json');
                toast(`Exportação pronta: ${listas.length} lista(s)${extra ? ' e ' + Object.keys(extra.tabelas).length + ' tabela(s)' : ''}.`, 'ok');
                return;
            } else {
                // Formato longo: uma linha por campo — abre em qualquer planilha
                const linhas = ['lista;registro;campo;valor'];
                listas.forEach(l => {
                    const arr = Array.isArray(l.dados) ? l.dados : [l.dados];
                    arr.forEach((reg, i) => {
                        if (reg && typeof reg === 'object' && !Array.isArray(reg)) Object.keys(reg).forEach(c => linhas.push([l.lista, i + 1, c, reg[c]].map(celula).join(';')));
                        else linhas.push([l.lista, i + 1, 'valor', reg].map(celula).join(';'));
                    });
                });
                baixar(base + '.csv', '\ufeff' + linhas.join('\r\n'), 'text/csv;charset=utf-8');
            }
            toast(`Exportação pronta: ${listas.length} lista(s).`, 'ok');
        } catch (e) { toast('Falha ao exportar: ' + e.message, 'err'); }
    }

    // ------------------------------------------------- modais
    function modal({ titulo, corpo, botoes }) {
        const fundo = document.createElement('div');
        fundo.className = 'awc-modal-fundo';
        fundo.innerHTML = `<div class="awc-modal awc" role="dialog" aria-modal="true" aria-label="${esc(titulo)}"><div class="awc-modal-cab">${esc(titulo)}<button data-fechar aria-label="Fechar"><i class="fas fa-xmark"></i></button></div>
            <div class="awc-modal-corpo">${corpo}</div><div class="awc-modal-pe">${botoes || ''}<button class="awp-btn sec" data-fechar>Fechar</button></div></div>`;
        document.body.appendChild(fundo);
        const fechar = () => fundo.remove();
        fundo.addEventListener('click', (e) => { if (e.target === fundo || e.target.closest('[data-fechar]')) fechar(); });
        document.addEventListener('keydown', function k(e) { if (e.key === 'Escape') { fechar(); document.removeEventListener('keydown', k); } });
        const primeiro = fundo.querySelector('input, select, textarea'); if (primeiro) setTimeout(() => primeiro.focus(), 30);
        return { el: fundo, fechar };
    }

    async function novoChamado(pre) {
        pre = pre || {};
        const m = modal({
            titulo: pre.titulo || 'Novo chamado para o suporte',
            corpo: `${pre.aviso ? `<div class="awp-msg erro">${pre.aviso}</div>` : ''}
                <div class="awp-campo"><label>Assunto</label><input id="awcChAssunto" maxlength="160" value="${esc(pre.assunto || '')}"></div>
                <div class="awp-campo"><label>Categoria</label><select id="awcChCat">${Object.keys(CATEGORIAS).map(k => `<option value="${k}"${k === (pre.categoria || 'duvida') ? ' selected' : ''}>${esc(CATEGORIAS[k])}</option>`).join('')}</select></div>
                <div class="awp-campo"><label>Prioridade</label><select id="awcChPri"><option value="baixa">Baixa</option><option value="normal" selected>Normal</option><option value="alta">Alta</option><option value="critica">Crítica (operação parada)</option></select></div>
                <div class="awp-campo"><label>Descreva o que aconteceu</label><textarea id="awcChDesc" maxlength="8000" placeholder="Tela, o que você fez, o que esperava e o que aconteceu.">${esc(pre.descricao || '')}</textarea></div>
                ${pre.confirmar ? `<div class="awp-campo"><label>${esc(pre.confirmar.rotulo)}</label><input id="awcChConf" autocomplete="off"></div>` : ''}`,
            botoes: `<button class="awp-btn" id="awcChEnviar"><i class="fas fa-paper-plane"></i> Enviar</button>`
        });
        m.el.querySelector('#awcChEnviar').addEventListener('click', async () => {
            const assunto = m.el.querySelector('#awcChAssunto').value.trim();
            const descricao = m.el.querySelector('#awcChDesc').value.trim();
            if (assunto.length < 3 || descricao.length < 3) return toast('Preencha o assunto e a descrição.', 'warn');
            if (pre.confirmar && m.el.querySelector('#awcChConf').value.trim().toLowerCase() !== String(pre.confirmar.valor).toLowerCase()) return toast('Confirmação incorreta.', 'warn');
            const d = ui.dados || {};
            if (d.exemplo) { m.fechar(); return toast('Modo demonstração: o chamado não foi enviado.', 'warn'); }
            try {
                const sb = client();
                const u = window.loggedUser || {};
                const sess = await comTempo(sb.auth.getSession(), 5000);
                const uid = sess && sess.data && sess.data.session && sess.data.session.user.id;
                const r = await comTempo(sb.from('chamados_suporte').insert({
                    assunto, descricao, categoria: m.el.querySelector('#awcChCat').value, prioridade: m.el.querySelector('#awcChPri').value,
                    aberto_por: uid, aberto_por_nome: u.fullname || u.username || null, tela: (document.title || '').slice(0, 120)
                }), 8000);
                if (r.error) throw r.error;
                m.fechar();
                toast('Chamado enviado. Você acompanha as respostas aqui.', 'ok');
                montar(ui.raiz);
            } catch (e) { toast('Não foi possível enviar: ' + e.message, 'err'); }
        });
    }

    function pedirExclusao() {
        const t = ((ui.dados || {}).info || {}).tenant || {};
        novoChamado({
            titulo: 'Solicitar exclusão dos dados da empresa', categoria: 'exclusao_dados',
            assunto: 'Solicitação de exclusão dos dados da empresa',
            descricao: 'Solicito a exclusão definitiva dos dados da empresa e o encerramento do contrato, conforme o Acordo de Tratamento de Dados.',
            aviso: 'Exporte os dados antes. Depois da exclusão não é possível recuperar. O suporte confirma por escrito e conclui em até 30 dias; as cópias de segurança expiram no ciclo de 30 dias.',
            confirmar: { rotulo: `Digite o código da empresa (${t.slug || 'código'}) para confirmar`, valor: t.slug || '' }
        });
    }

    async function montar(raiz) {
        if (!raiz) return;
        ui.raiz = raiz;
        raiz.innerHTML = '<div class="awc-vazio"><i class="fas fa-spinner fa-spin"></i>Carregando...</div>';
        const d = await carregar();
        ui.dados = d;
        if (d.semLogin) {
            raiz.innerHTML = `<div class="awc-bloco l12" style="max-width:520px;margin:30px auto"><div class="awc-bloco-corpo" style="text-align:center">
                <i class="fas fa-lock" style="font-size:24px;color:var(--text-faint)"></i><h2 style="font-size:17px;margin:8px 0">Entre para ver a assinatura</h2>
                <p class="awc-nota">Use o login do administrador da empresa.</p>
                <div class="awc-acoes" style="justify-content:center;margin-top:12px"><a class="awp-btn" href="/pages/login.html">Entrar</a><a class="awp-btn sec" href="?demo=1">Ver exemplo</a></div></div></div>`;
            return;
        }
        if (raiz.getAttribute('data-awc') === 'suporte') { raiz.innerHTML = htmlSuporte(d); return; }
        raiz.innerHTML = htmlConta(d) + `<div style="margin-top:14px">${htmlSuporte(d, true)}</div>`;
    }

    // =================================================================
    // 3. Ajuda e suporte
    // =================================================================
    function htmlSuporte(d, embutido) {
        const lista = (d.chamados || []).map(c => {
            const s = ST_CHAMADO[c.status] || [c.status, ''];
            return `<tr data-awc-ch="${esc(c.id)}" style="cursor:pointer"><td>#${esc(c.id)}</td><td class="quebra">${esc(c.assunto)}</td><td>${esc(CATEGORIAS[c.categoria] || c.categoria)}</td><td><span class="awp-chip ${s[1]}">${esc(s[0])}</span></td><td>${dataHora(c.criado_em)}</td></tr>`;
        }).join('');
        return `${!embutido && d.exemplo ? `<div class="awp-msg info" style="margin-bottom:12px">${esc(d.motivo || 'Dados de exemplo (modo demonstração).')}</div>` : ''}
        <div class="awc-bloco l12"><div class="awc-bloco-cab"><i class="fas fa-life-ring"></i> Chamados para o suporte do ${esc(produto())}
            <span class="dir"><button class="awp-btn sm" data-awc-acao="novo-chamado"><i class="fas fa-plus"></i> Novo chamado</button></span></div>
            ${lista ? `<div style="overflow:auto"><table class="awc-tab"><thead><tr><th>Nº</th><th>Assunto</th><th>Categoria</th><th>Situação</th><th>Aberto em</th></tr></thead><tbody>${lista}</tbody></table></div>`
                    : `<div class="awc-vazio"><i class="fas fa-comments"></i>Nenhum chamado. Dúvida, erro ou sugestão? Abra um chamado e acompanhe por aqui.</div>`}
            <div class="awc-bloco-corpo" style="border-top:1px solid var(--border-color)"><p class="awc-nota" style="margin:0">Documentos: <a href="/pages/termos.html" target="_blank" rel="noopener">Termos</a> · <a href="/pages/privacidade.html" target="_blank" rel="noopener">Privacidade</a> · <a href="/pages/dpa.html" target="_blank" rel="noopener">DPA</a>${window.AW_PRODUTO && window.AW_PRODUTO.suporte ? ` · E-mail: <a href="mailto:${esc(window.AW_PRODUTO.suporte)}">${esc(window.AW_PRODUTO.suporte)}</a>` : ''}</p></div>
        </div>`;
    }

    function verChamado(id) {
        const c = ((ui.dados || {}).chamados || []).find(x => String(x.id) === String(id));
        if (!c) return;
        const s = ST_CHAMADO[c.status] || [c.status, ''];
        const msgs = [{ de: 'cliente', nome: c.aberto_por_nome || 'Você', texto: c.descricao, em: c.criado_em }].concat(c.mensagens || []);
        const m = modal({
            titulo: `Chamado #${c.id}: ${c.assunto}`,
            corpo: `<div><span class="awp-chip ${s[1]}">${esc(s[0])}</span> <span class="awc-nota">${esc(CATEGORIAS[c.categoria] || c.categoria)} · prioridade ${esc(c.prioridade)}</span></div>
                <div class="awc-msgs">${msgs.filter(x => x.texto).map(x => `<div class="${x.de === 'suporte' ? 'suporte' : ''}"><small>${esc(x.de === 'suporte' ? 'Suporte' : (x.nome || 'Cliente'))} · ${dataHora(x.em)}</small>${esc(x.texto)}</div>`).join('')}</div>
                ${c.status !== 'fechado' ? `<div class="awp-campo"><label>Responder</label><textarea id="awcChResp" maxlength="8000"></textarea></div>` : ''}`,
            botoes: c.status !== 'fechado' ? `<button class="awp-btn" id="awcChRespBtn"><i class="fas fa-reply"></i> Enviar resposta</button>` : ''
        });
        const b = m.el.querySelector('#awcChRespBtn');
        if (b) b.addEventListener('click', async () => {
            const txt = m.el.querySelector('#awcChResp').value.trim();
            if (!txt) return;
            if ((ui.dados || {}).exemplo) { m.fechar(); return toast('Modo demonstração: a resposta não foi enviada.', 'warn'); }
            try {
                const r = await comTempo(client().rpc('chamado_mensagem', { p_id: c.id, p_texto: txt }), 8000);
                if (r.error) throw r.error;
                m.fechar(); toast('Resposta enviada.', 'ok'); montar(ui.raiz);
            } catch (e) { toast('Não foi possível enviar: ' + e.message, 'err'); }
        });
    }

    function ligarRaiz(raiz) {
        if (!raiz || raiz.__awc) return;
        raiz.__awc = true;
        raiz.addEventListener('click', (e) => {
            const p = e.target.closest('[data-awc-plano]');
            if (p) return trocarPlano(p.getAttribute('data-awc-plano'));
            const ch = e.target.closest('[data-awc-ch]');
            if (ch) return verChamado(ch.getAttribute('data-awc-ch'));
            const a = e.target.closest('[data-awc-acao]');
            if (!a) return;
            const ac = a.getAttribute('data-awc-acao');
            if (ac === 'exportar-json') exportar('json');
            else if (ac === 'exportar-csv') exportar('csv');
            else if (ac === 'exclusao') pedirExclusaoTela();
            else if (ac === 'exclusao-cancelar') desistirExclusao();
            else if (ac === 'cancelar-assinatura') cancelarAssinaturaTela();
            else if (ac === 'novo-chamado') novoChamado();
            else if (ac === 'corporativo') novoChamado({ categoria: 'financeiro', assunto: 'Proposta do plano Corporativo', descricao: 'Gostaria de uma proposta do plano Corporativo (unidades, usuários e integrações).' });
            else if (ac === 'atualizar') montar(raiz.querySelector('[data-awc]') || raiz);
        });
    }

    // =================================================================
    // Telas na home e página avulsa
    // =================================================================
    function telaHtml(tipo) {
        const titulo = tipo === 'suporte' ? 'Ajuda e suporte' : 'Minha assinatura';
        return `<div class="awc awc-view"><div class="awc-cab"><h1>${titulo}</h1><span class="awc-sub">${tipo === 'suporte' ? 'Chamados para o fornecedor do sistema' : 'Plano, faturas, uso e dados da empresa'}</span>
            <span class="awc-cab-acoes"><button class="awp-btn sec sm" data-awc-acao="atualizar"><i class="fas fa-rotate"></i> Atualizar</button></span></div>
            <div data-awc="${tipo === 'suporte' ? 'suporte' : 'conta'}"></div></div>`;
    }
    function registrarTelas() {
        if (!AW.extras || !AW.extras.views) return false;
        const V = AW.extras.views;
        if (!V['minha-assinatura']) V['minha-assinatura'] = {
            title: 'Minha assinatura', group: 'Sistema', icon: 'fa-file-invoice-dollar', desc: 'Plano, faturas, uso, exportação de dados e suporte',
            base: ['admin'], html: () => telaHtml('conta'),
            bind: (sec) => { const r = sec.querySelector('[data-awc]'); ligarRaiz(sec); ui.raizHome = r; },
            render: () => { const sec = $('view-minha-assinatura'); if (sec) montar(sec.querySelector('[data-awc]')); }
        };
        if (!V['ajuda-suporte']) V['ajuda-suporte'] = {
            title: 'Ajuda e suporte', group: 'Sistema', icon: 'fa-life-ring', desc: 'Abrir e acompanhar chamados para o fornecedor do sistema',
            base: ['perfil', 'dashboard', 'patio', 'mapas', 'materia-prima', 'admin'], html: () => telaHtml('suporte'),
            bind: (sec) => ligarRaiz(sec),
            render: () => { const sec = $('view-ajuda-suporte'); if (sec) montar(sec.querySelector('[data-awc]')); }
        };
        return true;
    }

    function iniciarPagina() {
        const raiz = document.querySelector('.awc-pagina [data-awc]');
        if (!raiz) return;
        ligarRaiz(document.querySelector('.awc-pagina'));
        montar(raiz);
    }

    // API pública
    AW.conta = { montar, desenharFaixa, exportar, novoChamado, carregar, exemplo, api, cancelarAssinatura: cancelarAssinaturaTela, pedirExclusao: pedirExclusaoTela };

    registrarTelas();
    const iniciar = () => { registrarTelas(); ligarTenant(); iniciarPagina(); };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar); else iniciar();
    window.addEventListener('load', () => setTimeout(desenharFaixa, 1500));
})();
