// =========================================================
// MÓDULO DE ESTADO GLOBAL - REFATORADO COM PADRÃO LOCAL
// =========================================================

// StateManager para centralizar e gerenciar o estado da aplicação
class StateManager {
    constructor() {
        this.state = {
            // Dados principais do sistema
            suppliers: [],
            carriers: [],
            drivers: [],
            plates: [],
            products: [],

            // Dados transacionais
            patio: [],
            maps: [],
            materiaPrima: [],
            carregamento: [],
            requests: [],
            users: [],
            groups: [],
            chatMessages: [],
            chatGroups: [],
            customEasterEggs: [],

            // Estados de seleção e contexto
            entryState: {
                selectedSupplierId: null,
                selectedCarrierId: null,
                selectedDriverId: null,
                selectedPlateId: null
            },

            // Contextos e seleções
            tmpItems: [],
            currentMapId: null,
            contextMapId: null,
            contextMPId: null,
            contextCarrId: null,
            contextTruckId: null,
            contextCadId: null,

            // Configurações de interface
            deleteOptionSelected: 'queue',
            editTmpItems: [],
            isEditingMode: false,
            filteredReportData: [],
            currentReportType: '',
            selectedReportItems: new Set(),
            notifiedEvents: new Set(),

            // Catálogo padrão
            defaultProducts: ["CX PAP 125A", "AÇ CRISTAL", "AÇ LIQUIDO", "AÇ REFINADO", "SAL REFINADO"]
        };

        this.listeners = new Map();
    }

    /**
     * Obtém valor do estado
     */
    get(path) {
        const keys = path.split('.');
        let value = this.state;
        for (const key of keys) {
            value = value?.[key];
        }
        return value;
    }

    /**
     * Define valor do estado e notifica listeners
     */
    set(path, value) {
        const keys = path.split('.');
        const lastKey = keys.pop();
        let obj = this.state;

        for (const key of keys) {
            if (!obj[key]) obj[key] = {};
            obj = obj[key];
        }

        // Chat em tabela própria (migração 007): o que vier da lista antiga
        // "aw_chat_messages" (carga, tempo real) é juntado às mensagens do
        // servidor em vez de apagá-las. Sem a 007 o filtro não existe.
        if (path === 'chatMessages' && typeof window.__awChatFiltro === 'function') {
            try { value = window.__awChatFiltro(value); } catch (e) { console.warn('[Chat] filtro', e); }
        }

        const oldValue = obj[lastKey];
        obj[lastKey] = value;

        // Notificar listeners
        if (oldValue !== value) {
            this.notify(path, value, oldValue);
        }
    }

    /**
     * Observa mudanças em um caminho do estado
     */
    watch(path, callback) {
        if (!this.listeners.has(path)) {
            this.listeners.set(path, []);
        }
        this.listeners.get(path).push(callback);

        // Retorna função para unsubscribe
        return () => {
            const callbacks = this.listeners.get(path);
            const index = callbacks.indexOf(callback);
            if (index > -1) callbacks.splice(index, 1);
        };
    }

    /**
     * Notifica listeners sobre mudanças
     */
    notify(path, newValue, oldValue) {
        const callbacks = this.listeners.get(path) || [];
        callbacks.forEach(cb => {
            try {
                cb(newValue, oldValue);
            } catch (e) {
                console.error(`Erro em listener para ${path}:`, e);
            }
        });
    }

    /**
     * Obtém todo o estado (para debug)
     */
    getState() {
        return this.state;
    }

    /**
     * Reseta estado para valores iniciais
     */
    reset() {
        this.state = {
            suppliers: [],
            carriers: [],
            drivers: [],
            plates: [],
            products: [],
            patio: [],
            maps: [],
            materiaPrima: [],
            carregamento: [],
            requests: [],
            users: [],
            groups: [],
            entryState: {
                selectedSupplierId: null,
                selectedCarrierId: null,
                selectedDriverId: null,
                selectedPlateId: null
            },
            tmpItems: [],
            currentMapId: null,
            contextMapId: null,
            contextMPId: null,
            contextCarrId: null,
            contextTruckId: null,
            contextCadId: null,
            deleteOptionSelected: 'queue',
            editTmpItems: [],
            isEditingMode: false,
            filteredReportData: [],
            currentReportType: '',
            selectedReportItems: new Set(),
            notifiedEvents: new Set(),
            defaultProducts: ["CX PAP 125A", "AÇ CRISTAL", "AÇ LIQUIDO", "AÇ REFINADO", "SAL REFINADO"]
        };
    }
}

// Instância global do StateManager
window.appState = new StateManager();

// --- COMPATIBILIDADE COM CÓDIGO ANTIGO (BACKWARD COMPATIBILITY) ---
// Manter variáveis globais como getters/setters que apontam para o StateManager

Object.defineProperty(window, 'suppliersData', {
    get() { return appState.get('suppliers'); },
    set(v) { appState.set('suppliers', v); }
});

Object.defineProperty(window, 'carriersData', {
    get() { return appState.get('carriers'); },
    set(v) { appState.set('carriers', v); }
});

Object.defineProperty(window, 'driversData', {
    get() { return appState.get('drivers'); },
    set(v) { appState.set('drivers', v); }
});

Object.defineProperty(window, 'platesData', {
    get() { return appState.get('plates'); },
    set(v) { appState.set('plates', v); }
});

Object.defineProperty(window, 'productsData', {
    get() { return appState.get('products'); },
    set(v) { appState.set('products', v); }
});

Object.defineProperty(window, 'patioData', {
    get() { return appState.get('patio'); },
    set(v) { appState.set('patio', v); }
});

Object.defineProperty(window, 'mapData', {
    get() { return appState.get('maps'); },
    set(v) { appState.set('maps', v); }
});

Object.defineProperty(window, 'mpData', {
    get() { return appState.get('materiaPrima'); },
    set(v) { appState.set('materiaPrima', v); }
});

Object.defineProperty(window, 'carregamentoData', {
    get() { return appState.get('carregamento'); },
    set(v) { appState.set('carregamento', v); }
});

Object.defineProperty(window, 'requests', {
    get() { return appState.get('requests'); },
    set(v) { appState.set('requests', v); }
});

Object.defineProperty(window, 'usersData', {
    get() { return appState.get('users'); },
    set(v) { appState.set('users', v); }
});

Object.defineProperty(window, 'chatMessagesData', {
    get() { return appState.get('chatMessages'); },
    set(v) { appState.set('chatMessages', v); }
});

Object.defineProperty(window, 'chatGroupsData', {
    get() { return appState.get('chatGroups'); },
    set(v) { appState.set('chatGroups', v); }
});

Object.defineProperty(window, 'customEasterEggs', {
    get() { return appState.get('customEasterEggs'); },
    set(v) { appState.set('customEasterEggs', v); }
});

Object.defineProperty(window, 'groupsData', {
    get() { return appState.get('groups'); },
    set(v) { appState.set('groups', v); }
});

Object.defineProperty(window, 'entryState', {
    get() { return appState.get('entryState'); },
    set(v) { appState.set('entryState', v); }
});

Object.defineProperty(window, 'tmpItems', {
    get() { return appState.get('tmpItems'); },
    set(v) { appState.set('tmpItems', v); }
});

Object.defineProperty(window, 'currentMapId', {
    get() { return appState.get('currentMapId'); },
    set(v) { appState.set('currentMapId', v); }
});

Object.defineProperty(window, 'contextMapId', {
    get() { return appState.get('contextMapId'); },
    set(v) { appState.set('contextMapId', v); }
});

Object.defineProperty(window, 'contextMPId', {
    get() { return appState.get('contextMPId'); },
    set(v) { appState.set('contextMPId', v); }
});

Object.defineProperty(window, 'contextCarrId', {
    get() { return appState.get('contextCarrId'); },
    set(v) { appState.set('contextCarrId', v); }
});

Object.defineProperty(window, 'contextTruckId', {
    get() { return appState.get('contextTruckId'); },
    set(v) { appState.set('contextTruckId', v); }
});

Object.defineProperty(window, 'contextCadId', {
    get() { return appState.get('contextCadId'); },
    set(v) { appState.set('contextCadId', v); }
});

Object.defineProperty(window, 'deleteOptionSelected', {
    get() { return appState.get('deleteOptionSelected'); },
    set(v) { appState.set('deleteOptionSelected', v); }
});

Object.defineProperty(window, 'editTmpItems', {
    get() { return appState.get('editTmpItems'); },
    set(v) { appState.set('editTmpItems', v); }
});

Object.defineProperty(window, 'isEditingMode', {
    get() { return appState.get('isEditingMode'); },
    set(v) { appState.set('isEditingMode', v); }
});

Object.defineProperty(window, 'filteredReportData', {
    get() { return appState.get('filteredReportData'); },
    set(v) { appState.set('filteredReportData', v); }
});

Object.defineProperty(window, 'currentReportType', {
    get() { return appState.get('currentReportType'); },
    set(v) { appState.set('currentReportType', v); }
});

Object.defineProperty(window, 'selectedReportItems', {
    get() { return appState.get('selectedReportItems'); },
    set(v) { appState.set('selectedReportItems', v); }
});

Object.defineProperty(window, 'notifiedEvents', {
    get() { return appState.get('notifiedEvents'); },
    set(v) { appState.set('notifiedEvents', v); }
});

Object.defineProperty(window, 'defaultProducts', {
    get() { return appState.get('defaultProducts'); },
    set(v) { appState.set('defaultProducts', v); }
});

/**
 * Função utilitária para fechar menus de contexto
 */
window.closeContextMenu = function() {
    document.querySelectorAll('.context-menu').forEach(x => x.style.display = 'none');
};

// Permissões antigas (grupo, permissões do usuário ou cargo/setor) de QUALQUER usuário.
// Função pura: a tela "Perfis e permissões" (AW.perm) usa a mesma regra.
window.awResolverPermissoesLegadas = function(user, usersList, groupsList) {
    if (!user) return null;
    const usernameLower = (user.username || '').toLowerCase();
    const isAdm = usernameLower === 'admin' || (user.role || '').toLowerCase().includes('admin') || (user.role || '').toLowerCase().includes('administrador');

    // Admin tem acesso total ao sistema
    if (isAdm) {
        return {
            canSignMap: true,
            canEditTruck: true,
            canDeleteTruck: true,
            canMoveTruck: true,
            canReleaseTruck: true,
            canManageCatalogs: true,
            canViewNotifications: true,
            canViewReports: true,

            showMenuPatio: true,
            showMenuMapas: true,
            showMenuMateriaPrima: true,
            showMenuCarregamento: true,
            showMenuRelatorios: true,
            showMenuDashboard: true,
            showMenuCadastros: true,
            showMenuProdutos: true,
            showMenuNotif: true,
            showMenuChat: true
        };
    }

    // Define os valores padrão de fallback com base no setor e cargo do usuário
    // ("conferencia" veio do pedido de acesso antigo: é o mesmo setor "conferente")
    const sector = (user.sector || '').toLowerCase();
    const role = (user.role || '').toLowerCase();
    const isConf = sector === 'conferente' || sector === 'conferencia' || sector === 'conferência';
    const isRec = sector === 'recebimento';
    const isEnc = role.includes('encarreg') || role.includes('admin');

    const defCanSignMap = isConf;
    const defCanEditTruck = isRec;
    const defCanDeleteTruck = isRec;
    const defCanMoveTruck = isRec;
    const defCanReleaseTruck = isRec;
    const defCanManageCatalogs = isRec;
    const defCanViewNotifications = isRec || isEnc;
    const defCanViewReports = isEnc;

    const defShowMenuPatio = true;
    const defShowMenuMapas = true;
    const defShowMenuMateriaPrima = isRec;
    const defShowMenuCarregamento = !isConf;
    const defShowMenuRelatorios = defCanViewReports;
    const defShowMenuDashboard = defCanViewReports;
    const defShowMenuCadastros = defCanManageCatalogs;
    const defShowMenuProdutos = true;
    const defShowMenuNotif = defCanViewNotifications;
    const defShowMenuChat = true;

    // Busca as informações no banco de dados de usuários e grupos
    const users = usersList || [];
    const groups = groupsList || [];

    const dbUser = users.find(u => u && u.username && u.username.toLowerCase() === usernameLower);

    let groupObj = null;
    if (dbUser && dbUser.group) {
        groupObj = groups.find(g => g.id === dbUser.group || g.name === dbUser.group);
    } else if (user.group) {
        groupObj = groups.find(g => g.id === user.group || g.name === user.group);
    }

    let resolvedPerms = {};
    if (groupObj) {
        // Herda as permissões configuradas no grupo
        if (groupObj.permissions) {
            resolvedPerms = { ...groupObj.permissions };
        } else {
            // Fallback de permissões baseado no setor/cargo do grupo
            const gSector = (groupObj.sector || '').toLowerCase();
            const gRole = (groupObj.role || '').toLowerCase();
            const gIsConf = gSector === 'conferente';
            const gIsRec = gSector === 'recebimento';
            const gIsEnc = gRole.includes('encarreg') || gRole.includes('admin');

            resolvedPerms.canSignMap = gIsConf;
            resolvedPerms.canEditTruck = gIsRec;
            resolvedPerms.canDeleteTruck = gIsRec;
            resolvedPerms.canMoveTruck = gIsRec;
            resolvedPerms.canReleaseTruck = gIsRec;
            resolvedPerms.canManageCatalogs = gIsRec;
            resolvedPerms.canViewNotifications = gIsRec;
            resolvedPerms.canViewReports = gIsEnc;
        }
    } else if (dbUser && dbUser.permissions) {
        // Permissões individuais específicas do usuário
        resolvedPerms = { ...dbUser.permissions };
    }

    const pick = (k, d) => (resolvedPerms[k] !== undefined ? resolvedPerms[k] : d);
    // Mescla as permissões resolvidas com os padrões de fallback
    return {
        canSignMap: pick('canSignMap', defCanSignMap),
        canEditTruck: pick('canEditTruck', defCanEditTruck),
        canDeleteTruck: pick('canDeleteTruck', defCanDeleteTruck),
        canMoveTruck: pick('canMoveTruck', defCanMoveTruck),
        canReleaseTruck: pick('canReleaseTruck', defCanReleaseTruck),
        canManageCatalogs: pick('canManageCatalogs', defCanManageCatalogs),
        canViewNotifications: pick('canViewNotifications', defCanViewNotifications),
        canViewReports: pick('canViewReports', defCanViewReports),

        showMenuPatio: pick('showMenuPatio', defShowMenuPatio),
        showMenuMapas: pick('showMenuMapas', defShowMenuMapas),
        showMenuMateriaPrima: pick('showMenuMateriaPrima', defShowMenuMateriaPrima),
        showMenuCarregamento: pick('showMenuCarregamento', defShowMenuCarregamento),
        showMenuRelatorios: pick('showMenuRelatorios', defShowMenuRelatorios),
        showMenuDashboard: pick('showMenuDashboard', defShowMenuDashboard),
        showMenuCadastros: pick('showMenuCadastros', defShowMenuCadastros),
        showMenuProdutos: pick('showMenuProdutos', defShowMenuProdutos),
        showMenuNotif: pick('showMenuNotif', defShowMenuNotif),
        showMenuChat: pick('showMenuChat', defShowMenuChat)
    };
};

// Resolve as permissões do usuário com base no grupo, overrides ou cargo padrão.
// Com perfil escolhido na tela "Perfis e permissões" (AW.perm), as mesmas flags
// saem da matriz de perfis; sem perfil, valem as regras antigas (como sempre).
window.resolveUserPermissions = function() {
    const user = window.loggedUser;
    if (!user) return;

    const P = window.AW && window.AW.perm;
    let perms = null;
    try {
        if (P && typeof P.perfilExplicito === 'function' && P.perfilExplicito(user) && !P.isAdmin(user)) {
            perms = P.flagsLegadas(user);
        }
    } catch (e) {
        console.warn('[Permissões] matriz de perfis indisponível, usando as regras antigas', e);
        perms = null;
    }
    if (!perms) perms = window.awResolverPermissoesLegadas(user, window.usersData || [], window.groupsData || []);

    // Empresa em "somente leitura" (inadimplência): nada de gravar
    try {
        const T = window.AWTenant;
        if (T && typeof T.podeGravar === 'function' && T.podeGravar() === false) {
            Object.keys(perms).forEach(k => { if (k.indexOf('can') === 0 && k !== 'canViewNotifications' && k !== 'canViewReports') perms[k] = false; });
        }
    } catch (e) { /* sem empresa */ }

    window.userPermissions = perms;
};
