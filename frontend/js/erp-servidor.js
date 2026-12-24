/* =====================================================================
 * Controladoria AW — recursos do servidor (migração 003)
 *
 * 1. Fotos no Storage do Supabase (pasta "anexos"): as fotos em base64 das
 *    personalizações do chat, fotos de perfil e fotos de ocorrências vão
 *    para o Storage e a lista guarda só o endereço. Isso tira megabytes de
 *    cada gravação e do armazenamento do navegador.
 * 2. Tela "Cópias do servidor" (administrador): cópias diárias do banco,
 *    restauração de uma lista e o histórico de gravações do servidor.
 *
 * 3. Documentos privados (migração 010): AW.anexos.enviar / url / disponivel.
 *
 * Tudo é opcional: sem a migração 003 aplicada, nada muda no sistema.
 * Com a 004 (várias empresas): as fotos vão para "anexos/<id da empresa>/...",
 * e as cópias e o histórico mostrados são só da empresa atual (o banco filtra).
 * ===================================================================== */
(function () {
    'use strict';
    window.AW = window.AW || {};
    const $ = (id) => document.getElementById(id);
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const isDemo = () => !!(window.AWDemo && window.AWDemo.active);
    const tenant = () => window.AWTenant || null;
    const readOnly = () => { const t = tenant(); return !!(t && typeof t.podeGravar === 'function' && !t.podeGravar()); };
    const isAdmin = () => { const u = window.loggedUser || {}; return u.role === 'admin' || window.isAdmin === true; };
    const toast = (m, t) => { try { if (AW.toast) AW.toast(m, t); } catch (e) { /* sem aviso */ } };
    const label = (k) => { try { return (AW.futuro && AW.futuro.label) ? AW.futuro.label(k) : k; } catch (e) { return k; } };
    const fmtBytes = (n) => n >= 1048576 ? (n / 1048576).toFixed(1).replace('.', ',') + ' MB' : n >= 1024 ? Math.round(n / 1024) + ' KB' : (n || 0) + ' B';
    const fmtDT = (v) => { const d = new Date(v); return isNaN(d) ? '---' : d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }); };
    const fmtDia = (v) => { const p = String(v || '').split('-'); return p.length === 3 ? `${p[2]}/${p[1]}/${p[0]}` : esc(v); };
    const client = () => window.supabaseClient || null;
    const withTimeout = (p, ms) => Promise.race([Promise.resolve(p), new Promise((_, rej) => setTimeout(() => rej(new Error('o servidor não respondeu')), ms))]);

    // -----------------------------------------------------------------
    // 1. Fotos no Storage
    // -----------------------------------------------------------------
    const BUCKET = 'anexos';
    let storageState = null;            // null = não testado; 'ok'; 'off' (sem a pasta ou sem permissão)
    const uploaded = new Map();         // assinatura da foto -> endereço
    const failed = new Set();           // fotos que não subiram nesta sessão (não tenta em loop)
    const isData = (s) => typeof s === 'string' && /^data:image\/(jpeg|jpg|png|webp|gif);base64,/i.test(s);
    const sig = (s) => s.length + ':' + s.slice(30, 90) + ':' + s.slice(-60);

    function dataToBlob(dataUrl) {
        const m = /^data:(image\/[a-z]+);base64,(.*)$/i.exec(dataUrl);
        if (!m) return null;
        const bin = atob(m[2]);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        return new Blob([bytes], { type: m[1].toLowerCase().replace('jpg', 'jpeg') });
    }
    function randomId() {
        try { if (crypto.randomUUID) return crypto.randomUUID(); } catch (e) { /* segue */ }
        return Date.now().toString(36) + Math.random().toString(36).slice(2, 12);
    }
    async function upload(dataUrl, pasta) {
        const c = client();
        if (!c || !c.storage || isDemo() || readOnly() || storageState === 'off' || !isData(dataUrl)) return null;
        const key = sig(dataUrl);
        if (uploaded.has(key)) return uploaded.get(key);
        if (failed.has(key)) return null;
        const blob = dataToBlob(dataUrl);
        if (!blob) return null;
        const ext = blob.type.split('/')[1] || 'jpg';
        const d = new Date();
        // várias empresas: cada uma na sua pasta (a regra do Storage exige)
        const t = tenant();
        const raiz = t && t.id ? t.id + '/' : '';
        const path = `${raiz}${pasta}/${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}/${randomId()}.${ext === 'jpeg' ? 'jpg' : ext}`;
        try {
            const r = await c.storage.from(BUCKET).upload(path, blob, { contentType: blob.type, cacheControl: '31536000', upsert: false });
            if (r.error) throw r.error;
            const url = c.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
            storageState = 'ok';
            uploaded.set(key, url);
            return url;
        } catch (e) {
            const msg = String((e && (e.message || e.error || e.statusCode)) || e);
            // pasta não criada (003 não aplicado) ou sem permissão: desliga nesta sessão
            if (/bucket not found|not found|row-level security|unauthorized|403|404/i.test(msg)) storageState = 'off';
            failed.add(key);
            console.warn('[Servidor] foto não foi para o Storage:', msg);
            return null;
        }
    }

    // Troca as fotos em base64 de uma lista pelo endereço no Storage e salva.
    // Só troca se a foto ainda for a mesma no momento da troca.
    const SWEEP = {
        aw_custom_easter_eggs: async () => {
            if (!isAdmin()) return 0; // só o administrador grava esta lista
            let n = 0;
            for (const egg of (window.customEasterEggs || []).slice()) {
                if (!egg || !isData(egg.image)) continue;
                const before = egg.image;
                const url = await upload(before, 'chat');
                if (url && egg.image === before) { egg.image = url; n++; }
            }
            if (n) { window.customEasterEggs = (window.customEasterEggs || []).slice(); if (window.saveAll) window.saveAll(true); }
            return n;
        },
        mapa_cego_users: async () => {
            const me = String((window.loggedUser || {}).username || '').toLowerCase();
            let n = 0;
            for (const u of (window.usersData || []).slice()) {
                if (!u || !isData(u.avatarPhoto)) continue;
                // quem não é administrador só pode mudar o próprio cadastro (regra do banco)
                if (!isAdmin() && String(u.username || '').toLowerCase() !== me) continue;
                const before = u.avatarPhoto;
                const url = await upload(before, 'perfil');
                if (url && u.avatarPhoto === before) {
                    u.avatarPhoto = url; n++;
                    if (String(u.username || '').toLowerCase() === me && window.loggedUser && window.loggedUser.avatarPhoto === before) {
                        window.loggedUser.avatarPhoto = url;
                        try { sessionStorage.setItem('loggedInUser', JSON.stringify(window.loggedUser)); } catch (e) { /* sem sessão */ }
                    }
                }
            }
            if (n && window.saveAll) window.saveAll(true);
            return n;
        },
        aw_ocorrencias: async () => {
            const store = AW.store;
            const list = (store && typeof store.all === 'function') ? store.all('ocorrencias') : (window.ocorrenciasData || []);
            let n = 0;
            for (const o of (list || []).slice()) {
                if (!o || !Array.isArray(o.fotos) || !o.fotos.some(isData)) continue;
                let changed = false;
                const orig = JSON.stringify(o.fotos);
                const fotos = o.fotos.slice();
                for (let i = 0; i < fotos.length; i++) {
                    if (!isData(fotos[i])) continue;
                    const url = await upload(fotos[i], 'ocorrencias');
                    if (url) { fotos[i] = url; changed = true; }
                }
                // só grava se ninguém mexeu nas fotos enquanto subiam
                const atual = (store && typeof store.get === 'function') ? store.get('ocorrencias', o.id) : o;
                if (changed && atual && JSON.stringify(atual.fotos) === orig) {
                    const antes = JSON.parse(orig);
                    n += fotos.filter((f, i) => f !== antes[i]).length;
                    if (store && typeof store.upsert === 'function') store.upsert('ocorrencias', Object.assign({}, atual, { fotos }));
                }
            }
            return n;
        }
    };
    const running = {};
    const timers = {};
    async function sweep(key) {
        if (running[key] || isDemo() || storageState === 'off' || !SWEEP[key]) return 0;
        running[key] = true;
        try { return await SWEEP[key](); }
        catch (e) { console.warn('[Servidor] troca de fotos falhou', key, e); return 0; }
        finally { running[key] = false; }
    }
    function scheduleSweep(key, ms) {
        clearTimeout(timers[key]);
        timers[key] = setTimeout(() => sweep(key), ms || 2000);
    }
    async function sweepAll() {
        let n = 0;
        for (const k of Object.keys(SWEEP)) n += await sweep(k);
        return n;
    }
    // Depois de cada gravação de uma lista com foto em base64, sobe as fotos
    function hookSave() {
        const cur = window.saveToServer;
        if (typeof cur !== 'function' || cur.__awServidor) return;
        const w = function (key, data) {
            const r = cur.apply(this, arguments);
            try {
                if (SWEEP[key] && storageState !== 'off' && !isDemo() && data && JSON.stringify(data).indexOf('"data:image') > -1) scheduleSweep(key);
            } catch (e) { /* segue */ }
            return r;
        };
        Object.keys(cur).forEach((k) => { try { w[k] = cur[k]; } catch (e) { /* só leitura */ } });
        w.__awServidor = true;
        window.saveToServer = w;
    }
    // -----------------------------------------------------------------
    // 1b. Documentos privados (migração 010): pasta "documentos", uma por
    //     empresa, sem endereço público. Para mostrar, pede um endereço
    //     assinado que vale poucos minutos.
    //     AW.anexos.enviar(pasta, blob, { nome, tipo }) -> { caminho }
    //     AW.anexos.url(caminho, segundos = 300) -> endereço assinado
    //     AW.anexos.disponivel() -> true só com a 010 aplicada, fora da demonstração
    // -----------------------------------------------------------------
    const DOC_BUCKET = 'documentos';
    let docEstado = null;               // null = não testado; 'ok'; 'off'
    let docDeteccao = null;
    const semFuncao = (e) => !!e && (['PGRST202', '42883', '404'].includes(String(e.code || e.status || ''))
        || /could not find the function|does not exist|schema cache/i.test(String(e.message || '')));
    function detectarDocumentos() {
        if (docDeteccao) return docDeteccao;
        const c = client();
        if (!c || typeof c.rpc !== 'function' || isDemo()) { return Promise.resolve(false); }
        docDeteccao = withTimeout(c.rpc('aw_documentos_versao'), 4000)
            .then((r) => { docEstado = (!r.error && Number(r.data) >= 10) ? 'ok' : 'off'; if (r.error && !semFuncao(r.error)) docDeteccao = null; return docEstado === 'ok'; })
            .catch(() => { docEstado = null; docDeteccao = null; return false; });
        return docDeteccao;
    }
    const docDisponivel = () => docEstado === 'ok' && !isDemo() && !!client() && !!(tenant() && tenant().id);
    const limparParte = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[.-]+|-+$/g, '').slice(0, 120);
    function limparPasta(p) {
        const partes = String(p || '').split('/').map(limparParte).filter((x) => x && x !== '.' && x !== '..');
        return partes.join('/');
    }
    const EXT = { 'application/xml': 'xml', 'text/xml': 'xml', 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
    class ErroDocumento extends Error { constructor(m, codigo) { super(m); this.codigo = codigo || 'indisponivel'; } }

    async function enviarDocumento(pasta, blob, { nome, tipo } = {}) {
        await detectarDocumentos();
        if (isDemo()) throw new ErroDocumento('No modo demonstração os documentos não vão para o servidor.', 'indisponivel');
        if (!docDisponivel()) throw new ErroDocumento('Pasta de documentos indisponível (aplique a migração 010).', 'indisponivel');
        if (readOnly()) throw new ErroDocumento('Empresa em modo somente leitura: não é possível enviar documentos.', 'somente_leitura');
        const tp = String(tipo || (blob && blob.type) || 'application/octet-stream').toLowerCase();
        const corpo = (typeof Blob !== 'undefined' && blob instanceof Blob) ? blob : new Blob([blob == null ? '' : blob], { type: tp });
        const dir = limparPasta(pasta);
        if (!dir) throw new ErroDocumento('Informe a pasta do documento.', 'invalido');
        const arq = limparParte(nome) || (randomId() + '.' + (EXT[tp] || 'bin'));
        const caminho = `${tenant().id}/${dir}/${arq}`;
        const r = await withTimeout(client().storage.from(DOC_BUCKET).upload(caminho, corpo, { contentType: tp, upsert: true, cacheControl: '0' }), 30000);
        if (r.error) {
            const m = String(r.error.message || r.error);
            throw new ErroDocumento(/row-level security|unauthorized|403/i.test(m) ? 'Sem permissão para enviar documentos nesta empresa.' : 'Documento não enviado: ' + m,
                /row-level|403|unauthorized/i.test(m) ? 'sem_permissao' : 'rede');
        }
        return { caminho };
    }

    async function urlDocumento(caminho, segundos = 300) {
        await detectarDocumentos();
        if (!docDisponivel()) throw new ErroDocumento('Pasta de documentos indisponível (aplique a migração 010).', 'indisponivel');
        const c = String(caminho || '');
        if (!c.startsWith(tenant().id + '/') || c.split('/').includes('..')) throw new ErroDocumento('Documento de outra empresa.', 'sem_permissao');
        const s = Math.max(30, Math.min(3600, Number(segundos) || 300));
        const r = await withTimeout(client().storage.from(DOC_BUCKET).createSignedUrl(c, s), 15000);
        if (r.error || !r.data || !r.data.signedUrl) throw new ErroDocumento('Não foi possível abrir o documento: ' + ((r.error && r.error.message) || 'sem endereço'), 'rede');
        return r.data.signedUrl;
    }

    // A ocorrência aceita também o endereço de foto do Storage
    AW.anexos = {
        upload, sweep, sweepAll,
        isStorageUrl: (s) => typeof s === 'string' && /^https:\/\/[a-z0-9.-]+\/storage\/v1\/object\/public\/anexos\/[A-Za-z0-9/_.-]+$/i.test(s),
        state: () => storageState,
        // documentos privados (010)
        enviar: enviarDocumento,
        url: urlDocumento,
        disponivel: docDisponivel,
        detectar: detectarDocumentos,
        Erro: ErroDocumento
    };

    // -----------------------------------------------------------------
    // 2. Tela "Cópias do servidor"
    // -----------------------------------------------------------------
    const ui = { mode: 'copias', q: '', key: '', rows: [], audit: [], sel: null, loaded: false, err: '' };

    function viewHtml() {
        return `
        <div class="sx-screen">
            <div class="sk-pane active">
                <div class="sx-layout sv-layout">
                    <aside class="sx-filter">
                        <div class="sx-filter-top">
                            <button class="sx-fbtn" data-ftoggle><i class="fas fa-filter"></i> Filtro</button>
                            <button class="sx-fbtn apply" id="svApply">Aplicar</button>
                        </div>
                        <div class="sx-filter-head"><b>Filtros rápidos</b></div>
                        <div class="sx-fbody">
                            <label class="sv-label">Lista</label>
                            <select id="svKey" class="sx-in"><option value="">Todas</option></select>
                            <div class="sv-sum" id="svSum"></div>
                        </div>
                    </aside>
                    <section class="sx-main">
                        <div class="sx-toolbar">
                            <button class="sx-tb" data-ftoggle title="Mostrar/esconder o filtro"><i class="fas fa-table-list"></i></button>
                            <span class="fu-seg">
                                <button class="sx-tbtxt" data-svmode="copias">Cópias</button>
                                <button class="sx-tbtxt" data-svmode="historico">Histórico</button>
                            </span>
                            <button class="sx-tb" id="svSnap" title="Fazer cópia agora"><i class="fas fa-camera-retro"></i></button>
                            <button class="sx-tb" id="svRestore" title="Restaurar a lista selecionada para esta cópia"><i class="fas fa-clock-rotate-left"></i></button>
                            <button class="sx-tb" id="svFotos" title="Mover as fotos para o Storage agora"><i class="fas fa-images"></i></button>
                            <button class="sx-tb" id="svRefresh" title="Atualizar"><i class="fas fa-rotate"></i></button>
                            <span class="sx-count" id="svCount">0</span>
                            <span class="sx-grow"></span>
                            <div class="sx-search"><i class="fas fa-magnifying-glass"></i><input id="svBusca" placeholder="Pesquisar na grade"></div>
                        </div>
                        <div class="sx-gridwrap"><table class="sx-grid" id="svGrid"><thead></thead><tbody></tbody></table></div>
                        <div class="sx-foot" id="svFoot"></div>
                    </section>
                </div>
            </div>
        </div>`;
    }

    async function load() {
        const c = client();
        ui.err = '';
        if (isDemo()) { ui.err = 'No modo demonstração as cópias do servidor não são consultadas.'; ui.rows = []; ui.audit = []; ui.loaded = true; return; }
        if (!c || typeof c.rpc !== 'function') { ui.err = 'Sem conexão com o Supabase.'; ui.loaded = true; return; }
        try {
            const r = await withTimeout(c.rpc('app_data_snapshots_list'), 15000);
            if (r.error) throw r.error;
            ui.rows = r.data || [];
        } catch (e) {
            const msg = String(e.message || e.code || e);
            ui.rows = [];
            ui.err = /app_data_snapshots_list|PGRST202|42883/.test(msg) || e.code === 'PGRST202'
                ? 'A migração 003 ainda não foi aplicada no Supabase (supabase/migrations/003_servidor_seguro.sql).'
                : 'Não foi possível ler as cópias: ' + msg;
        }
        try {
            const r = await withTimeout(c.from('app_data_audit').select('key,changed_at,username,old_size,new_size,old_items,new_items').order('changed_at', { ascending: false }).limit(500), 15000);
            ui.audit = r.error ? [] : (r.data || []);
        } catch (e) { ui.audit = []; }
        ui.loaded = true;
    }

    function rowsFor() {
        const q = ui.q.toLowerCase();
        const okKey = (k) => !ui.key || k === ui.key;
        const match = (arr) => !q || arr.join(' ').toLowerCase().includes(q);
        if (ui.mode === 'historico') {
            return {
                head: ['Quando', 'Usuário', 'Lista', 'Registros antes', 'Registros depois', 'Tamanho antes', 'Tamanho depois'], num: [3, 4, 5, 6],
                rows: ui.audit.filter(a => okKey(a.key)).map((a, i) => ({
                    id: 'h' + i, text: [a.username || '', label(a.key), a.key],
                    cells: [fmtDT(a.changed_at), esc(String(a.username || '---').toUpperCase()), esc(label(a.key)), a.old_items == null ? '---' : a.old_items, a.new_items == null ? '---' : a.new_items, a.old_size == null ? '---' : fmtBytes(a.old_size), fmtBytes(a.new_size)]
                })).filter(r => match(r.text))
            };
        }
        return {
            head: ['Dia', 'Lista', 'Chave', 'Registros', 'Tamanho', 'Copiada em'], num: [3, 4],
            rows: ui.rows.filter(r => okKey(r.key)).map(r => ({
                id: r.dia + '|' + r.key, dia: r.dia, key: r.key, text: [label(r.key), r.key, r.dia],
                cells: [fmtDia(r.dia), esc(label(r.key)), `<span class="mono">${esc(r.key)}</span>`, r.itens == null ? '---' : r.itens, fmtBytes(r.size), fmtDT(r.created_at)]
            })).filter(r => match(r.text))
        };
    }

    function render() {
        const g = $('svGrid');
        if (!g) return;
        document.querySelectorAll('[data-svmode]').forEach(b => b.classList.toggle('on', b.dataset.svmode === ui.mode));
        const keys = Array.from(new Set(ui.rows.map(r => r.key).concat(ui.audit.map(a => a.key)))).sort((a, b) => label(a).localeCompare(label(b)));
        const sk = $('svKey');
        if (sk && sk.options.length !== keys.length + 1) {
            sk.innerHTML = '<option value="">Todas</option>' + keys.map(k => `<option value="${esc(k)}">${esc(label(k))}</option>`).join('');
            sk.value = ui.key;
        }
        const d = rowsFor();
        g.querySelector('thead').innerHTML = '<tr>' + d.head.map((h, i) => `<th${d.num.includes(i) ? ' class="num"' : ''}>${esc(h)}</th>`).join('') + '</tr>';
        const tb = g.querySelector('tbody');
        if (!ui.loaded) tb.innerHTML = `<tr><td colspan="${d.head.length}" class="sx-empty">Carregando...</td></tr>`;
        else if (ui.err) tb.innerHTML = `<tr><td colspan="${d.head.length}" class="sx-empty">${esc(ui.err)}</td></tr>`;
        else if (!d.rows.length) tb.innerHTML = `<tr><td colspan="${d.head.length}" class="sx-empty">${ui.mode === 'historico' ? 'Nenhuma gravação registrada ainda.' : 'Nenhuma cópia ainda. Use "Fazer cópia agora".'}</td></tr>`;
        else tb.innerHTML = d.rows.map(r => `<tr data-svid="${esc(r.id)}" class="${ui.sel === r.id ? 'sel' : ''}">${r.cells.map((c, i) => `<td${d.num.includes(i) ? ' class="num"' : ''}>${c}</td>`).join('')}</tr>`).join('');
        const cnt = $('svCount'); if (cnt) cnt.textContent = d.rows.length;
        const rb = $('svRestore'); if (rb) rb.disabled = ui.mode !== 'copias' || !ui.sel;

        // resumo
        const ver = AW.futuro && AW.futuro.versionedSave ? AW.futuro.versionedSave() : null;
        const dias = Array.from(new Set(ui.rows.map(r => r.dia))).sort();
        const total = ui.rows.reduce((s, r) => s + (r.size || 0), 0);
        const sum = $('svSum');
        const emp = tenant();
        if (sum) sum.innerHTML = [
            ['Empresa', esc((emp && emp.nome) || '---')],
            ['Gravação com versão', ver === true ? '<span class="sk-chip ok">Ativa</span>' : ver === false ? '<span class="sk-chip warn">Não aplicada</span>' : '<span class="sk-chip muted">Aguardando gravação</span>'],
            ['Fotos no Storage', storageState === 'ok' ? '<span class="sk-chip ok">Ativo</span>' : storageState === 'off' ? '<span class="sk-chip warn">Indisponível</span>' : '<span class="sk-chip muted">Aguardando foto</span>'],
            ['Documentos privados', docEstado === 'ok' ? '<span class="sk-chip ok">Ativo</span>' : docEstado === 'off' ? '<span class="sk-chip warn">Não aplicada (010)</span>' : '<span class="sk-chip muted">Verificando</span>'],
            ['Dias com cópia', dias.length ? `${dias.length} (${fmtDia(dias[0])} a ${fmtDia(dias[dias.length - 1])})` : '---'],
            ['Espaço das cópias', fmtBytes(total)]
        ].map(([k, v]) => `<div class="sv-line"><span>${esc(k)}</span><b>${v}</b></div>`).join('')
            + '<p class="sv-note">A cópia é feita todo dia às 03:00 e guardada por 30 dias. Listas que não mudaram não são copiadas de novo. Restaurar guarda antes a versão atual como cópia de hoje.</p>';
        const foot = $('svFoot');
        if (foot) foot.innerHTML = ui.mode === 'copias'
            ? `Cópias: <b>${ui.rows.length}</b> &nbsp; Dias: <b>${dias.length}</b> &nbsp; Espaço: <b>${fmtBytes(total)}</b>`
            : `Gravações listadas: <b>${ui.audit.length}</b> (últimas 500)`;
    }

    async function refresh() { ui.loaded = false; render(); await load(); render(); }

    function bind() {
        const sec = $('view-copias-servidor');
        if (!sec || sec.__svBound) return;
        sec.__svBound = true;
        sec.addEventListener('click', async (e) => {
            const m = e.target.closest('[data-svmode]');
            if (m) { ui.mode = m.dataset.svmode; ui.sel = null; render(); return; }
            const tr = e.target.closest('tr[data-svid]');
            if (tr) { ui.sel = tr.dataset.svid; render(); return; }
            if (e.target.closest('#svRefresh')) return refresh();
            if (e.target.closest('#svApply')) { ui.key = $('svKey').value; render(); return; }
            if (e.target.closest('#svSnap')) {
                if (isDemo()) return toast('No modo demonstração não há cópias do servidor.', 'warn');
                const r = await client().rpc('app_data_snapshot');
                if (r.error) return toast('Não foi possível copiar: ' + r.error.message, 'err');
                toast(r.data ? `Cópia feita: ${r.data} lista(s) mudaram desde a última cópia.` : 'Nada mudou desde a última cópia.', 'ok');
                return refresh();
            }
            if (e.target.closest('#svFotos')) {
                if (isDemo()) return toast('No modo demonstração as fotos não vão para o servidor.', 'warn');
                failed.clear(); if (storageState === 'off') storageState = null;
                toast('Movendo fotos para o Storage...', 'info');
                const n = await sweepAll();
                toast(storageState === 'off' ? 'A pasta "anexos" não está disponível (aplique a migração 003).' : (n ? `${n} foto(s) movida(s) para o Storage.` : 'Nenhuma foto em base64 para mover.'), storageState === 'off' ? 'warn' : 'ok');
                return render();
            }
            if (e.target.closest('#svRestore')) {
                const row = rowsFor().rows.find(r => r.id === ui.sel);
                if (!row) return;
                if (readOnly()) return tenant().avisarSomenteLeitura();
                if (!confirm(`Restaurar "${label(row.key)}" para a cópia de ${fmtDia(row.dia)}?\n\nTodos os computadores passam a ver a lista como estava nesse dia. A versão de agora fica guardada como cópia de hoje, então dá para desfazer.`)) return;
                const r = await client().rpc('app_data_restore', { p_key: row.key, p_dia: row.dia });
                if (r.error) return toast('Não foi possível restaurar: ' + r.error.message, 'err');
                toast(`"${label(row.key)}" restaurada. Recarregando para todos verem a versão restaurada...`, 'ok');
                setTimeout(() => location.reload(), 1800);
            }
        });
        const busca = $('svBusca');
        if (busca) busca.addEventListener('input', () => { ui.q = busca.value; render(); });
        const sk = $('svKey');
        if (sk) sk.addEventListener('change', () => { ui.key = sk.value; render(); });
    }

    const VIEW = {
        title: 'Cópias do servidor', group: 'Sistema', icon: 'fa-clock-rotate-left',
        desc: 'Cópias diárias do banco, restauração e histórico de gravações',
        base: ['admin'],
        html: viewHtml,
        bind,
        render: () => { bind(); refresh(); }
    };
    if (AW.extras && AW.extras.views && !AW.extras.views['copias-servidor']) AW.extras.views['copias-servidor'] = VIEW;

    // -----------------------------------------------------------------
    // Inicialização
    // -----------------------------------------------------------------
    window.addEventListener('load', () => {
        hookSave();
        setTimeout(() => { detectarDocumentos().then(() => { if (ui.loaded) render(); }); }, 3000);
        setTimeout(hookSave, 2500);
        // Move as fotos antigas aos poucos, depois que os dados chegaram
        let tries = 0;
        const t = setInterval(() => {
            tries++;
            if (window.isDataLoadedFromServer && window.loggedUser) { clearInterval(t); setTimeout(sweepAll, 6000); }
            else if (tries > 60) clearInterval(t);
        }, 1000);
    });
})();
