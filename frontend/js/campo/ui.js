// =========================================================================
// CONTROLADORIA — MODO CAMPO: PEÇAS DE TELA (v1)
//
// Janelas próprias (nada de prompt/confirm/alert), aviso rápido, foto
// reduzida e pequenos auxiliares de texto e data. Tudo que vem de dado vai
// para a tela por esc() ou textContent.
//
// API: AWCampo.ui = { esc, $, agoraBR, hoje, fmtData, fmtDT, hm, norm, num,
//      fmtN, toast(msg, tipo), dialogo({ titulo, html, botoes }),
//      confirmar(texto, opts), lerFoto(file), valida }
//
// Desenvolvido por Caio Victor Rodrigues.
// =========================================================================
(function () {
    'use strict';
    const C = window.AWCampo = window.AWCampo || {};
    if (C.ui) return;

    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const $ = (id) => document.getElementById(id);
    // Mesmo relógio das telas da home (hora de Brasília com "Z" no fim)
    const agoraBR = () => (typeof window.getBrazilTime === 'function' ? window.getBrazilTime() : new Date(Date.now() - 3 * 3600e3).toISOString());
    const hoje = () => agoraBR().slice(0, 10);
    const fmtData = (s) => { if (!s) return '---'; const d = String(s).slice(0, 10).split('-'); return d.length === 3 ? `${d[2]}/${d[1]}/${d[0]}` : String(s); };
    const hm = (s) => (s ? String(s).slice(11, 16) : '--:--');
    const fmtDT = (s) => (s ? fmtData(s) + ' ' + hm(s) : '---');
    const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();
    const num = (v) => { if (typeof v === 'number') return isFinite(v) ? v : 0; let t = String(v == null ? '' : v).trim(); if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.'); const n = parseFloat(t); return isNaN(n) ? 0 : n; };
    const fmtN = (n) => Number(n || 0).toLocaleString('pt-BR', { maximumFractionDigits: 3 });
    const onlyDigits = (s) => String(s == null ? '' : s).replace(/\D+/g, '');

    const valida = {
        cpf(v) {
            const d = onlyDigits(v);
            if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false;
            const dv = (n) => { let s = 0; for (let i = 0; i < n; i++) s += Number(d[i]) * (n + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
            return dv(9) === Number(d[9]) && dv(10) === Number(d[10]);
        },
        placa(v) { return /^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$/.test(String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '')); },
        fmtCpf(v) { const d = onlyDigits(v); return d.length === 11 ? d.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4') : String(v || ''); },
        fmtPlaca(v) { const s = String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); return s.length === 7 ? s.slice(0, 3) + '-' + s.slice(3) : s; },
        onlyDigits
    };

    // ---------------- aviso rápido ----------------
    let toastT = null;
    function toast(msg, tipo) {
        let el = $('cpToast');
        if (!el) {
            el = document.createElement('div');
            el.id = 'cpToast';
            el.className = 'cp-toast';
            el.setAttribute('role', 'status');
            el.setAttribute('aria-live', 'polite');
            document.body.appendChild(el);
        }
        el.textContent = String(msg || '');
        el.className = 'cp-toast show ' + (tipo || 'info');
        clearTimeout(toastT);
        toastT = setTimeout(() => { el.className = 'cp-toast'; }, tipo === 'erro' ? 6000 : 3500);
    }

    // ---------------- janela própria ----------------
    // botoes: [{ id, texto, tipo: 'primario'|'perigo'|'', valor }] -> resolve com o valor do botão (ou null)
    function dialogo(o) {
        return new Promise((resolve) => {
            const anterior = document.activeElement;
            const fundo = document.createElement('div');
            fundo.className = 'cp-dlg-fundo';
            const caixa = document.createElement('div');
            caixa.className = 'cp-dlg';
            caixa.setAttribute('role', 'dialog');
            caixa.setAttribute('aria-modal', 'true');
            const tid = 'cpDlgT' + Math.random().toString(36).slice(2, 7);
            caixa.setAttribute('aria-labelledby', tid);
            const t = document.createElement('h2');
            t.id = tid;
            t.className = 'cp-dlg-titulo';
            t.textContent = o.titulo || '';
            const corpo = document.createElement('div');
            corpo.className = 'cp-dlg-corpo';
            if (o.html) corpo.innerHTML = o.html; else if (o.texto) { const p = document.createElement('p'); p.textContent = o.texto; corpo.appendChild(p); }
            const barra = document.createElement('div');
            barra.className = 'cp-dlg-barra';
            const fim = (v) => {
                document.removeEventListener('keydown', tecla, true);
                fundo.remove();
                try { if (anterior && anterior.focus) anterior.focus(); } catch (e) { /* elemento saiu */ }
                resolve(v);
            };
            const botoes = o.botoes && o.botoes.length ? o.botoes : [{ texto: 'Fechar', valor: null }];
            botoes.forEach((b) => {
                const el = document.createElement('button');
                el.type = 'button';
                el.className = 'cp-btn' + (b.tipo === 'primario' ? ' primario' : b.tipo === 'perigo' ? ' perigo' : '');
                el.textContent = b.texto;
                el.onclick = async () => {
                    if (typeof b.antes === 'function') {
                        const ok = await b.antes(corpo);
                        if (ok === false) return;
                    }
                    fim(b.valor === undefined ? b.texto : b.valor);
                };
                barra.appendChild(el);
            });
            function tecla(e) {
                if (e.key === 'Escape') { e.preventDefault(); fim(null); }
                if (e.key === 'Tab') { // foco preso na janela
                    const f = caixa.querySelectorAll('button, input, select, textarea, [tabindex]:not([tabindex="-1"])');
                    if (!f.length) return;
                    const a = f[0], z = f[f.length - 1];
                    if (e.shiftKey && document.activeElement === a) { e.preventDefault(); z.focus(); }
                    else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus(); }
                }
            }
            document.addEventListener('keydown', tecla, true);
            caixa.append(t, corpo, barra);
            fundo.appendChild(caixa);
            document.body.appendChild(fundo);
            if (typeof o.aoAbrir === 'function') { try { o.aoAbrir(corpo); } catch (e) { /* segue */ } }
            setTimeout(() => {
                const alvo = corpo.querySelector('input, select, textarea') || barra.querySelector('.primario') || barra.lastChild;
                if (alvo) alvo.focus();
            }, 30);
        });
    }
    function confirmar(texto, opts) {
        const o = opts || {};
        return dialogo({
            titulo: o.titulo || 'Confirmar',
            texto,
            botoes: [{ texto: o.cancelar || 'Cancelar', valor: false }, { texto: o.ok || 'Confirmar', tipo: o.perigo ? 'perigo' : 'primario', valor: true }]
        }).then((v) => v === true);
    }

    // ---------------- foto (reduzida, como erp-setores.js) ----------------
    const FOTO_PX = 1280, FOTO_Q = 0.72;
    function lerFoto(file) {
        return new Promise((resolve, reject) => {
            if (!file || !/^image\//.test(file.type)) return reject(new Error('O arquivo não é uma imagem.'));
            const r = new FileReader();
            r.onerror = () => reject(new Error('Não foi possível ler a foto.'));
            r.onload = () => {
                const img = new Image();
                img.onerror = () => reject(new Error('Não foi possível abrir a foto.'));
                img.onload = () => {
                    const k = Math.min(1, FOTO_PX / Math.max(img.width, img.height));
                    const c = document.createElement('canvas');
                    c.width = Math.round(img.width * k);
                    c.height = Math.round(img.height * k);
                    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
                    resolve(c.toDataURL('image/jpeg', FOTO_Q));
                };
                img.src = r.result;
            };
            r.readAsDataURL(file);
        });
    }
    const fotoSegura = (s) => {
        const v = String(s || '');
        if (/^data:image\/(jpeg|jpg|png|webp|gif);base64,[a-z0-9+/=]+$/i.test(v)) return v;
        if (/^https:\/\/[a-z0-9.-]+\/storage\/v1\/object\/public\/anexos\/[A-Za-z0-9/_.-]+$/i.test(v)) return v;
        return '';
    };

    C.ui = { esc, $, agoraBR, hoje, fmtData, fmtDT, hm, norm, num, fmtN, toast, dialogo, confirmar, lerFoto, fotoSegura, valida };
})();
