// Tarefas agendadas dos AVISOS (api/_tarefas/avisos.js) com Supabase falso,
// relógio injetado e e-mail em modo "só registra"; e o modelo de e-mail.
// Desenvolvido por Caio Victor Rodrigues.
import test from 'node:test';
import assert from 'node:assert/strict';
import { tarefas } from '../api/_tarefas/avisos.js';
import { modelos } from '../api/_lib/email-modelos/avisos.js';

const tarefa = (n) => tarefas.find((t) => t.nome === n);
function sbFalso(respostas) {
    const chamadas = [];
    return {
        chamadas,
        async rpc(nome, params) { chamadas.push({ nome, params }); const r = respostas[nome]; return typeof r === 'function' ? r(params) : (r || { data: null, error: null }); },
        from() { return { insert: async () => ({}) }; }
    };
}

test('contrato: duas tarefas "sempre"', () => {
    assert.deepEqual(tarefas.map((t) => [t.nome, t.quando]), [['avisos.sla', 'sempre'], ['avisos.email', 'sempre']]);
});

test('avisos.sla passa o relógio injetado e resume', async () => {
    const sb = sbFalso({ avisos_varrer: { data: { empresas: 2, chamados: 1, compras: 3, mapas: 0 }, error: null } });
    const agora = new Date('2026-12-23T15:00:00Z');
    const r = await tarefa('avisos.sla').executar({ sb, agora, env: {}, log() {} });
    assert.equal(r.ok, true);
    assert.equal(sb.chamadas[0].params.p_agora, agora.toISOString());
    assert.match(r.resumo, /1 chamado.*3 compra/);
});

test('sem a 016: as duas tarefas só avisam', async () => {
    const erro = { data: null, error: { code: 'PGRST202', message: 'Could not find the function' } };
    const sb = sbFalso({ avisos_varrer: erro, avisos_email_pendentes: erro });
    for (const n of ['avisos.sla', 'avisos.email']) {
        const r = await tarefa(n).executar({ sb, agora: new Date(), env: {}, log() {} });
        assert.deepEqual(r, { ok: true, resumo: '016 não aplicada' });
    }
});

test('avisos.email agrupa por pessoa, manda um e-mail e marca', async () => {
    const pend = [
        { id: 1, tenant_id: 't1', empresa: 'Wilson', usuario_id: 'u1', email: 'ana@exemplo.com.br', nome: 'Ana', tipo: 'chamado.sla', titulo: 'Chamado nº 3 com prazo vencido', texto: 'Esteira', link: 'chamados', criado_em: '2026-12-23T13:00:00Z' },
        { id: 2, tenant_id: 't1', empresa: 'Wilson', usuario_id: 'u1', email: 'ana@exemplo.com.br', nome: 'Ana', tipo: 'compra.aprovar', titulo: 'Compra nº 7', texto: '', link: 'requisicoes', criado_em: '2026-12-23T13:05:00Z' },
        { id: 3, tenant_id: 't1', empresa: 'Wilson', usuario_id: 'u2', email: 'bia@exemplo.com.br', nome: 'Bia', tipo: 'nota.divergente', titulo: 'NF 5', texto: '', link: 'portal-xml', criado_em: '2026-12-23T13:06:00Z' },
        { id: 4, tenant_id: 't1', empresa: 'Wilson', usuario_id: 'u3', email: 'cai@exemplo.com.br', nome: 'Cai', tipo: 'nota.divergente', titulo: 'NF 6', texto: '', link: 'portal-xml', criado_em: '2026-12-23T13:06:00Z' }
    ];
    const sb = sbFalso({ avisos_email_pendentes: { data: pend, error: null }, avisos_email_marcar: (p) => ({ data: p.p_ids.length, error: null }) });
    const enviados = [];
    const enviarEmail = async (msg) => { enviados.push(msg); return { status: msg.para.startsWith('cai') ? 'erro' : 'registrado', erro: msg.para.startsWith('cai') ? 'falhou' : null }; };
    const r = await tarefa('avisos.email').executar({ sb, agora: new Date(), env: { APP_URL: 'https://app.exemplo.com.br' }, log() {}, enviarEmail });
    assert.equal(enviados.length, 3, 'um e-mail por pessoa');
    assert.equal(enviados[0].tipo, 'avisos.resumo');
    assert.equal(enviados[0].dados.avisos.length, 2);
    assert.equal(enviados[0].dados.appUrl, 'https://app.exemplo.com.br');
    const marcar = sb.chamadas.find((c) => c.nome === 'avisos_email_marcar');
    assert.deepEqual(marcar.params.p_ids, [1, 2, 3], 'com erro não marca (tenta de novo)');
    assert.equal(r.ok, false);
    assert.match(r.resumo, /2 e-mail\(s\) com 3 aviso\(s\), 1 falha/);
});

test('avisos.email sem pendências não chama o e-mail', async () => {
    const sb = sbFalso({ avisos_email_pendentes: { data: [], error: null } });
    let chamou = false;
    const r = await tarefa('avisos.email').executar({ sb, env: {}, log() {}, enviarEmail: async () => { chamou = true; } });
    assert.equal(chamou, false);
    assert.equal(r.resumo, 'nenhum e-mail pendente');
});

test('modelo avisos.resumo: escape, link seguro e texto puro', () => {
    const m = modelos['avisos.resumo']({ nome: 'Ana <b>', empresa: 'X & Y', appUrl: 'javascript:alert(1)', avisos: [{ titulo: 'NF <script>', texto: 'a&b', criado_em: '2026-12-23T13:00:00Z' }] });
    assert.match(m.assunto, /NF <script>/, 'assunto é texto puro');
    assert.ok(!m.html.includes('<script>'), 'HTML escapado');
    assert.match(m.html, /NF &lt;script&gt;/);
    assert.ok(!m.html.includes('javascript:'), 'link perigoso descartado');
    assert.match(m.texto, /23\/12 10:00/, 'hora de Brasília');
    const v = modelos['avisos.resumo']({ appUrl: 'https://app.exemplo.com.br/', avisos: [{ titulo: 'a' }, { titulo: 'b' }] });
    assert.match(v.assunto, /^2 avisos pendentes/);
    assert.match(v.html, /href="https:\/\/app\.exemplo\.com\.br\/pages\/home\.html"/);
});
