// --- CONFIGURAÇÃO DO SUPABASE (por ambiente) ---
// Só a chave PÚBLICA (anon) fica aqui; ela é feita para o navegador e as
// regras de acesso (RLS) do banco é que protegem os dados.
// Homologação: preencha "homologacao" com outro projeto Supabase; ela é usada
// nos endereços de prévia/homologação (ex.: *-git-*.vercel.app, staging.*).
// Também dá para forçar antes deste arquivo: window.AW_SUPABASE = { url, anon }.
// Ambiente do build: preenchido por scripts/injetar-config.mjs a partir do VERCEL_ENV
// ('producao' | 'homologacao' | 'local'). Vazio = decidido pelo domínio, como sempre.
window.AW_AMBIENTE_BUILD = window.AW_AMBIENTE_BUILD || "";
(function () {
    const AMBIENTES = {
        producao: {
            url: "https://cfcfeognjtceuhapvuvx.supabase.co",
            anon: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImNmY2Zlb2duanRjZXVoYXB2dXZ4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTc5MzI2ODMsImV4cCI6MjExMzUwODY4M30.nFX-7Yj5K-FwowfdoRiSYFlgpzogb8Q_rIITaFLV72w"
        },
        homologacao: { url: "", anon: "" }
    };
    const host = (location && location.hostname) || '';
    const ehHomologacao = /(^|[.-])(staging|homolog|homologacao|hml)[.-]/i.test(host + '.') || /-git-/.test(host);
    const forcado = window.AW_SUPABASE && window.AW_SUPABASE.url && window.AW_SUPABASE.anon ? window.AW_SUPABASE : null;
    const amb = forcado || (ehHomologacao && AMBIENTES.homologacao.url ? AMBIENTES.homologacao : AMBIENTES.producao);
    // Nome do ambiente (vai para o Sentry e para a tela de erros): pelo domínio; se o domínio não
    // disser nada, pelo build (prévia da Vercel = homologação, mesmo usando o banco de produção).
    window.AW_AMBIENTE = forcado ? 'personalizado'
        : ((amb === AMBIENTES.homologacao || ehHomologacao) ? 'homologacao' : (window.AW_AMBIENTE_BUILD || 'producao'));
    window.VITE_SUPABASE_URL = amb.url;
    window.VITE_SUPABASE_ANON_KEY = amb.anon;
})();

// Domínio base para entrar pelo subdomínio da empresa (ex.: "seuproduto.com.br"
// faz "acme.seuproduto.com.br" já abrir o login da empresa "acme").
// Vazio = sem subdomínio (o código da empresa vai no login ou em ?empresa=).
window.AW_DOMINIO_BASE = window.AW_DOMINIO_BASE || "";

// Monitoramento de erros (Sentry, opcional). Vazio = os erros ficam só na tela
// "Erros do navegador". Ex.: 'https://<chave>@oXXXX.ingest.us.sentry.io/<id>'
// (o DSN do Sentry é público por natureza; não é chave secreta).
window.AW_SENTRY_DSN = window.AW_SENTRY_DSN || "";

const supabaseUrl = window.VITE_SUPABASE_URL;
const supabaseKey = window.VITE_SUPABASE_ANON_KEY;

if (supabaseUrl && supabaseKey && typeof supabase !== 'undefined') {
    window.supabaseClient = supabase.createClient(supabaseUrl, supabaseKey);
    console.log("Supabase Client inicializado com sucesso.");
} else {
    console.log("Supabase não configurado ou biblioteca não carregada. Usando fallback local.");
}

const SERVER_IP = "localhost"; // Em vez de 192.168.2.106
const SERVER_PORT = "2006";
window.API_BASE_URL = `http://${SERVER_IP}:${SERVER_PORT}`;
var API_BASE_URL = window.API_BASE_URL;

// --- FORMATADOR DE PRODUTO ---
window.formatProductName = function(name) {
    if (!name) return '---';
    const trimmed = name.trim();
    if (trimmed.length <= 15) {
        return trimmed;
    }
    
    // Lista de preposições comuns em português
    const preposicoes = ["DE", "DA", "DO", "COM", "PARA", "E", "EM", "UM", "UMA", "UN"];
    
    // Obter palavras ignorando preposições
    const words = trimmed.split(/\s+/).filter(w => !preposicoes.includes(w.toUpperCase()));
    
    if (words.length === 0) return trimmed.substring(0, 12) + '...';
    
    const firstWord = words[0];
    if (words.length === 1) {
        return firstWord;
    }
    
    let secondWord = words[1];
    if (secondWord.length > 4) {
        secondWord = secondWord.substring(0, 4) + '...';
    }
    
    return firstWord + ' ' + secondWord;
};

// --- CUSTOM ALERT OVERRIDE ---
window.alert = function(message) {
    let overlay = document.getElementById('custom-alert-overlay');
    if (!overlay) {
        overlay = document.createElement('div');
        overlay.id = 'custom-alert-overlay';
        overlay.className = 'custom-alert-overlay';
        overlay.style.display = 'none';
        
        overlay.innerHTML = `
            <div class="custom-alert-box">
                <div class="custom-alert-header">
                    <img src="../Imgs/logo-sf.png" class="custom-alert-logo" alt="Logo">
                    <span class="custom-alert-title">${String((window.AW && window.AW.marca && window.AW.marca.sistema()) || (window.AW_PRODUTO && window.AW_PRODUTO.nome) || 'Controladoria').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))}</span>
                    <button class="custom-alert-close" onclick="window.closeCustomAlert()"><i class="fas fa-times"></i></button>
                </div>
                <div class="custom-alert-body">
                    <div class="custom-alert-icon">
                        <i id="custom-alert-icon-i" class="fas fa-info-circle"></i>
                    </div>
                    <div id="custom-alert-text" class="custom-alert-text"></div>
                </div>
                <div class="custom-alert-footer">
                    <button class="btn btn-save custom-alert-btn" onclick="window.closeCustomAlert()">OK</button>
                </div>
            </div>
        `;
        document.body.appendChild(overlay);
    }
    
    const textEl = document.getElementById('custom-alert-text');
    const iconEl = document.getElementById('custom-alert-icon-i');
    const boxEl = overlay.querySelector('.custom-alert-box');
    
    textEl.innerText = message;
    
    const msgUpper = message.toUpperCase();
    if (msgUpper.includes('ERRO') || msgUpper.includes('NEGADO') || msgUpper.includes('FALHOU') || msgUpper.includes('INVÁLIDO')) {
        boxEl.className = 'custom-alert-box type-error';
        iconEl.className = 'fas fa-exclamation-triangle';
    } else if (msgUpper.includes('SUCESSO') || msgUpper.includes('APROVADO') || msgUpper.includes('RESOLVIDA') || msgUpper.includes('RESETADO') || msgUpper.includes('EXCLUÍDO') || msgUpper.includes('FINALIZAR')) {
        boxEl.className = 'custom-alert-box type-success';
        iconEl.className = 'fas fa-check-circle';
    } else {
        boxEl.className = 'custom-alert-box type-info';
        iconEl.className = 'fas fa-info-circle';
    }
    
    overlay.style.display = 'flex';
    setTimeout(() => {
        overlay.classList.add('active');
    }, 10);
};

window.closeCustomAlert = function() {
    const overlay = document.getElementById('custom-alert-overlay');
    if (overlay) {
        overlay.classList.remove('active');
        setTimeout(() => {
            overlay.style.display = 'none';
        }, 300);
    }
};

// --- CUSTOM TOOLTIP SYSTEM ---
let tooltipTimeout = null;
let tooltipEl = null;

document.addEventListener('mouseover', (e) => {
    const target = e.target.closest('[data-fullname]');
    if (!target) return;
    
    clearTimeout(tooltipTimeout);
    
    tooltipTimeout = setTimeout(() => {
        const fullname = target.getAttribute('data-fullname');
        if (!fullname) return;
        
        if (!tooltipEl) {
            tooltipEl = document.createElement('div');
            tooltipEl.className = 'custom-system-tooltip';
            document.body.appendChild(tooltipEl);
        }
        
        tooltipEl.textContent = fullname;
        tooltipEl.style.display = 'block';
        
        const rect = target.getBoundingClientRect();
        tooltipEl.style.left = `${rect.left + window.scrollX}px`;
        tooltipEl.style.top = `${rect.bottom + window.scrollY + 6}px`;
        
        // Ensure tooltip stays within screen bounds
        const tooltipRect = tooltipEl.getBoundingClientRect();
        if (rect.left + tooltipRect.width > window.innerWidth) {
            tooltipEl.style.left = `${window.innerWidth - tooltipRect.width - 15}px`;
        }
        
        setTimeout(() => {
            tooltipEl.classList.add('visible');
        }, 10);
    }, 1500); // 1.5s delay
});

document.addEventListener('mouseout', (e) => {
    const target = e.target.closest('[data-fullname]');
    if (!target) return;
    
    clearTimeout(tooltipTimeout);
    if (tooltipEl) {
        tooltipEl.classList.remove('visible');
        tooltipEl.style.display = 'none';
    }
});