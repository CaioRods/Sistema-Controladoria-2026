// =========================================================================
// CONTROLADORIA AW — RECEBIMENTO POR NF-e E PEDIDOS DE COMPRA (v1)
//
// Portal de Importação de XML:
//   - importa os XML das NF-e (arrastar ou escolher arquivos);
//   - lê a chave de acesso (código de barras do DANFE) com leitor ou câmera;
//   - registra a chegada do caminhão no pátio e já cria o mapa cego
//     com os itens da nota, sem digitar produto por produto.
// Pedidos de Compra:
//   - cadastro dos pedidos e vínculo automático com o xPed da NF-e;
//   - quantidade recebida atualizada quando o mapa cego é lançado.
//
// Desenvolvido por Caio Victor Rodrigues.
// =========================================================================
(function () {
    'use strict';

    const AW = window.AW;
    if (!AW || !AW.store || !AW.nfe) { console.error('[Recebimento] camada de serviços não carregou'); return; }

    const SK = AW.sankhya;
    const $ = (id) => document.getElementById(id);
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const nf2 = (n, d) => (Number(n) || 0).toLocaleString('pt-BR', { minimumFractionDigits: d == null ? 0 : d, maximumFractionDigits: d == null ? 3 : d });
    const money = (n) => (Number(n) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
    const nowBR = () => (typeof window.getBrazilTime === 'function' ? window.getBrazilTime() : new Date().toISOString());
    const today = () => nowBR().split('T')[0];
    const fmtDate = (s) => { if (!s) return '---'; const d = String(s).slice(0, 10).split('-'); return d.length === 3 ? `${d[2]}/${d[1]}/${d[0]}` : s; };
    const user = () => (window.loggedUser && window.loggedUser.username) || 'sistema';

    const SETORES = [
        { v: 'DOCA', n: 'DOCA (ALM)', c: 'ALM' }, { v: 'GAVA', n: 'GAVA', c: 'GAVA' },
        { v: 'MANUTENCAO', n: 'MANUTENÇÃO', c: 'OUT' }, { v: 'INFRA', n: 'INFRAESTRUTURA', c: 'OUT' },
        { v: 'PESAGEM', n: 'SALA DE PESAGEM', c: 'OUT' }, { v: 'LAB', n: 'LABORATÓRIO', c: 'OUT' },
        { v: 'SST', n: 'SST', c: 'OUT' }, { v: 'CD', n: 'CD', c: 'OUT' },
        { v: 'COMPRAS', n: 'COMPRAS', c: 'OUT' }, { v: 'OUT', n: 'OUTROS', c: 'OUT' }
    ];

    const STATUS_NFE = {
        AGUARDANDO: { t: 'Pendente',          cls: 'warn' },
        NO_PATIO:   { t: 'No pátio',           cls: 'info' },
        CONFERIDA:  { t: 'Conferida',          cls: 'ok' },
        DIVERGENTE: { t: 'Com divergência',    cls: 'danger' },
        SEM_XML:    { t: 'Sem XML',            cls: 'muted' }
    };
    const STATUS_PED = {
        ABERTO:    { t: 'Aberto',    cls: 'info' },
        PARCIAL:   { t: 'Parcial',   cls: 'warn' },
        ATENDIDO:  { t: 'Atendido',  cls: 'ok' },
        CANCELADO: { t: 'Cancelado', cls: 'muted' }
    };
    const chip = (map, s) => { const m = map[s] || { t: s || '---', cls: 'muted' }; return `<span class="sk-chip ${m.cls}">${esc(m.t)}</span>`; };

    function toast(msg, type) {
        let box = $('skToasts');
        if (!box) { box = document.createElement('div'); box.id = 'skToasts'; box.className = 'sk-toasts'; document.body.appendChild(box); }
        const t = document.createElement('div');
        t.className = 'sk-toast ' + (type || 'ok');
        t.innerHTML = `<i class="fas ${type === 'danger' ? 'fa-circle-exclamation' : type === 'warn' ? 'fa-triangle-exclamation' : 'fa-circle-check'}"></i><span>${esc(msg)}</span>`;
        box.appendChild(t);
        setTimeout(() => t.classList.add('out'), 3800);
        setTimeout(() => t.remove(), 4300);
    }
    AW.toast = toast;

    function canManage() {
        return !!(window.isAdmin || window.isRecebimento || window.isEncarregado);
    }

    // ---------------------------------------------------------------------
    // Telas (criadas aqui para não pesar o home.html)
    // ---------------------------------------------------------------------
    function mountViews() {
        const anchor = $('view-patio');
        if (!anchor || $('view-portal-xml')) return;
        const parent = anchor.parentNode;

        const portal = document.createElement('div');
        portal.id = 'view-portal-xml';
        portal.className = 'view-section sk-view';
        portal.innerHTML = `
        <div class="sx-screen">
            <div class="sk-pane active" data-pane="notas">
                <div class="sx-layout">
                    <aside class="sx-filter" id="pxFiltros">
                        <div class="sx-filter-top">
                            <button class="sx-fbtn" id="pxFToggle" title="Esconder filtros"><i class="fas fa-filter"></i> Filtro</button>
                            <button class="sx-fbtn apply" id="pxFApply">Aplicar</button>
                        </div>
                        <div class="sx-filter-head"><b>Filtros rápidos</b><a href="#" id="pxFClear">Limpar</a></div>
                        <div class="sx-fbody">
                            <label>Usuário importador</label>
                            <input id="pxFUser" class="sx-in" placeholder="login">
                            <label>Período de importação</label>
                            <div class="sx-range"><input type="date" id="pxFImpDe" class="sx-in"><span>a</span><input type="date" id="pxFImpAte" class="sx-in"></div>
                            <label>Período de emissão</label>
                            <div class="sx-range"><input type="date" id="pxFEmiDe" class="sx-in"><span>a</span><input type="date" id="pxFEmiAte" class="sx-in"></div>
                            <label>Status</label>
                            <select id="pxStatusFilter" class="sx-in"><option value="">Todos</option>${Object.keys(STATUS_NFE).map(k => `<option value="${k}">${STATUS_NFE[k].t}</option>`).join('')}</select>
                            <label>Número único</label>
                            <div class="sx-range"><input id="pxFUniDe" class="sx-in" inputmode="numeric"><span>a</span><input id="pxFUniAte" class="sx-in" inputmode="numeric"></div>
                            <label>Nro. nota</label>
                            <input id="pxFNota" class="sx-in" inputmode="numeric">
                            <label>Parceiro (nome, CNPJ ou código)</label>
                            <input id="pxFParc" class="sx-in">
                            <label>Pedido de compra</label>
                            <input id="pxFPed" class="sx-in">
                            <label>Apresentar</label>
                            <select id="pxFShow" class="sx-in"><option value="">Todas</option><option value="pend">Só pendentes de entrada</option><option value="proc">Só já recebidas</option></select>
                        </div>
                    </aside>
                    <section class="sx-main">
                        <div class="sx-toolbar">
                            <button class="sx-tb" id="pxFShowBtn" title="Mostrar/esconder filtros"><i class="fas fa-table-list"></i></button>
                            <button class="sx-tb" id="pxExport" title="Exportar a grade (CSV)"><i class="fas fa-file-export"></i></button>
                            <button class="sx-tb" id="pxTabIntegracao" title="Configurações e integração"><i class="fas fa-gear"></i></button>
                            <button class="sx-tb green" id="pxImportBtn" title="Importar XML"><i class="fas fa-plus"></i></button>
                            <input type="file" id="pxFile" accept=".xml,text/xml,application/xml" multiple hidden>
                            <span class="sx-tbgroup">
                                <button class="sx-tb" data-nav="first" title="Primeiro"><i class="fas fa-angles-left"></i></button>
                                <button class="sx-tb" data-nav="prev" title="Anterior"><i class="fas fa-angle-left"></i></button>
                                <button class="sx-tb" data-nav="next" title="Próximo"><i class="fas fa-angle-right"></i></button>
                                <button class="sx-tb" data-nav="last" title="Último"><i class="fas fa-angles-right"></i></button>
                            </span>
                            <button class="sx-tb" id="pxDel" title="Excluir a nota selecionada"><i class="fas fa-trash-can"></i></button>
                            <button class="sx-tb" id="pxRefresh" title="Atualizar"><i class="fas fa-rotate"></i></button>
                            <button class="sx-tb" id="pxAttach" title="Anexar XML"><i class="fas fa-paperclip"></i></button>
                            <button class="sx-tbtxt" id="pxOpenDoc">Abrir Documento</button>
                            <button class="sx-tbtxt" id="pxViewDoc">Ver Nota</button>
                            <button class="sx-tbtxt" id="pxArriveSel">Registrar Entrada</button>
                            <button class="sx-tbtxt" id="pxSendSk">Enviar ao Sankhya</button>
                            <span class="sx-count" id="pxCountNotas" title="Registros na grade">0</span>
                            <span class="sx-grow"></span>
                            <div class="sx-search"><i class="fas fa-magnifying-glass"></i><input id="pxBusca" placeholder="Pesquisar na grade"></div>
                        </div>
                        <div class="sx-gridwrap" id="pxDrop">
                            <table class="sx-grid" id="pxNotas"><thead><tr>
                                <th class="num">Nro. Único</th><th class="num">Cód.Tipo Operação</th><th>Descrição (Tipo de Operação)</th><th class="num">Nro Nota</th><th>Série</th><th>Status</th><th>Nome (Usuário)</th><th>Nome Parceiro (Parceiro)</th><th>Dt. Emissão</th><th class="num">Valor da Nota</th><th>Chave Acesso</th><th>Pedido</th><th>Placa</th>
                            </tr></thead><tbody></tbody></table>
                            <div class="sx-drophint"><i class="fas fa-cloud-arrow-up"></i> Solte os arquivos XML aqui para importar</div>
                        </div>
                        <div class="sx-foot" id="pxNotasFoot"></div>
                    </section>
                </div>
            </div>

            <!-- CONFIGURAÇÕES / INTEGRAÇÃO -->
            <div class="sk-pane sx-pad" data-pane="integracao">
                <div class="sx-backbar"><button class="sk-btn sm" id="pxBackGrid"><i class="fas fa-arrow-left"></i> Voltar para a grade</button><b>Configurações do portal e integração</b></div>
                <div class="px-int">
                    <div class="sk-card">
                        <div class="sk-card-head"><span><i class="fas fa-plug"></i> Integração com API</span><small>Opcional. Sem isso o sistema usa o Supabase normalmente.</small></div>
                        <div class="sk-form one">
                            <label class="sk-field"><span>Endereço da API do sistema (REST)</span><input id="cfgApiBase" placeholder="https://api.suaempresa.com.br/v1"></label>
                            <label class="sk-field"><span>Consulta de XML pela chave</span><input id="cfgNfeUrl" placeholder="https://api.suaempresa.com.br/v1/nfe/{chave}/xml"></label>
                            <label class="sk-field"><span>Token de acesso (Bearer)</span><input id="cfgToken" type="password" autocomplete="off" placeholder="Token da sua API, nunca a chave secreta do Supabase"></label>
                            <label class="sk-check"><input type="checkbox" id="cfgAutoForn"> Cadastrar o fornecedor automaticamente com os dados do XML</label>
                        </div>
                        <div class="px-foot"><button class="sk-btn primary" id="cfgSalvar"><i class="fas fa-floppy-disk"></i> Salvar configuração</button><button class="sk-btn" id="cfgTestar"><i class="fas fa-vial"></i> Testar consulta</button></div>
                    </div>
                    <div class="sk-card">
                        <div class="sk-card-head"><span><i class="fas fa-arrows-rotate"></i> Sankhya</span><small id="skStatus">verificando o servidor...</small></div>
                        <div class="sk-form">
                            <label class="sk-check sk-span2"><input type="checkbox" id="skAtivo"> Usar o conector do Sankhya</label>
                            <label class="sk-field"><span>Empresa (CODEMP)</span><input id="skCodemp" type="number"></label>
                            <label class="sk-field"><span>TOP do pedido de compra</span><input id="skTopPed" type="number"></label>
                            <label class="sk-field"><span>TOP da nota de entrada</span><input id="skTopEnt" type="number"></label>
                            <label class="sk-field"><span>Tipo de negociação (CODTIPVENDA)</span><input id="skTipVenda" type="number"></label>
                            <label class="sk-field"><span>Natureza (CODNAT)</span><input id="skNat" type="number"></label>
                            <label class="sk-field"><span>Centro de resultado (CODCENCUS)</span><input id="skCencus" type="number"></label>
                            <label class="sk-check sk-span2"><input type="checkbox" id="skAuto"> Ao lançar o mapa cego, criar a nota de entrada no Sankhya</label>
                            <label class="sk-check sk-span2"><input type="checkbox" id="skAD"> Mandar os campos adicionais AD_ (AD_QTDCONFERIDA, AD_PLACA...) — só se existirem no seu dicionário</label>
                        </div>
                        <div class="px-foot wrap">
                            <button class="sk-btn primary" id="skSalvar"><i class="fas fa-floppy-disk"></i> Salvar</button>
                            <button class="sk-btn" data-imp="parceiros"><i class="fas fa-users"></i> Importar parceiros</button>
                            <button class="sk-btn" data-imp="produtos"><i class="fas fa-boxes-stacked"></i> Importar produtos</button>
                            <button class="sk-btn" data-imp="veiculos"><i class="fas fa-truck"></i> Importar veículos</button>
                            <button class="sk-btn" data-imp="pedidos"><i class="fas fa-cart-flatbed"></i> Importar pedidos pendentes</button>
                            <button class="sk-btn" id="skInbox"><i class="fas fa-inbox"></i> Caixa de entrada <span class="sk-count" id="skInboxCount">0</span></button>
                            <button class="sk-btn" id="skCodes"><i class="fas fa-hashtag"></i> Gerar códigos que faltam</button>
                        </div>
                        <div class="sk-log" id="skLog"></div>
                    </div>
                    <div class="sk-card px-int-doc">
                        <div class="sk-card-head"><span><i class="fas fa-circle-info"></i> Como funciona</span></div>
                        <ol>
                            <li>O jeito mais simples: baixe os XML (e-mail do fornecedor, portal da SEFAZ ou do seu ERP) e importe aqui. Na chegada, é só bipar a chave.</li>
                            <li>Para buscar o XML direto pela chave, a SEFAZ exige o certificado digital A1 da empresa (serviço Distribuição DF-e). Isso precisa rodar num servidor ou num integrador (ex.: o próprio Sankhya, Arquivei, NFe.io, Focus NFe).</li>
                            <li>Informe a URL desse serviço em "Consulta de XML pela chave". O sistema troca <code>{chave}</code> pelos 44 números e aceita a resposta em XML ou em JSON com o campo <code>xml</code>.</li>
                            <li>Com o "Endereço da API" preenchido, notas e pedidos passam a ser lidos e gravados nas rotas <code>/nfe</code> e <code>/pedidos</code> (GET, PUT /:id e DELETE /:id).</li>
                            <li><b>Sankhya → sistema:</b> os botões de importação puxam parceiros (CODPARC), produtos (CODPROD), veículos e pedidos pendentes (TIPMOV O). O Sankhya ou um middleware também pode mandar dados para <code>POST /api/integracao</code> com o cabeçalho <code>x-integracao-token</code>; eles caem na caixa de entrada.</li>
                            <li><b>Sistema → Sankhya:</b> o mapa cego lançado vira nota de compra (CACSP.incluirNota) com a TOP de entrada, a quantidade da NF em QTDNEG e a ligação com o pedido em NUNOTAORIG. O NUNOTA devolvido fica gravado no mapa.</li>
                            <li>As chaves do Sankhya ficam só no servidor (variáveis da Vercel: SANKHYA_TOKEN, SANKHYA_APPKEY, SANKHYA_USER, SANKHYA_PASSWORD). Veja docs/INTEGRACAO-SANKHYA.md.</li>
                        </ol>
                    </div>
                </div>
            </div>
        </div>`;
        parent.appendChild(portal);

        const ped = document.createElement('div');
        ped.id = 'view-pedidos';
        ped.className = 'view-section sk-view';
        ped.innerHTML = `
        <div class="sx-screen">
            <div class="sk-pane active">
                <div class="sx-layout">
                    <aside class="sx-filter" id="pdFiltros">
                        <div class="sx-filter-top">
                            <button class="sx-fbtn" id="pdFToggle"><i class="fas fa-filter"></i> Filtro</button>
                            <button class="sx-fbtn apply" id="pdFApply">Aplicar</button>
                        </div>
                        <div class="sx-filter-head"><b>Filtros rápidos</b><a href="#" id="pdFClear">Limpar</a></div>
                        <div class="sx-fbody">
                            <label>Período de emissão</label>
                            <div class="sx-range"><input type="date" id="pdFEmiDe" class="sx-in"><span>a</span><input type="date" id="pdFEmiAte" class="sx-in"></div>
                            <label>Previsão de entrega</label>
                            <div class="sx-range"><input type="date" id="pdFPrevDe" class="sx-in"><span>a</span><input type="date" id="pdFPrevAte" class="sx-in"></div>
                            <label>Status</label>
                            <select id="pdStatusFilter" class="sx-in"><option value="">Todos</option>${Object.keys(STATUS_PED).map(k => `<option value="${k}">${STATUS_PED[k].t}</option>`).join('')}</select>
                            <label>Número único</label>
                            <div class="sx-range"><input id="pdFUniDe" class="sx-in" inputmode="numeric"><span>a</span><input id="pdFUniAte" class="sx-in" inputmode="numeric"></div>
                            <label>Nro. pedido</label>
                            <input id="pdFNum" class="sx-in">
                            <label>Parceiro (nome, CNPJ ou código)</label>
                            <input id="pdFParc" class="sx-in">
                            <label>Produto (código ou descrição)</label>
                            <input id="pdFProd" class="sx-in">
                            <label>Apresentar</label>
                            <select id="pdFShow" class="sx-in"><option value="">Todos</option><option value="pend">Só pendentes</option><option value="atraso">Só atrasados</option></select>
                        </div>
                    </aside>
                    <section class="sx-main">
                        <div class="sx-toolbar">
                            <button class="sx-tb" id="pdFShowBtn" title="Mostrar/esconder filtros"><i class="fas fa-table-list"></i></button>
                            <button class="sx-tb" id="pdExport" title="Exportar a grade (CSV)"><i class="fas fa-file-export"></i></button>
                            <button class="sx-tb green" id="pdNovo" title="Novo pedido"><i class="fas fa-plus"></i></button>
                            <span class="sx-tbgroup">
                                <button class="sx-tb" data-pnav="first" title="Primeiro"><i class="fas fa-angles-left"></i></button>
                                <button class="sx-tb" data-pnav="prev" title="Anterior"><i class="fas fa-angle-left"></i></button>
                                <button class="sx-tb" data-pnav="next" title="Próximo"><i class="fas fa-angle-right"></i></button>
                                <button class="sx-tb" data-pnav="last" title="Último"><i class="fas fa-angles-right"></i></button>
                            </span>
                            <button class="sx-tb" id="pdDel" title="Excluir o pedido selecionado"><i class="fas fa-trash-can"></i></button>
                            <button class="sx-tb" id="pdRefresh" title="Atualizar"><i class="fas fa-rotate"></i></button>
                            <button class="sx-tbtxt" id="pdOpen">Abrir Pedido</button>
                            <button class="sx-tbtxt" id="pdNotas">Ver Notas</button>
                            <button class="sx-tbtxt" id="pdSendSk">Enviar ao Sankhya</button>
                            <span class="sx-count" id="pdCount">0</span>
                            <span class="sx-grow"></span>
                            <div class="sx-search"><i class="fas fa-magnifying-glass"></i><input id="pdBusca" placeholder="Pesquisar na grade"></div>
                        </div>
                        <div class="sx-gridwrap">
                            <table class="sx-grid" id="pdGrid"><thead><tr>
                                <th class="num">Nro. Único</th><th class="num">Nro. Pedido</th><th class="num">NUNOTA Sankhya</th><th class="num">Cód.Tipo Operação</th><th>Status</th><th>Nome Parceiro (Parceiro)</th><th>Dt. Negociação</th><th>Dt. Previsão</th><th class="num">Itens</th><th class="num">% Recebido</th><th>Notas</th><th>Nome (Usuário)</th>
                            </tr></thead><tbody></tbody></table>
                        </div>
                        <div class="sx-foot" id="pdFoot"></div>
                    </section>
                </div>
            </div>
        </div>`;
        parent.appendChild(ped);

        // Janela de entrada do caminhão: abre pelo + do pátio
        if (!$('awEntrada')) {
            const w = document.createElement('div');
            w.id = 'awEntrada';
            w.className = 'sk-modal ax-modal';
            w.hidden = true;
            w.innerHTML = `<div class="sk-modal-box ax-box" role="dialog" aria-modal="true">
                <div class="sk-modal-head"><b><i class="fas fa-truck-ramp-box"></i> Nova entrada de veículo</b>
                    <div class="ax-head-act"><button class="sk-btn sm" id="axManual" title="Caminhão sem nota fiscal (serviço, visita, devolução...)"><i class="fas fa-pen"></i> Entrada sem nota</button><button class="sk-icon" id="axClose" title="Fechar"><i class="fas fa-xmark"></i></button></div>
                </div>
                <div class="sk-modal-body ax-body">
                <div class="px-arrival">
                    <div class="px-col">
                        <div class="sk-card px-scan-card">
                            <div class="sk-card-head"><span><i class="fas fa-barcode"></i> Leitura da chave de acesso</span><small>Pode ler várias notas do mesmo caminhão</small></div>
                            <div class="px-scan">
                                <i class="fas fa-barcode px-scan-ico"></i>
                                <input id="pxChave" class="px-scan-input" inputmode="numeric" autocomplete="off" spellcheck="false" placeholder="Bipe o código de barras do DANFE, digite a chave ou o número da NF">
                                <button class="sk-btn" id="pxCamBtn" title="Ler com a câmera" hidden><i class="fas fa-camera"></i></button>
                                <button class="sk-btn primary" id="pxChaveBtn"><i class="fas fa-magnifying-glass"></i> Buscar</button>
                                <button class="sk-btn" id="pxEntXml" title="Importar o XML de uma nota que ainda não está no portal"><i class="fas fa-file-import"></i> XML</button>
                                <input type="file" id="pxEntFile" accept=".xml,text/xml,application/xml" multiple hidden>
                            </div>
                            <div class="px-scan-help" id="pxScanMsg">Bipe a chave do DANFE ou digite o número da nota. Se o XML já estiver no portal, os dados e os itens entram sozinhos.</div>
                            <div class="px-cam" id="pxCam" hidden><video id="pxCamVideo" playsinline muted></video><button class="sk-btn" id="pxCamClose"><i class="fas fa-xmark"></i> Fechar câmera</button></div>
                        </div>

                        <div class="sk-card">
                            <div class="sk-card-head"><span><i class="fas fa-file-lines"></i> Notas desta chegada</span><small id="pxCargaResumo">nenhuma nota lida</small></div>
                            <div id="pxCarga" class="px-carga"><div class="sk-empty"><i class="fas fa-barcode"></i><p>Leia a chave da primeira nota para começar.</p></div></div>
                        </div>
                    </div>

                    <div class="px-col">
                        <div class="sk-card">
                            <div class="sk-card-head"><span><i class="fas fa-truck"></i> Dados da chegada</span></div>
                            <div class="sk-form">
                                <label class="sk-field"><span>Placa</span><input id="pxPlaca" maxlength="8" placeholder="ABC1D23" list="dlPlaca"></label>
                                <label class="sk-field"><span>Motorista</span><input id="pxMotorista" placeholder="Nome do motorista" list="dlMot"></label>
                                <label class="sk-field sk-span2"><span>Transportadora</span><input id="pxTransp" placeholder="Vem do XML quando informada" list="dlTransp"></label>
                                <label class="sk-field"><span>Destino</span><select id="pxDestino">${SETORES.map(s => `<option value="${s.v}">${s.n}</option>`).join('')}</select></label>
                                <div class="sk-field"><span>Opções</span>
                                    <div class="sk-checks">
                                        <label><input type="checkbox" id="pxLaudo"> Com laudo</label>
                                        <label><input type="checkbox" id="pxBalanca"> Vai para a balança</label>
                                    </div>
                                </div>
                            </div>
                        </div>
                        <div class="sk-card px-items-card">
                            <div class="sk-card-head"><span><i class="fas fa-boxes-stacked"></i> Itens que vão para o mapa cego</span><small id="pxItensResumo">0 itens</small></div>
                            <div class="sk-grid-wrap"><table class="sk-grid" id="pxItens"><thead><tr><th>NF</th><th>Cód. fornecedor</th><th>Descrição no XML</th><th>Un.</th><th class="num">Qtd. NF</th><th>Produto (CODPROD)</th><th>Pedido</th></tr></thead><tbody></tbody></table></div>
                            <div class="px-foot">
                                <span class="px-foot-info"><i class="fas fa-eye-slash"></i> No mapa cego, o conferente não vê a quantidade da nota.</span>
                                <button class="sk-btn" id="pxLimpar"><i class="fas fa-eraser"></i> Limpar</button>
                                <button class="sk-btn primary lg" id="pxRegistrar" disabled><i class="fas fa-floppy-disk"></i> Salvar entrada e gerar mapa cego</button>
                            </div>
                        </div>
                    </div>
                </div>
                </div>
            </div>`;
            document.body.appendChild(w);
        }

        // Modal genérico (detalhe de nota, formulário de pedido)
        if (!$('skModal')) {
            const m = document.createElement('div');
            m.id = 'skModal';
            m.className = 'sk-modal';
            m.hidden = true;
            m.innerHTML = `<div class="sk-modal-box" role="dialog" aria-modal="true"><div class="sk-modal-head"><b id="skModalTitle"></b><button class="sk-icon" id="skModalClose" title="Fechar"><i class="fas fa-xmark"></i></button></div><div class="sk-modal-body" id="skModalBody"></div><div class="sk-modal-foot" id="skModalFoot"></div></div>`;
            document.body.appendChild(m);
            m.addEventListener('click', (e) => { if (e.target === m) closeModal(); });
            $('skModalClose').onclick = closeModal;
        }
    }

    function openModal(title, body, foot, wide) {
        $('skModalTitle').textContent = title;
        $('skModalBody').innerHTML = body;
        $('skModalFoot').innerHTML = foot || '';
        $('skModal').querySelector('.sk-modal-box').classList.toggle('wide', !!wide);
        $('skModal').hidden = false;
    }
    function closeModal() { const m = $('skModal'); if (m) m.hidden = true; }
    AW.openModal = openModal;
    AW.closeModal = closeModal;

    // ---------------------------------------------------------------------
    // Importação de XML
    // ---------------------------------------------------------------------
    function findSupplier(nfe) {
        const cnpj = nfe.emitente.cnpj;
        const list = window.suppliersData || [];
        return list.find(s => cnpj && AW.nfe.onlyDigits(s.cnpj) === cnpj)
            || list.find(s => (s.nome || '').toUpperCase() === (nfe.emitente.nome || '').toUpperCase())
            || null;
    }

    function matchPedidos(nfe) {
        const nums = new Set(nfe.pedidos || []);
        const peds = AW.store.filter('pedidos', p => p.status !== 'CANCELADO');
        return peds.filter(p => nums.has(String(p.numero)) || (p.NUNOTA && nums.has(String(p.NUNOTA))));
    }

    function nextNfeUnico() {
        return AW.store.all('nfe').reduce((m, n) => Math.max(m, Number(n.NUNICO) || 0), 0) + 1;
    }
    // Notas importadas antes do número único ganham um agora
    function ensureNfeNumbers() {
        if (!window.isDataLoadedFromServer) return;
        let next = nextNfeUnico();
        AW.store.all('nfe').slice().sort((a, b) => String(a.importadoEm || '').localeCompare(String(b.importadoEm || '')))
            .forEach(n => { if (!n.NUNICO) AW.store.upsert('nfe', Object.assign(n, { NUNICO: next++ })); });
    }

    function saveNfe(parsed, origem) {
        const existing = AW.store.get('nfe', parsed.chave);
        if (existing && existing.status !== 'SEM_XML') return { item: existing, novo: false };
        const rec = Object.assign({}, parsed, {
            id: parsed.chave,
            status: existing && existing.truckId ? existing.status : 'AGUARDANDO',
            origem: origem || 'UPLOAD',
            importadoEm: nowBR(),
            importadoPor: user(),
            truckId: existing ? existing.truckId || null : null,
            mapId: existing ? existing.mapId || null : null
        });
        rec.NUNICO = (existing && existing.NUNICO) || nextNfeUnico();
        const sup = findSupplier(rec);
        rec.fornecedorId = sup ? sup.id : null;
        rec.pedidoIds = matchPedidos(rec).map(p => p.id);
        // Conferência fiscal (alertas, nunca cálculo oficial): services/nfe-fiscal.js
        if (AW.fiscal && typeof AW.fiscal.aplicar === 'function') { try { AW.fiscal.aplicar(rec); } catch (e) { console.warn('[Fiscal] conferência', e.message); } }
        AW.store.upsert('nfe', rec);
        if (AW.fiscal && typeof AW.fiscal.salvarConferencia === 'function' && rec.fiscalAlertas) AW.fiscal.salvarConferencia(rec.chave, AW.fiscal.abertos(rec)).catch(() => {});
        guardarXmlOriginal(rec.chave, parsed && parsed._xmlOriginal);
        return { item: rec, novo: true };
    }

    // XML original na pasta privada da empresa (bucket documentos, migração 010)
    function guardarXmlOriginal(chave, xml) {
        try {
            if (!xml || !chave || !AW.anexos || typeof AW.anexos.disponivel !== 'function' || !AW.anexos.disponivel()) return;
            if (window.AWDemo && window.AWDemo.active) return;
            AW.anexos.enviar('nfe', new Blob([xml], { type: 'application/xml' }), { nome: chave + '.xml', tipo: 'application/xml' })
                .then((r) => { const n = AW.store.get('nfe', chave); if (n && r && r.caminho && n.xmlCaminho !== r.caminho) AW.store.upsert('nfe', Object.assign(n, { xmlCaminho: r.caminho })); })
                .catch((e) => console.warn('[Portal XML] XML original não foi guardado:', e && e.message));
        } catch (e) { /* sem Storage: segue como hoje */ }
    }

    // Bloco de alertas fiscais no detalhe da nota
    function fiscalHtml(n) {
        if (!AW.fiscal || !Array.isArray(n.fiscalAlertas)) return '';
        const l = n.fiscalAlertas;
        const ab = l.filter(a => !a.resolvido);
        const pior = ab.some(a => a.gravidade === 'alta') ? 'alta' : ab.some(a => a.gravidade === 'media') ? 'media' : '';
        const G = { alta: 'danger', media: 'warn', baixa: 'info' };
        const T = { alta: 'Alta', media: 'Média', baixa: 'Baixa' };
        return `<div class="fx-nota ${pior}"><div class="fx-nota-head"><b><i class="fas fa-file-shield"></i> Conferência fiscal</b>
            <span>${ab.length ? ab.length + ' alerta(s) aberto(s)' : l.length ? 'todos os alertas resolvidos' : 'nenhum alerta'}</span>
            <span class="sk-sub" style="flex:1">alerta para conferência, não cálculo oficial</span>
            ${AW.fiscalTelas ? '<button class="sk-btn sm" id="skNfeFiscal">Abrir conferência</button>' : ''}</div>
            ${l.length ? `<ul>${l.slice(0, 12).map(a => `<li class="${a.resolvido ? 'res' : ''}"><span class="sk-chip ${G[a.gravidade] || 'muted'}">${esc(T[a.gravidade] || a.gravidade)}</span> ${a.item != null ? 'Item ' + esc(a.item) + ': ' : ''}${esc(a.mensagem)}</li>`).join('')}${l.length > 12 ? `<li>e mais ${l.length - 12}...</li>` : ''}</ul>` : ''}</div>`;
    }

    async function importFiles(files) {
        const arr = Array.from(files || []).filter(f => /\.xml$/i.test(f.name) || /xml/.test(f.type));
        if (!arr.length) { toast('Escolha arquivos .xml de NF-e.', 'warn'); return []; }
        let ok = 0, dup = 0, err = 0;
        const out = [];
        for (const f of arr) {
            try {
                const parsed = await AW.nfe.readFile(f);
                if (!parsed.chave || parsed.chave.length !== 44) throw new Error('chave não encontrada');
                const r = saveNfe(parsed, 'UPLOAD');
                r.novo ? ok++ : dup++;
                out.push(r.item);
            } catch (e) {
                err++;
                console.warn('[Portal XML]', f.name, e.message);
                toast(`${f.name}: ${e.message}`, 'danger');
            }
        }
        const parts = [];
        if (ok) parts.push(`${ok} nota(s) importada(s)`);
        if (dup) parts.push(`${dup} já estava(m) no portal`);
        if (err) parts.push(`${err} com erro`);
        if (parts.length) toast(parts.join(', ') + '.', err && !ok ? 'danger' : 'ok');
        renderNotas();
        return out;
    }
    AW.importNfeFiles = importFiles;

    // ---------------------------------------------------------------------
    // Chegada por chave
    // ---------------------------------------------------------------------
    let carga = [];   // notas lidas para o caminhão atual

    function setScanMsg(html, type) {
        const m = $('pxScanMsg');
        if (!m) return;
        m.className = 'px-scan-help' + (type ? ' ' + type : '');
        m.innerHTML = html;
    }

    async function handleChave(raw) {
        if (!window.isDataLoadedFromServer) { setScanMsg('<i class="fas fa-spinner fa-spin"></i> Carregando os dados do sistema. Leia a chave de novo em alguns segundos.', 'warn'); return; }
        const input = $('pxChave');
        const dig = AW.nfe.onlyDigits(raw);
        if (dig && dig.length <= 9) { handleNumero(dig); return; }
        const info = AW.nfe.decodeChave(raw);
        if (info.chave.length !== 44 || !info.valida) {
            setScanMsg(`<i class="fas fa-circle-exclamation"></i> ${esc(info.erro)}`, 'danger');
            if (window.playBeep) try { window.playBeep(); } catch (e) { /* sem som */ }
            input && input.select();
            return;
        }
        if (carga.some(n => n.chave === info.chave)) {
            setScanMsg(`<i class="fas fa-circle-info"></i> A nota ${esc(info.numero)} já está nesta chegada.`, 'warn');
            input.value = '';
            return;
        }

        let nfe = AW.store.get('nfe', info.chave);
        if (nfe && jaNoPatio(nfe)) { input.value = ''; return; }

        if (!nfe && AW.nfeProvider.isConfigured()) {
            setScanMsg('<i class="fas fa-spinner fa-spin"></i> Buscando o XML na API...', '');
            try {
                const parsed = await AW.nfeProvider.fetchByChave(info.chave);
                nfe = saveNfe(parsed, 'API').item;
            } catch (e) {
                setScanMsg(`<i class="fas fa-circle-exclamation"></i> A API não trouxe a nota: ${esc(e.message)}`, 'danger');
            }
        }

        if (!nfe) {
            renderNotFound(info);
            input.value = '';
            return;
        }

        addToCarga(nfe);
        input.value = '';
        input.focus();
    }

    // Caminhão com esta nota ainda no pátio: avisa e não deixa duplicar
    function jaNoPatio(nfe) {
        if (!nfe.truckId || nfe.status === 'SEM_XML') return false;
        const t = (window.patioData || []).find(x => x.id === nfe.truckId);
        if (!t || t.status === 'SAIU') return false;
        setScanMsg(`<i class="fas fa-triangle-exclamation"></i> A NF ${esc(nfe.numero)} já foi registrada na entrada da placa <b>${esc(t.placa)}</b>.`, 'warn');
        return true;
    }

    // Digitou só o número da nota: procura nos XML importados
    function handleNumero(num) {
        const input = $('pxChave');
        const alvo = String(parseInt(num, 10));
        const achadas = AW.store.filter('nfe', n => String(parseInt(n.numero, 10)) === alvo && !carga.some(c => c.chave === n.chave))
            .sort((a, b) => (a.status === 'AGUARDANDO' ? 0 : 1) - (b.status === 'AGUARDANDO' ? 0 : 1) || String(b.emissao || '').localeCompare(String(a.emissao || '')));
        if (!achadas.length) {
            setScanMsg(`<i class="fas fa-circle-exclamation"></i> A NF <b>${esc(alvo)}</b> não está nos XML importados. Importe o XML (botão <b>XML</b>) ou bipe a chave do DANFE.`, 'danger');
            input.select();
            return;
        }
        const pend = achadas.filter(n => n.status === 'AGUARDANDO');
        const lista = pend.length ? pend : achadas;
        if (lista.length === 1) {
            if (jaNoPatio(lista[0])) { input.value = ''; return; }
            addToCarga(lista[0]); input.value = ''; input.focus();
            return;
        }
        setScanMsg(`<div class="px-notfound"><div><i class="fas fa-list"></i> Há ${lista.length} notas com o número <b>${esc(alvo)}</b>. Escolha a do caminhão:</div>
            <div class="px-pick">${lista.map(n => `<button class="sk-btn sm" data-pick="${esc(n.chave)}"><b>NF ${esc(n.numero)}</b> série ${esc(n.serie)} · ${esc(n.emitente.fantasia || n.emitente.nome || AW.nfe.fmtCnpj(n.emitente.cnpj))} · ${fmtDate(n.emissao)} ${chip(STATUS_NFE, n.status)}</button>`).join('')}</div></div>`, 'warn');
        $('pxScanMsg').querySelectorAll('[data-pick]').forEach(b => b.onclick = () => {
            const n = AW.store.get('nfe', b.dataset.pick);
            if (n && !jaNoPatio(n)) { addToCarga(n); input.value = ''; input.focus(); }
        });
    }

    // ---------------------------------------------------------------------
    // Janela "Nova entrada de veículo" (o + do pátio)
    // ---------------------------------------------------------------------
    function openEntrada() {
        const w = $('awEntrada');
        if (!w) return;
        if (typeof window.populateDatalist === 'function') {
            window.populateDatalist('dlMot', window.driversData || []);
            window.populateDatalist('dlPlaca', window.platesData || [], 'numero');
            window.populateDatalist('dlTransp', window.carriersData || [], 'apelido');
        }
        fillProdList();
        renderCarga();
        w.hidden = false;
        setTimeout(() => $('pxChave') && $('pxChave').focus(), 60);
    }
    function closeEntrada() {
        closeCamera();
        if ($('awEntrada')) $('awEntrada').hidden = true;
    }
    AW.openEntrada = openEntrada;

    function renderNotFound(info) {
        const sup = (window.suppliersData || []).find(s => AW.nfe.onlyDigits(s.cnpj) === info.cnpjEmitente);
        setScanMsg(`
            <div class="px-notfound">
                <div><i class="fas fa-file-circle-question"></i> <b>NF ${esc(info.numero)}</b> (série ${esc(info.serie)}) não está no portal.</div>
                <div class="px-nf-meta">Emitente: ${sup ? `<b>${esc(sup.nome)}</b> · ` : ''}CNPJ ${esc(info.cnpjEmitenteFmt)} · ${esc(info.uf)} · emitida em ${esc(info.emissao.split('-').reverse().join('/'))}</div>
                <div class="px-nf-actions">
                    <button class="sk-btn primary sm" data-act="xml"><i class="fas fa-file-import"></i> Importar o XML desta nota</button>
                    <button class="sk-btn sm" data-act="semxml"><i class="fas fa-pen"></i> Seguir sem XML (itens à mão)</button>
                </div>
            </div>`, 'warn');
        const box = $('pxScanMsg');
        box.querySelector('[data-act="xml"]').onclick = () => {
            const f = document.createElement('input');
            f.type = 'file'; f.accept = '.xml'; f.multiple = true;
            f.onchange = async () => {
                const items = await importFiles(f.files);
                const hit = items.find(n => n.chave === info.chave);
                if (hit) { addToCarga(hit); }
                else if (items.length) setScanMsg('<i class="fas fa-triangle-exclamation"></i> O XML importado é de outra nota. Confira o arquivo.', 'warn');
            };
            f.click();
        };
        box.querySelector('[data-act="semxml"]').onclick = () => {
            const rec = {
                id: info.chave, chave: info.chave, numero: info.numero, serie: info.serie, modelo: info.modelo,
                emissao: info.emissao, status: 'SEM_XML', origem: 'CHAVE', importadoEm: nowBR(), importadoPor: user(),
                emitente: { cnpj: info.cnpjEmitente, nome: sup ? sup.nome : '', fantasia: sup ? sup.apelido : '', uf: info.uf },
                destinatario: {}, transporte: {}, totais: {}, itens: [], pedidos: [], fornecedorId: sup ? sup.id : null
            };
            AW.store.upsert('nfe', rec);
            addToCarga(rec);
        };
    }

    function addToCarga(nfe) {
        // Fornecedor do XML já entra no cadastro (com CODPARC) para poder vincular os produtos
        if (nfe.emitente && nfe.emitente.nome && !findSupplier(nfe)) {
            const sup = ensureSupplier(nfe);
            if (sup && typeof window.saveAll === 'function') window.saveAll();
        }
        carga.push(nfe);
        const t = nfe.transporte || {};
        if (t.placa && !$('pxPlaca').value) $('pxPlaca').value = t.placa;
        if (t.nome && !$('pxTransp').value) $('pxTransp').value = t.nome.toUpperCase();
        if ((t.pesoLiquido || t.pesoBruto) && carga.length === 1) $('pxBalanca').checked = true;
        setScanMsg(`<i class="fas fa-circle-check"></i> NF <b>${esc(nfe.numero)}</b> de <b>${esc(nfe.emitente.fantasia || nfe.emitente.nome || nfe.emitente.cnpj)}</b> adicionada${nfe.itens.length ? ` com ${nfe.itens.length} item(ns)` : ', sem itens (preencha no mapa)'}. Leia outra nota ou registre a chegada.`, 'ok');
        renderCarga();
    }

    function renderCarga() {
        const box = $('pxCarga');
        if (!box) return;
        if (!carga.length) {
            box.innerHTML = '<div class="sk-empty"><i class="fas fa-barcode"></i><p>Leia a chave da primeira nota para começar.</p></div>';
        } else {
            box.innerHTML = carga.map((n, i) => {
                const peds = matchPedidos(n);
                const t = n.transporte || {};
                return `<div class="px-nf">
                    <div class="px-nf-top">
                        <div><b>NF ${esc(n.numero)}</b><span class="px-nf-serie">série ${esc(n.serie)}</span> ${n.status === 'SEM_XML' ? chip(STATUS_NFE, 'SEM_XML') : ''}</div>
                        <button class="sk-icon" data-rm="${i}" title="Tirar da chegada"><i class="fas fa-xmark"></i></button>
                    </div>
                    <div class="px-nf-forn">${esc(n.emitente.nome || 'Fornecedor não identificado')}${n.emitente.cnpj ? ` · <span class="mono">${esc(AW.nfe.fmtCnpj(n.emitente.cnpj))}</span>` : ''}</div>
                    <div class="px-nf-meta">
                        <span><i class="fas fa-boxes-stacked"></i> ${n.itens.length} itens</span>
                        ${t.pesoBruto || t.pesoLiquido ? `<span><i class="fas fa-weight-hanging"></i> ${nf2(t.pesoLiquido || t.pesoBruto)} kg</span>` : ''}
                        ${n.totais && n.totais.nota ? `<span><i class="fas fa-money-bill"></i> ${money(n.totais.nota)}</span>` : ''}
                        ${peds.length ? `<span class="ok"><i class="fas fa-link"></i> Pedido ${peds.map(p => esc(p.numero)).join(', ')}</span>` : (n.pedidos && n.pedidos.length ? `<span class="warn"><i class="fas fa-link-slash"></i> Pedido ${esc(n.pedidos.join(', '))} não cadastrado</span>` : '')}
                    </div>
                    <div class="px-nf-chave mono">${esc(AW.nfe.fmtChave(n.chave))}</div>
                </div>`;
            }).join('');
            box.querySelectorAll('[data-rm]').forEach(b => b.onclick = () => { carga.splice(+b.dataset.rm, 1); renderCarga(); });
        }
        const itens = carga.flatMap(n => { const cp = codparcDe(n); return n.itens.map(it => Object.assign({ nf: n.numero, CODPARC: cp }, it)); });
        const tb = $('pxItens') && $('pxItens').querySelector('tbody');
        if (tb) {
            tb.innerHTML = itens.length
                ? itens.map(it => {
                    const prod = SK && it.CODPARC ? SK.find.produtoDoItem(it.CODPARC, it) : null;
                    return `<tr><td>${esc(it.nf)}</td><td class="mono">${esc(it.codigo)}</td><td>${esc(it.descricao)}</td><td>${esc(it.unidade)}</td><td class="num">${nf2(it.quantidade)}</td>
                    <td class="px-link">${prod ? `<span class="sk-chip ok" title="${esc(prod.nome)}">${esc(prod.CODPROD)}</span> <small>${esc(prod.nome)}</small> <button class="sk-icon" data-unlink="${esc(it.CODPARC)}|${esc(it.codigo)}" title="Desfazer vínculo"><i class="fas fa-link-slash"></i></button>`
                        : (it.CODPARC ? `<input class="sk-input px-link-input" list="pxProdList" placeholder="Vincular produto..." data-link="${esc(it.CODPARC)}|${esc(it.codigo)}|${esc(it.unidade)}">` : '<small class="muted">fornecedor sem cadastro</small>')}</td>
                    <td>${esc(it.pedido || '')}</td></tr>`;
                }).join('')
                : `<tr><td colspan="7" class="sk-empty-row">${carga.length ? 'As notas lidas não têm itens (sem XML). O mapa sai em branco para preencher.' : 'Os itens das notas aparecem aqui.'}</td></tr>`;
        }
        $('pxItensResumo').textContent = `${itens.length} ${itens.length === 1 ? 'item' : 'itens'}`;
        const peso = carga.reduce((a, n) => a + ((n.transporte && (n.transporte.pesoLiquido || n.transporte.pesoBruto)) || 0), 0);
        $('pxCargaResumo').textContent = carga.length ? `${carga.length} nota(s)${peso ? ' · ' + nf2(peso) + ' kg' : ''}` : 'nenhuma nota lida';
        $('pxRegistrar').disabled = !carga.length;
    }

    function codparcDe(n) {
        const sup = findSupplier(n);
        return sup ? sup.CODPARC || null : null;
    }

    function fillProdList() {
        let dl = $('pxProdList');
        if (!dl) { dl = document.createElement('datalist'); dl.id = 'pxProdList'; document.body.appendChild(dl); }
        dl.innerHTML = (window.productsData || []).filter(p => p.CODPROD).slice(0, 3000).map(p => `<option value="${esc(p.CODPROD)} - ${esc(p.nome)}"></option>`).join('');
    }

    function bindLinks() {
        const tb = $('pxItens') && $('pxItens').querySelector('tbody');
        if (!tb || tb.__bound) return;
        tb.__bound = true;
        tb.addEventListener('change', (e) => {
            const inp = e.target.closest('[data-link]');
            if (!inp) return;
            const [codparc, codproparc, un] = inp.dataset.link.split('|');
            const cod = parseInt(String(inp.value).split(' ')[0], 10);
            const prod = SK.find.produtoPorCod(cod);
            if (!prod) { toast('Escolha um produto da lista (código - nome).', 'warn'); return; }
            SK.vincularProduto(codparc, codproparc, prod.CODPROD, un);
            toast(`Vinculado: ${codproparc} do fornecedor = ${prod.CODPROD} ${prod.nome}. Vale para as próximas notas.`, 'ok');
            renderCarga();
        });
        tb.addEventListener('click', (e) => {
            const b = e.target.closest('[data-unlink]');
            if (!b) return;
            const [codparc, codproparc] = b.dataset.unlink.split('|');
            SK.vincularProduto(codparc, codproparc, null);
            renderCarga();
        });
    }

    function clearArrival() {
        carga = [];
        ['pxPlaca', 'pxMotorista', 'pxTransp'].forEach(id => { if ($(id)) $(id).value = ''; });
        $('pxLaudo').checked = false;
        $('pxBalanca').checked = false;
        setScanMsg('O leitor de código de barras digita a chave e aperta Enter sozinho. A nota é procurada nos XML importados.', '');
        renderCarga();
        if ($('awEntrada') && !$('awEntrada').hidden) $('pxChave').focus();
    }

    function ensureSupplier(nfe) {
        let sup = findSupplier(nfe);
        if (sup || !nfe.emitente.nome) return sup;
        if (!AW.config.get().autoCadastrarFornecedor) return null;
        sup = {
            id: 'NFE' + Date.now() + Math.floor(Math.random() * 1000),
            nome: nfe.emitente.nome.toUpperCase(),
            apelido: (nfe.emitente.fantasia || '').toUpperCase(),
            cnpj: AW.nfe.fmtCnpj(nfe.emitente.cnpj),
            CODPARC: SK ? SK.seq.CODPARC() : null,
            FORNECEDOR: 'S',
            origem: 'NF-e',
            criadoEm: nowBR()
        };
        if (!Array.isArray(window.suppliersData)) window.suppliersData = [];
        window.suppliersData.push(sup);
        return sup;
    }

    function registerArrival() {
        if (!carga.length) return;
        const placa = ($('pxPlaca').value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
        if (!placa) { toast('Informe a placa do caminhão.', 'warn'); $('pxPlaca').focus(); return; }
        if (!/^[A-Z]{3}\d[A-Z0-9]\d{2}$/.test(placa)) {
            if (!confirm(`A placa "${placa}" não parece válida (padrão ABC1234 ou ABC1D23). Registrar mesmo assim?`)) return;
        }
        const motorista = ($('pxMotorista').value || '').toUpperCase().trim();
        const transp = ($('pxTransp').value || '').toUpperCase().trim();
        const sec = SETORES.find(s => s.v === $('pxDestino').value) || SETORES[SETORES.length - 1];
        const laudo = $('pxLaudo').checked;
        const balanca = $('pxBalanca').checked;

        const id = 'NFE' + Date.now();
        const nunico = SK ? SK.seq.NUNICO() : null;
        const dia = today();
        const seq = (window.patioData || []).filter(t => (t.chegada || '').startsWith(dia)).length + 1;
        const sups = carga.map(ensureSupplier);
        const forn0 = (carga[0].emitente.nome || (sups[0] && sups[0].nome) || 'DIVERSOS').toUpperCase();

        const rows = [];
        carga.forEach((n, ni) => {
            const forn = (n.emitente.nome || (sups[ni] && sups[ni].nome) || '').toUpperCase();
            const codparc = sups[ni] ? sups[ni].CODPARC || null : null;
            n.itens.forEach((it, ii) => rows.push({
                id: `${id}_${ni}_${ii}`,
                desc: (it.descricao || '').toUpperCase(),
                qty: '',
                qty_nf: String(it.quantidade),
                nf: n.numero,
                forn,
                owners: {},
                cod: it.codigo,
                ean: it.ean || it.eanTrib || '',
                un: it.unidade,
                chave: n.chave,
                pedido: it.pedido || '',
                itemPedido: it.itemPedido || '',
                nItem: it.item,
                CODPARC: codparc,
                CODPROD: (SK && codparc ? (SK.find.produtoDoItem(codparc, it) || {}).CODPROD : null) || null,
                SEQUENCIA: rows.length + 1
            }));
        });
        // Nota sem XML: deixa linhas em branco com a NF já preenchida
        carga.filter(n => !n.itens.length).forEach((n, k) => {
            for (let i = 0; i < 5; i++) rows.push({ id: `${id}_s${k}_${i}`, desc: '', qty: '', qty_nf: '', nf: n.numero, forn: (n.emitente.nome || '').toUpperCase(), owners: {}, chave: n.chave });
        });

        if (!Array.isArray(window.patioData)) window.patioData = [];
        window.patioData.push({
            id, empresa: transp || (carga[0].emitente.fantasia || forn0).toUpperCase(), placa, local: sec.c, localSpec: sec.n, status: 'FILA',
            sequencia: seq, recebimentoNotified: false, saidaNotified: false, comLaudo: laudo, releasedBy: null,
            chegada: nowBR(), saida: null, isProvisory: false,
            motorista: motorista || null, transportadora: transp || null,
            supplierId: sups[0] ? sups[0].id : null,
            NUNICO: nunico,
            CODPARC: sups[0] ? sups[0].CODPARC || null : null,
            nfeChaves: carga.map(n => n.chave),
            origem: 'NFE',
            cargas: [{ numero: '1', produtos: carga.flatMap(n => n.itens.length ? n.itens.map(it => ({ nome: (it.descricao || '').toUpperCase(), qtd: '-', nf: n.numero })) : [{ nome: 'NF ' + n.numero + ' (sem XML)', qtd: '-', nf: n.numero }]) }]
        });

        if (!Array.isArray(window.mapData)) window.mapData = [];
        window.mapData.push({
            id, date: dia, rows, placa, setor: sec.n, launched: false, signatures: {}, forceUnlock: false, divergence: null,
            origem: 'NFE', nfeChaves: carga.map(n => n.chave), motorista: motorista || null, criadoPor: user(), criadoEm: nowBR(),
            NUNICO: nunico, CODPARC: sups[0] ? sups[0].CODPARC || null : null, TIPMOV: 'C',
            CODEMP: SK ? SK.sankhyaCfgEmp() : null
        });

        if (balanca) {
            const peso = carga.reduce((a, n) => a + ((n.transporte && (n.transporte.pesoLiquido || n.transporte.pesoBruto)) || 0), 0);
            if (!Array.isArray(window.mpData)) window.mpData = [];
            window.mpData.push({
                id, date: dia, produto: rows[0] ? rows[0].desc || 'DIVERSOS' : 'DIVERSOS', empresa: forn0, placa, local: sec.n,
                chegada: nowBR(), entrada: null, tara: 0, bruto: 0, liq: 0, pesoNF: peso, difKg: 0, difPerc: 0,
                nf: carga.map(n => n.numero).join(', '), notes: 'Entrada por NF-e'
            });
        }

        carga.forEach(n => {
            const rec = AW.store.get('nfe', n.chave) || n;
            AW.store.upsert('nfe', Object.assign(rec, { status: n.status === 'SEM_XML' ? 'SEM_XML' : 'NO_PATIO', truckId: id, mapId: id, chegadaEm: nowBR(), placa }));
        });

        if (typeof window.saveAll === 'function') window.saveAll();
        toast(`Caminhão #${seq} (${placa}) na fila de ${sec.n}. Mapa cego criado com ${rows.filter(r => r.desc).length} itens.`, 'ok');
        const mapId = id;
        clearArrival();
        closeEntrada();
        try { if (typeof window.refreshCurrentView === 'function') window.refreshCurrentView(); else if (typeof window.renderPatio === 'function') window.renderPatio(); } catch (e) { /* tela atual sem render */ }
        renderNotas();
        openModal('Chegada registrada', `
            <div class="px-done">
                <i class="fas fa-circle-check"></i>
                <h3>Caminhão #${seq} · ${esc(placa)}</h3>
                ${nunico ? `<div class="px-done-nu">Nº único <b>${nunico}</b></div>` : ''}
                <p>Entrou na fila de <b>${esc(sec.n)}</b>. O mapa cego já está pronto para a conferência.</p>
            </div>`,
            `<button class="sk-btn" data-go="patio"><i class="fas fa-truck"></i> Ver no pátio</button><button class="sk-btn primary" data-go="mapa"><i class="fas fa-clipboard-check"></i> Abrir mapa cego</button><button class="sk-btn" data-go="novo"><i class="fas fa-plus"></i> Nova entrada</button>`);
        $('skModalFoot').querySelectorAll('[data-go]').forEach(b => b.onclick = () => {
            closeModal();
            if (b.dataset.go === 'patio') window.navTo('patio');
            else if (b.dataset.go === 'mapa') { window.navTo('mapas'); if (window.loadMap) { const f = $('mapListDateFilter'); if (f) f.value = dia; window.loadMap(mapId); } }
            else openEntrada();
        });
    }

    // Leitura pela câmera (celular ou notebook com câmera), quando o navegador tem BarcodeDetector
    let camStream = null, camTimer = null;
    async function openCamera() {
        if (!('BarcodeDetector' in window)) { toast('Este navegador não lê código de barras pela câmera. Use o leitor ou digite a chave.', 'warn'); return; }
        try {
            const det = new window.BarcodeDetector({ formats: ['code_128', 'itf', 'qr_code'] });
            camStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
            const v = $('pxCamVideo');
            v.srcObject = camStream; await v.play();
            $('pxCam').hidden = false;
            camTimer = setInterval(async () => {
                try {
                    const codes = await det.detect(v);
                    const hit = codes.map(c => AW.nfe.onlyDigits(c.rawValue)).find(d => d.length === 44);
                    if (hit) { closeCamera(); $('pxChave').value = hit; handleChave(hit); }
                } catch (e) { /* quadro sem código */ }
            }, 350);
        } catch (e) {
            toast('Não consegui abrir a câmera: ' + e.message, 'danger');
            closeCamera();
        }
    }
    function closeCamera() {
        clearInterval(camTimer); camTimer = null;
        if (camStream) camStream.getTracks().forEach(t => t.stop());
        camStream = null;
        if ($('pxCam')) $('pxCam').hidden = true;
    }

    // ---------------------------------------------------------------------
    // Grade de notas importadas
    // ---------------------------------------------------------------------
    let selNfe = null;   // linha selecionada na grade

    function nfeFiltered() {
        const v = (id) => (($(id) || {}).value || '').trim();
        const st = v('pxStatusFilter'), show = v('pxFShow');
        const q = v('pxBusca').toUpperCase();
        const user0 = v('pxFUser').toUpperCase(), nota = v('pxFNota'), parc = v('pxFParc').toUpperCase(), ped = v('pxFPed');
        const impDe = v('pxFImpDe'), impAte = v('pxFImpAte'), emiDe = v('pxFEmiDe'), emiAte = v('pxFEmiAte');
        const uniDe = parseInt(v('pxFUniDe'), 10), uniAte = parseInt(v('pxFUniAte'), 10);
        const d10 = (x) => String(x || '').slice(0, 10);
        return AW.store.all('nfe').slice()
            .filter(n => !st || n.status === st)
            .filter(n => !show || (show === 'pend' ? n.status === 'AGUARDANDO' : n.status !== 'AGUARDANDO'))
            .filter(n => !user0 || String(n.importadoPor || '').toUpperCase().includes(user0))
            .filter(n => !nota || String(parseInt(n.numero, 10)) === String(parseInt(nota, 10)))
            .filter(n => !ped || (n.pedidos || []).some(p => String(p).includes(ped)))
            .filter(n => !parc || [n.emitente.nome, n.emitente.fantasia, n.emitente.cnpj, AW.nfe.fmtCnpj(n.emitente.cnpj), codparcDe(n)].join(' ').toUpperCase().includes(parc))
            .filter(n => (!impDe || d10(n.importadoEm) >= impDe) && (!impAte || d10(n.importadoEm) <= impAte))
            .filter(n => (!emiDe || d10(n.emissao) >= emiDe) && (!emiAte || d10(n.emissao) <= emiAte))
            .filter(n => (isNaN(uniDe) || (n.NUNICO || 0) >= uniDe) && (isNaN(uniAte) || (n.NUNICO || 0) <= uniAte))
            .filter(n => !q || [n.NUNICO, n.chave, n.numero, n.emitente && n.emitente.nome, n.emitente && n.emitente.fantasia, n.emitente && n.emitente.cnpj, (n.pedidos || []).join(' '), n.placa, n.importadoPor].join(' ').toUpperCase().includes(q))
            .sort((a, b) => (Number(b.NUNICO) || 0) - (Number(a.NUNICO) || 0) || String(b.importadoEm || '').localeCompare(String(a.importadoEm || '')));
    }

    function renderNotas() {
        const tb = $('pxNotas') && $('pxNotas').querySelector('tbody');
        const all = AW.store.all('nfe');
        if (!tb) return;
        if (all.some(n => !n.NUNICO)) ensureNfeNumbers();
        const rows = nfeFiltered();
        if (selNfe && !rows.some(n => n.id === selNfe)) selNfe = null;
        if (!selNfe && rows.length) selNfe = rows[0].id;
        const cfg = SK ? SK.cfg.get() : {};
        tb.innerHTML = rows.length ? rows.map(n => {
            const cp = codparcDe(n);
            const recebida = n.status !== 'AGUARDANDO' && n.status !== 'SEM_XML';
            return `<tr data-id="${esc(n.id)}" class="${n.id === selNfe ? 'sel' : ''}">
                <td class="num">${esc(n.NUNICO || '')}</td>
                <td class="num">${recebida ? esc(cfg.TOP_ENTRADA || '') : ''}</td>
                <td>${recebida ? esc(cfg.DESCR_TOP_ENTRADA || 'COMPRA - ENTRADA') : ''}</td>
                <td class="num">${esc(n.numero)}</td>
                <td>${esc(n.serie)}</td>
                <td><span class="sx-st ${(STATUS_NFE[n.status] || {}).cls || ''}">${esc((STATUS_NFE[n.status] || {}).t || n.status)}</span></td>
                <td>${esc(String(n.importadoPor || '').toUpperCase())}</td>
                <td>${cp ? `<span class="sx-cod">${esc(cp)}</span> ` : ''}${esc((n.emitente.nome || n.emitente.fantasia || '---').toUpperCase())}</td>
                <td>${fmtDate(n.emissao)}</td>
                <td class="num">${n.totais && n.totais.nota ? nf2(n.totais.nota, 2) : ''}</td>
                <td class="mono">${esc(n.chave)}</td>
                <td>${esc((n.pedidos || []).join(', '))}</td>
                <td class="mono">${esc(n.placa || '')}</td>
            </tr>`;
        }).join('') : `<tr class="empty"><td colspan="13">${all.length ? 'Nenhum registro com esses filtros.' : 'Nenhum XML importado. Clique no + ou solte os arquivos XML aqui.'}</td></tr>`;

        if ($('pxCountNotas')) $('pxCountNotas').textContent = rows.length;
        const tot = rows.reduce((a, n) => a + ((n.totais && n.totais.nota) || 0), 0);
        const pend = rows.filter(n => n.status === 'AGUARDANDO').length;
        $('pxNotasFoot').innerHTML = `<span>${rows.length} registro(s)</span><span>Pendentes: <b>${pend}</b></span><span>Valor total: <b>${money(tot)}</b></span>`;
        updateToolbar();
    }

    function selected() { return selNfe ? AW.store.get('nfe', selNfe) : null; }

    function updateToolbar() {
        const n = selected();
        const set = (id, on) => { if ($(id)) $(id).disabled = !on; };
        set('pxOpenDoc', n && n.mapId);
        set('pxViewDoc', !!n);
        set('pxArriveSel', n && n.status === 'AGUARDANDO');
        set('pxDel', n && canManage() && !n.truckId);
        set('pxSendSk', n && n.mapId && SK && SK.api);
    }

    function selectRow(id, scroll) {
        selNfe = id;
        const tb = $('pxNotas').querySelector('tbody');
        tb.querySelectorAll('tr.sel').forEach(r => r.classList.remove('sel'));
        const tr = tb.querySelector(`tr[data-id="${CSS.escape(id)}"]`);
        if (tr) { tr.classList.add('sel'); if (scroll) tr.scrollIntoView({ block: 'nearest' }); }
        updateToolbar();
    }

    function navRow(dir) {
        const rows = nfeFiltered();
        if (!rows.length) return;
        let i = rows.findIndex(n => n.id === selNfe);
        if (dir === 'first') i = 0; else if (dir === 'last') i = rows.length - 1;
        else if (dir === 'prev') i = Math.max(0, i - 1); else i = Math.min(rows.length - 1, i + 1);
        selectRow(rows[i].id, true);
    }

    function clearFilters() {
        ['pxFUser', 'pxFImpDe', 'pxFImpAte', 'pxFEmiDe', 'pxFEmiAte', 'pxStatusFilter', 'pxFUniDe', 'pxFUniAte', 'pxFNota', 'pxFParc', 'pxFPed', 'pxFShow', 'pxBusca'].forEach(id => { if ($(id)) $(id).value = ''; });
        renderNotas();
    }

    function showNfe(id) {
        const n = AW.store.get('nfe', id);
        if (!n) return;
        const t = n.transporte || {};
        const truck = n.truckId ? (window.patioData || []).find(x => x.id === n.truckId) : null;
        openModal(`NF-e ${n.numero} · série ${n.serie}`, `
            <div class="sk-detail">
                <div><span>Fornecedor</span><b>${esc(n.emitente.nome || '---')}</b><small class="mono">${esc(AW.nfe.fmtCnpj(n.emitente.cnpj))} ${esc(n.emitente.municipio ? '· ' + n.emitente.municipio + '/' + n.emitente.uf : '')}</small></div>
                <div><span>Emissão</span><b>${fmtDate(n.emissao)}</b><small>${esc(n.naturezaOperacao || '')}</small></div>
                <div><span>Transporte</span><b>${esc(t.nome || '---')}</b><small>${t.placa ? 'Placa ' + esc(t.placa) + ' · ' : ''}${t.volumes ? nf2(t.volumes) + ' vol. · ' : ''}${t.pesoBruto ? nf2(t.pesoBruto) + ' kg bruto' : ''}</small></div>
                <div><span>Valor da nota</span><b>${n.totais && n.totais.nota ? money(n.totais.nota) : '---'}</b><small>${n.protocolo ? 'Protocolo ' + esc(n.protocolo) : ''}</small></div>
                <div><span>Status</span><b>${chip(STATUS_NFE, n.status)}</b><small>${truck ? 'Placa ' + esc(truck.placa) + ' · ' + esc(truck.status) : ''}</small></div>
                <div><span>Importada</span><b>${fmtDate(n.importadoEm)}</b><small>por ${esc(n.importadoPor || '---')} (${esc(n.origem || '')})</small></div>
            </div>
            <div class="px-nf-chave mono big">${esc(AW.nfe.fmtChave(n.chave))}</div>
            <div class="sk-grid-wrap"><table class="sk-grid"><thead><tr><th>#</th><th>Código</th><th>EAN</th><th>Descrição</th><th>NCM</th><th>Un.</th><th class="num">Qtd.</th><th class="num">Vl. unit.</th><th class="num">Total</th><th>Pedido</th></tr></thead><tbody>
            ${(n.itens || []).map(it => `<tr><td>${it.item}</td><td class="mono">${esc(it.codigo)}</td><td class="mono">${esc(it.ean || '')}</td><td>${esc(it.descricao)}</td><td class="mono">${esc(it.ncm)}</td><td>${esc(it.unidade)}</td><td class="num">${nf2(it.quantidade)}</td><td class="num">${money(it.valorUnit)}</td><td class="num">${money(it.valorTotal)}</td><td>${esc(it.pedido || '')}</td></tr>`).join('') || '<tr><td colspan="10" class="sk-empty-row">Sem itens (nota registrada só pela chave).</td></tr>'}
            </tbody></table></div>
            ${fiscalHtml(n)}
            ${n.infoComplementar ? `<div class="sk-note"><b>Informações complementares:</b> ${esc(n.infoComplementar)}</div>` : ''}`,
            `${n.status === 'AGUARDANDO' ? `<button class="sk-btn primary" id="skNfeArrive"><i class="fas fa-truck-ramp-box"></i> Registrar chegada</button>` : ''}${n.mapId ? `<button class="sk-btn" id="skNfeMap"><i class="fas fa-clipboard-check"></i> Abrir mapa cego</button>` : ''}<button class="sk-btn" onclick="window.AW.closeModal()">Fechar</button>`, true);
        if ($('skNfeArrive')) $('skNfeArrive').onclick = () => { closeModal(); startArrivalWith(n.id); };
        if ($('skNfeFiscal')) $('skNfeFiscal').onclick = () => { closeModal(); AW.fiscalTelas.abrir(n.id); };
        if ($('skNfeMap')) $('skNfeMap').onclick = () => { closeModal(); openMap(n.mapId); };
    }
    AW.showNfe = showNfe;

    function openMap(mapId) {
        const m = (window.mapData || []).find(x => x.id === mapId);
        if (!m) { toast('O mapa desta nota não existe mais.', 'warn'); return; }
        window.navTo('mapas');
        const f = $('mapListDateFilter'); if (f) f.value = m.date;
        if (window.loadMap) window.loadMap(mapId);
    }

    function startArrivalWith(id) {
        const n = AW.store.get('nfe', id);
        if (!n) return;
        openEntrada();
        if (!carga.some(x => x.chave === n.chave) && !jaNoPatio(n)) addToCarga(n);
    }

    function exportCsv(name, header, rows) {
        const sep = ';';
        const line = (arr) => arr.map(v => { const s = String(v == null ? '' : v); return /[";\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }).join(sep);
        const csv = '\uFEFF' + [line(header)].concat(rows.map(line)).join('\r\n');
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `${name}_${today()}.csv`;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    }
    AW.exportCsv = exportCsv;

    function switchPane(name) {
        const v = $('view-portal-xml');
        if (!v) return;
        v.querySelectorAll('.sk-subtab').forEach(b => b.classList.toggle('active', b.dataset.pane === name));
        v.querySelectorAll('.sk-pane').forEach(p => p.classList.toggle('active', p.dataset.pane === name));
        if (name === 'notas') renderNotas();
        if (name === 'integracao') fillConfig();
    }

    function renderSkLog() {
        const box = $('skLog');
        if (!box || !SK.historico) return;
        const l = SK.historico();
        box.innerHTML = l.length ? l.slice(0, 12).map(x => `<div class="${x.ok ? 'ok' : 'err'}"><i class="fas ${x.ok ? 'fa-check' : 'fa-xmark'}"></i> <b>${esc(x.acao)}</b> ${esc(x.detalhe)} <small>${esc(new Date(x.em).toLocaleString('pt-BR'))}</small></div>`).join('') : '<small class="muted">Nenhuma sincronização ainda.</small>';
        if ($('skInboxCount')) $('skInboxCount').textContent = AW.store.all('sankhyaInbox').length;
    }

    function fillSankhya() {
        if (!SK) return;
        const c = SK.cfg.get();
        $('skAtivo').checked = !!c.ativo; $('skCodemp').value = c.CODEMP; $('skTopPed').value = c.TOP_PEDIDO; $('skTopEnt').value = c.TOP_ENTRADA;
        $('skTipVenda').value = c.CODTIPVENDA; $('skNat').value = c.CODNAT; $('skCencus').value = c.CODCENCUS;
        $('skAuto').checked = !!c.enviarAoLancarMapa; $('skAD').checked = !!c.camposAD;
        renderSkLog();
        if (SK.api) SK.api.status().then(st => {
            if (!$('skStatus')) return;
            $('skStatus').innerHTML = st.configurado ? '<span class="sk-chip ok">servidor configurado</span>' : '<span class="sk-chip warn">faltam as chaves no servidor</span>';
        });
    }

    function bindSankhya() {
        if (!SK || !$('skSalvar')) return;
        const n = (id) => parseInt($(id).value, 10) || 0;
        $('skSalvar').onclick = () => {
            SK.cfg.set({ ativo: $('skAtivo').checked, CODEMP: n('skCodemp'), TOP_PEDIDO: n('skTopPed'), TOP_ENTRADA: n('skTopEnt'), CODTIPVENDA: n('skTipVenda'), CODNAT: n('skNat'), CODCENCUS: n('skCencus'), enviarAoLancarMapa: $('skAuto').checked, camposAD: $('skAD').checked });
            toast('Configuração do Sankhya salva neste computador.', 'ok');
        };
        $('view-portal-xml').querySelectorAll('[data-imp]').forEach(b => b.onclick = async () => {
            const what = b.dataset.imp;
            b.disabled = true; const old = b.innerHTML; b.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Importando...';
            try {
                const r = await SK.importar[what]();
                if (typeof window.saveAll === 'function') window.saveAll();
                SK.log('Importar ' + what, true, `${r.lidos} lidos, ${r.novos} novos, ${r.atualizados} atualizados`);
                toast(`${what}: ${r.lidos} lidos, ${r.novos} novos, ${r.atualizados} atualizados.`, 'ok');
            } catch (e) { SK.log('Importar ' + what, false, e.message); toast('Sankhya: ' + e.message, 'danger'); }
            b.disabled = false; b.innerHTML = old; renderSkLog();
        });
        $('skInbox').onclick = () => { const r = SK.processarCaixaEntrada(); toast(r.lotes ? `${r.lotes} lote(s) aplicados (${r.registros} registros).` : 'A caixa de entrada está vazia.', 'ok'); renderSkLog(); };
        $('skCodes').onclick = () => { const c = SK.ensureCodes(); if (c && typeof window.saveAll === 'function') window.saveAll(); toast(c ? `${c} campo(s) de código preenchidos.` : 'Todos os registros já têm código.', 'ok'); };
    }

    function fillConfig() {
        fillSankhya();
        const c = AW.config.get();
        $('cfgApiBase').value = c.apiBaseUrl;
        $('cfgNfeUrl').value = c.nfeLookupUrl;
        $('cfgToken').value = c.apiToken;
        $('cfgAutoForn').checked = !!c.autoCadastrarFornecedor;
    }

    function renderPortal() {
        const tabInt = $('pxTabIntegracao');
        if (tabInt) tabInt.hidden = !window.isAdmin;
        if (typeof window.populateDatalist === 'function') {
            window.populateDatalist('dlMot', window.driversData || []);
            window.populateDatalist('dlPlaca', window.platesData || [], 'numero');
            window.populateDatalist('dlTransp', window.carriersData || [], 'apelido');
        }
        fillProdList();
        renderNotas();
    }

    function bindPortal() {
        const v = $('view-portal-xml');

        // Janela de entrada
        const inp = $('pxChave');
        inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); if (inp.value.trim()) handleChave(inp.value); } });
        inp.addEventListener('input', () => {
            const d = AW.nfe.onlyDigits(inp.value);
            if (d.length === 44) handleChave(d);   // colou ou bipou a chave inteira
        });
        $('pxChaveBtn').onclick = () => handleChave(inp.value);
        if ('BarcodeDetector' in window && navigator.mediaDevices) $('pxCamBtn').hidden = false;
        $('pxCamBtn').onclick = openCamera;
        $('pxCamClose').onclick = closeCamera;
        $('pxLimpar').onclick = clearArrival;
        $('pxRegistrar').onclick = registerArrival;
        $('pxPlaca').addEventListener('input', (e) => { e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); });
        $('pxEntXml').onclick = () => $('pxEntFile').click();
        $('pxEntFile').onchange = async (e) => {
            const items = await importFiles(e.target.files);
            e.target.value = '';
            items.forEach(n => { if (!carga.some(c => c.chave === n.chave) && !jaNoPatio(n)) addToCarga(n); });
        };
        const w = $('awEntrada');
        $('axClose').onclick = closeEntrada;
        $('axManual').onclick = () => { closeEntrada(); if (typeof window.modalTruckOpenManual === 'function') window.modalTruckOpenManual(); };
        w.addEventListener('dragover', (e) => { if (e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files')) e.preventDefault(); });
        w.addEventListener('drop', (e) => {
            if (!e.dataTransfer || !e.dataTransfer.files.length) return;
            e.preventDefault();
            importFiles(e.dataTransfer.files).then(items => items.forEach(n => { if (!carga.some(c => c.chave === n.chave) && !jaNoPatio(n)) addToCarga(n); }));
        });

        // Portal (grade)
        $('pxImportBtn').onclick = () => $('pxFile').click();
        $('pxAttach').onclick = () => $('pxFile').click();
        $('pxFile').onchange = (e) => { importFiles(e.target.files); e.target.value = ''; };
        $('pxRefresh').onclick = renderNotas;
        $('pxFApply').onclick = renderNotas;
        $('pxFClear').onclick = (e) => { e.preventDefault(); clearFilters(); };
        $('pxFiltros').addEventListener('keydown', (e) => { if (e.key === 'Enter') renderNotas(); });
        $('pxStatusFilter').onchange = renderNotas;
        $('pxFShow').onchange = renderNotas;
        $('pxBusca').oninput = renderNotas;
        const toggleF = () => v.querySelector('.sx-layout').classList.toggle('nofilter');
        $('pxFToggle').onclick = toggleF;
        $('pxFShowBtn').onclick = toggleF;
        $('pxTabIntegracao').onclick = () => switchPane('integracao');
        $('pxBackGrid').onclick = () => switchPane('notas');
        v.querySelectorAll('[data-nav]').forEach(b => b.onclick = () => navRow(b.dataset.nav));
        $('pxViewDoc').onclick = () => selNfe && showNfe(selNfe);
        $('pxOpenDoc').onclick = () => { const n = selected(); if (n && n.mapId) openMap(n.mapId); };
        $('pxArriveSel').onclick = () => selNfe && startArrivalWith(selNfe);
        $('pxDel').onclick = () => {
            const n = selected();
            if (n && confirm(`Excluir a NF ${n.numero} do portal? O XML precisará ser importado de novo.`)) { AW.store.remove('nfe', n.id); selNfe = null; renderNotas(); }
        };
        $('pxSendSk').onclick = async () => {
            const n = selected();
            const m = n && (window.mapData || []).find(x => x.id === n.mapId);
            if (!m) return;
            if (!m.launched) { toast('Lance o mapa cego antes de enviar ao Sankhya.', 'warn'); return; }
            try { const nu = await SK.enviarEntrada(m); toast('Entrada criada no Sankhya: NUNOTA ' + nu, 'ok'); }
            catch (e) { toast('Sankhya: ' + e.message, 'danger'); }
        };
        $('pxExport').onclick = () => exportCsv('portal_xml',
            ['Nro. Único', 'Nro Nota', 'Série', 'Status', 'Usuário', 'CODPARC', 'Parceiro', 'CNPJ', 'Dt. Emissão', 'Valor', 'Chave', 'Pedido', 'Placa'],
            nfeFiltered().map(n => [n.NUNICO, n.numero, n.serie, (STATUS_NFE[n.status] || {}).t || n.status, n.importadoPor, codparcDe(n) || '', n.emitente.nome, AW.nfe.fmtCnpj(n.emitente.cnpj), fmtDate(n.emissao), (n.totais && n.totais.nota) || '', n.chave, (n.pedidos || []).join(','), n.placa || '']));

        // XML solto em qualquer lugar da tela do portal
        const drop = $('pxDrop');
        v.addEventListener('dragover', (e) => { if (e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files')) { e.preventDefault(); drop.classList.add('over'); } });
        v.addEventListener('dragleave', (e) => { if (!v.contains(e.relatedTarget)) drop.classList.remove('over'); });
        v.addEventListener('drop', (e) => { drop.classList.remove('over'); if (e.dataTransfer && e.dataTransfer.files.length) { e.preventDefault(); importFiles(e.dataTransfer.files); } });

        $('pxNotas').addEventListener('dblclick', (e) => { const tr = e.target.closest('tr[data-id]'); if (tr) showNfe(tr.dataset.id); });
        $('pxNotas').addEventListener('click', (e) => { const tr = e.target.closest('tr[data-id]'); if (tr) selectRow(tr.dataset.id); });
        $('pxNotas').tabIndex = 0;
        $('pxNotas').addEventListener('keydown', (e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); navRow('next'); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); navRow('prev'); }
            else if (e.key === 'Enter' && selNfe) showNfe(selNfe);
        });

        $('cfgSalvar').onclick = () => {
            AW.config.set({ apiBaseUrl: $('cfgApiBase').value.trim(), nfeLookupUrl: $('cfgNfeUrl').value.trim(), apiToken: $('cfgToken').value.trim(), autoCadastrarFornecedor: $('cfgAutoForn').checked });
            toast('Configuração salva neste computador.', 'ok');
        };
        $('cfgTestar').onclick = async () => {
            AW.config.set({ nfeLookupUrl: $('cfgNfeUrl').value.trim(), apiToken: $('cfgToken').value.trim() });
            const k = prompt('Cole uma chave de acesso (44 números) para testar:');
            if (!k) return;
            try { const n = await AW.nfeProvider.fetchByChave(AW.nfe.onlyDigits(k)); toast(`Funcionou: NF ${n.numero} de ${n.emitente.nome}.`, 'ok'); }
            catch (e) { toast('Falhou: ' + e.message, 'danger'); }
        };
    }

    // ---------------------------------------------------------------------
    // Pedidos de compra
    // ---------------------------------------------------------------------
    function pedidoProgress(p) {
        const q = (p.itens || []).reduce((a, i) => a + (Number(i.quantidade) || 0), 0);
        const r = (p.itens || []).reduce((a, i) => a + Math.min(Number(i.recebido) || 0, Number(i.quantidade) || 0), 0);
        return q ? Math.round(r / q * 100) : 0;
    }
    function pedidoNotas(p) {
        return AW.store.filter('nfe', n => (n.pedidos || []).includes(String(p.numero)) || (n.pedidoIds || []).includes(p.id));
    }
    let selPed = null;

    function pedFiltered() {
        const v = (id) => (($(id) || {}).value || '').trim();
        const st = v('pdStatusFilter'), show = v('pdFShow');
        const q = v('pdBusca').toUpperCase(), num = v('pdFNum'), parc = v('pdFParc').toUpperCase(), prod = v('pdFProd').toUpperCase();
        const emiDe = v('pdFEmiDe'), emiAte = v('pdFEmiAte'), prevDe = v('pdFPrevDe'), prevAte = v('pdFPrevAte');
        const uniDe = parseInt(v('pdFUniDe'), 10), uniAte = parseInt(v('pdFUniAte'), 10);
        const aberto = (p) => p.status === 'ABERTO' || p.status === 'PARCIAL';
        return AW.store.all('pedidos').slice()
            .filter(p => !st || p.status === st)
            .filter(p => !show || (show === 'pend' ? aberto(p) : aberto(p) && p.previsao && p.previsao < today()))
            .filter(p => !num || String(p.numero).includes(num) || String(p.NUNOTA || '').includes(num))
            .filter(p => !parc || [p.CODPARC, p.fornecedor && p.fornecedor.nome, p.fornecedor && p.fornecedor.cnpj].join(' ').toUpperCase().includes(parc))
            .filter(p => !prod || (p.itens || []).some(i => [i.CODPROD, i.codigo, i.descricao].join(' ').toUpperCase().includes(prod)))
            .filter(p => (!emiDe || String(p.emissao || '') >= emiDe) && (!emiAte || String(p.emissao || '').slice(0, 10) <= emiAte))
            .filter(p => (!prevDe || String(p.previsao || '') >= prevDe) && (!prevAte || String(p.previsao || '').slice(0, 10) <= prevAte))
            .filter(p => (isNaN(uniDe) || (p.NUNICO || 0) >= uniDe) && (isNaN(uniAte) || (p.NUNICO || 0) <= uniAte))
            .filter(p => !q || [p.NUNICO, p.NUNOTA, p.numero, p.fornecedor && p.fornecedor.nome, p.fornecedor && p.fornecedor.cnpj, (p.itens || []).map(i => i.descricao + ' ' + i.codigo).join(' ')].join(' ').toUpperCase().includes(q))
            .sort((a, b) => (Number(b.NUNICO) || 0) - (Number(a.NUNICO) || 0) || String(b.emissao || '').localeCompare(String(a.emissao || '')));
    }
    function renderPedidos() {
        const tb = $('pdGrid') && $('pdGrid').querySelector('tbody');
        if (!tb) return;
        const rows = pedFiltered();
        if (selPed && !rows.some(p => p.id === selPed)) selPed = null;
        if (!selPed && rows.length) selPed = rows[0].id;
        const cfg = SK ? SK.cfg.get() : {};
        tb.innerHTML = rows.length ? rows.map(p => {
            const pct = pedidoProgress(p);
            const nfs = pedidoNotas(p);
            const atrasado = p.previsao && p.previsao < today() && (p.status === 'ABERTO' || p.status === 'PARCIAL');
            return `<tr data-id="${esc(p.id)}" class="${p.id === selPed ? 'sel' : ''}">
                <td class="num">${esc(p.NUNICO || '')}</td>
                <td class="num">${esc(p.numero)}</td>
                <td class="num">${esc(p.NUNOTA || '')}</td>
                <td class="num">${esc(cfg.TOP_PEDIDO || '')}</td>
                <td><span class="sx-st ${(STATUS_PED[p.status] || {}).cls || ''}">${esc((STATUS_PED[p.status] || {}).t || p.status)}</span>${atrasado ? ' <span class="sx-st danger">(atrasado)</span>' : ''}</td>
                <td>${p.CODPARC ? `<span class="sx-cod">${esc(p.CODPARC)}</span> ` : ''}${esc(String(p.fornecedor && p.fornecedor.nome || '---').toUpperCase())}</td>
                <td>${fmtDate(p.emissao)}</td>
                <td>${fmtDate(p.previsao)}</td>
                <td class="num">${(p.itens || []).length}</td>
                <td class="num">${pct}%</td>
                <td>${nfs.map(n => esc(n.numero)).join(', ')}</td>
                <td>${esc(String(p.criadoPor || p.usuario || '').toUpperCase())}</td>
            </tr>`;
        }).join('') : `<tr class="empty"><td colspan="12">${AW.store.all('pedidos').length ? 'Nenhum registro com esses filtros.' : 'Nenhum pedido cadastrado. Clique no + para criar.'}</td></tr>`;
        if ($('pdCount')) $('pdCount').textContent = rows.length;
        $('pdFoot').innerHTML = `<span>${rows.length} registro(s)</span><span>Abertos: <b>${rows.filter(p => p.status === 'ABERTO' || p.status === 'PARCIAL').length}</b></span>`;
        pdToolbar();
    }
    function pdToolbar() {
        const p = selPed ? AW.store.get('pedidos', selPed) : null;
        const set = (id, on) => { if ($(id)) $(id).disabled = !on; };
        set('pdOpen', !!p); set('pdNotas', p && pedidoNotas(p).length);
        set('pdDel', p && canManage()); set('pdSendSk', p && !p.NUNOTA && SK && SK.api);
    }
    function pdSelect(id, scroll) {
        selPed = id;
        const tb = $('pdGrid').querySelector('tbody');
        tb.querySelectorAll('tr.sel').forEach(r => r.classList.remove('sel'));
        const tr = tb.querySelector(`tr[data-id="${CSS.escape(id)}"]`);
        if (tr) { tr.classList.add('sel'); if (scroll) tr.scrollIntoView({ block: 'nearest' }); }
        pdToolbar();
    }
    function pdNav(dir) {
        const rows = pedFiltered();
        if (!rows.length) return;
        let i = rows.findIndex(p => p.id === selPed);
        if (dir === 'first') i = 0; else if (dir === 'last') i = rows.length - 1;
        else if (dir === 'prev') i = Math.max(0, i - 1); else i = Math.min(rows.length - 1, i + 1);
        pdSelect(rows[i].id, true);
    }

    function pedidoForm(p) {
        const isNew = !p;
        p = p ? JSON.parse(JSON.stringify(p)) : { numero: '', fornecedor: { nome: '', cnpj: '' }, emissao: today(), previsao: '', status: 'ABERTO', itens: [], obs: '' };
        const itemRow = (i, idx) => `<tr data-i="${idx}">
            <td><input class="sk-input" data-f="CODPROD" value="${esc(i.CODPROD || '')}" style="width:80px" title="CODPROD"></td>
            <td><input class="sk-input" data-f="codigo" value="${esc(i.codigo || '')}"></td>
            <td><input class="sk-input" data-f="descricao" value="${esc(i.descricao || '')}" list="prodListSuggestions"></td>
            <td><input class="sk-input" data-f="unidade" value="${esc(i.unidade || 'UN')}" style="width:60px"></td>
            <td><input class="sk-input num" data-f="quantidade" type="number" step="any" value="${esc(i.quantidade || '')}"></td>
            <td class="num">${nf2(i.recebido || 0)}</td>
            <td><button class="sk-icon" data-rmi="${idx}" title="Remover"><i class="fas fa-trash"></i></button></td>
        </tr>`;
        openModal(isNew ? 'Novo pedido de compra' : 'Pedido ' + p.numero, `
            <div class="sk-form">
                <label class="sk-field"><span>Nº único</span><input value="${esc(p.NUNICO || 'gerado ao salvar')}" disabled></label>
                <label class="sk-field"><span>NUNOTA no Sankhya</span><input value="${esc(p.NUNOTA || '---')}" disabled></label>
                <label class="sk-field"><span>Nº do pedido</span><input id="pfNumero" value="${esc(p.numero)}" placeholder="Igual ao que vai na NF (xPed)"></label>
                <label class="sk-field"><span>Status</span><select id="pfStatus">${Object.keys(STATUS_PED).map(k => `<option value="${k}" ${p.status === k ? 'selected' : ''}>${STATUS_PED[k].t}</option>`).join('')}</select></label>
                <label class="sk-field sk-span2"><span>Fornecedor</span><input id="pfForn" value="${esc(p.fornecedor.nome)}" list="dlForn" placeholder="Nome do fornecedor"></label>
                <label class="sk-field"><span>CNPJ</span><input id="pfCnpj" value="${esc(p.fornecedor.cnpj)}" placeholder="00.000.000/0000-00"></label>
                <label class="sk-field"><span>Emissão</span><input id="pfEmissao" type="date" value="${esc(p.emissao || '')}"></label>
                <label class="sk-field"><span>Previsão de entrega</span><input id="pfPrevisao" type="date" value="${esc(p.previsao || '')}"></label>
                <label class="sk-field sk-span2"><span>Observação</span><input id="pfObs" value="${esc(p.obs || '')}"></label>
            </div>
            <div class="sk-card-head flat"><span><i class="fas fa-list"></i> Itens</span><button class="sk-btn sm" id="pfAddItem"><i class="fas fa-plus"></i> Item</button></div>
            <div class="sk-grid-wrap"><table class="sk-grid" id="pfItens"><thead><tr><th>CODPROD</th><th>Referência</th><th>Descrição</th><th>Un.</th><th class="num">Qtd.</th><th class="num">Recebido</th><th></th></tr></thead><tbody>${p.itens.map(itemRow).join('')}</tbody></table></div>`,
            `${!isNew && canManage() ? '<button class="sk-btn danger" id="pfDel"><i class="fas fa-trash"></i> Excluir</button>' : ''}${!isNew && !p.NUNOTA && SK && SK.cfg.get().ativo ? '<button class="sk-btn" id="pfSend"><i class="fas fa-cloud-arrow-up"></i> Enviar ao Sankhya</button>' : ''}<span style="flex:1"></span><button class="sk-btn" onclick="window.AW.closeModal()">Cancelar</button><button class="sk-btn primary" id="pfSave"><i class="fas fa-floppy-disk"></i> Salvar</button>`, true);

        const tb = $('pfItens').querySelector('tbody');
        const read = () => {
            tb.querySelectorAll('tr[data-i]').forEach(tr => {
                const i = p.itens[+tr.dataset.i];
                tr.querySelectorAll('[data-f]').forEach(inp => { i[inp.dataset.f] = inp.dataset.f === 'quantidade' ? (parseFloat(inp.value) || 0) : inp.dataset.f === 'CODPROD' ? (parseInt(inp.value, 10) || null) : inp.value.toUpperCase(); });
            });
        };
        const redraw = () => { tb.innerHTML = p.itens.map(itemRow).join(''); };
        if (!p.itens.length) { p.itens.push({ codigo: '', descricao: '', unidade: 'UN', quantidade: '', recebido: 0 }); redraw(); }
        $('pfAddItem').onclick = () => { read(); p.itens.push({ codigo: '', descricao: '', unidade: 'UN', quantidade: '', recebido: 0 }); redraw(); };
        tb.addEventListener('click', (e) => { const b = e.target.closest('[data-rmi]'); if (b) { read(); p.itens.splice(+b.dataset.rmi, 1); redraw(); } });
        $('pfForn').addEventListener('change', () => {
            const s = (window.suppliersData || []).find(x => (x.nome || '').toUpperCase() === $('pfForn').value.toUpperCase());
            if (s && s.cnpj && !$('pfCnpj').value) $('pfCnpj').value = s.cnpj;
        });
        if ($('pfSend')) $('pfSend').onclick = async () => {
            try { const nu = await SK.enviarPedido(AW.store.get('pedidos', p.id)); toast('Pedido criado no Sankhya: NUNOTA ' + nu, 'ok'); closeModal(); renderPedidos(); }
            catch (e) { SK.log('Pedido enviado', false, e.message); toast('Sankhya: ' + e.message, 'danger'); }
        };
        if ($('pfDel')) $('pfDel').onclick = () => { if (confirm('Excluir este pedido?')) { AW.store.remove('pedidos', p.id); closeModal(); renderPedidos(); } };
        $('pfSave').onclick = () => {
            read();
            p.numero = $('pfNumero').value.trim();
            if (!p.numero) { toast('Informe o número do pedido.', 'warn'); return; }
            const dup = AW.store.find('pedidos', x => String(x.numero) === p.numero && x.id !== p.id);
            if (dup) { toast('Já existe um pedido com esse número.', 'warn'); return; }
            p.status = $('pfStatus').value;
            p.fornecedor = { nome: $('pfForn').value.toUpperCase().trim(), cnpj: $('pfCnpj').value.trim() };
            const fsup = (SK && SK.find.parceiroPorCnpj(p.fornecedor.cnpj)) || (window.suppliersData || []).find(x => (x.nome || '').toUpperCase() === p.fornecedor.nome);
            p.CODPARC = fsup ? fsup.CODPARC || null : (p.CODPARC || null);
            p.TIPMOV = 'O';
            if (!p.NUNICO && SK) p.NUNICO = SK.seq.NUNICO();
            p.itens.forEach((i, idx) => { i.SEQUENCIA = idx + 1; if (!i.CODPROD && SK) { const pr = SK.find.produtoPorCod(i.codigo) || (window.productsData || []).find(x => (x.nome || '').toUpperCase() === (i.descricao || '').toUpperCase()); if (pr) i.CODPROD = pr.CODPROD || null; } });
            p.emissao = $('pfEmissao').value;
            p.previsao = $('pfPrevisao').value;
            p.obs = $('pfObs').value;
            p.itens = p.itens.filter(i => i.descricao || i.codigo);
            if (isNew) { p.criadoPor = user(); p.criadoEm = nowBR(); }
            AW.store.upsert('pedidos', p);
            // Vincula notas que já citam este pedido
            AW.store.filter('nfe', n => (n.pedidos || []).includes(p.numero)).forEach(n => {
                if (!(n.pedidoIds || []).includes(p.id)) AW.store.upsert('nfe', Object.assign(n, { pedidoIds: (n.pedidoIds || []).concat(p.id) }));
            });
            closeModal();
            renderPedidos();
            toast('Pedido ' + p.numero + ' salvo.', 'ok');
        };
    }

    function bindPedidos() {
        const v = $('view-pedidos');
        $('pdNovo').onclick = () => pedidoForm(null);
        $('pdRefresh').onclick = renderPedidos;
        $('pdFApply').onclick = renderPedidos;
        $('pdStatusFilter').onchange = renderPedidos;
        $('pdFShow').onchange = renderPedidos;
        $('pdBusca').oninput = renderPedidos;
        $('pdFiltros').addEventListener('keydown', (e) => { if (e.key === 'Enter') renderPedidos(); });
        $('pdFClear').onclick = (e) => { e.preventDefault(); v.querySelectorAll('.sx-filter .sx-in').forEach(i => { i.value = ''; }); $('pdBusca').value = ''; renderPedidos(); };
        const toggleF = () => v.querySelector('.sx-layout').classList.toggle('nofilter');
        $('pdFToggle').onclick = toggleF; $('pdFShowBtn').onclick = toggleF;
        v.querySelectorAll('[data-pnav]').forEach(b => b.onclick = () => pdNav(b.dataset.pnav));
        $('pdOpen').onclick = () => selPed && pedidoForm(AW.store.get('pedidos', selPed));
        $('pdNotas').onclick = () => { const p = AW.store.get('pedidos', selPed); const n = p && pedidoNotas(p)[0]; if (n) showNfe(n.id); };
        $('pdDel').onclick = () => { if (selPed && confirm('Excluir este pedido?')) { AW.store.remove('pedidos', selPed); selPed = null; renderPedidos(); } };
        $('pdSendSk').onclick = async () => {
            const p = AW.store.get('pedidos', selPed);
            if (!p) return;
            try { const nu = await SK.enviarPedido(p); toast('Pedido criado no Sankhya: NUNOTA ' + nu, 'ok'); renderPedidos(); }
            catch (e) { toast('Sankhya: ' + e.message, 'danger'); }
        };
        $('pdExport').onclick = () => exportCsv('pedidos_compra',
            ['Nro. Único', 'Pedido', 'NUNOTA', 'CODPARC', 'Fornecedor', 'CNPJ', 'Emissão', 'Previsão', 'CODPROD', 'Código', 'Descrição', 'Un.', 'Qtd.', 'Recebido', 'Status'],
            pedFiltered().flatMap(p => ((p.itens || []).length ? p.itens : [{}]).map(i => [p.NUNICO, p.numero, p.NUNOTA || '', p.CODPARC || '', p.fornecedor.nome, p.fornecedor.cnpj, fmtDate(p.emissao), fmtDate(p.previsao), i.CODPROD || '', i.codigo || '', i.descricao || '', i.unidade || '', i.quantidade || '', i.recebido || 0, (STATUS_PED[p.status] || {}).t || p.status])));
        const g = $('pdGrid');
        g.tabIndex = 0;
        g.addEventListener('click', (e) => { const tr = e.target.closest('tr[data-id]'); if (tr) pdSelect(tr.dataset.id); });
        g.addEventListener('dblclick', (e) => { const tr = e.target.closest('tr[data-id]'); if (tr) pedidoForm(AW.store.get('pedidos', tr.dataset.id)); });
        g.addEventListener('keydown', (e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); pdNav('next'); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); pdNav('prev'); }
            else if (e.key === 'Enter' && selPed) pedidoForm(AW.store.get('pedidos', selPed));
        });
    }

    // Quando o mapa cego é lançado: atualiza status da nota e o recebido do pedido
    function afterLaunch(mapId) {
        const m = (window.mapData || []).find(x => x.id === mapId);
        if (!m || !m.launched || !m.nfeChaves || m.__pedidoAplicado) return;
        m.nfeChaves.forEach(ch => {
            const n = AW.store.get('nfe', ch);
            if (!n || n.status === 'SEM_XML') return;
            // Cada nota fica com a situação dos próprios itens
            const divergente = m.rows.some(r => r.chave === ch && r.desc && parseFloat(r.qty) !== parseFloat(r.qty_nf));
            AW.store.upsert('nfe', Object.assign(n, { status: divergente ? 'DIVERGENTE' : 'CONFERIDA', conferidaEm: nowBR() }));
        });
        const touched = new Map();
        m.rows.filter(r => r.pedido && r.desc).forEach(r => {
            const p = AW.store.find('pedidos', x => String(x.numero) === String(r.pedido) || (x.NUNOTA && String(x.NUNOTA) === String(r.pedido)));
            if (!p) return;
            const item = (p.itens || []).find(i => (r.CODPROD && i.CODPROD && parseInt(i.CODPROD, 10) === parseInt(r.CODPROD, 10)) || (r.cod && i.codigo && i.codigo === r.cod) || (r.itemPedido && String(i.SEQUENCIA || i.item || '') === String(r.itemPedido)))
                || (p.itens || []).find(i => (i.descricao || '').toUpperCase() === (r.desc || '').toUpperCase());
            if (!item) return;
            item.recebido = (Number(item.recebido) || 0) + (parseFloat(r.qty) || 0);
            touched.set(p.id, p);
        });
        touched.forEach(p => {
            const allDone = p.itens.every(i => (Number(i.recebido) || 0) >= (Number(i.quantidade) || 0));
            p.status = allDone ? 'ATENDIDO' : 'PARCIAL';
            AW.store.upsert('pedidos', p);
        });
        m.__pedidoAplicado = true;
        if (typeof window.saveAll === 'function') window.saveAll();
        const c = SK && SK.cfg.get();
        if (c && c.ativo && c.enviarAoLancarMapa && SK.enviarEntrada) {
            SK.enviarEntrada(m).then(nu => toast(`Entrada enviada ao Sankhya: NUNOTA ${nu}.`, 'ok'))
                .catch(e => { SK.log('Entrada enviada', false, e.message); toast('Sankhya: ' + e.message, 'danger'); });
        }
    }

    // ---------------------------------------------------------------------
    // Registro das telas no sistema
    // ---------------------------------------------------------------------
    AW.views = AW.views || {};
    AW.views['portal-xml'] = { render: renderPortal };
    AW.views['pedidos'] = { render: renderPedidos };

    function addMenuLinks() {
        // Links no menu oculto: a busca (Ctrl+K) e as permissões usam eles
        const ref = $('menuMapas');
        if (!ref || $('menuPortalXml')) return;
        const a = document.createElement('a');
        a.className = 'menu-item'; a.id = 'menuPortalXml'; a.dataset.title = 'Portal de XML';
        a.setAttribute('onclick', "window.navTo('portal-xml', this)");
        a.innerHTML = '<i class="fas fa-file-invoice"></i> <span>Portal de XML</span>';
        ref.parentNode.insertBefore(a, ref);
        const b = document.createElement('a');
        b.className = 'menu-item'; b.id = 'menuPedidos'; b.dataset.title = 'Pedidos de Compra';
        b.setAttribute('onclick', "window.navTo('pedidos', this)");
        b.innerHTML = '<i class="fas fa-cart-flatbed"></i> <span>Pedidos de Compra</span>';
        ref.parentNode.insertBefore(b, ref);
    }

    function hookCore() {
        if (typeof window.modalTruckOpen === 'function' && !window.modalTruckOpen.__aw) {
            window.modalTruckOpenManual = window.modalTruckOpen;
            window.modalTruckOpen = function () { openEntrada(); };
            window.modalTruckOpen.__aw = true;
        }
        // Permissão das telas novas segue a das telas parecidas
        if (typeof window.isViewAllowed === 'function' && !window.isViewAllowed.__aw) {
            const orig = window.isViewAllowed;
            window.isViewAllowed = function (view) {
                if (view === 'portal-xml') return orig.call(this, 'patio') && (orig.call(this, 'mapas') || !!window.isRecebimento || !!window.isAdmin);
                if (view === 'pedidos') return orig.call(this, 'cadastros') || !!window.isRecebimento;
                return orig.apply(this, arguments);
            };
            window.isViewAllowed.__aw = true;
        }
        if (typeof window.launchMap === 'function' && !window.launchMap.__aw) {
            const orig = window.launchMap;
            window.launchMap = function () {
                const id = window.currentMapId;
                const r = orig.apply(this, arguments);
                try { afterLaunch(id); } catch (e) { console.error('[Recebimento] pós-lançamento', e); }
                return r;
            };
            window.launchMap.__aw = true;
        }
        if (typeof window.saveAll === 'function' && !window.saveAll.__aw && SK) {
            const orig = window.saveAll;
            window.saveAll = function () {
                try { if (window.isDataLoadedFromServer) SK.ensureCodes(); } catch (e) { console.error('[Sankhya] códigos', e); }
                return orig.apply(this, arguments);
            };
            window.saveAll.__aw = true;
        }
        if (typeof window.refreshCurrentView === 'function' && !window.refreshCurrentView.__aw) {
            const orig = window.refreshCurrentView;
            window.refreshCurrentView = function () {
                const r = orig.apply(this, arguments);
                const sec = document.querySelector('.view-section.active');
                const v = sec && sec.id.replace(/^view-/, '');
                if (v === 'portal-xml') renderNotas();
                if (v === 'pedidos') renderPedidos();
                return r;
            };
            window.refreshCurrentView.__aw = true;
        }
    }

    mountViews();
    bindPortal();
    bindPedidos();
    bindSankhya();
    bindLinks();
    addMenuLinks();
    AW.store.onChange((name) => {
        const sec = document.querySelector('.view-section.active');
        const v = sec && sec.id.replace(/^view-/, '');
        if (name === 'nfe' && v === 'portal-xml') renderNotas();
        if (name === 'pedidos' && v === 'pedidos') renderPedidos();
    });
    document.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape') return;
        if ($('skModal') && !$('skModal').hidden) closeModal();
        else if ($('awEntrada') && !$('awEntrada').hidden) closeEntrada();
    });
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', hookCore);
    else hookCore();
    window.addEventListener('load', hookCore);
})();
