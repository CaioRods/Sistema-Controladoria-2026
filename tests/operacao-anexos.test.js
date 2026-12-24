// AW.anexos (documentos privados da 010) em frontend/js/erp-servidor.js, com um Supabase falso.
// Desenvolvido por Caio Victor Rodrigues.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { navegador } = require('./helpers/navegador');

const TENANT = '11111111-2222-3333-4444-555555555555';

function supabaseFalso({ versao = 10, erroVersao = null, erroUpload = null } = {}) {
    const enviados = [];
    const assinados = [];
    return {
        enviados, assinados,
        rpc: async (fn) => {
            if (fn !== 'aw_documentos_versao') return { data: null, error: { code: 'PGRST202', message: 'Could not find the function' } };
            if (erroVersao) return { data: null, error: erroVersao };
            return { data: versao, error: null };
        },
        storage: {
            from: (bucket) => ({
                upload: async (caminho, corpo, opc) => {
                    if (erroUpload) return { data: null, error: { message: erroUpload } };
                    enviados.push({ bucket, caminho, tipo: opc.contentType, upsert: opc.upsert, tamanho: corpo.size });
                    return { data: { path: caminho }, error: null };
                },
                createSignedUrl: async (caminho, s) => {
                    assinados.push({ bucket, caminho, s });
                    return { data: { signedUrl: `https://x.supabase.co/storage/v1/object/sign/${bucket}/${caminho}?token=t&s=${s}` }, error: null };
                },
                getPublicUrl: (p) => ({ data: { publicUrl: 'https://x.supabase.co/storage/v1/object/public/anexos/' + p } })
            })
        }
    };
}

function abrir(opc = {}) {
    const sb = supabaseFalso(opc);
    const win = navegador('erp-servidor.js', {
        supabaseClient: sb,
        AWTenant: { id: TENANT, nome: 'Teste', podeGravar: () => opc.podeGravar !== false },
        AWDemo: opc.demo ? { active: true } : undefined,
        Blob
    });
    return { win, sb };
}

test('anexos: com a 010, envia para documentos/<empresa>/<pasta>/<nome> e devolve o caminho', async () => {
    const { win, sb } = abrir();
    assert.equal(await win.AW.anexos.detectar(), true);
    assert.equal(win.AW.anexos.disponivel(), true);
    const r = await win.AW.anexos.enviar('nfe', '<nfeProc/>', { nome: '3519.xml', tipo: 'application/xml' });
    assert.equal(r.caminho, `${TENANT}/nfe/3519.xml`);
    assert.equal(sb.enviados[0].bucket, 'documentos');
    assert.equal(sb.enviados[0].tipo, 'application/xml');
    assert.equal(sb.enviados[0].upsert, true);
});

test('anexos: limpa pasta e nome (sem "..", sem barra no nome, sem acento)', async () => {
    const { win } = abrir();
    const r = await win.AW.anexos.enviar('../../outra/nfe', new Blob(['x'], { type: 'application/pdf' }), { nome: 'Nota Fiscal ção/../x.pdf' });
    assert.ok(r.caminho.startsWith(TENANT + '/outra/nfe/'), r.caminho);
    assert.ok(!r.caminho.split('/').includes('..'), r.caminho);
    const sem = await win.AW.anexos.enviar('fotos', new Blob(['x'], { type: 'image/png' }));
    assert.match(sem.caminho, new RegExp('^' + TENANT + '/fotos/[A-Za-z0-9-]+\\.png$'));
});

test('anexos: url assinada só da própria empresa e com prazo limitado', async () => {
    const { win, sb } = abrir();
    const u = await win.AW.anexos.url(`${TENANT}/nfe/1.xml`);
    assert.match(u, /\/object\/sign\/documentos\//);
    assert.equal(sb.assinados[0].s, 300);
    await win.AW.anexos.url(`${TENANT}/nfe/1.xml`, 999999);
    assert.equal(sb.assinados[1].s, 3600);
    await assert.rejects(() => win.AW.anexos.url('99999999-0000-0000-0000-000000000000/nfe/1.xml'), /outra empresa/);
});

test('anexos: sem a 010 fica indisponível e nada é enviado', async () => {
    const { win, sb } = abrir({ erroVersao: { code: 'PGRST202', message: 'Could not find the function public.aw_documentos_versao' } });
    assert.equal(await win.AW.anexos.detectar(), false);
    assert.equal(win.AW.anexos.disponivel(), false);
    await assert.rejects(() => win.AW.anexos.enviar('nfe', 'x', { nome: 'a.xml' }), (e) => e.codigo === 'indisponivel');
    assert.equal(sb.enviados.length, 0);
});

test('anexos: demonstração e somente leitura não enviam', async () => {
    const demo = abrir({ demo: true });
    assert.equal(demo.win.AW.anexos.disponivel(), false);
    await assert.rejects(() => demo.win.AW.anexos.enviar('nfe', 'x'), /demonstra/);
    const ro = abrir({ podeGravar: false });
    await ro.win.AW.anexos.detectar();
    await assert.rejects(() => ro.win.AW.anexos.enviar('nfe', 'x'), (e) => e.codigo === 'somente_leitura');
    assert.equal(ro.sb.enviados.length, 0);
});

test('anexos: erro de permissão do Storage vira mensagem em pt-BR', async () => {
    const { win } = abrir({ erroUpload: 'new row violates row-level security policy' });
    await assert.rejects(() => win.AW.anexos.enviar('nfe', 'x', { nome: 'a.xml' }), (e) => e.codigo === 'sem_permissao' && /permissão/.test(e.message));
});

test('anexos: as funções antigas das fotos continuam', () => {
    const { win } = abrir();
    assert.equal(typeof win.AW.anexos.upload, 'function');
    assert.equal(typeof win.AW.anexos.sweepAll, 'function');
    assert.equal(win.AW.anexos.isStorageUrl('https://x.supabase.co/storage/v1/object/public/anexos/a/b.jpg'), true);
});
