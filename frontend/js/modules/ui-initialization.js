// =========================================================
// MÓDULO DE INICIALIZAÇÃO DE INTERFACE E NAVEGAÇÃO - OTIMIZADO
// =========================================================

/**
 * Cache de elementos DOM para evitar múltiplas buscas
 */
class DOMCache {
    constructor() {
        this.cache = new Map();
    }

    get(id) {
        if (!this.cache.has(id)) {
            this.cache.set(id, document.getElementById(id));
        }
        return this.cache.get(id);
    }

    clear() {
        this.cache.clear();
    }
}

const domCache = new DOMCache();

/**
 * Inicializa a interface com base nas permissões do utilizador (Role-Based UI)
 * Otimizado com cache de elementos
 */
window.initRoleBasedUI = function() {
    // Aplicar preferências de tema/modo
    if (localStorage.getItem('aw_dark_mode') === 'true') {
        document.body.classList.add('dark-mode');
        const tg = domCache.get('darkModeToggle');
        if (tg) tg.checked = true;
    }

    // Aplicar estado do menu lateral colapsado
    if (localStorage.getItem('sidebar_collapsed') === 'true') {
        const sidebar = document.querySelector('.main-sidebar');
        const content = document.querySelector('.content-area');
        const toggleIcon = document.getElementById('sidebarToggleIcon');
        if (sidebar && content) {
            sidebar.classList.add('collapsed');
            content.classList.add('collapsed');
            if (toggleIcon) toggleIcon.className = 'fas fa-chevron-right';
        }
    }
    
    if (localStorage.getItem('aw_fast_mode') === 'true') {
        document.body.classList.add('fast-mode');
        const ftg = domCache.get('fastModeToggle');
        if (ftg) ftg.checked = true;
    }

    const perms = window.userPermissions || {};
    const isConf = typeof isConferente !== 'undefined' && isConferente;
    const isAdm = typeof isAdmin !== 'undefined' ? isAdmin : false;

    // Restrições de FABs continuam usando as regras de ação
    const fabAddTruck = domCache.get('fabAddTruck');
    if (fabAddTruck) fabAddTruck.style.display = isConf ? 'none' : 'flex';

    // Visibilidade dos menus: perfis e permissões (AW.perm) e plano da empresa;
    // sem o catálogo carregado, as permissões customizadas de sempre
    const menuOk = (view, flag) => {
        try { if (typeof window.isViewAllowed === 'function') return window.isViewAllowed(view) !== false; } catch (e) { /* segue */ }
        return flag !== false;
    };
    const menuPatio = domCache.get('menuPatio');
    if (menuPatio) menuPatio.style.display = menuOk('patio', perms.showMenuPatio) ? 'flex' : 'none';

    const menuMapas = domCache.get('menuMapas');
    if (menuMapas) menuMapas.style.display = menuOk('mapas', perms.showMenuMapas) ? 'flex' : 'none';

    const menuMateriaPrima = domCache.get('menuMateriaPrima');
    if (menuMateriaPrima) menuMateriaPrima.style.display = menuOk('materia-prima', perms.showMenuMateriaPrima) ? 'flex' : 'none';

    const menuCarregamento = domCache.get('menuCarregamento');
    if (menuCarregamento) menuCarregamento.style.display = menuOk('carregamento', perms.showMenuCarregamento) ? 'flex' : 'none';

    const menuRelatorios = domCache.get('menuRelatorios');
    if (menuRelatorios) menuRelatorios.style.display = menuOk('relatorios', perms.showMenuRelatorios) ? 'flex' : 'none';

    const menuDashboard = domCache.get('menuDashboard');
    if (menuDashboard) menuDashboard.style.display = menuOk('dashboard', perms.showMenuDashboard) ? 'flex' : 'none';

    const menuCadastros = domCache.get('menuCadastros');
    if (menuCadastros) menuCadastros.style.display = menuOk('cadastros', perms.showMenuCadastros) ? 'flex' : 'none';

    const menuProdutos = domCache.get('menuProdutos');
    if (menuProdutos) menuProdutos.style.display = menuOk('produtos', perms.showMenuProdutos) ? 'flex' : 'none';

    const menuNotif = domCache.get('menuNotif');
    if (menuNotif) menuNotif.style.display = menuOk('notificacoes', perms.showMenuNotif) ? 'flex' : 'none';

    const menuChat = domCache.get('menuChat');
    if (menuChat) menuChat.style.display = menuOk('chat', perms.showMenuChat) ? 'flex' : 'none';

    // Controle de acesso ao Painel Admin
    const menuAdmin = domCache.get('menuAdmin');
    if (menuAdmin) {
        menuAdmin.style.display = isAdm ? 'flex' : 'none';
    }

    // Validar se a aba atualmente ativa é permitida, caso contrário redirecionar
    const activeSection = document.querySelector('.view-section.active');
    const currentView = activeSection ? activeSection.id.replace('view-', '') : 'patio';
    if (!window.isViewAllowed(currentView)) {
        const orderOfViews = ['patio', 'mapas', 'materia-prima', 'carregamento', 'relatorios', 'dashboard', 'cadastros', 'produtos', 'notificacoes', 'chat', 'perfil', 'configuracoes'];
        const firstAllowed = orderOfViews.find(v => window.isViewAllowed(v));
        if (firstAllowed) {
            window.navTo(firstAllowed, null);
        }
    }

    // Antigo botão de Perfis desabilitado
    const tabPerfis = document.getElementById('tabPerfis');
    if (tabPerfis) tabPerfis.style.display = 'none';

    // Mostrar/ocultar card de Easter Eggs nas Configurações
    const adminEasterEggsCard = document.getElementById('adminEasterEggsCard');
    if (adminEasterEggsCard) {
        const loggedUsername = window.loggedUser?.username || '';
        const loggedRole = window.loggedUser?.role || '';
        const hasAccess = (loggedRole === 'admin' || loggedUsername.toLowerCase() === 'caio');
        adminEasterEggsCard.style.display = hasAccess ? 'block' : 'none';
    }

    // Lógica de colunas por Subtipo de utilizador
    if (isConf && typeof userSubType !== 'undefined' && userSubType) {
        const cA = domCache.get('col-ALM');
        const cG = domCache.get('col-GAVA');
        const cO = domCache.get('col-OUT');

        // Resetar visibilidade
        [cA, cG, cO].forEach(col => {
            if (col) col.style.display = 'none';
        });

        // Aplicar visibilidade específica
        if (userSubType === 'ALM') {
            if (cA) cA.style.display = 'flex';
            if (cG) cG.style.display = 'flex';
        } else if (userSubType === 'GAVA') {
            if (cG) cG.style.display = 'flex';
        } else {
            if (cO) cO.style.display = 'flex';
            const subTypeNames = {
                'INFRA': 'INFRAESTRUTURA',
                'MANUT': 'MANUTENÇÃO',
                'LAB': 'LABORATÓRIO',
                'PESAGEM': 'PESAGEM',
                'SST': 'SST',
                'CD': 'CD',
                'COMPRAS': 'COMPRAS'
            };
            const tit = cO?.querySelector('.col-header');
            if (tit && subTypeNames[userSubType]) {
                tit.innerHTML = `${subTypeNames[userSubType]} <span id="count-OUT">0</span>`; // nome fixo da tabela acima
            }
        }
    }

    // Inicializar campos de data com a data atual do Brasil
    const dateFields = ['patioDateFilter', 'mapDate', 'mpDateFilter', 'carrDateFilter', 'mapListDateFilter', 'repDateStart', 'repDateEnd'];
    const brazilDate = window.getBrazilTime().split('T')[0];
    dateFields.forEach(id => {
        const el = domCache.get(id);
        // Relatórios: o período já vem do atalho escolhido (Mês por padrão); não sobrescreve
        if (el && /^repDate/.test(id) && el.value) return;
        if (el) el.value = brazilDate;
    });

    // Atualizar avatar do rodapé da barra lateral se disponível
    if (typeof window.updateSidebarAvatar === 'function') {
        window.updateSidebarAvatar();
    }

    // Relógio do Servidor (com interval otimizado)
    let clockInterval = null;
    const startClock = () => {
        const el = domCache.get('serverTime');
        if (el && !clockInterval) {
            clockInterval = setInterval(() => {
                el.textContent = new Date().toLocaleTimeString();
            }, 1000);
        }
    };
    
    // Iniciar relógio quando visível
    if (document.visibilityState === 'visible') {
        startClock();
    }
    
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
            startClock();
        } else if (clockInterval) {
            clearInterval(clockInterval);
            clockInterval = null;
        }
    });
};

/**
 * Mapa de títulos para views
 */
const VIEW_TITLES = {
    patio: 'Controle de Pátio',
    mapas: 'Mapas Cegos',
    relatorios: 'Relatórios',
    notificacoes: 'Notificações',
    cadastros: 'Cadastros Gerais',
    produtos: 'Catálogo de Produtos',
    'materia-prima': 'Matéria Prima',
    'carregamento': 'Carregamento',
    'configuracoes': 'Configurações',
    'perfil': 'Área do Usuário',
    'admin': 'Painel Administrativo',
    'chat': 'Chat',
    'dashboard': 'Dashboard'
};

/**
 * Mapa de handlers de renderização por view
 */
const VIEW_HANDLERS = {
    'cadastros': () => {
        if (typeof userSubType !== 'undefined' && userSubType === 'ALM') {
            window.navTo('patio', null);
        } else if (typeof window.renderCadastros === 'function') {
            window.renderCadastros();
        }
    },
    'patio': () => typeof window.renderPatio === 'function' && window.renderPatio(),
    'mapas': () => {
        if (typeof window.renderMapList === 'function') {
            window.renderMapList();
            if (typeof window.updateMapState === 'function') {
                window.updateMapState();
            }
        }
    },
    'materia-prima': () => typeof window.renderMateriaPrima === 'function' && window.renderMateriaPrima(),
    'carregamento': () => typeof window.renderCarregamento === 'function' && window.renderCarregamento(),
    'notificacoes': () => typeof window.renderRequests === 'function' && window.renderRequests(),
    'perfil': () => typeof window.renderProfileArea === 'function' && window.renderProfileArea(),
    'admin': () => typeof window.renderAdminDashboard === 'function' && window.renderAdminDashboard(),
    'chat': () => typeof window.renderChat === 'function' && window.renderChat(),
    'dashboard': () => typeof window.renderDashboard === 'function' && window.renderDashboard(),
    'produtos': () => typeof window.renderProductsView === 'function' && window.renderProductsView(),
    'configuracoes': () => typeof window.updatePermissionStatus === 'function' && window.updatePermissionStatus()
};

/**
 * Verifica se o usuário tem permissão para visualizar uma aba específica
 */
window.isViewAllowed = function(view) {
    const user = window.loggedUser;
    if (!user) return false;

    const usernameLower = (user.username || '').toLowerCase();
    const isAdm = usernameLower === 'admin' || (user.role || '').toLowerCase().includes('admin') || (user.role || '').toLowerCase().includes('administrador');
    const perms = window.userPermissions || {};

    // Perfis e permissões (AW.perm): matriz por setor + plano da empresa.
    // Devolve undefined para telas que não são dele (segue a regra abaixo).
    const P = window.AW && window.AW.perm;
    if (P && typeof P.podeVer === 'function') {
        try {
            const r = P.podeVer(view, user);
            if (r === true || r === false) return r;
        } catch (e) { console.warn('[Permissões]', e); }
    }

    // Configurações e Perfil são sempre permitidos
    if (view === 'configuracoes' || view === 'perfil') return true;

    if (isAdm) return true;
    if (view === 'admin') return false; // Apenas admins

    // Mapeamento de views para permissões showMenu
    const permissionMap = {
        'patio': 'showMenuPatio',
        'mapas': 'showMenuMapas',
        'materia-prima': 'showMenuMateriaPrima',
        'carregamento': 'showMenuCarregamento',
        'relatorios': 'showMenuRelatorios',
        'dashboard': 'showMenuDashboard',
        'cadastros': 'showMenuCadastros',
        'produtos': 'showMenuProdutos',
        'notificacoes': 'showMenuNotif',
        'chat': 'showMenuChat'
    };

    const permKey = permissionMap[view];
    if (permKey) {
        return perms[permKey] !== false;
    }

    return true;
};

/**
 * Função principal de navegação entre as secções da App
 * Otimizada com cache e menos manipulação de DOM
 */
window.navTo = function(view, el) {
    if (!window.isViewAllowed(view)) {
        alert('Acesso negado: Você não tem permissão para acessar esta área.');
        return;
    }

    // Remover classe active de todas as views e menu items
    document.querySelectorAll('.view-section.active').forEach(v => v.classList.remove('active'));
    document.querySelectorAll('.menu-item.active, .user-footer.active').forEach(m => m.classList.remove('active'));

    // Adicionar classe active à view selecionada
    const viewElement = domCache.get('view-' + view);
    if (viewElement) viewElement.classList.add('active');

    // Adicionar classe active ao menu item
    if (el) {
        el.classList.add('active');
    } else {
        const link = document.querySelector(`.menu-item[onclick*="'${view}'"]`);
        if (link) {
            link.classList.add('active');
        } else if (view === 'perfil') {
            const userFooter = document.querySelector('.user-footer');
            if (userFooter) userFooter.classList.add('active');
        }
    }

    // Fechar menu mobile
    const mainSide = document.querySelector('.main-sidebar');
    if (mainSide) mainSide.classList.remove('show-mobile');

    // Atualizar títulos
    const title = VIEW_TITLES[view] || 'Home Page';
    const pt = domCache.get('pageTitle');
    if (pt) pt.textContent = title;

    const appTitle = document.querySelector('.app-title');
    if (appTitle) appTitle.innerText = `${((window.AW && window.AW.marca && window.AW.marca.sistema()) || 'Controladoria').toUpperCase()} - ${title.toUpperCase()}`;

    // Limpar cache da view para forçar renderização completa na navegação manual
    if (window.lastRenderedData) {
        delete window.lastRenderedData[view];
    }

    // Executar handler de renderização
    const handler = VIEW_HANDLERS[view];
    if (handler) handler();

    // Salvar o estado atual no cache logo após renderizar para evitar redescritas imediatas via sync
    if (window.lastRenderedData) {
        let currentDataString = '';
        if (view === 'cadastros') {
            currentDataString = JSON.stringify([window.suppliersData, window.carriersData, window.driversData, window.platesData, window.productsData]);
        } else if (view === 'patio') {
            currentDataString = JSON.stringify([window.patioData]);
        } else if (view === 'mapas') {
            currentDataString = JSON.stringify([window.mapData, window.usersData]);
        } else if (view === 'materia-prima') {
            currentDataString = JSON.stringify([window.mpData]);
        } else if (view === 'carregamento') {
            currentDataString = JSON.stringify([window.carregamentoData]);
        } else if (view === 'notificacoes') {
            currentDataString = JSON.stringify([window.requests]);
        } else if (view === 'admin') {
            currentDataString = JSON.stringify([window.usersData, window.groupsData]);
        } else if (view === 'chat') {
            currentDataString = JSON.stringify([window.chatMessagesData, window.chatGroupsData, window.usersData, window.onlineUsersStatus]);
        } else if (view === 'dashboard') {
            currentDataString = JSON.stringify([window.patioData, window.mapData, window.carregamentoData, window.mpData]);
        } else if (view === 'configuracoes') {
            currentDataString = JSON.stringify([window.customEasterEggs]);
        }
        if (currentDataString) {
            window.lastRenderedData[view] = currentDataString;
        }
    }

    // --- Controle de visibilidade dos FABs globais ---
    const fabPesagem = document.getElementById('fabPesagem');
    const fabCarregamento = document.getElementById('fabCarregamento');
    if (fabPesagem) fabPesagem.style.display = (view === 'materia-prima') ? 'flex' : 'none';
    if (fabCarregamento) fabCarregamento.style.display = (view === 'carregamento') ? 'flex' : 'none';

    // Salvar última view
    localStorage.setItem('aw_last_view', view);
};

/**
 * Alterna menu mobile
 */
window.toggleMobileMenu = function() { 
    const sb = document.querySelector('.main-sidebar'); 
    if (sb) sb.classList.toggle('show-mobile'); 
};

/**
 * Alterna lista de mapas mobile
 */
window.toggleMapListMobile = function() { 
    const mm = domCache.get('mobileMapList');
    if (mm) mm.classList.toggle('open'); 
};

// Listas de trabalho que ficam no navegador (cópia local). Na saída elas saem,
// para o próximo usuário do computador não herdar os dados.
const AW_DADOS_LOCAIS = ['aw_caminhoes_v2', 'mapas_cegos_v3', 'aw_materia_prima', 'aw_carregamento', 'aw_requests',
    'mapa_cego_users', 'aw_chat_messages', 'aw_chat_groups', 'mapa_cego_groups', 'aw_suppliers', 'aw_carriers',
    'aw_drivers', 'aw_plates', 'aw_products', 'aw_custom_easter_eggs', 'aw_nfe', 'aw_pedidos', 'aw_produto_parceiro',
    'aw_sankhya_inbox', 'aw_perfis', 'aw_seguranca'];

function limparSessaoLocal() {
    // A limpeza por empresa é do erp-tenant.js (AWTenant.aoSair): só apaga se
    // não houver alterações esperando envio, para nada se perder.
    try {
        if (window.AWTenant && typeof window.AWTenant.aoSair === 'function') { window.AWTenant.aoSair(); return; }
    } catch (e) { console.warn('[Sair] limpeza da empresa', e); }
    // Sem o erp-tenant: limpa as listas conhecidas, menos se houver fila de envio
    try {
        const fila = JSON.parse(localStorage.getItem('aw_fu_fila_v1') || 'null');
        if (fila && typeof fila === 'object' && Object.keys(fila).length) return;
        AW_DADOS_LOCAIS.forEach(k => localStorage.removeItem(k));
    } catch (e) { /* sem armazenamento */ }
}

// Bancos locais (IndexedDB "aw-*") sem o AWAuth: apaga direto, sem esperar ninguém
async function apagarBancosAw(exceto) {
    try {
        const idb = window.indexedDB;
        if (!idb || typeof idb.databases !== 'function') return;
        const lista = await Promise.race([idb.databases(), new Promise(r => setTimeout(() => r([]), 1500))]);
        (lista || []).forEach(d => {
            const n = d && d.name;
            if (typeof n === 'string' && n.startsWith('aw-') && !(exceto && exceto(n))) { try { idb.deleteDatabase(n); } catch (e) { /* segue */ } }
        });
    } catch (e) { /* navegador sem a função */ }
}

let saindo = false;
window.logout = async function() {
    if (saindo) return;
    saindo = true;
    let motivo = 'sair';
    try { if (sessionStorage.getItem('aw_saida_motivo') === 'expirou') motivo = 'sessao_vencida'; sessionStorage.removeItem('aw_saida_motivo'); } catch (e) { /* segue */ }
    try { if (window.AW && window.AW.chatServidor && typeof window.AW.chatServidor.parar === 'function') window.AW.chatServidor.parar(); } catch (e) { /* segue */ }
    // 1. Avisa os módulos ('aw:sair'), espera até 2 s; os bancos "aw-*" saem depois
    let limpeza = null;
    if (window.AWAuth && typeof window.AWAuth.limparAoSair === 'function') {
        try { limpeza = window.AWAuth.limparAoSair({ motivo }); await limpeza; } catch (e) { console.warn('[Sair] aviso aos módulos', e); }
    } else {
        try { document.dispatchEvent(new CustomEvent('aw:sair', { detail: { motivo, esperar() {}, manter() {} } })); } catch (e) { /* segue */ }
        await apagarBancosAw();
    }
    // 2. Sai da sessão e tira os dados da empresa do navegador
    if (window.AWAuth) {
        await window.AWAuth.signOut();
    } else {
        sessionStorage.removeItem('loggedInUser');
        sessionStorage.removeItem('aw_token');
    }
    limparSessaoLocal();
    domCache.clear();
    const extra = motivo === 'sessao_vencida' ? '?expirou=1' : '';
    if (window.location.protocol === 'file:') {
        window.location.href = 'login.html' + extra;
    } else {
        window.location.href = '/login' + extra;
    }
};

// Troca de empresa: avisa os módulos ('aw:sair') e apaga os bancos locais da
// empresa anterior. Vale para o AWTenant.entrarEmpresa (dono do sistema) e
// para qualquer troca percebida pelo evento 'aw:tenant' (ex.: voltar do suporte).
(function vigiarTrocaDeEmpresa() {
    const CHAVE = 'awAcessoEmpresa';  // sem "aw_": não entra na separação por empresa
    let emTroca = false;
    async function trocou(deSlug, paraId) {
        if (emTroca) return;
        emTroca = true;
        const fica = (n) => !!paraId && n.indexOf(String(paraId)) >= 0;
        try {
            if (window.AWAuth && typeof window.AWAuth.limparAoSair === 'function') await window.AWAuth.limparAoSair({ motivo: 'trocar_empresa', exceto: fica });
            else { try { document.dispatchEvent(new CustomEvent('aw:sair', { detail: { motivo: 'trocar_empresa', esperar() {}, manter() {} } })); } catch (e) { /* segue */ } await apagarBancosAw(fica); }
        } catch (e) { console.warn('[Empresa] limpeza na troca', e); }
        emTroca = false;
    }
    // Só confia na empresa que veio do servidor (com id): sem conexão o AWTenant
    // cai na empresa padrão e isso NÃO é troca (não apaga a fila offline de ninguém).
    function conferir(t) {
        if (!t || !t.slug || !t.id) return;
        let antes = null;
        try { antes = localStorage.getItem(CHAVE); } catch (e) { /* segue */ }
        try { localStorage.setItem(CHAVE, t.id); } catch (e) { /* segue */ }
        if (antes && antes !== String(t.id)) trocou(antes, t.id);
    }
    function embrulhar() {
        const T = window.AWTenant;
        if (!T || typeof T.entrarEmpresa !== 'function' || T.entrarEmpresa.__awAcesso) return;
        const original = T.entrarEmpresa;
        const nova = async function (slug) {
            await trocou(T.slug, null);
            return original.apply(this, arguments);
        };
        nova.__awAcesso = true;
        T.entrarEmpresa = nova;
    }
    document.addEventListener('aw:tenant', (e) => { embrulhar(); conferir(e && e.detail); });
    embrulhar();
    if (window.AWTenant && window.AWTenant.ready && typeof window.AWTenant.ready.then === 'function') window.AWTenant.ready.then(conferir).catch(() => {});
})();

/**
 * Fecha todos os menus de contexto
 */
window.closeContextMenu = function() {
    const menuIds = ['ctxMenu', 'ctxMenuMP', 'ctxMenuTruck', 'ctxMenuCarr', 'ctxMenuCad', 'ctxMenuChat'];
    menuIds.forEach(id => {
        const el = domCache.get(id);
        if (el) el.style.display = 'none';
    });
};

/**
 * Event listener para fechar menus ao clicar fora
 * Usando event delegation para melhor performance
 */
document.addEventListener('click', (e) => {
    // Verificar se clicou fora de um menu
    const menus = document.querySelectorAll('[id^="ctxMenu"]');
    let clickedMenu = false;
    
    for (const menu of menus) {
        if (menu.contains(e.target)) {
            clickedMenu = true;
            break;
        }
    }
    
    if (!clickedMenu) {
        window.closeContextMenu();
    }
}, { passive: true });

window.toggleSidebar = function() {
    const sidebar = document.querySelector('.main-sidebar');
    const content = document.querySelector('.content-area');
    const toggleIcon = document.getElementById('sidebarToggleIcon');
    if (!sidebar || !content) return;
    
    const isCollapsed = sidebar.classList.toggle('collapsed');
    content.classList.toggle('collapsed', isCollapsed);
    
    localStorage.setItem('sidebar_collapsed', isCollapsed ? 'true' : 'false');
    
    if (toggleIcon) {
        if (isCollapsed) {
            toggleIcon.className = 'fas fa-chevron-right';
        } else {
            toggleIcon.className = 'fas fa-chevron-left';
        }
    }
};
