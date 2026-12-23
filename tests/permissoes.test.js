// Perfis e permissões (AW.perm) — matriz igual à da 007, regras e ponte do chat.
// Roda com: node --test tests/permissoes.test.js   (AW_ROOT = raiz do projeto, opcional)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = process.env.AW_ROOT || path.join(__dirname, '..');
const JS = fs.readFileSync(path.join(ROOT, 'frontend/js/erp-permissoes.js'), 'utf8');
const SQL = fs.readFileSync(path.join(ROOT, 'supabase/migrations/007_seguranca.sql'), 'utf8');

function carregar(extra) {
    const win = Object.assign({ AW: {}, console, setTimeout, clearTimeout, setInterval, clearInterval, Promise }, extra || {});
    win.window = win; win.globalThis = win;
    vm.runInNewContext(JS, win);
    return win;
}

test('matriz padrão do navegador é igual à aw_perfis_padrao() da 007', () => {
    const js = JS.split('/* PERFIS_PADRAO_INICIO */')[1].split('/* PERFIS_PADRAO_FIM */')[0];
    const objJs = vm.runInNewContext('(' + js.replace(/^\s*const PERFIS_PADRAO =/, '').replace(/;\s*$/, '') + ')');
    const sqlTxt = SQL.split('$json$')[1];
    const objSql = JSON.parse(sqlTxt);
    assert.deepStrictEqual(Object.keys(objJs).sort(), Object.keys(objSql).sort());
    Object.keys(objJs).forEach(k => assert.deepStrictEqual([...objJs[k]].sort(), [...objSql[k]].sort(), 'perfil ' + k));
});

test('perfil derivado do cargo/setor (igual a aw_perfil_derivado)', () => {
    const P = carregar().AW.perm;
    assert.strictEqual(P.perfilDerivado('admin', 'x', ''), 'administrador');
    assert.strictEqual(P.perfilDerivado('Encarregado', 'recebimento', ''), 'encarregado');
    assert.strictEqual(P.perfilDerivado('user', 'conferencia', ''), 'conferente');
    assert.strictEqual(P.perfilDerivado('user', 'conferente', 'MANUT'), 'manutencao');
    assert.strictEqual(P.perfilDerivado('user', 'conferente', 'LAB'), 'qualidade');
    assert.strictEqual(P.perfilDerivado('user', 'Balança', ''), 'balanca');
    assert.strictEqual(P.perfilDerivado('user', 'Expedição', ''), 'expedicao');
    assert.strictEqual(P.perfilDerivado('user', 'qualquer', ''), 'conferente');
});

test('curingas e ações equivalentes', () => {
    const P = carregar().AW.perm;
    assert.ok(P.concede(['patio.*'], 'patio.excluir'));
    assert.ok(P.concede(['*.ver'], 'financeiro.ver'));
    assert.ok(!P.concede(['*.ver'], 'financeiro.aprovar'));
    assert.ok(P.concedeAcao(['chamados.criar'], 'chamados.abrir'));
    assert.ok(P.concedeAcao(['chamados.editar'], 'chamados.atender'));
    assert.ok(!P.concedeAcao(['chamados.ver'], 'chamados.atender'));
});

test('sem perfil escolhido valem as permissões antigas; com perfil vale a matriz', () => {
    const win = carregar();
    const P = win.AW.perm;
    const conf = { username: 'joao', role: 'user', sector: 'conferente' };
    const rec = { username: 'ana', role: 'user', sector: 'recebimento' };
    win.usersData = [Object.assign({}, conf), Object.assign({}, rec)];
    win.awResolverPermissoesLegadas = (u) => ({ canDeleteTruck: u.sector === 'recebimento', canSignMap: u.sector === 'conferente' });
    assert.strictEqual(P.pode('patio', 'excluir', conf), false);
    assert.strictEqual(P.pode('patio', 'excluir', rec), true);
    assert.strictEqual(P.pode('mapas', 'assinar', conf), true);
    assert.strictEqual(P.pode('mapas', 'tratar', conf), false);
    assert.strictEqual(P.pode('mapas', 'tratar', rec), true);
    assert.strictEqual(P.pode('mapas', 'desbloquear', rec), false);
    // perfil escolhido
    win.usersData[0].perfil = 'diretoria';
    assert.strictEqual(P.pode('patio', 'ver', conf), true);
    assert.strictEqual(P.pode('mapas', 'assinar', conf), false);
    // perfil personalizado salvo
    win.awPerfisData = [{ id: 'diretoria', perms: ['patio.ver', 'patio.excluir'] }];
    assert.strictEqual(P.pode('patio', 'excluir', conf), true);
    assert.strictEqual(P.pode('mapas', 'ver', conf), false);
    // administrador sempre pode
    assert.strictEqual(P.pode('seguranca', 'editar', { username: 'admin', role: 'admin' }), true);
});

test('plano da empresa e somente leitura', () => {
    const win = carregar();
    const P = win.AW.perm;
    const adm = { username: 'admin', role: 'admin' };
    win.AWTenant = { temModulo: (id) => id !== 'qualidade', podeGravar: () => true };
    assert.strictEqual(P.pode('qualidade', 'ver', adm), false);
    assert.strictEqual(P.pode('patio', 'ver', adm), true);
    win.AWTenant.podeGravar = () => false;
    assert.strictEqual(P.pode('patio', 'criar', adm), false);
    assert.strictEqual(P.pode('patio', 'ver', adm), true);
});

test('telas: podeVer devolve undefined para o que não é do catálogo', () => {
    const win = carregar();
    const P = win.AW.perm;
    const conf = { username: 'joao', role: 'user', sector: 'conferente' };
    win.loggedUser = conf;
    assert.strictEqual(P.podeVer('tela-desconhecida'), undefined);
    assert.strictEqual(P.podeVer('admin'), false);
    assert.strictEqual(P.podeVer('perfil'), true);
    P.registrar('chamados', { titulo: 'Chamados', acoes: ['ver', 'abrir', 'atender'], views: ['chamados'] });
    assert.strictEqual(P.podeVer('chamados'), true);
    assert.ok(P.catalogo().find(m => m.id === 'chamados').acoes.includes('atender'));
});

test('a 007 é idempotente na forma: begin/commit e verificação no fim', () => {
    assert.match(SQL, /^begin;/m);
    assert.match(SQL, /^commit;/m);
    assert.ok(SQL.lastIndexOf('commit;') < SQL.lastIndexOf('select'), 'consulta de verificação depois do commit');
    assert.ok(!/create table (?!if not exists)/i.test(SQL), 'create table sempre com if not exists');
});
