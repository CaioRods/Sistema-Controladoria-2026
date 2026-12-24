// Sankhya falso (e um Supabase mínimo) num servidor HTTP local, para testar
// api/sankhya.js sem rede e sem chave real.
//
//   const f = await sankhyaFalso();
//   f.url                     -> http://127.0.0.1:<porta> (use como SANKHYA_BASE_URL e SUPABASE_URL)
//   f.credenciais             -> { token, appkey, user, password } aceitas pelo /login
//   f.estado.tenant / .perfil -> o que o Supabase falso devolve em tenant_atual e profiles
//   f.estado.proxima          -> [{ http, corpo }] respostas forçadas para as próximas chamadas do gateway
//   f.estado.expirarSessao    -> true: a próxima chamada do gateway dá 401 (força novo login)
//   f.chamadas                -> [{ caminho, servico, corpo, cabecalhos }]
//   f.jwt(sub)                -> JWT HS256 assinado com f.segredoJwt (SUPABASE_JWT_SECRET)
//   await f.fechar()
//
// Respostas do gateway (formato do Sankhya):
//   CRUDServiceProvider.loadRecords -> entities com metadata.fields e entity f0, f1...
//   CACSP.incluirNota               -> responseBody.pk.NUNOTA
//   CRUDServiceProvider.saveRecord  -> responseBody.entities
// Desenvolvido por Caio Victor Rodrigues.
import http from 'node:http';
import crypto from 'node:crypto';

const b64url = (b) => Buffer.from(b).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');

export async function sankhyaFalso() {
    const credenciais = { token: 'tok-falso', appkey: 'app-falsa', user: 'usuario.falso', password: 'senha-falsa' };
    const segredoJwt = 'segredo-jwt-de-teste-' + crypto.randomBytes(8).toString('hex');
    const chamadas = [];
    const tokensValidos = new Set();
    let seq = 0;
    const estado = {
        tenant: { id: '00000000-0000-0000-0000-00000000000a', slug: 'wilson', nome: 'Empresa Teste', status: 'ativo', padrao: true, modulos: ['*'], podeGravar: true, isSuperAdmin: false },
        perfil: { id: null, username: 'admin', role: 'admin', sector: 'recebimento', active: true },
        proxima: [],
        expirarSessao: false
    };

    const json = (res, st, obj) => { res.writeHead(st, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };

    const srv = http.createServer((req, res) => {
        let corpo = '';
        req.on('data', (c) => { corpo += c; });
        req.on('end', () => {
            const u = new URL(req.url, 'http://x');
            const reg = { caminho: u.pathname, servico: u.searchParams.get('serviceName'), corpo, cabecalhos: req.headers };
            chamadas.push(reg);

            // ---- Supabase mínimo (getContext) ----
            if (u.pathname === '/rest/v1/profiles') return json(res, 200, [Object.assign({}, estado.perfil, { id: (u.searchParams.get('id') || '').replace(/^eq\./, '') })]);
            if (u.pathname === '/rest/v1/rpc/tenant_atual') return json(res, 200, estado.tenant);
            if (u.pathname.startsWith('/rest/v1/')) return json(res, 404, { code: 'PGRST205', message: 'Could not find the table' });

            // ---- Sankhya ----
            if (u.pathname === '/login') {
                const h = req.headers;
                if (h.token !== credenciais.token || h.appkey !== credenciais.appkey || h.username !== credenciais.user || h.password !== credenciais.password) {
                    return json(res, 401, { error: { descricao: 'Credenciais inválidas' } });
                }
                const t = 'BT-' + (++seq);
                tokensValidos.add(t);
                return json(res, 200, { bearerToken: t, error: null });
            }
            if (u.pathname === '/authenticate') return json(res, 401, { error: 'oauth não configurado no falso' });
            if (u.pathname === '/gateway/v1/mge/service.sbr') {
                const auth = String(req.headers.authorization || '').replace(/^Bearer /, '');
                if (estado.expirarSessao) { estado.expirarSessao = false; tokensValidos.delete(auth); }
                if (!tokensValidos.has(auth)) return json(res, 401, { status: '3', statusMessage: 'Não autorizado.' });
                if (estado.proxima.length) { const p = estado.proxima.shift(); return json(res, p.http || 200, p.corpo || {}); }
                let pedido = {};
                try { pedido = JSON.parse(corpo || '{}'); } catch { return json(res, 400, { status: '0', statusMessage: 'JSON inválido' }); }
                const servico = u.searchParams.get('serviceName');
                if (servico === 'CRUDServiceProvider.loadRecords') {
                    const ent = pedido.requestBody && pedido.requestBody.dataSet && pedido.requestBody.dataSet.rootEntity;
                    return json(res, 200, {
                        serviceName: servico, status: '1', pendingPrinting: 'false',
                        responseBody: { entities: { total: '1', hasMoreResult: 'false', offsetPage: '0', offset: '0',
                            metadata: { fields: { field: [{ name: 'CODPARC' }, { name: 'NOMEPARC' }] } },
                            entity: { f0: { $: '10' }, f1: { $: ent === 'Parceiro' ? 'FORNECEDOR TESTE LTDA' : 'ITEM' } } } }
                    });
                }
                if (servico === 'CACSP.incluirNota') {
                    return json(res, 200, { serviceName: servico, status: '1', responseBody: { pk: { NUNOTA: { $: String(9000 + seq) } } } });
                }
                if (servico === 'CRUDServiceProvider.saveRecord') {
                    return json(res, 200, { serviceName: servico, status: '1', responseBody: { entities: { entity: { CODPARC: { $: '11' } } } } });
                }
                return json(res, 200, { serviceName: servico, status: '0', statusMessage: 'Serviço desconhecido no falso' });
            }
            json(res, 404, { erro: 'rota desconhecida no falso: ' + u.pathname });
        });
    });
    await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
    const url = 'http://127.0.0.1:' + srv.address().port;

    const jwt = (sub = crypto.randomUUID()) => {
        const h = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
        const p = b64url(JSON.stringify({ sub, role: 'authenticated', email: 'teste@exemplo.com', exp: Math.floor(Date.now() / 1000) + 3600 }));
        const s = b64url(crypto.createHmac('sha256', segredoJwt).update(h + '.' + p).digest());
        return h + '.' + p + '.' + s;
    };

    return {
        url, credenciais, segredoJwt, estado, chamadas, jwt,
        gateway: () => chamadas.filter((c) => c.caminho === '/gateway/v1/mge/service.sbr'),
        logins: () => chamadas.filter((c) => c.caminho === '/login'),
        fechar: () => new Promise((ok) => srv.close(() => ok()))
    };
}
