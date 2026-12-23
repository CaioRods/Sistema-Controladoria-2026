// =========================================================================
// NOME DO PRODUTO (um lugar só)
// Lido por todas as páginas: login, home e as públicas (vendas, cadastro,
// termos, privacidade, dpa, conta, superadmin). As páginas públicas carregam
// SÓ este arquivo (não o erp-marca.js), para nunca mostrar a marca de uma
// empresa cliente. Para trocar o nome do produto, mude aqui.
// A versão vem do erp-observa.js (window.AW_VERSAO), que carrega antes.
// =========================================================================
(function () {
    'use strict';
    if (window.AW_PRODUTO) return;
    window.AW_PRODUTO = {
        nome: 'Controladoria',
        site: '',
        suporte: '',
        versao: window.AW_VERSAO || '4.1.0',
        // Domínio próprio -> empresa (o login já abre com a marca dela)
        dominiosEmpresa: { 'controladoria-seven.vercel.app': 'wilson' }
    };
})();
