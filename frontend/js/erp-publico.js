/* =====================================================================
 * Controladoria — páginas públicas (vendas, cadastro, termos, privacidade, DPA)
 *
 * - Cabeçalho e rodapé comuns, tema claro/escuro (mesma chave do sistema:
 *   aw_dark_mode) e nome do produto vindo de window.AW_PRODUTO.
 * - Planos lidos da tabela "planos" (006) com valores padrão se o banco
 *   não responder.
 * - Página de vendas: abas por setor, planos, ciclo anual e pedido de
 *   demonstração/piloto (função registrar_lead do 006).
 * - Cadastro: empresa nova em teste ou piloto (POST /api/onboarding).
 *
 * Nada de dado de cartão aqui: a cobrança é feita na fatura do Asaas.
 * Desenvolvido por Caio Victor Rodrigues.
 * ===================================================================== */
(function () {
    'use strict';
    const P = window.AW_PRODUTO = window.AW_PRODUTO || { nome: 'Solquio', site: '', suporte: '' };
    const $ = (id) => document.getElementById(id);
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const brl = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });
    const pagina = () => document.body.getAttribute('data-pagina') || '';
    const client = () => window.supabaseClient || null;
    const comTempo = (p, ms) => Promise.race([Promise.resolve(p), new Promise((_, r) => setTimeout(() => r(new Error('sem resposta do servidor')), ms))]);

    // ---------------------------------------------------------------- planos
    // Mesmos valores do 006_comercial.sql (o banco manda; isto é só reserva)
    const PLANOS_PADRAO = [
        { id: 'essencial', nome: 'Essencial', descricao: 'Portaria, pesagem e conferência cega para uma unidade.', preco_mensal: 1490, preco_a_partir: false, preco_implantacao: 3000,
          limites: { usuarios: 15, docas: 4, unidades: 1 }, suporte: 'Horário comercial (chat e e-mail)', sla: '99,5% de disponibilidade mensal', destaque: false, ordem: 1 },
        { id: 'profissional', nome: 'Profissional', descricao: 'Recebimento completo com docas, qualidade, divergências e integração Sankhya.', preco_mensal: 3490, preco_a_partir: false, preco_implantacao: 7500, preco_unidade_extra: 1900,
          limites: { usuarios: 50, docas: 12, unidades: 1 }, suporte: 'Prioritário: 1ª resposta em até 4 horas úteis', sla: '99,5% de disponibilidade mensal', destaque: true, ordem: 2 },
        { id: 'corporativo', nome: 'Corporativo', descricao: 'Para grandes operações: limites maiores, suporte 24x7 e gerente de conta.', preco_mensal: 7900, preco_a_partir: true, preco_implantacao: 15000, preco_unidade_extra: 1500,
          limites: { usuarios: null, docas: null, unidades: 3 }, suporte: '24x7 para incidente crítico (1ª resposta em 1 hora) e gerente de conta', sla: '99,9% de disponibilidade mensal', destaque: false, ordem: 3 }
    ];
    const RECURSOS = {
        essencial: ['Portaria e pátio com fila e status', 'Pesagem de entrada e saída', 'Mapa cego (conferência sem ver a nota)', 'Importação de XML da NF-e', 'Cadastros, pedidos e carregamento', 'Relatórios e painel', 'Chat interno e avisos'],
        profissional: ['Tudo do Essencial', 'Agenda de docas e recebimento', 'Qualidade no recebimento e RNC', 'Divergências NF x conferido x pesado', 'Portaria de visitantes e prestadores', 'Chamados de manutenção e TI', 'Requisições, compras e expedição', 'Integração Sankhya e importação Excel'],
        // { t, breve }: recurso anunciado que ainda não está pronto ("em breve"; breve = chave do data-r4 ou true)
        corporativo: ['Tudo do Profissional', 'Limites maiores de usuários e docas', 'Suporte 24x7 para incidente crítico', 'Gerente de conta',
            { t: 'Modelos de impressão próprios', breve: true }, { t: 'Ambiente de homologação', breve: true },
            { t: 'API de leitura e webhooks' }, { t: 'Login com Google ou Microsoft', breve: 'sso' }]
    };
    // Texto antigo do plano Corporativo (006), trocado pela 014: não mostrar promessa que não existe
    const DESC_CORP_ANTIGA = 'Várias unidades, API, SSO e auditoria completa para grandes operações.';
    const DESC_CORP = 'Para grandes operações: limites maiores, suporte 24x7 e gerente de conta.';
    const embreve = (r4) => `<span class="awp-embreve"${typeof r4 === 'string' ? ` data-r4="${esc(r4)}"` : ''}>em breve</span>`;
    function itemRecurso(r) {
        if (r && typeof r === 'object') return `<li><i class="fas fa-check"></i><span>${esc(r.t)}${r.breve ? ' ' + embreve(r.breve) : ''}</span></li>`;
        return `<li><i class="fas fa-check"></i><span>${esc(r)}</span></li>`;
    }
    let planosCache = null;
    async function carregarPlanos() {
        if (planosCache) return planosCache;
        try {
            const sb = client();
            if (sb) {
                const r = await comTempo(sb.from('planos').select('*').eq('ativo', true).order('ordem'), 4000);
                if (!r.error && Array.isArray(r.data) && r.data.length) { planosCache = r.data; return planosCache; }
            }
        } catch (e) { /* usa os valores padrão */ }
        planosCache = PLANOS_PADRAO;
        return planosCache;
    }
    const limTxt = (v, un) => v == null ? 'Ilimitados' : `${v} ${un}`;

    // ------------------------------------------------------------- tema
    function aplicarTema() {
        if (localStorage.getItem('aw_dark_mode') === 'true') document.body.classList.add('dark-mode');
    }
    function alternarTema() {
        document.body.classList.toggle('dark-mode');
        localStorage.setItem('aw_dark_mode', document.body.classList.contains('dark-mode'));
        const b = $('awpTema'); if (b) b.innerHTML = `<i class="fas ${document.body.classList.contains('dark-mode') ? 'fa-sun' : 'fa-moon'}"></i>`;
    }

    // ------------------------------------------- cabeçalho e rodapé
    function montarMoldura() {
        const top = $('awpTop');
        if (top) {
            const naVenda = pagina() === 'vendas';
            const ancora = (h) => naVenda ? h : '/pages/vendas.html' + h;
            top.className = 'awp-top';
            top.innerHTML = `<div class="awp-top-in">
                <a class="awp-logo" href="/pages/vendas.html"><img src="/Imgs/produto/icone.svg" alt="" width="26" height="26" style="border-radius:6px;vertical-align:middle"><span data-produto></span></a>
                <button class="awp-menu-btn" id="awpMenuBtn" aria-label="Abrir menu"><i class="fas fa-bars"></i></button>
                <nav class="awp-nav" id="awpNav">
                    <a href="${ancora('#setores')}">Setores</a>
                    <a href="${ancora('#como-funciona')}">Como funciona</a>
                    <a href="${ancora('#planos')}">Planos</a>
                    <a href="${ancora('#perguntas')}">Perguntas</a>
                    <a href="/pages/login.html">Entrar</a>
                    <button class="awp-tema" id="awpTema" title="Tema claro/escuro" aria-label="Alternar tema"><i class="fas ${document.body.classList.contains('dark-mode') ? 'fa-sun' : 'fa-moon'}"></i></button>
                    <a class="awp-btn sec" href="${ancora('#demonstracao')}">Pedir demonstração</a>
                    <a class="awp-btn" href="/pages/cadastro.html">Começar teste</a>
                </nav></div>`;
            $('awpTema').addEventListener('click', alternarTema);
            $('awpMenuBtn').addEventListener('click', () => $('awpNav').classList.toggle('aberto'));
            $('awpNav').addEventListener('click', (e) => { if (e.target.closest('a')) $('awpNav').classList.remove('aberto'); });
        }
        const foot = $('awpFoot');
        if (foot) {
            const ano = new Date().getFullYear();
            foot.className = 'awp-foot';
            foot.innerHTML = `<div class="awp-foot-in">
                <div><b data-produto></b>Do portão à baixa no ERP: portaria, pesagem, conferência cega, XML, docas, qualidade e os demais setores da empresa em um só sistema na nuvem.</div>
                <div><b>Produto</b><a href="/pages/vendas.html#setores">Setores</a><a href="/pages/vendas.html#planos">Planos e preços</a><a href="/pages/vendas.html#demonstracao">Demonstração</a><a href="/pages/cadastro.html">Teste e piloto</a></div>
                <div><b>Legal</b><a href="/pages/termos.html">Termos de Uso</a><a href="/pages/privacidade.html">Privacidade</a><a href="/pages/dpa.html">Tratamento de Dados (DPA)</a></div>
                <div><b>Acesso</b><a href="/pages/login.html">Entrar</a><a href="/pages/conta.html">Minha assinatura</a>${P.suporte ? `<a href="mailto:${esc(P.suporte)}">${esc(P.suporte)}</a>` : ''}</div>
            </div><div class="awp-foot-base">© ${ano} <span data-produto></span>. Desenvolvido por Caio Victor Rodrigues.</div>`;
        }
        document.querySelectorAll('[data-produto]').forEach(el => { el.textContent = P.nome; });
        if (document.title.indexOf('{produto}') >= 0) document.title = document.title.replace(/\{produto\}/g, P.nome);
    }

    // ------------------------------------------------- página de vendas
    function cartaoPlano(p, anual) {
        const mensal = Number(p.preco_mensal);
        const valor = anual ? Math.round(mensal * 10 / 12) : mensal;
        const rec = (RECURSOS[p.id] || []).map(itemRecurso).join('');
        const corp = p.id === 'corporativo';
        return `<div class="awp-plano${p.destaque ? ' dest' : ''}">
            ${p.destaque ? '<span class="awp-plano-selo">Mais escolhido</span>' : ''}
            <h3>${esc(p.nome)}</h3>
            <div class="awp-plano-desc">${esc(p.descricao === DESC_CORP_ANTIGA ? DESC_CORP : (p.descricao || ''))}</div>
            <div class="awp-preco-de">${p.preco_a_partir ? 'a partir de' : (anual ? `<s>${brl(mensal)}</s> no pagamento anual` : '&nbsp;')}</div>
            <div class="awp-preco">${brl(valor)}<small> /mês</small></div>
            <div class="awp-plano-lim">
                <div><b>${esc(limTxt(p.limites && p.limites.usuarios, '').trim() || 'Ilimitados')}</b>usuários</div>
                <div><b>${esc(p.limites && p.limites.docas != null ? p.limites.docas : 'Ilimitadas')}</b>docas</div>
                <div><b>${esc(p.limites && p.limites.unidades != null ? p.limites.unidades : '-')}</b>${p.limites && p.limites.unidades > 1 ? 'unidades (contas separadas)' : 'unidade'}</div>
            </div>
            <ul>${rec}</ul>
            <div class="awp-plano-sla"><i class="fas fa-headset"></i> ${esc(p.suporte || '')}<br><i class="fas fa-signal"></i> ${esc(p.sla || '')}${p.preco_implantacao ? `<br><i class="fas fa-screwdriver-wrench"></i> Implantação ${p.preco_a_partir ? 'a partir de ' : ''}${brl(p.preco_implantacao)} (uma vez)` : ''}</div>
            ${corp ? `<a class="awp-btn sec" href="#demonstracao" data-interesse="corporativo">Falar com o comercial</a>`
                   : `<a class="awp-btn${p.destaque ? '' : ' sec'}" href="/pages/cadastro.html?plano=${encodeURIComponent(p.id)}">Começar teste de 14 dias</a>`}
        </div>`;
    }

    async function iniciarVendas() {
        // Abas por setor
        const lista = $('awpSetoresLista');
        if (lista) {
            lista.addEventListener('click', (e) => {
                const b = e.target.closest('button[data-setor]');
                if (!b) return;
                lista.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
                document.querySelectorAll('.awp-setor').forEach(s => { s.hidden = s.getAttribute('data-setor') !== b.getAttribute('data-setor'); });
            });
        }
        // Planos
        let anual = false;
        const box = $('awpPlanos');
        const desenhar = async () => { if (box) box.innerHTML = (await carregarPlanos()).map(p => cartaoPlano(p, anual)).join(''); };
        const ciclo = $('awpCiclo');
        if (ciclo) ciclo.addEventListener('click', (e) => {
            const b = e.target.closest('button[data-ciclo]'); if (!b) return;
            anual = b.getAttribute('data-ciclo') === 'anual';
            ciclo.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
            desenhar();
        });
        await desenhar();
        document.addEventListener('click', (e) => {
            const a = e.target.closest('[data-interesse]');
            if (a && $('ldInteresse')) $('ldInteresse').value = a.getAttribute('data-interesse');
        });
        // Pedido de demonstração / piloto
        const f = $('awpLead');
        if (f) f.addEventListener('submit', async (e) => {
            e.preventDefault();
            const msg = $('awpLeadMsg');
            const dados = {};
            new FormData(f).forEach((v, k) => { dados[k] = String(v).trim(); });
            if (dados.site) return; // armadilha para robôs
            delete dados.site;
            dados.origem = 'vendas' + (location.search ? ' ' + location.search.slice(0, 60) : '');
            const btn = f.querySelector('button[type=submit]');
            btn.disabled = true;
            msg.hidden = false; msg.className = 'awp-msg info'; msg.textContent = 'Enviando...';
            try {
                const sb = client();
                if (!sb) throw new Error('sem conexão');
                const r = await comTempo(sb.rpc('registrar_lead', { p: dados }), 8000);
                if (r.error) throw r.error;
                f.reset();
                msg.className = 'awp-msg ok';
                msg.textContent = 'Pedido recebido. Nossa equipe entra em contato em até 1 dia útil para agendar.';
            } catch (err) {
                msg.className = 'awp-msg erro';
                const m = String((err && err.message) || '');
                msg.textContent = /Muitos|inválido|Informe/.test(m) ? m
                    : 'Não foi possível enviar agora.' + (P.suporte ? ' Escreva para ' + P.suporte + '.' : ' Tente de novo em instantes.');
            } finally { btn.disabled = false; }
        });
    }

    // -------------------------------------------------------- cadastro
    function cnpjValido(v) {
        const c = String(v || '').toUpperCase().replace(/[^0-9A-Z]/g, '');
        if (!/^[0-9A-Z]{12}[0-9]{2}$/.test(c) || /^(.)\1{13}$/.test(c)) return false;
        const dv = (b) => { let s = 0, p = 2; for (let i = b.length - 1; i >= 0; i--) { s += (b.charCodeAt(i) - 48) * p; p = p === 9 ? 2 : p + 1; } const r = s % 11; return r < 2 ? 0 : 11 - r; };
        const d1 = dv(c.slice(0, 12)), d2 = dv(c.slice(0, 12) + d1);
        return c[12] === String(d1) && c[13] === String(d2);
    }
    function mascaraCnpj(v) {
        const c = String(v || '').toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, 14);
        return c.replace(/^(\w{2})(\w)/, '$1.$2').replace(/^(\w{2})\.(\w{3})(\w)/, '$1.$2.$3').replace(/\.(\w{3})(\w)/, '.$1/$2').replace(/(\w{4})(\w)/, '$1-$2');
    }
    function forcaSenha(s) {
        let n = 0;
        if (s.length >= 8) n++; if (s.length >= 12) n++;
        if (/[a-z]/.test(s) && /[A-Z]/.test(s)) n++; if (/\d/.test(s)) n++; if (/[^A-Za-z0-9]/.test(s)) n++;
        return n;
    }

    // Verificação contra robôs (Cloudflare Turnstile), só se o servidor tiver a chave.
    // Chave pública: window.AW_TURNSTILE_SITE_KEY (config.js) ou GET /api/onboarding?acao=config.
    const robo = { token: '', id: null, ativo: false };
    async function chaveTurnstile() {
        if (window.AW_TURNSTILE_SITE_KEY) return String(window.AW_TURNSTILE_SITE_KEY);
        if (!/^https?:$/.test(location.protocol)) return '';
        try {
            const r = await comTempo(fetch('/api/onboarding?acao=config', { headers: { 'Accept': 'application/json' } }), 5000);
            if (!r.ok) return '';
            const j = await r.json().catch(() => ({}));
            return typeof j.turnstile === 'string' ? j.turnstile : '';
        } catch (e) { return ''; }
    }
    async function ligarTurnstile(f) {
        const chave = await chaveTurnstile();
        if (!chave || !/^[0-9A-Za-z_-]{10,100}$/.test(chave)) return;
        const alvo = f.querySelector('.awp-armadilha');
        if (!alvo) return;
        const box = document.createElement('div');
        box.id = 'cadRobo';
        box.className = 'awp-campo';
        box.innerHTML = '<label>Verificação</label><div id="cadRoboWidget"></div>';
        alvo.parentNode.insertBefore(box, alvo);
        robo.ativo = true;
        const desenhar = () => {
            if (!window.turnstile || robo.id != null) return;
            robo.id = window.turnstile.render('#cadRoboWidget', {
                sitekey: chave, language: 'pt-br',
                theme: document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light',
                callback: (t) => { robo.token = t; },
                'expired-callback': () => { robo.token = ''; },
                'error-callback': () => { robo.token = ''; }
            });
        };
        if (window.turnstile) return desenhar();
        const sc = document.createElement('script');
        sc.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
        sc.async = true; sc.defer = true;
        sc.onload = desenhar;
        sc.onerror = () => { box.innerHTML = '<div class="awp-msg erro">Não foi possível carregar a verificação contra robôs. Confira a conexão e recarregue a página.</div>'; };
        document.head.appendChild(sc);
    }

    async function iniciarCadastro() {
        const f = $('awpCad');
        if (!f) return;
        ligarTurnstile(f);
        const planos = await carregarPlanos();
        const q = new URLSearchParams(location.search);
        const escolha = $('cadPlanos');
        escolha.innerHTML = planos.map(p => `<label><input type="radio" name="plano" value="${esc(p.id)}"${(q.get('plano') || 'profissional') === p.id ? ' checked' : ''}>
            <b>${esc(p.nome)}</b><span>${p.preco_a_partir ? 'a partir de ' : ''}${brl(p.preco_mensal)}/mês · ${esc(limTxt(p.limites && p.limites.usuarios, 'usuários'))}</span></label>`).join('');
        if (q.get('modalidade') === 'piloto') { const r = f.querySelector('input[name=modalidade][value=piloto]'); if (r) r.checked = true; }

        let passo = 1;
        const mostrar = (n) => {
            passo = n;
            f.querySelectorAll('[data-passo]').forEach(s => { s.hidden = Number(s.getAttribute('data-passo')) !== n; });
            document.querySelectorAll('#cadPassos [data-p]').forEach(d => {
                const k = Number(d.getAttribute('data-p'));
                d.classList.toggle('on', k === n); d.classList.toggle('feito', k < n);
            });
            resumo();
            const topo = $('cadTopo'); if (topo && topo.scrollIntoView) topo.scrollIntoView({ block: 'start', behavior: 'smooth' });
        };
        const val = (n) => (f.elements[n] ? String(f.elements[n].value || '').trim() : '');
        const marcar = (nome, ok) => { const el = f.elements[nome]; if (el && el.closest) { const c = el.closest('.awp-campo'); if (c) c.classList.toggle('erro', !ok); } return ok; };
        const msg = $('cadMsg');
        const aviso = (t, tipo) => { msg.hidden = !t; msg.className = 'awp-msg ' + (tipo || 'erro'); msg.textContent = t || ''; };

        function validar(n) {
            const erros = [];
            if (n === 1) {
                if (!marcar('empresa', val('empresa').length >= 2)) erros.push('Informe o nome da empresa.');
                if (!marcar('cnpj', cnpjValido(val('cnpj')))) erros.push('CNPJ inválido.');
            }
            if (n === 2) {
                if (!marcar('responsavel', val('responsavel').length >= 3)) erros.push('Informe o nome do responsável.');
                if (!marcar('email', /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(val('email')))) erros.push('E-mail inválido.');
                if (!marcar('usuario', /^[A-Za-z0-9._-]{3,30}$/.test(val('usuario')))) erros.push('Usuário: 3 a 30 letras ou números, sem espaço.');
                const s = f.elements.senha.value;
                if (!marcar('senha', s.length >= 8 && /[A-Za-z]/.test(s) && /\d/.test(s))) erros.push('Senha: pelo menos 8 caracteres com letras e números.');
                if (!marcar('senha2', s === f.elements.senha2.value)) erros.push('As senhas não conferem.');
            }
            if (n === 3) {
                if (!['termos', 'privacidade', 'dpa'].every(d => f.elements['ac_' + d].checked)) erros.push('Marque o aceite dos três documentos.');
                if (robo.ativo && !robo.token) erros.push('Marque a verificação contra robôs.');
            }
            aviso(erros.join(' '));
            return !erros.length;
        }
        function resumo() {
            const p = planos.find(x => x.id === (f.querySelector('input[name=plano]:checked') || {}).value) || planos[0];
            const piloto = (f.querySelector('input[name=modalidade]:checked') || {}).value === 'piloto';
            const fim = new Date(); fim.setDate(fim.getDate() + (piloto ? 30 : 14));
            $('cadResumo').innerHTML = `
                <div class="linha"><span>Empresa</span><b>${esc(val('empresa') || '-')}</b></div>
                <div class="linha"><span>Plano</span><b>${esc(p.nome)}</b></div>
                <div class="linha"><span>Mensalidade</span><b>${p.preco_a_partir ? 'a partir de ' : ''}${brl(p.preco_mensal)}</b></div>
                <div class="linha"><span>${piloto ? 'Piloto' : 'Teste'} até</span><b>${fim.toLocaleDateString('pt-BR')}</b></div>
                <div class="linha"><span>Cobrança agora</span><b>${piloto ? 'Piloto: proposta comercial' : 'Nenhuma'}</b></div>
                <p class="awc-nota">${piloto
                    ? 'O piloto de 30 dias é pago e o valor é abatido da implantação ao contratar. O comercial envia a proposta.'
                    : 'Teste sem cartão. Ao final escolha o plano em "Minha assinatura"; sem assinatura o sistema fica em somente leitura e seus dados continuam guardados.'}</p>`;
        }

        f.addEventListener('click', (e) => {
            const nx = e.target.closest('[data-ir]');
            if (!nx) return;
            e.preventDefault();
            const alvo = Number(nx.getAttribute('data-ir'));
            if (alvo > passo && !validar(passo)) return;
            aviso('');
            mostrar(alvo);
        });
        f.addEventListener('change', resumo);
        f.elements.cnpj.addEventListener('input', (e) => { e.target.value = mascaraCnpj(e.target.value); });
        f.elements.empresa.addEventListener('input', resumo);
        f.elements.senha.addEventListener('input', (e) => {
            const n = forcaSenha(e.target.value);
            const i = $('cadForca');
            i.style.width = (n * 20) + '%';
            i.style.background = n >= 4 ? 'var(--ok)' : n >= 3 ? 'var(--warn)' : 'var(--danger)';
        });
        f.addEventListener('submit', async (e) => {
            e.preventDefault();
            if (!validar(1)) return mostrar(1);
            if (!validar(2)) return mostrar(2);
            if (!validar(3)) return;
            const corpo = {
                empresa: val('empresa'), razao_social: val('razao_social'), cnpj: val('cnpj'), setor: val('setor'),
                responsavel: val('responsavel'), email: val('email'), telefone: val('telefone'),
                usuario: val('usuario'), senha: f.elements.senha.value,
                plano: (f.querySelector('input[name=plano]:checked') || {}).value,
                modalidade: (f.querySelector('input[name=modalidade]:checked') || {}).value || 'teste',
                aceites: { termos: f.elements.ac_termos.checked, privacidade: f.elements.ac_privacidade.checked, dpa: f.elements.ac_dpa.checked },
                versoes: { termos: '2026-12-23', privacidade: '2026-12-23', dpa: '2026-12-23' },
                site: val('site')
            };
            if (robo.ativo) corpo.turnstile = robo.token;
            const btn = $('cadEnviar');
            btn.disabled = true; btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Criando a empresa...';
            aviso('');
            try {
                const r = await comTempo(fetch('/api/onboarding', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) }), 25000);
                const j = await r.json().catch(() => ({}));
                if (!r.ok || !j.ok) throw new Error(j.erro || ('O servidor respondeu ' + r.status));
                f.hidden = true;
                $('cadPassos').hidden = true;
                const ok = $('cadOk');
                ok.hidden = false;
                ok.innerHTML = `<h2><i class="fas fa-circle-check" style="color:var(--ok)"></i> Empresa criada</h2>
                    <p>Guarde os dados de acesso. Enviamos também um e-mail de boas-vindas para ${esc(corpo.email)}.</p>
                    <div class="awp-card" style="margin:14px 0">
                        <div class="awc-linha"><span>Código da empresa</span><b>${esc(j.slug)}</b></div>
                        <div class="awc-linha"><span>Usuário administrador</span><b>${esc(j.usuario)}</b></div>
                        <div class="awc-linha"><span>${j.modalidade === 'piloto' ? 'Piloto' : 'Teste'} até</span><b>${esc(String(j.teste_ate || '').split('-').reverse().join('/'))}</b></div>
                    </div>
                    <p><b>Próximos passos:</b> entre no sistema, cadastre os usuários de cada setor, importe fornecedores e produtos e registre a primeira entrada na portaria.</p>
                    <a class="awp-btn lg" href="/pages/login.html?empresa=${encodeURIComponent(j.slug)}"><i class="fas fa-right-to-bracket"></i> Entrar no sistema</a>`;
                f.reset();
            } catch (err) {
                aviso((err && err.message) || 'Falha ao criar a empresa.');
                if (robo.ativo && window.turnstile && robo.id != null) { try { window.turnstile.reset(robo.id); } catch (e2) { /* segue */ } robo.token = ''; }
            } finally {
                btn.disabled = false; btn.innerHTML = '<i class="fas fa-check"></i> Criar empresa';
            }
        });
        mostrar(1);
    }

    // --------------------------------------------------- documentos
    function iniciarDocumento() {
        const corpo = document.querySelector('.awp-doc-corpo');
        const ind = $('awpIndice');
        if (!corpo || !ind) return;
        const hs = corpo.querySelectorAll('h2[id]');
        ind.innerHTML = '<b>Neste documento</b>' + Array.from(hs).map(h => `<a href="#${esc(h.id)}">${esc(h.textContent)}</a>`).join('');
    }

    function iniciar() {
        aplicarTema();
        montarMoldura();
        const p = pagina();
        if (p === 'vendas') iniciarVendas();
        else if (p === 'cadastro') iniciarCadastro();
        else if (p === 'documento') iniciarDocumento();
    }
    window.AWPublico = { carregarPlanos, PLANOS_PADRAO, RECURSOS, cnpjValido, brl, esc, aplicarTema, alternarTema, montarMoldura };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar); else iniciar();
})();
