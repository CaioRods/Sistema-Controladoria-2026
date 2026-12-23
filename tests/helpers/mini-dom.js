// Mini leitor de XML para os testes (no espírito "build your own x": um parser
// pequeno, só com o que o leitor de NF-e usa). Implementa o suficiente da API
// do navegador: DOMParser.parseFromString, getElementsByTagName(NS),
// getAttribute, textContent. XML mal formado gera um elemento <parsererror>,
// como no navegador.
// Desenvolvido por Caio Victor Rodrigues.
'use strict';

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
function decode(s) {
    return s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => {
        if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
        return ENT[e] != null ? ENT[e] : m;
    });
}

class Node {
    constructor(name, parent) {
        this.nodeName = name;
        this.tagName = name;
        this.localName = name.includes(':') ? name.split(':').pop() : name;
        this.parentNode = parent || null;
        this.childNodes = [];
        this.attributes = {};
        this.text = null;
    }
    get children() { return this.childNodes.filter((n) => n.text == null); }
    get textContent() { return this.text != null ? this.text : this.childNodes.map((n) => n.textContent).join(''); }
    getAttribute(n) { return Object.prototype.hasOwnProperty.call(this.attributes, n) ? this.attributes[n] : null; }
    _all(pred, out) {
        this.childNodes.forEach((c) => { if (c.text == null) { if (pred(c)) out.push(c); c._all(pred, out); } });
        return out;
    }
    getElementsByTagName(t) { return this._all((c) => t === '*' || c.nodeName === t, []); }
    getElementsByTagNameNS(ns, t) { return this._all((c) => t === '*' || c.localName === t, []); }
    querySelector(t) { return this.getElementsByTagName(t)[0] || null; }
}

function erro(msg) {
    const doc = new Node('#document');
    const pe = new Node('parsererror', doc);
    const tx = new Node('#text', pe); tx.text = msg;
    pe.childNodes.push(tx);
    doc.childNodes.push(pe);
    doc.documentElement = pe;
    return doc;
}

function parse(xml) {
    const doc = new Node('#document');
    let cur = doc, i = 0;
    const n = xml.length;
    while (i < n) {
        const lt = xml.indexOf('<', i);
        if (lt < 0) {
            if (xml.slice(i).trim()) { if (cur === doc) return erro('Texto fora do elemento raiz'); }
            const t = new Node('#text', cur); t.text = decode(xml.slice(i)); cur.childNodes.push(t);
            break;
        }
        if (lt > i) {
            const raw = xml.slice(i, lt);
            if (cur === doc) { if (raw.trim()) return erro('Texto fora do elemento raiz'); }
            else { const t = new Node('#text', cur); t.text = decode(raw); cur.childNodes.push(t); }
        }
        if (xml.startsWith('<?', lt)) { const e = xml.indexOf('?>', lt); if (e < 0) return erro('Declaração sem fim'); i = e + 2; continue; }
        if (xml.startsWith('<!--', lt)) { const e = xml.indexOf('-->', lt); if (e < 0) return erro('Comentário sem fim'); i = e + 3; continue; }
        if (xml.startsWith('<![CDATA[', lt)) {
            const e = xml.indexOf(']]>', lt); if (e < 0) return erro('CDATA sem fim');
            const t = new Node('#text', cur); t.text = xml.slice(lt + 9, e); cur.childNodes.push(t); i = e + 3; continue;
        }
        if (xml.startsWith('<!', lt)) { const e = xml.indexOf('>', lt); if (e < 0) return erro('Declaração sem fim'); i = e + 1; continue; }
        const gt = xml.indexOf('>', lt);
        if (gt < 0) return erro('Marcação sem fim');
        let body = xml.slice(lt + 1, gt);
        if (body[0] === '/') {
            const name = body.slice(1).trim();
            if (cur === doc || cur.nodeName !== name) return erro('Fechamento inesperado: ' + name);
            cur = cur.parentNode; i = gt + 1; continue;
        }
        const selfClose = body.endsWith('/');
        if (selfClose) body = body.slice(0, -1);
        const m = body.match(/^([A-Za-z_][\w:.-]*)([\s\S]*)$/);
        if (!m) return erro('Nome de elemento inválido');
        if (cur === doc && doc.children.length) return erro('Mais de um elemento raiz');
        const el = new Node(m[1], cur);
        const reAttr = /([A-Za-z_][\w:.-]*)\s*=\s*("([^"]*)"|'([^']*)')/g;
        let a, resto = m[2];
        while ((a = reAttr.exec(m[2]))) el.attributes[a[1]] = decode(a[3] != null ? a[3] : a[4]);
        resto = resto.replace(reAttr, '');
        if (resto.trim()) return erro('Atributo inválido em ' + m[1]);
        cur.childNodes.push(el);
        if (cur === doc) doc.documentElement = el;
        if (!selfClose) cur = el;
        i = gt + 1;
    }
    if (cur !== doc) return erro('Elemento sem fechamento: ' + cur.nodeName);
    if (!doc.documentElement) return erro('Documento vazio');
    return doc;
}

class DOMParser {
    parseFromString(text) { return parse(String(text || '')); }
}

module.exports = { DOMParser, parse };
