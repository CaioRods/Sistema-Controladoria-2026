/* =====================================================================
 * Controladoria — Perfis e permissões (AW.perm)
 *
 * Uma fonte só de permissões para o menu, a busca, as telas e o servidor:
 *   AW.perm.pode('patio', 'excluir')  -> true/false
 *   AW.perm.podeVer('mapas')          -> true/false (ou undefined se a tela não é daqui)
 *   AW.perm.registrar('chamados', { titulo, acoes: ['ver', 'abrir', ...] })
 *
 * Perfis padrão por setor (Administrador, Encarregado, Recebimento,
 * Conferente, Portaria, Balança, Qualidade, Compras, Expedição, Manutenção,
 * Financeiro, Diretoria, Fornecedor, Transportadora). O administrador da
 * empresa ajusta a matriz na tela "Perfis e permissões" (lista aw_perfis)
 * e escolhe o perfil de cada usuário (campo "perfil" na lista de usuários).
 *
 * Quem não tem perfil escolhido continua exatamente como hoje: as
 * permissões antigas (grupo / usuário / setor) valem para o que já existia
 * e o perfil do setor vale para as telas novas.
 *
 * O banco aplica as mesmas regras (supabase/migrations/007_seguranca.sql,
 * função aw_pode): a matriz PERFIS_PADRAO abaixo é igual à da 007.
 * Sem a 007 aplicada, tudo funciona igual (só no navegador).
 *
 * Também aqui: verificação em duas etapas (aplicativo autenticador) para
 * administradores, com Supabase Auth MFA.
 * ===================================================================== */
(function () {
    'use strict';

    const W = typeof window !== 'undefined' ? window : globalThis;
    const AW = W.AW = W.AW || {};
    const D = typeof document !== 'undefined' ? document : null;
    const $ = (id) => (D ? D.getElementById(id) : null);
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const toast = (m, t) => { try { if (AW.toast) AW.toast(m, t); else if (t === 'danger') alert(m); } catch (e) { /* sem aviso */ } };
    const isDemo = () => !!(W.AWDemo && W.AWDemo.active);
    const client = () => W.supabaseClient || null;
    const withTimeout = (p, ms) => Promise.race([Promise.resolve(p), new Promise((_, rej) => setTimeout(() => rej(new Error('o servidor não respondeu')), ms))]);
    const semAcento = (s) => String(s == null ? '' : s).normalize('NFD').replace(/[\u0300-\u036f]/g, '');

    // -----------------------------------------------------------------
    // Catálogo: módulos e ações
    // -----------------------------------------------------------------
    const ACOES_NOME = {
        ver: 'Ver', criar: 'Criar', editar: 'Editar', excluir: 'Excluir', mover: 'Mover na fila', liberar: 'Liberar',
        assinar: 'Assinar', lancar: 'Lançar', desbloquear: 'Liberar edição', tratar: 'Tratar divergência',
        aprovar: 'Aprovar', exportar: 'Exportar', integrar: 'Enviar ao ERP', enviar: 'Enviar',
        abrir: 'Abrir', atender: 'Atender', configurar: 'Configurar', registrar: 'Registrar', solicitar: 'Solicitar',
        inspecionar: 'Inspecionar', baixar: 'Dar baixa', autorizar: 'Autorizar',
        inventariar: 'Inventariar', aprovar_ajuste: 'Aprovar ajuste'
    };
    const MODULOS = [
        { id: 'patio',        nome: 'Pátio',                 grupo: 'Logística',     acoes: ['ver', 'criar', 'editar', 'mover', 'liberar', 'excluir'] },
        { id: 'mapas',        nome: 'Mapa cego',             grupo: 'Conferência',   acoes: ['ver', 'criar', 'editar', 'assinar', 'lancar', 'tratar', 'desbloquear', 'excluir'] },
        { id: 'pesagem',      nome: 'Pesagem (balança)',     grupo: 'Logística',     acoes: ['ver', 'criar', 'editar', 'excluir'] },
        { id: 'carregamento', nome: 'Carregamento',          grupo: 'Logística',     acoes: ['ver', 'criar', 'editar', 'excluir'] },
        { id: 'recebimento',  nome: 'Recebimento (XML, pedidos, agenda, docas)', grupo: 'Recebimento', acoes: ['ver', 'criar', 'editar', 'excluir', 'integrar'] },
        { id: 'portaria',     nome: 'Portaria',              grupo: 'Setores',       acoes: ['ver', 'criar', 'editar', 'excluir'] },
        { id: 'qualidade',    nome: 'Qualidade',             grupo: 'Setores',       acoes: ['ver', 'criar', 'editar', 'aprovar', 'excluir'] },
        { id: 'chamados',     nome: 'Chamados e OS',         grupo: 'Setores',       acoes: ['ver', 'criar', 'editar', 'aprovar', 'excluir'] },
        { id: 'requisicoes',  nome: 'Requisições',           grupo: 'Setores',       acoes: ['ver', 'criar', 'editar', 'aprovar', 'excluir'] },
        { id: 'compras',      nome: 'Compras',               grupo: 'Setores',       acoes: ['ver', 'criar', 'aprovar'] },
        // Estoque (migrações 009 e 011): sem perfil com estoque.*, vale quem atende requisição (igual ao banco)
        { id: 'estoque',      nome: 'Estoque e inventário',  grupo: 'Setores',       acoes: ['ver', 'inventariar', 'aprovar_ajuste'] },
        { id: 'expedicao',    nome: 'Expedição',             grupo: 'Setores',       acoes: ['ver', 'criar', 'editar', 'excluir'] },
        { id: 'manutencao',   nome: 'Manutenção',            grupo: 'Setores',       acoes: ['ver', 'criar', 'editar', 'excluir'] },
        { id: 'financeiro',   nome: 'Financeiro',            grupo: 'Gestão',        acoes: ['ver', 'aprovar', 'exportar'] },
        { id: 'cadastros',    nome: 'Cadastros gerais',      grupo: 'Cadastros',     acoes: ['ver', 'criar', 'editar', 'excluir'] },
        { id: 'produtos',     nome: 'Produtos',              grupo: 'Cadastros',     acoes: ['ver', 'editar'] },
        { id: 'relatorios',   nome: 'Relatórios',            grupo: 'Gestão',        acoes: ['ver', 'exportar'] },
        { id: 'dashboard',    nome: 'Dashboard',             grupo: 'Gestão',        acoes: ['ver'] },
        { id: 'notificacoes', nome: 'Notificações e pedidos', grupo: 'Comunicação',  acoes: ['ver', 'aprovar'] },
        { id: 'chat',         nome: 'Chat',                  grupo: 'Comunicação',   acoes: ['ver', 'enviar'] },
        { id: 'usuarios',     nome: 'Usuários',              grupo: 'Sistema',       acoes: ['ver', 'criar', 'editar', 'excluir'] },
        { id: 'configuracoes', nome: 'Configurações',        grupo: 'Sistema',       acoes: ['ver', 'editar'] },
        { id: 'seguranca',    nome: 'Perfis, permissões e histórico', grupo: 'Sistema', acoes: ['ver', 'editar'] }
    ];

    // Matriz padrão: perfil -> permissões ("*" tudo, "patio.*" o módulo todo, "*.ver" ver tudo).
    // IGUAL à função aw_perfis_padrao() da 007 (o teste de permissões confere).
    /* PERFIS_PADRAO_INICIO */
    const PERFIS_PADRAO = {
        "administrador": ["*"],
        "encarregado": ["patio.*", "mapas.ver", "mapas.criar", "mapas.editar", "mapas.assinar", "mapas.lancar", "mapas.tratar", "mapas.excluir", "pesagem.*", "carregamento.*", "recebimento.*", "cadastros.*", "produtos.*", "relatorios.*", "dashboard.ver", "notificacoes.*", "chat.*", "portaria.*", "qualidade.*", "chamados.*", "requisicoes.*", "compras.ver", "compras.criar", "expedicao.*", "manutencao.*", "usuarios.ver", "usuarios.criar", "configuracoes.ver"],
        "recebimento": ["patio.*", "mapas.ver", "mapas.criar", "mapas.editar", "mapas.assinar", "mapas.lancar", "mapas.tratar", "mapas.excluir", "pesagem.*", "carregamento.*", "recebimento.*", "cadastros.*", "produtos.*", "notificacoes.ver", "notificacoes.aprovar", "chat.*", "portaria.ver", "qualidade.ver", "qualidade.criar", "chamados.ver", "chamados.criar", "requisicoes.ver", "requisicoes.criar", "expedicao.ver", "configuracoes.ver"],
        "conferente": ["patio.ver", "mapas.ver", "mapas.criar", "mapas.editar", "mapas.assinar", "carregamento.ver", "produtos.ver", "chat.*", "chamados.ver", "chamados.criar", "requisicoes.ver", "requisicoes.criar", "configuracoes.ver"],
        "portaria": ["patio.ver", "patio.criar", "patio.editar", "portaria.*", "recebimento.ver", "chat.*", "chamados.ver", "chamados.criar", "configuracoes.ver"],
        "balanca": ["patio.ver", "pesagem.*", "produtos.ver", "chat.*", "chamados.ver", "chamados.criar", "configuracoes.ver"],
        "qualidade": ["patio.ver", "mapas.ver", "pesagem.ver", "qualidade.*", "cadastros.ver", "produtos.ver", "relatorios.ver", "chat.*", "chamados.ver", "chamados.criar", "requisicoes.ver", "requisicoes.criar", "configuracoes.ver"],
        "compras": ["mapas.ver", "recebimento.ver", "cadastros.*", "produtos.*", "compras.*", "requisicoes.*", "qualidade.ver", "relatorios.*", "dashboard.ver", "chat.*", "chamados.ver", "chamados.criar", "configuracoes.ver"],
        "expedicao": ["patio.ver", "patio.criar", "patio.editar", "patio.mover", "patio.liberar", "carregamento.*", "expedicao.*", "produtos.ver", "chat.*", "chamados.ver", "chamados.criar", "requisicoes.ver", "requisicoes.criar", "configuracoes.ver"],
        "manutencao": ["patio.ver", "manutencao.*", "chamados.*", "requisicoes.ver", "requisicoes.criar", "chat.*", "configuracoes.ver"],
        "financeiro": ["recebimento.ver", "cadastros.ver", "compras.ver", "financeiro.*", "relatorios.*", "dashboard.ver", "chat.*", "chamados.ver", "chamados.criar", "configuracoes.ver"],
        "diretoria": ["*.ver", "relatorios.exportar", "financeiro.exportar"],
        "fornecedor": ["recebimento.ver", "configuracoes.ver"],
        "transportadora": ["recebimento.ver", "configuracoes.ver"]
    };
    /* PERFIS_PADRAO_FIM */

    const PERFIS_INFO = {
        administrador:  { nome: 'Administrador',  desc: 'Acesso total à empresa, usuários e segurança.' },
        encarregado:    { nome: 'Encarregado',    desc: 'Coordena a operação e a equipe do setor.' },
        recebimento:    { nome: 'Recebimento',    desc: 'Pátio, notas, pesagem, mapa cego e lançamento.' },
        conferente:     { nome: 'Conferente',     desc: 'Contagem cega e assinatura do mapa.' },
        portaria:       { nome: 'Portaria',       desc: 'Entrada e saída de veículos e pessoas.' },
        balanca:        { nome: 'Balança',        desc: 'Pesagem de entrada e saída.' },
        qualidade:      { nome: 'Qualidade',      desc: 'Inspeção, laudos e não conformidades.' },
        compras:        { nome: 'Compras',        desc: 'Pedidos, requisições e fornecedores.' },
        expedicao:      { nome: 'Expedição',      desc: 'Carregamento e saída de mercadoria.' },
        manutencao:     { nome: 'Manutenção',     desc: 'Chamados e ordens de serviço.' },
        financeiro:     { nome: 'Financeiro',     desc: 'Conferência de frete, descarga e relatórios.' },
        diretoria:      { nome: 'Diretoria',      desc: 'Vê tudo, sem alterar nada.' },
        fornecedor:     { nome: 'Fornecedor',     desc: 'Acesso externo: agenda e recebimento.', externo: true },
        transportadora: { nome: 'Transportadora', desc: 'Acesso externo: agenda e recebimento.', externo: true }
    };

    // Ações dos módulos novos que valem como uma ação comum (igual a aw_acao_concede na 007)
    const ACAO_EQUIVALENTE = { abrir: 'criar', registrar: 'criar', solicitar: 'criar', atender: 'editar', inspecionar: 'editar', baixar: 'editar', configurar: 'aprovar', autorizar: 'aprovar' };

    // Permissões antigas (window.userPermissions) para quem não tem perfil escolhido
    const LEGADO = {
        'patio.ver': 'showMenuPatio', 'patio.criar': 'canEditTruck', 'patio.editar': 'canEditTruck', 'patio.excluir': 'canDeleteTruck',
        'patio.mover': 'canMoveTruck', 'patio.liberar': 'canReleaseTruck',
        'mapas.ver': 'showMenuMapas', 'mapas.assinar': 'canSignMap', 'mapas.excluir': 'canDeleteTruck',
        'pesagem.ver': 'showMenuMateriaPrima', 'pesagem.excluir': 'canDeleteTruck',
        'carregamento.ver': 'showMenuCarregamento',
        'relatorios.ver': 'showMenuRelatorios', 'dashboard.ver': 'showMenuDashboard',
        'cadastros.ver': 'showMenuCadastros', 'cadastros.criar': 'canManageCatalogs', 'cadastros.editar': 'canManageCatalogs', 'cadastros.excluir': 'canManageCatalogs',
        'produtos.ver': 'showMenuProdutos', 'notificacoes.ver': 'showMenuNotif', 'chat.ver': 'showMenuChat'
    };
    // Conferidas também no banco quando a 007 está aplicada
    const NO_SERVIDOR = ['patio.excluir', 'mapas.excluir', 'mapas.tratar', 'mapas.desbloquear', 'pesagem.excluir', 'cadastros.excluir', 'seguranca.editar', 'usuarios.editar'];

    // Telas da casca -> módulo
    const VIEW_MODULO = {
        patio: 'patio', mapas: 'mapas', 'materia-prima': 'pesagem', carregamento: 'carregamento', relatorios: 'relatorios',
        dashboard: 'dashboard', cadastros: 'cadastros', produtos: 'produtos', notificacoes: 'notificacoes', chat: 'chat',
        'portal-xml': 'recebimento', pedidos: 'recebimento', 'perfis-permissoes': 'seguranca'
    };
    // Telas da casca -> id do módulo no plano da empresa (AWTenant.modulos)
    const VIEW_PLANO = {
        patio: 'patio', mapas: 'mapas', 'materia-prima': 'pesagem', carregamento: 'carregamento', relatorios: 'relatorios',
        dashboard: 'dashboard', cadastros: 'cadastros', produtos: 'produtos', notificacoes: 'notificacoes', chat: 'chat',
        'portal-xml': 'portal-xml', pedidos: 'pedidos', admin: 'admin',
        // telas extras (erp-extras / erp-mercado): mesmos ids da tabela planos (006)
        agenda: 'agenda', qualidade: 'qualidade', indicadores: 'indicadores', 'mk-docas': 'docas', 'mk-divergencias': 'divergencias'
    };
    // false = a tela não está no plano da empresa; true = está (ou não há plano)
    function telaNoPlano(view) {
        const t = tenant();
        if (!t || !VIEW_PLANO[view]) return true;
        try { return t.temModulo(VIEW_PLANO[view]) !== false; } catch (e) { return true; }
    }
    // Módulo de permissão -> módulos do plano que o liberam (sem entrada = sempre liberado)
    const MODULO_PLANO = {
        patio: ['patio'], mapas: ['mapas'], pesagem: ['pesagem'], carregamento: ['carregamento'],
        recebimento: ['portal-xml', 'pedidos', 'agenda', 'docas'], portaria: ['portaria'], qualidade: ['qualidade'],
        chamados: ['chamados'], requisicoes: ['requisicoes'], compras: ['requisicoes', 'pedidos'], estoque: ['requisicoes', 'estoque'], expedicao: ['expedicao'],
        manutencao: ['chamados'], financeiro: ['relatorios'], cadastros: ['cadastros'], produtos: ['produtos'],
        relatorios: ['relatorios', 'indicadores'], dashboard: ['dashboard'], notificacoes: ['notificacoes'], chat: ['chat'],
        usuarios: ['admin']
    };

    // -----------------------------------------------------------------
    // Regras (funções puras; o teste usa estas)
    // -----------------------------------------------------------------
    function concede(lista, perm) {
        if (!Array.isArray(lista)) return false;
        const p = String(perm).split('.');
        const alvo = ['*', perm, p[0] + '.*', '*.' + p[1]];
        return lista.some(v => alvo.includes(String(v)));
    }
    function concedeAcao(lista, perm) {
        if (concede(lista, perm)) return true;
        const p = String(perm).split('.');
        const eq = ACAO_EQUIVALENTE[p[1]];
        return eq ? concede(lista, p[0] + '.' + eq) : false;
    }
    // Igual a aw_perfil_derivado() da 007
    function perfilDerivado(role, sector, sub) {
        const r = String(role || '').toLowerCase();
        const s = semAcento(String(sector || '').trim().toLowerCase());
        const st = String(sub || '').trim().toUpperCase();
        if (r.includes('admin')) return 'administrador';
        if (r.includes('encarreg')) return 'encarregado';
        if (s === 'conferente' || s === 'conferencia') {
            return { MANUT: 'manutencao', INFRA: 'manutencao', LAB: 'qualidade', PESAGEM: 'balanca', GAVA: 'portaria', COMPRAS: 'compras' }[st] || 'conferente';
        }
        if (['recebimento', 'portaria', 'balanca', 'qualidade', 'compras', 'expedicao', 'manutencao', 'financeiro', 'diretoria', 'fornecedor', 'transportadora'].includes(s)) return s;
        return 'conferente';
    }

    const registrados = {};      // módulos registrados por outras telas (setores)
    const viewsRegistradas = {}; // tela -> módulo

    function catalogo() {
        const base = MODULOS.map(m => Object.assign({}, m, { acoes: m.acoes.slice() }));
        Object.keys(registrados).forEach(id => {
            const r = registrados[id];
            const m = base.find(x => x.id === id);
            if (m) r.acoes.forEach(a => { if (!m.acoes.includes(a)) m.acoes.push(a); });
            else base.push({ id, nome: r.titulo || id, grupo: r.grupo || 'Setores', acoes: r.acoes.slice() });
        });
        return base;
    }
    function registrar(modulo, def) {
        if (!modulo) return;
        const d = def || {};
        const acoes = Array.isArray(d.acoes) && d.acoes.length ? d.acoes.map(String) : ['ver', 'criar', 'editar', 'excluir'];
        const r = registrados[modulo] || { acoes: [] };
        r.titulo = d.titulo || d.nome || r.titulo;
        r.grupo = d.grupo || r.grupo;
        acoes.forEach(a => { if (!r.acoes.includes(a)) r.acoes.push(a); });
        registrados[modulo] = r;
        (Array.isArray(d.views) ? d.views : []).forEach(v => { viewsRegistradas[v] = modulo; });
    }

    // Lista de perfis personalizados (aw_perfis) e configuração (aw_seguranca)
    const perfisSalvos = () => (Array.isArray(W.awPerfisData) ? W.awPerfisData : []);
    function cfg() {
        const l = Array.isArray(W.awSegurancaData) ? W.awSegurancaData : [];
        return Object.assign({ id: 'cfg', mfaAdminObrigatorio: false, retencaoDias: 365 }, l.find(x => x && x.id === 'cfg') || {});
    }
    function permsDoPerfil(id) {
        if (id === 'administrador') return ['*'];
        const s = perfisSalvos().find(p => p && p.id === id);
        if (s && Array.isArray(s.perms)) return s.perms;
        return PERFIS_PADRAO[id] || [];
    }
    function listaPerfis() {
        const ids = Object.keys(PERFIS_PADRAO);
        perfisSalvos().forEach(p => { if (p && p.id && !ids.includes(p.id)) ids.push(p.id); });
        return ids.map(id => {
            const s = perfisSalvos().find(p => p && p.id === id);
            const info = PERFIS_INFO[id] || {};
            return { id, nome: (s && s.nome) || info.nome || id, desc: (s && s.descricao) || info.desc || '', padrao: !!PERFIS_PADRAO[id], personalizado: !!s, externo: !!info.externo };
        });
    }
    function nomePerfil(id) { const p = listaPerfis().find(x => x.id === id); return p ? p.nome : (id || '---'); }

    function entradaUsuario(user) {
        if (!user || !user.username) return null;
        const l = Array.isArray(W.usersData) ? W.usersData : [];
        const n = String(user.username).toLowerCase();
        return l.find(u => u && u.username && String(u.username).toLowerCase() === n) || null;
    }
    function isAdminUser(user) {
        if (!user) return false;
        const r = String(user.role || '').toLowerCase();
        return String(user.username || '').toLowerCase() === 'admin' || r.includes('admin');
    }
    function perfilExplicito(user) {
        const e = entradaUsuario(user);
        const v = e && e.perfil !== undefined ? e.perfil : (user && user.perfil);
        return v ? String(v) : '';
    }
    function perfilDe(user) {
        return perfilExplicito(user) || perfilDerivado(user && user.role, user && user.sector, user && (user.subType || user.sub_type));
    }

    function tenant() { const t = W.AWTenant; return t && typeof t.temModulo === 'function' ? t : null; }
    function planoPermite(modulo) {
        const t = tenant();
        if (!t) return true;
        const ids = MODULO_PLANO[modulo] || (registrados[modulo] ? [modulo] : null);
        if (!ids) return true;
        try { return ids.some(id => t.temModulo(id) !== false); } catch (e) { return true; }
    }
    function empresaGrava() {
        const t = W.AWTenant;
        if (!t || typeof t.podeGravar !== 'function') return true;
        try { return t.podeGravar() !== false; } catch (e) { return true; }
    }

    // Flags antigas de qualquer usuário (mesma regra do resolveUserPermissions)
    function flagsAntigas(user) {
        if (user && W.loggedUser && user === W.loggedUser && W.userPermissions && !perfilExplicito(user)) return W.userPermissions;
        if (typeof W.awResolverPermissoesLegadas === 'function') {
            try { return W.awResolverPermissoesLegadas(user, W.usersData || [], W.groupsData || []); } catch (e) { /* segue */ }
        }
        return null;
    }
    function setorDe(user) { return semAcento(String((user && user.sector) || '').toLowerCase()); }

    function pode(modulo, acao, user) {
        const u = user || W.loggedUser;
        if (!u || !modulo) return false;
        const a = acao || 'ver';
        const perm = modulo + '.' + a;
        if (!planoPermite(modulo)) return false;
        if (a !== 'ver' && !empresaGrava()) return false;
        if (isAdminUser(u)) return true;
        const pf = perfilExplicito(u);
        if (pf) return pf === 'administrador' ? true : concedeAcao(permsDoPerfil(pf), perm);
        // Sem perfil: regras antigas para o que já existia
        if (perm === 'mapas.tratar') return setorDe(u) === 'recebimento';
        const flag = LEGADO[perm];
        if (flag) {
            const f = flagsAntigas(u);
            if (f && f[flag] !== undefined) return f[flag] !== false;
        }
        return concedeAcao(PERFIS_PADRAO[perfilDerivado(u.role, u.sector, u.subType || u.sub_type)] || [], perm);
    }

    // undefined = tela que não é controlada aqui (a regra antiga decide)
    function podeVer(view, user) {
        const u = user || W.loggedUser;
        if (!u) return false;
        if (view === 'perfil' || view === 'configuracoes') return true;
        const t = tenant();
        if (t && VIEW_PLANO[view]) { try { if (t.temModulo(VIEW_PLANO[view]) === false) return false; } catch (e) { /* segue */ } }
        if (view === 'admin') return isAdminUser(u);
        const mod = VIEW_MODULO[view] || viewsRegistradas[view] || (registrados[view] ? view : null);
        if (!mod) return undefined;
        return pode(mod, 'ver', u);
    }

    // Para quem tem perfil escolhido: as flags antigas saem da matriz
    function flagsLegadas(user) {
        const u = user || W.loggedUser;
        const p = (m, a) => pode(m, a, u);
        return {
            canSignMap: p('mapas', 'assinar'), canEditTruck: p('patio', 'editar'), canDeleteTruck: p('patio', 'excluir'),
            canMoveTruck: p('patio', 'mover'), canReleaseTruck: p('patio', 'liberar'), canManageCatalogs: p('cadastros', 'editar'),
            canViewNotifications: p('notificacoes', 'ver'), canViewReports: p('relatorios', 'ver'),
            showMenuPatio: p('patio', 'ver'), showMenuMapas: p('mapas', 'ver'), showMenuMateriaPrima: p('pesagem', 'ver'),
            showMenuCarregamento: p('carregamento', 'ver'), showMenuRelatorios: p('relatorios', 'ver'), showMenuDashboard: p('dashboard', 'ver'),
            showMenuCadastros: p('cadastros', 'ver'), showMenuProdutos: p('produtos', 'ver'), showMenuNotif: p('notificacoes', 'ver'),
            showMenuChat: p('chat', 'ver')
        };
    }

    // -----------------------------------------------------------------
    // Coleções no AW.store (aw_perfis, aw_seguranca)
    // -----------------------------------------------------------------
    function registrarColecoes() {
        const st = AW.store;
        if (!st || !st.collections) return false;
        if (!st.collections.awPerfis) st.collections.awPerfis = { key: 'aw_perfis', global: 'awPerfisData', route: 'perfis' };
        if (!st.collections.awSeguranca) st.collections.awSeguranca = { key: 'aw_seguranca', global: 'awSegurancaData', route: 'seguranca' };
        if (!Array.isArray(W.awPerfisData)) W.awPerfisData = [];
        if (!Array.isArray(W.awSegurancaData)) W.awSegurancaData = [];
        if (!st.__awPerm && typeof st.onChange === 'function') {
            st.__awPerm = true;
            st.onChange((name) => { if (name === 'awPerfis' || name === 'awSeguranca') agendarReaplicar(); });
        }
        return true;
    }

    // Aplica de novo no menu quando a matriz, os usuários ou a empresa mudam
    let reaplicarT = null;
    function agendarReaplicar() { clearTimeout(reaplicarT); reaplicarT = setTimeout(reaplicar, 60); }
    const MENU_VIEW = { menuPatio: 'patio', menuMapas: 'mapas', menuMateriaPrima: 'materia-prima', menuCarregamento: 'carregamento', menuRelatorios: 'relatorios', menuDashboard: 'dashboard', menuCadastros: 'cadastros', menuProdutos: 'produtos', menuNotif: 'notificacoes', menuChat: 'chat' };
    function reaplicar() {
        if (!W.loggedUser) return;
        try { if (typeof W.resolveUserPermissions === 'function') W.resolveUserPermissions(); } catch (e) { console.warn('[Permissões]', e); }
        aplicarMenu();
    }
    function aplicarMenu() {
        if (!D || typeof W.isViewAllowed !== 'function') return;
        Object.keys(MENU_VIEW).forEach(id => {
            const el = $(id);
            if (el) { let ok = true; try { ok = W.isViewAllowed(MENU_VIEW[id]); } catch (e) { ok = true; } el.style.display = ok ? 'flex' : 'none'; }
        });
        const link = $('awxMenu-perfis-permissoes');
        if (link) link.style.display = podeVer('perfis-permissoes') ? '' : 'none';
    }

    // -----------------------------------------------------------------
    // Proteções nas ações antigas (o banco confere as mesmas regras)
    // -----------------------------------------------------------------
    function protegerAcoes() {
        if (typeof W.deleteMapCego === 'function' && !W.deleteMapCego.__awPerm) {
            const orig = W.deleteMapCego;
            const w = function (id) {
                const m = (W.mapData || []).find(x => x && x.id === id);
                if (m && m.launched && !isAdminUser(W.loggedUser)) {
                    alert('Mapa cego lançado não pode ser excluído. Só o administrador exclui.');
                    if (typeof W.closeContextMenu === 'function') W.closeContextMenu();
                    return;
                }
                if (!pode('mapas', 'excluir')) {
                    alert('Acesso negado: seu perfil não pode excluir mapas cegos.');
                    if (typeof W.closeContextMenu === 'function') W.closeContextMenu();
                    return;
                }
                return orig.apply(this, arguments);
            };
            Object.keys(orig).forEach(k => { try { w[k] = orig[k]; } catch (e) { /* só leitura */ } });
            w.__awPerm = true;
            W.deleteMapCego = w;
        }
        if (typeof W.resolveDivergence === 'function' && !W.resolveDivergence.__awPerm) {
            const orig = W.resolveDivergence;
            const w = function () {
                if (!pode('mapas', 'tratar')) return alert('Acesso negado: seu perfil não trata divergências.');
                return orig.apply(this, arguments);
            };
            Object.keys(orig).forEach(k => { try { w[k] = orig[k]; } catch (e) { /* só leitura */ } });
            w.__awPerm = true;
            W.resolveDivergence = w;
        }
    }

    // -----------------------------------------------------------------
    // Servidor: a 007 está aplicada?
    // -----------------------------------------------------------------
    let versaoServidor = null; // null = não sei; 0 = sem 007; 7 = com 007
    async function conferirServidor() {
        const c = client();
        if (isDemo() || !c || typeof c.rpc !== 'function') { versaoServidor = 0; return 0; }
        try {
            const r = await withTimeout(c.rpc('aw_seguranca_versao'), 8000);
            versaoServidor = r && !r.error && Number(r.data) >= 7 ? Number(r.data) : 0;
        } catch (e) { versaoServidor = 0; }
        return versaoServidor;
    }

    // -----------------------------------------------------------------
    // Verificação em duas etapas (Supabase Auth MFA, TOTP)
    // -----------------------------------------------------------------
    const mfaApi = () => { const c = client(); return c && c.auth && c.auth.mfa ? c.auth.mfa : null; };
    const mfa = {
        disponivel() { return !!mfaApi() && !isDemo(); },
        async estado() {
            const m = mfaApi();
            if (!m || isDemo()) return { ok: false, motivo: isDemo() ? 'No modo demonstração a verificação em duas etapas não é usada.' : 'Sem conexão com o servidor de login.' };
            try {
                const [f, a] = await Promise.all([withTimeout(m.listFactors(), 8000), withTimeout(m.getAuthenticatorAssuranceLevel(), 8000)]);
                if (f.error) throw f.error;
                const todos = (f.data && (f.data.all || f.data.totp)) || [];
                const totp = todos.filter(x => (x.factor_type || x.factorType || 'totp') === 'totp');
                return {
                    ok: true,
                    ativos: totp.filter(x => x.status === 'verified'),
                    pendentes: totp.filter(x => x.status !== 'verified'),
                    nivel: (a && a.data && a.data.currentLevel) || 'aal1',
                    proximo: (a && a.data && a.data.nextLevel) || 'aal1'
                };
            } catch (e) {
                return { ok: false, motivo: 'Não foi possível consultar a verificação em duas etapas agora (' + (e.message || e) + ').' };
            }
        },
        async ativar() {
            const m = mfaApi();
            if (!m) throw new Error('Sem conexão com o servidor de login.');
            const st = await mfa.estado();
            // fator começado e não confirmado: remove para começar de novo
            for (const p of (st.pendentes || [])) { try { await m.unenroll({ factorId: p.id }); } catch (e) { /* segue */ } }
            const r = await withTimeout(m.enroll({ factorType: 'totp', friendlyName: 'Controladoria ' + new Date().toISOString().slice(0, 10) }), 12000);
            if (r.error) throw r.error;
            return { factorId: r.data.id, qr: r.data.totp && r.data.totp.qr_code, segredo: r.data.totp && r.data.totp.secret };
        },
        async confirmar(factorId, codigo) {
            const m = mfaApi();
            if (!m) throw new Error('Sem conexão com o servidor de login.');
            const code = String(codigo || '').replace(/\D/g, '');
            if (code.length !== 6) throw new Error('Digite os 6 números do aplicativo.');
            let r;
            if (typeof m.challengeAndVerify === 'function') r = await withTimeout(m.challengeAndVerify({ factorId, code }), 12000);
            else {
                const ch = await withTimeout(m.challenge({ factorId }), 12000);
                if (ch.error) throw ch.error;
                r = await withTimeout(m.verify({ factorId, challengeId: ch.data.id, code }), 12000);
            }
            if (r.error) throw new Error(/invalid|expired/i.test(r.error.message || '') ? 'Código incorreto ou vencido. Confira a hora do celular e tente de novo.' : r.error.message);
            return true;
        },
        async desativar(factorId) {
            const m = mfaApi();
            if (!m) throw new Error('Sem conexão com o servidor de login.');
            const r = await withTimeout(m.unenroll({ factorId }), 12000);
            if (r.error) throw new Error(/aal2/i.test(r.error.message || '') ? 'Para desativar, entre de novo digitando o código do aplicativo.' : r.error.message);
            return true;
        },
        obrigatorioPara(user) { return isAdminUser(user || W.loggedUser) && !!cfg().mfaAdminObrigatorio; }
    };

    // Janela própria (não fecha clicando fora quando é obrigatória)
    function janela(titulo, corpo, botoes, bloqueante) {
        fecharJanela();
        if (!D) return null;
        const ov = D.createElement('div');
        ov.className = 'pm-ov';
        ov.id = 'pmOverlay';
        ov.innerHTML = `<div class="pm-box" role="dialog" aria-modal="true" aria-labelledby="pmTitulo">
            <div class="pm-head"><b id="pmTitulo">${esc(titulo)}</b>${bloqueante ? '' : '<button type="button" class="pm-x" data-pmfechar title="Fechar"><i class="fas fa-xmark"></i></button>'}</div>
            <div class="pm-body">${corpo}</div>
            <div class="pm-foot">${botoes || ''}</div></div>`;
        D.body.appendChild(ov);
        ov.addEventListener('click', (e) => {
            if (e.target.closest('[data-pmfechar]') || (!bloqueante && e.target === ov)) fecharJanela();
        });
        return ov;
    }
    function fecharJanela() { const o = $('pmOverlay'); if (o) o.remove(); }

    async function abrirAtivacao(opts) {
        const o = opts || {};
        let dados;
        try { dados = await mfa.ativar(); } catch (e) { toast('Não foi possível começar: ' + (e.message || e), 'danger'); return false; }
        return new Promise((resolve) => {
            const ov = janela('Ativar verificação em duas etapas', `
                ${o.motivo ? `<p class="pm-aviso">${esc(o.motivo)}</p>` : ''}
                <ol class="pm-passos">
                    <li>Instale no celular um aplicativo autenticador (Google Authenticator, Microsoft Authenticator ou similar).</li>
                    <li>No aplicativo, leia o código abaixo (ou digite a chave).</li>
                    <li>Digite os 6 números que aparecem no aplicativo.</li>
                </ol>
                <div class="pm-qr"><img id="pmQr" alt="Código para o aplicativo autenticador"></div>
                <label class="sv-label">Chave (se não der para ler o código)</label>
                <div class="pm-segredo mono" id="pmSegredo"></div>
                <label class="sv-label" for="pmCodigo">Código de 6 números</label>
                <input id="pmCodigo" class="sx-in pm-codigo" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="000000">
                <div class="pm-erro" id="pmErro"></div>`,
                `${o.bloqueante ? '<button type="button" class="sx-tbtxt" data-pmsair>Sair do sistema</button>' : '<button type="button" class="sx-tbtxt" data-pmfechar>Cancelar</button>'}<span class="sx-grow"></span><button type="button" class="sx-tbtxt pm-pri" id="pmConfirmar"><i class="fas fa-shield-halved"></i> Ativar</button>`,
                !!o.bloqueante);
            if (!ov) return resolve(false);
            const img = $('pmQr'); if (img && dados.qr) img.src = dados.qr; // atribuição direta: sem HTML
            const sg = $('pmSegredo'); if (sg) sg.textContent = dados.segredo || '';
            const inp = $('pmCodigo'); if (inp) setTimeout(() => inp.focus(), 50);
            const enviar = async () => {
                const btn = $('pmConfirmar'); if (btn) btn.disabled = true;
                try {
                    await mfa.confirmar(dados.factorId, inp.value);
                    fecharJanela();
                    toast('Verificação em duas etapas ativada. Nas próximas entradas o sistema vai pedir o código do aplicativo.', 'ok');
                    resolve(true);
                } catch (e) {
                    const er = $('pmErro'); if (er) er.textContent = e.message || String(e);
                    if (btn) btn.disabled = false;
                }
            };
            ov.addEventListener('click', (e) => {
                if (e.target.closest('#pmConfirmar')) enviar();
                if (e.target.closest('[data-pmsair]') && typeof W.logout === 'function') W.logout();
                if (e.target.closest('[data-pmfechar]')) resolve(false);
            });
            if (inp) inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') enviar(); });
        });
    }

    function abrirVerificacao(fator) {
        return new Promise((resolve) => {
            const ov = janela('Verificação em duas etapas', `
                <p>Sua conta usa verificação em duas etapas. Digite o código de 6 números do aplicativo autenticador para continuar.</p>
                <input id="pmCodigo" class="sx-in pm-codigo" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="000000">
                <div class="pm-erro" id="pmErro"></div>`,
                '<button type="button" class="sx-tbtxt" data-pmsair>Sair do sistema</button><span class="sx-grow"></span><button type="button" class="sx-tbtxt pm-pri" id="pmConfirmar"><i class="fas fa-unlock-keyhole"></i> Continuar</button>',
                true);
            if (!ov) return resolve(false);
            const inp = $('pmCodigo'); if (inp) setTimeout(() => inp.focus(), 50);
            const enviar = async () => {
                const btn = $('pmConfirmar'); if (btn) btn.disabled = true;
                try { await mfa.confirmar(fator.id, inp.value); fecharJanela(); resolve(true); }
                catch (e) { const er = $('pmErro'); if (er) er.textContent = e.message || String(e); if (btn) btn.disabled = false; }
            };
            ov.addEventListener('click', (e) => {
                if (e.target.closest('#pmConfirmar')) enviar();
                if (e.target.closest('[data-pmsair]') && typeof W.logout === 'function') W.logout();
            });
            if (inp) inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') enviar(); });
        });
    }

    // Na entrada: pede o código (quem ativou) ou obriga a ativar (admin, se a empresa exige)
    let portaoFeito = false;
    async function portao() {
        if (portaoFeito || !W.loggedUser || !mfa.disponivel()) return;
        portaoFeito = true;
        const st = await mfa.estado();
        if (!st.ok) return;
        if (st.nivel === 'aal1' && st.proximo === 'aal2' && st.ativos.length) {
            const ok = await abrirVerificacao(st.ativos[0]);
            if (ok) { toast('Código conferido. Carregando os dados...', 'ok'); setTimeout(() => location.reload(), 600); }
            return;
        }
        // espera os dados chegarem para ler a configuração da empresa
        let n = 0;
        while (!W.isDataLoadedFromServer && n++ < 60) await new Promise(r => setTimeout(r, 1000));
        if (mfa.obrigatorioPara(W.loggedUser) && !st.ativos.length) {
            await abrirAtivacao({ bloqueante: true, motivo: 'A empresa exige verificação em duas etapas para administradores. Ative para continuar.' });
        }
    }

    // Cartão na Área do Usuário (chamado por renderProfileArea)
    async function cartaoMfa(container) {
        if (!D || !container) return;
        let card = container.querySelector('#pmMfaCard');
        if (!card) {
            card = D.createElement('div');
            card.id = 'pmMfaCard';
            card.className = 'pm-card';
            container.appendChild(card);
        }
        const admin = isAdminUser(W.loggedUser);
        card.innerHTML = `<div class="pm-card-h"><i class="fas fa-shield-halved"></i> Verificação em duas etapas</div><div class="pm-card-b">Consultando...</div>`;
        const corpo = card.querySelector('.pm-card-b');
        const st = await mfa.estado();
        if (!st.ok) { corpo.innerHTML = `<p class="sv-note">${esc(st.motivo)}</p>`; return; }
        const ativo = st.ativos.length > 0;
        const obrig = mfa.obrigatorioPara(W.loggedUser);
        corpo.innerHTML = `
            <p>Além da senha, o sistema pede um código de 6 números gerado por um aplicativo no celular. ${admin ? 'Recomendado para administradores.' : 'Opcional.'}</p>
            <div class="sv-line"><span>Situação</span><b>${ativo ? '<span class="sk-chip ok">Ativa</span>' : '<span class="sk-chip muted">Desativada</span>'}</b></div>
            ${obrig ? '<div class="sv-line"><span>Regra da empresa</span><b><span class="sk-chip warn">Obrigatória para administradores</span></b></div>' : ''}
            <div class="pm-card-acoes">${ativo
                ? (obrig ? '<span class="sv-note">Não pode ser desativada enquanto a empresa exigir.</span>' : '<button type="button" class="sx-tbtxt" data-pmdesativar>Desativar</button>')
                : '<button type="button" class="sx-tbtxt pm-pri" data-pmativar><i class="fas fa-shield-halved"></i> Ativar</button>'}</div>`;
        corpo.onclick = async (e) => {
            if (e.target.closest('[data-pmativar]')) { if (await abrirAtivacao({})) cartaoMfa(container); }
            if (e.target.closest('[data-pmdesativar]')) {
                if (!confirm('Desativar a verificação em duas etapas? A conta fica protegida só pela senha.')) return;
                try { for (const f of st.ativos) await mfa.desativar(f.id); toast('Verificação em duas etapas desativada.', 'ok'); }
                catch (er) { toast(er.message || String(er), 'danger'); }
                cartaoMfa(container);
            }
        };
    }

    // -----------------------------------------------------------------
    // Tela "Perfis e permissões" (administrador)
    // -----------------------------------------------------------------
    const ui = { modo: 'permissoes', perfil: 'conferente', q: '', rascunho: {}, hist: [], histErr: '', histLista: '', histCarregado: false, chatModo: '' };
    const podeEditar = () => pode('seguranca', 'editar');

    function viewHtml() {
        return `
        <div class="sx-screen">
            <div class="sk-pane active">
                <div class="sx-layout pm-layout">
                    <aside class="sx-filter">
                        <div class="sx-filter-top">
                            <button class="sx-fbtn" data-ftoggle><i class="fas fa-filter"></i> Filtro</button>
                            <button class="sx-fbtn apply" id="pmNovo" title="Criar um perfil novo a partir do selecionado"><i class="fas fa-plus"></i> Novo perfil</button>
                        </div>
                        <div class="sx-filter-head"><b>Perfis</b><span class="sx-count pm-mini" id="pmQtdPerfis">0</span></div>
                        <div class="sx-fbody"><div class="pm-perfis" id="pmPerfis"></div><div class="sv-sum" id="pmResumo"></div></div>
                    </aside>
                    <section class="sx-main">
                        <div class="sx-toolbar">
                            <button class="sx-tb" data-ftoggle title="Mostrar/esconder o filtro"><i class="fas fa-table-list"></i></button>
                            <span class="awx-seg">
                                <button class="sx-tbtxt" data-pmmodo="permissoes">Permissões</button>
                                <button class="sx-tbtxt" data-pmmodo="usuarios">Usuários</button>
                                <button class="sx-tbtxt" data-pmmodo="historico">Histórico</button>
                                <button class="sx-tbtxt" data-pmmodo="seguranca">Segurança</button>
                            </span>
                            <button class="sx-tb" id="pmSalvar" title="Salvar as alterações do perfil"><i class="fas fa-floppy-disk"></i></button>
                            <button class="sx-tb" id="pmDesfazer" title="Desfazer as alterações não salvas"><i class="fas fa-rotate-left"></i></button>
                            <button class="sx-tb" id="pmPadrao" title="Voltar o perfil ao padrão do sistema"><i class="fas fa-arrows-rotate"></i></button>
                            <button class="sx-tb" id="pmExcluir" title="Excluir o perfil criado pela empresa"><i class="fas fa-trash"></i></button>
                            <button class="sx-tb" id="pmAtualizar" title="Atualizar"><i class="fas fa-rotate"></i></button>
                            <span class="sx-count" id="pmCount">0</span>
                            <span class="sx-grow"></span>
                            <div class="sx-search"><i class="fas fa-magnifying-glass"></i><input id="pmBusca" placeholder="Pesquisar na grade"></div>
                        </div>
                        <div class="sx-gridwrap" id="pmArea"><table class="sx-grid" id="pmGrid"><thead></thead><tbody></tbody></table></div>
                        <div class="sx-foot" id="pmFoot"></div>
                    </section>
                </div>
            </div>
        </div>`;
    }

    function permsAtuais(id) {
        if (ui.rascunho[id]) return Array.from(ui.rascunho[id]);
        return permsDoPerfil(id);
    }
    function usuariosLista() { return (Array.isArray(W.usersData) ? W.usersData : []).filter(u => u && u.username); }
    function contagemPorPerfil() {
        const c = {};
        usuariosLista().forEach(u => { const p = perfilDe(u); c[p] = (c[p] || 0) + 1; });
        return c;
    }

    function renderPerfis() {
        const box = $('pmPerfis');
        if (!box) return;
        const cont = contagemPorPerfil();
        const ps = listaPerfis();
        box.innerHTML = ps.map(p => `<button type="button" class="pm-perfil${p.id === ui.perfil ? ' on' : ''}" data-pmperfil="${esc(p.id)}">
            <span class="pm-pn">${esc(p.nome)}${ui.rascunho[p.id] ? ' *' : ''}</span>
            <span class="pm-pd">${esc(p.desc)}</span>
            <span class="pm-pc">${cont[p.id] || 0} usuário(s)${p.personalizado ? ' · ajustado' : ''}${p.externo ? ' · externo' : ''}</span></button>`).join('');
        const q = $('pmQtdPerfis'); if (q) q.textContent = ps.length;
        const resumo = $('pmResumo');
        if (resumo) {
            const srv = versaoServidor === null ? '<span class="sk-chip muted">Consultando</span>' : versaoServidor >= 7 ? '<span class="sk-chip ok">Ativas</span>' : '<span class="sk-chip warn">Só no navegador</span>';
            resumo.innerHTML = `<div class="sv-line"><span>Regras no servidor (007)</span><b>${srv}</b></div>
                <p class="sv-note">Quem não tem perfil escolhido segue as regras de hoje (grupo e setor). Escolha o perfil de cada pessoa na aba Usuários.</p>`;
        }
    }

    function linhasPermissoes() {
        const id = ui.perfil;
        const lista = permsAtuais(id);
        const travado = id === 'administrador' || !podeEditar();
        const q = ui.q.toLowerCase();
        return catalogo().filter(m => !q || (m.nome + ' ' + m.grupo + ' ' + m.id).toLowerCase().includes(q)).map(m => {
            const noPlano = planoPermite(m.id);
            const acoes = m.acoes.map(a => {
                const perm = m.id + '.' + a;
                const on = id === 'administrador' || concedeAcao(lista, perm);
                const srv = NO_SERVIDOR.includes(perm);
                return `<label class="pm-ac${on ? ' on' : ''}" title="${esc(perm)}${srv ? ' (conferido também no servidor)' : ''}"><input type="checkbox" data-pmperm="${esc(perm)}"${on ? ' checked' : ''}${travado ? ' disabled' : ''}> ${esc(ACOES_NOME[a] || a)}${srv ? ' <i class="fas fa-server pm-srv"></i>' : ''}</label>`;
            }).join('');
            return `<tr><td><b>${esc(m.nome)}</b><div class="pm-sub mono">${esc(m.id)}</div></td><td>${esc(m.grupo)}</td><td class="pm-acoes-td"><div class="pm-acoes">${acoes}</div></td>
                <td>${noPlano ? '<span class="sk-chip ok">Contratado</span>' : '<span class="sk-chip muted">Fora do plano</span>'}</td></tr>`;
        });
    }

    function linhasUsuarios() {
        const q = ui.q.toLowerCase();
        const admin = podeEditar();
        const ps = listaPerfis();
        return usuariosLista().filter(u => !q || [u.username, u.fullname, u.role, u.sector, nomePerfil(perfilDe(u))].join(' ').toLowerCase().includes(q)).map(u => {
            const exp = perfilExplicito(u);
            const der = perfilDerivado(u.role, u.sector, u.subType);
            const isAdm = isAdminUser(u);
            const opts = `<option value=""${exp ? '' : ' selected'}>Pelo setor (${esc(nomePerfil(der))})</option>` + ps.map(p => `<option value="${esc(p.id)}"${exp === p.id ? ' selected' : ''}>${esc(p.nome)}</option>`).join('');
            return `<tr><td><b>${esc(u.username)}</b></td><td>${esc(u.fullname || '')}</td><td>${esc(u.role || 'user')}</td><td>${esc((u.sector || '') + (u.subType ? ' (' + u.subType + ')' : ''))}</td>
                <td>${isAdm ? '<span class="sk-chip ok">Administrador (cargo)</span>' : `<select class="sx-in pm-sel" data-pmuser="${esc(u.username)}"${admin ? '' : ' disabled'}>${opts}</select>`}</td>
                <td>${isAdm ? 'Cargo' : exp ? '<span class="sk-chip">Escolhido</span>' : '<span class="sk-chip muted">Regras de hoje</span>'}</td></tr>`;
        });
    }

    const fmtDT = (v) => { const d = new Date(v); return isNaN(d) ? '---' : d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }); };
    const nomeLista = (k) => { try { return (AW.futuro && AW.futuro.label) ? AW.futuro.label(k) : k; } catch (e) { return k; } };
    const curto = (v) => { if (v === null || v === undefined) return 'vazio'; const s = typeof v === 'string' ? v : JSON.stringify(v); return s.length > 60 ? s.slice(0, 60) + '...' : s; };

    async function carregarHistorico() {
        ui.histErr = '';
        const c = client();
        if (isDemo()) { ui.hist = []; ui.histErr = 'No modo demonstração o histórico do servidor não é consultado.'; ui.histCarregado = true; return; }
        if (!c || typeof c.from !== 'function') { ui.hist = []; ui.histErr = 'Sem conexão com o servidor.'; ui.histCarregado = true; return; }
        try {
            let qb = c.from('registro_historico').select('id,colecao,registro_id,acao,campos,usuario,em').order('em', { ascending: false }).limit(500);
            if (ui.histLista) qb = qb.eq('colecao', ui.histLista);
            const r = await withTimeout(qb, 15000);
            if (r.error) throw r.error;
            ui.hist = r.data || [];
        } catch (e) {
            const msg = String((e && (e.message || e.code)) || e);
            ui.hist = [];
            ui.histErr = /registro_historico|42P01|PGRST205/i.test(msg) ? 'O histórico por registro começa a funcionar quando a migração 007 (supabase/migrations/007_seguranca.sql) for aplicada.' : 'Não foi possível ler o histórico: ' + msg;
        }
        ui.histCarregado = true;
    }
    function linhasHistorico() {
        const q = ui.q.toLowerCase();
        return ui.hist.filter(h => !q || [h.colecao, h.registro_id, h.usuario, JSON.stringify(h.campos || {})].join(' ').toLowerCase().includes(q)).map(h => {
            const campos = Object.keys(h.campos || {}).slice(0, 6).map(k => `<div class="pm-dif"><b>${esc(k)}</b>: ${esc(curto(h.campos[k] && h.campos[k].de))} <i class="fas fa-arrow-right"></i> ${esc(curto(h.campos[k] && h.campos[k].para))}</div>`).join('');
            const mais = Object.keys(h.campos || {}).length > 6 ? `<div class="pm-sub">e mais ${Object.keys(h.campos).length - 6} campo(s)</div>` : '';
            const chip = h.acao === 'criou' ? 'ok' : h.acao === 'excluiu' ? 'warn' : '';
            return `<tr><td>${fmtDT(h.em)}</td><td>${esc(String(h.usuario || '---').toUpperCase())}</td><td>${esc(nomeLista(h.colecao))}</td><td class="mono">${esc(h.registro_id)}</td>
                <td><span class="sk-chip ${chip}">${esc({ criou: 'Criou', alterou: 'Alterou', excluiu: 'Excluiu' }[h.acao] || h.acao)}</span></td><td>${campos || '---'}${mais}</td></tr>`;
        });
    }

    function htmlSeguranca() {
        const c = cfg();
        const ed = podeEditar();
        const chat = ui.chatModo === 'servidor' ? '<span class="sk-chip ok">Tabela privada (cada um lê só as suas conversas)</span>' : ui.chatModo === 'lista' ? '<span class="sk-chip warn">Lista compartilhada (aplique a 007)</span>' : '<span class="sk-chip muted">Consultando</span>';
        return `<div class="pm-form">
            <h3>Regras da empresa</h3>
            <label class="pm-chk"><input type="checkbox" id="pmMfaObrig"${c.mfaAdminObrigatorio ? ' checked' : ''}${ed ? '' : ' disabled'}> Exigir verificação em duas etapas (aplicativo autenticador) para administradores</label>
            <label class="sv-label" for="pmRetencao">Guardar o histórico por registro por (dias)</label>
            <input id="pmRetencao" class="sx-in pm-num" type="number" min="30" max="3650" step="1" value="${esc(c.retencaoDias)}"${ed ? '' : ' disabled'}>
            <div class="pm-form-acoes"><button type="button" class="sx-tbtxt pm-pri" id="pmSalvarCfg"${ed ? '' : ' disabled'}><i class="fas fa-floppy-disk"></i> Salvar regras</button></div>
            <h3>Situação</h3>
            <div class="sv-line"><span>Regras no servidor (migração 007)</span><b>${versaoServidor >= 7 ? '<span class="sk-chip ok">Aplicada</span>' : versaoServidor === null ? '<span class="sk-chip muted">Consultando</span>' : '<span class="sk-chip warn">Não aplicada: as regras valem só no navegador</span>'}</b></div>
            <div class="sv-line"><span>Chat</span><b>${chat}</b></div>
            <div class="sv-line"><span>Mapa cego lançado</span><b>${versaoServidor >= 7 ? 'Travado no servidor' : 'Travado só na tela'}</b></div>
            <div class="sv-line"><span>Minha verificação em duas etapas</span><b><button type="button" class="sx-tbtxt" id="pmIrPerfil">Abrir na Área do Usuário</button></b></div>
            <p class="sv-note">Perfis externos (Fornecedor, Transportadora) ainda baixam as listas da empresa no navegador: só libere para parceiros de confiança até o portal externo próprio ficar pronto.</p>
        </div>`;
    }

    function render() {
        const area0 = $('pmArea');
        if (!area0) return;
        if (ui.modo !== 'seguranca' && !$('pmGrid')) area0.innerHTML = '<table class="sx-grid" id="pmGrid"><thead></thead><tbody></tbody></table>';
        const g = $('pmGrid');
        if (!listaPerfis().some(p => p.id === ui.perfil)) ui.perfil = 'conferente';
        D.querySelectorAll('[data-pmmodo]').forEach(b => b.classList.toggle('on', b.dataset.pmmodo === ui.modo));
        renderPerfis();
        const area = $('pmArea');
        const ed = podeEditar();
        const set = (id, dis) => { const b = $(id); if (b) b.disabled = !!dis; };
        const custom = !PERFIS_PADRAO[ui.perfil];
        const personalizado = perfisSalvos().some(p => p && p.id === ui.perfil);
        set('pmSalvar', !ed || ui.modo !== 'permissoes' || !ui.rascunho[ui.perfil]);
        set('pmDesfazer', ui.modo !== 'permissoes' || !ui.rascunho[ui.perfil]);
        set('pmPadrao', !ed || ui.modo !== 'permissoes' || custom || !personalizado);
        set('pmExcluir', !ed || ui.modo !== 'permissoes' || !custom);
        set('pmNovo', !ed);
        let head = [], rows = [], foot = '';
        if (ui.modo === 'seguranca') {
            if (area) area.innerHTML = htmlSeguranca();
            const cnt = $('pmCount'); if (cnt) cnt.textContent = '-';
            const f = $('pmFoot'); if (f) f.innerHTML = 'Regras gravadas na lista <b>aw_seguranca</b> da empresa.';
            return;
        }
        if (ui.modo === 'permissoes') {
            head = ['Módulo', 'Grupo', 'Ações permitidas', 'Plano da empresa'];
            rows = linhasPermissoes();
            foot = `Perfil: <b>${esc(nomePerfil(ui.perfil))}</b>${ui.perfil === 'administrador' ? ' (sempre tudo)' : ''} &nbsp; <i class="fas fa-server pm-srv"></i> = conferido também no servidor`;
        } else if (ui.modo === 'usuarios') {
            head = ['Usuário', 'Nome', 'Cargo', 'Setor', 'Perfil de acesso', 'Origem'];
            rows = linhasUsuarios();
            foot = `Usuários: <b>${usuariosLista().length}</b>. O perfil vale na hora para menu e telas; quem não tem perfil segue as regras de hoje.`;
        } else {
            head = ['Quando', 'Usuário', 'Lista', 'Registro', 'Ação', 'O que mudou'];
            rows = ui.histCarregado ? linhasHistorico() : [];
            foot = `Alterações listadas: <b>${ui.hist.length}</b> (últimas 500)`;
        }
        g.querySelector('thead').innerHTML = '<tr>' + head.map(h => `<th>${esc(h)}</th>`).join('') + '</tr>';
        const tb = g.querySelector('tbody');
        if (ui.modo === 'historico' && !ui.histCarregado) tb.innerHTML = `<tr><td colspan="${head.length}" class="sx-empty">Carregando...</td></tr>`;
        else if (ui.modo === 'historico' && ui.histErr) tb.innerHTML = `<tr><td colspan="${head.length}" class="sx-empty">${esc(ui.histErr)}</td></tr>`;
        else if (!rows.length) tb.innerHTML = `<tr><td colspan="${head.length}" class="sx-empty">${ui.modo === 'historico' ? 'Nenhuma alteração registrada ainda.' : 'Nada encontrado.'}</td></tr>`;
        else tb.innerHTML = rows.join('');
        const cnt = $('pmCount'); if (cnt) cnt.textContent = rows.length;
        const f = $('pmFoot'); if (f) f.innerHTML = foot;
    }

    function salvarPerfil(id) {
        if (!podeEditar()) return toast('Só o administrador altera perfis.', 'danger');
        const st = AW.store;
        if (!st || typeof st.upsert !== 'function') return toast('Não foi possível salvar agora.', 'danger');
        const perms = Array.from(ui.rascunho[id] || permsDoPerfil(id)).sort();
        const atual = perfisSalvos().find(p => p && p.id === id) || {};
        const info = PERFIS_INFO[id] || {};
        st.upsert('awPerfis', Object.assign({}, atual, { id, nome: atual.nome || info.nome || id, descricao: atual.descricao || info.desc || '', perms, atualizadoPor: (W.loggedUser && W.loggedUser.username) || '' }));
        delete ui.rascunho[id];
        toast(`Perfil "${nomePerfil(id)}" salvo.`, 'ok');
        agendarReaplicar();
        render();
    }

    function bind() {
        const sec = $('view-perfis-permissoes');
        if (!sec || sec.__pmBound) return;
        sec.__pmBound = true;
        sec.addEventListener('click', async (e) => {
            const m = e.target.closest('[data-pmmodo]');
            if (m) {
                ui.modo = m.dataset.pmmodo;
                if (ui.modo === 'historico' && !ui.histCarregado) { render(); await carregarHistorico(); }
                render(); return;
            }
            const p = e.target.closest('[data-pmperfil]');
            if (p) { ui.perfil = p.dataset.pmperfil; if (ui.modo !== 'permissoes') ui.modo = 'permissoes'; render(); return; }
            if (e.target.closest('#pmAtualizar')) { if (ui.modo === 'historico') { ui.histCarregado = false; render(); await carregarHistorico(); } await conferirServidor(); render(); return; }
            if (e.target.closest('#pmSalvar')) return salvarPerfil(ui.perfil);
            if (e.target.closest('#pmDesfazer')) { delete ui.rascunho[ui.perfil]; render(); return; }
            if (e.target.closest('#pmPadrao')) {
                if (!confirm(`Voltar "${nomePerfil(ui.perfil)}" às permissões padrão do sistema?`)) return;
                AW.store.remove('awPerfis', ui.perfil); delete ui.rascunho[ui.perfil]; agendarReaplicar(); render(); toast('Perfil voltou ao padrão.', 'ok'); return;
            }
            if (e.target.closest('#pmExcluir')) {
                const em = usuariosLista().filter(u => perfilExplicito(u) === ui.perfil).length;
                if (em) return toast(`Há ${em} usuário(s) com este perfil. Troque o perfil deles antes de excluir.`, 'warn');
                if (!confirm(`Excluir o perfil "${nomePerfil(ui.perfil)}"?`)) return;
                AW.store.remove('awPerfis', ui.perfil); delete ui.rascunho[ui.perfil]; ui.perfil = 'conferente'; render(); return;
            }
            if (e.target.closest('#pmNovo')) {
                if (!podeEditar()) return;
                const nome = (prompt(`Nome do perfil novo (começa com as permissões de "${nomePerfil(ui.perfil)}"):`) || '').trim();
                if (!nome) return;
                const base = semAcento(nome).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'perfil';
                let id = 'p-' + base, i = 2;
                while (listaPerfis().some(x => x.id === id)) id = 'p-' + base + '-' + (i++);
                AW.store.upsert('awPerfis', { id, nome: nome.slice(0, 60), descricao: 'Criado pela empresa a partir de ' + nomePerfil(ui.perfil), perms: Array.from(permsAtuais(ui.perfil)).sort(), base: ui.perfil, atualizadoPor: (W.loggedUser && W.loggedUser.username) || '' });
                ui.perfil = id; render(); toast('Perfil criado. Ajuste as permissões e salve.', 'ok'); return;
            }
            if (e.target.closest('#pmSalvarCfg')) {
                if (!podeEditar()) return;
                const dias = Math.max(30, Math.min(3650, parseInt(($('pmRetencao') || {}).value, 10) || 365));
                const obrig = !!($('pmMfaObrig') || {}).checked;
                AW.store.upsert('awSeguranca', Object.assign({}, cfg(), { id: 'cfg', mfaAdminObrigatorio: obrig, retencaoDias: dias, atualizadoPor: (W.loggedUser && W.loggedUser.username) || '' }));
                toast('Regras de segurança salvas.', 'ok');
                if (obrig && isAdminUser(W.loggedUser)) { const st = await mfa.estado(); if (st.ok && !st.ativos.length) abrirAtivacao({ motivo: 'Você marcou como obrigatória: ative a sua agora.' }); }
                render(); return;
            }
            if (e.target.closest('#pmIrPerfil') && typeof W.navTo === 'function') { W.navTo('perfil'); return; }
        });
        sec.addEventListener('change', (e) => {
            const cb = e.target.closest('[data-pmperm]');
            if (cb) {
                const id = ui.perfil;
                // a lista do rascunho é sempre explícita (sem "*")
                if (!ui.rascunho[id]) {
                    const atual = permsDoPerfil(id);
                    ui.rascunho[id] = new Set();
                    catalogo().forEach(m => m.acoes.forEach(a => { const pm = m.id + '.' + a; if (concedeAcao(atual, pm)) ui.rascunho[id].add(pm); }));
                }
                if (cb.checked) ui.rascunho[id].add(cb.dataset.pmperm); else ui.rascunho[id].delete(cb.dataset.pmperm);
                const [mod, ac] = cb.dataset.pmperm.split('.');
                if (cb.checked && ac !== 'ver') ui.rascunho[id].add(mod + '.ver'); // quem faz precisa ver
                if (!cb.checked && ac === 'ver') Array.from(ui.rascunho[id]).forEach(x => { if (x.startsWith(mod + '.')) ui.rascunho[id].delete(x); });
                render(); return;
            }
            const sel = e.target.closest('[data-pmuser]');
            if (sel) {
                if (!podeEditar()) return;
                const u = usuariosLista().find(x => String(x.username).toLowerCase() === String(sel.dataset.pmuser).toLowerCase());
                if (!u) return;
                if (sel.value) u.perfil = sel.value; else delete u.perfil;
                if (typeof W.saveAll === 'function') W.saveAll(true);
                toast(`Perfil de ${u.username}: ${sel.value ? nomePerfil(sel.value) : 'pelo setor (regras de hoje)'}.`, 'ok');
                agendarReaplicar();
                render();
            }
        });
        const busca = $('pmBusca');
        if (busca) busca.addEventListener('input', () => { ui.q = busca.value; render(); });
    }

    const VIEW = {
        title: 'Perfis e permissões', group: 'Sistema', icon: 'fa-user-lock',
        desc: 'Perfis por setor, quem pode o quê, histórico por registro e verificação em duas etapas',
        base: ['perfis-permissoes'],
        html: viewHtml,
        bind,
        render: () => {
            bind(); render();
            conferirServidor().then(render);
            const sv = AW.chatServidor; ui.chatModo = sv && typeof sv.modo === 'function' ? sv.modo() : 'lista'; render();
        }
    };
    function registrarTela() {
        if (!AW.extras || !AW.extras.views) return false;
        if (!AW.extras.views['perfis-permissoes']) AW.extras.views['perfis-permissoes'] = VIEW;
        return true;
    }
    function linkMenu() {
        if (!D || $('awxMenu-perfis-permissoes')) return;
        const ref = $('menuAdmin');
        if (!ref || !ref.parentNode) return;
        const a = D.createElement('a');
        a.className = 'menu-item awx-menu';
        a.id = 'awxMenu-perfis-permissoes';
        a.dataset.title = VIEW.title;
        a.setAttribute('onclick', "window.navTo('perfis-permissoes', this)");
        a.innerHTML = `<i class="fas ${VIEW.icon}"></i> <span>${esc(VIEW.title)}</span>`;
        a.style.display = 'none';
        ref.parentNode.insertBefore(a, ref.nextSibling);
    }

    function estilo() {
        if (!D || $('pmEstilo')) return;
        const s = D.createElement('style');
        s.id = 'pmEstilo';
        s.textContent = `
.pm-perfis { display: flex; flex-direction: column; gap: 4px; }
.pm-perfil { display: flex; flex-direction: column; align-items: flex-start; gap: 1px; text-align: left; padding: 6px 8px; border: 1px solid var(--border-color); border-radius: 3px; background: var(--bg-card); color: var(--text-main); cursor: pointer; font: inherit; }
.pm-perfil:hover { background: var(--bg-hover); }
.pm-perfil.on { border-color: var(--soft-red, #c2413b); background: var(--soft-red-sel, rgba(194,65,59,.10)); }
.pm-pn { font-size: 12.5px; font-weight: 700; }
.pm-pd { font-size: 11px; color: var(--text-muted); line-height: 1.3; }
.pm-pc { font-size: 10.5px; color: var(--text-faint, var(--text-muted)); }
.pm-mini { min-width: 0; height: 20px; padding: 0 6px; font-size: 11px; }
.pm-acoes { display: flex; flex-wrap: wrap; gap: 4px 6px; }
.pm-acoes-td { min-width: 300px; white-space: normal !important; }
.pm-ac { display: inline-flex; align-items: center; gap: 4px; padding: 2px 6px; border: 1px solid var(--border-color); border-radius: 3px; font-size: 11.5px; color: var(--text-muted); white-space: nowrap; cursor: pointer; }
.pm-ac.on { color: var(--text-main); border-color: color-mix(in srgb, var(--soft-red, #c2413b) 45%, var(--border-color)); background: color-mix(in srgb, var(--soft-red, #c2413b) 8%, transparent); }
.pm-ac input { margin: 0; accent-color: var(--soft-red, #c2413b); }
.pm-srv { font-size: 9.5px; color: var(--text-faint, var(--text-muted)); }
.pm-sub { font-size: 10.5px; color: var(--text-faint, var(--text-muted)); }
.pm-sel { min-width: 180px; }
.pm-dif { font-size: 11.5px; line-height: 1.4; }
.pm-dif i { font-size: 9px; color: var(--text-faint, var(--text-muted)); margin: 0 3px; }
.pm-form { padding: 14px 16px; max-width: 760px; display: flex; flex-direction: column; gap: 6px; }
.pm-form h3 { margin: 10px 0 4px; font-size: 13px; color: var(--text-main); }
.pm-chk { display: flex; align-items: center; gap: 8px; font-size: 12.5px; color: var(--text-main); }
.pm-chk input { accent-color: var(--soft-red, #c2413b); }
.pm-num { max-width: 140px; }
.pm-form-acoes { margin: 6px 0; }
.pm-pri { background: var(--soft-red, #c2413b) !important; border-color: var(--soft-red, #c2413b) !important; color: #fff !important; }
.pm-card { margin-top: 16px; border: 1px solid var(--border-color); border-radius: 4px; background: var(--bg-card); }
.pm-card-h { padding: 9px 12px; border-bottom: 1px solid var(--border-color); font-size: 13px; font-weight: 700; color: var(--text-main); }
.pm-card-h i { color: var(--soft-red, #c2413b); margin-right: 6px; }
.pm-card-b { padding: 10px 12px; font-size: 12.5px; color: var(--text-main); display: flex; flex-direction: column; gap: 8px; }
.pm-card-b p { margin: 0; }
.pm-card-acoes { display: flex; gap: 8px; }
.pm-ov { position: fixed; inset: 0; z-index: 10050; background: rgba(15, 12, 10, .55); display: flex; align-items: center; justify-content: center; padding: 12px; }
.pm-box { width: min(460px, 100%); max-height: calc(100vh - 24px); overflow: auto; background: var(--bg-card); color: var(--text-main); border: 1px solid var(--border-color); border-radius: 4px; box-shadow: 0 12px 40px rgba(0,0,0,.35); }
.pm-head { display: flex; align-items: center; justify-content: space-between; padding: 10px 14px; border-bottom: 1px solid var(--border-color); font-size: 14px; }
.pm-x { border: 0; background: transparent; color: var(--text-muted); cursor: pointer; font-size: 15px; }
.pm-body { padding: 12px 14px; font-size: 12.5px; display: flex; flex-direction: column; gap: 6px; }
.pm-body p { margin: 0 0 4px; }
.pm-foot { display: flex; align-items: center; gap: 8px; padding: 10px 14px; border-top: 1px solid var(--border-color); }
.pm-passos { margin: 0 0 6px; padding-left: 18px; line-height: 1.5; }
.pm-qr { display: flex; justify-content: center; padding: 8px; background: #fff; border: 1px solid var(--border-color); border-radius: 3px; }
.pm-qr img { width: 180px; height: 180px; }
.pm-segredo { font-size: 12px; word-break: break-all; padding: 4px 6px; border: 1px dashed var(--border-color); border-radius: 3px; }
.pm-codigo { font-size: 18px !important; height: 36px !important; letter-spacing: 6px; text-align: center; }
.pm-erro { min-height: 16px; color: var(--soft-red, #c2413b); font-size: 12px; }
.pm-aviso { padding: 6px 8px; border-left: 3px solid var(--soft-red, #c2413b); background: color-mix(in srgb, var(--soft-red, #c2413b) 8%, transparent); }
@media (max-width: 900px) {
  .pm-sel { min-width: 0; width: 100%; }
  .pm-acoes { gap: 4px; }
  .pm-acoes-td { min-width: 220px; }
  .pm-form { padding: 10px; }
}`;
        (D.head || D.documentElement).appendChild(s);
    }

    // -----------------------------------------------------------------
    // Objeto público
    // -----------------------------------------------------------------
    AW.perm = {
        __aw: true,
        pode, podeVer, telaNoPlano, registrar, catalogo, flagsLegadas, perfilDe, perfilExplicito, perfilDerivado, nomePerfil, listaPerfis,
        permsDoPerfil, concede, concedeAcao, cfg, isAdmin: isAdminUser, reaplicar, aplicarMenu, conferirServidor,
        servidorAtivo: () => versaoServidor >= 7,
        mfa: Object.assign({}, mfa, { cartao: cartaoMfa, portao, abrirAtivacao }),
        PERFIS_PADRAO, PERFIS_INFO, LEGADO, NO_SERVIDOR, MODULOS, ACAO_EQUIVALENTE
    };

    // -----------------------------------------------------------------
    // Inicialização
    // -----------------------------------------------------------------
    registrarColecoes();
    registrarTela();
    if (D) {
        estilo();
        linkMenu();
        D.addEventListener('aw:tenant', agendarReaplicar);
        D.addEventListener('DOMContentLoaded', () => { registrarColecoes(); registrarTela(); linkMenu(); estilo(); });
        W.addEventListener('load', () => {
            registrarColecoes(); registrarTela(); linkMenu();
            protegerAcoes();
            setTimeout(protegerAcoes, 2500);
            setTimeout(() => { aplicarMenu(); conferirServidor().then(() => { if ($('view-perfis-permissoes') && $('view-perfis-permissoes').classList.contains('active')) render(); }); }, 1500);
            setTimeout(() => { portao().catch(e => console.warn('[Permissões] verificação em duas etapas', e)); }, 800);
        });
        // quando os usuários (perfil escolhido) mudam por outro computador
        try { if (W.appState && typeof W.appState.watch === 'function') W.appState.watch('users', agendarReaplicar); } catch (e) { /* sem estado */ }
        D.addEventListener('DOMContentLoaded', () => { try { if (W.appState && typeof W.appState.watch === 'function' && !W.appState.__awPerm) { W.appState.__awPerm = true; W.appState.watch('users', agendarReaplicar); } } catch (e) { /* sem estado */ } });
    }
})();
