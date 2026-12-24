// Tarefas agendadas do tópico AVISOS (despachadas por api/sistema.js?r=cron).
//   avisos.sla   (sempre): chamados com prazo vencido, compras paradas há mais de
//                24 h e mapas com divergência viram aviso (public.avisos_varrer, 016).
//   avisos.email (sempre): manda por e-mail os avisos ainda não lidos de quem quer
//                e-mail, um e-mail por pessoa (avisos_email_pendentes / avisos_email_marcar).
// Sem a 016 as duas só respondem "016 não aplicada".
// Para testes: executar({ sb, agora, env, log, enviarEmail }) aceita um enviarEmail falso.
// Desenvolvido por Caio Victor Rodrigues.

const semMigracao = (err) => !!err && (['PGRST202', 'PGRST205', '42883', '42P01', '42703'].includes(err.code)
    || /could not find the (function|table)|does not exist|schema cache/i.test(String(err.message || '')));

async function carregarEnviar() {
    // caminho literal: a Vercel só empacota import() com texto fixo
    try {
        const m = await import('../_lib/email.js');
        if (m && typeof m.enviarEmail === 'function') return m.enviarEmail;
    } catch (e) { /* sem o módulo de e-mail */ }
    return null;
}

export const tarefas = [
    {
        nome: 'avisos.sla',
        quando: 'sempre',
        async executar({ sb, agora = new Date() }) {
            const { data, error } = await sb.rpc('avisos_varrer', { p_agora: new Date(agora).toISOString() });
            if (error) {
                if (semMigracao(error)) return { ok: true, resumo: '016 não aplicada' };
                return { ok: false, resumo: error.message };
            }
            const d = data || {};
            return { ok: true, resumo: `${d.chamados || 0} chamado(s), ${d.compras || 0} compra(s) e ${d.mapas || 0} mapa(s) avisados em ${d.empresas || 0} empresa(s)` };
        },
    },
    {
        nome: 'avisos.email',
        quando: 'sempre',
        async executar({ sb, env = process.env, log = () => {}, enviarEmail = null }) {
            const { data, error } = await sb.rpc('avisos_email_pendentes', { p_limite: 500 });
            if (error) {
                if (semMigracao(error)) return { ok: true, resumo: '016 não aplicada' };
                return { ok: false, resumo: error.message };
            }
            const linhas = Array.isArray(data) ? data : [];
            if (!linhas.length) return { ok: true, resumo: 'nenhum e-mail pendente' };
            const enviar = enviarEmail || await carregarEnviar();
            if (!enviar) return { ok: false, resumo: 'biblioteca de e-mail não encontrada' };
            const grupos = new Map();
            linhas.forEach((l) => {
                const k = l.tenant_id + '|' + l.usuario_id;
                if (!grupos.has(k)) grupos.set(k, { tenantId: l.tenant_id, email: l.email, nome: l.nome, empresa: l.empresa, avisos: [] });
                grupos.get(k).avisos.push(l);
            });
            let enviados = 0, falhas = 0;
            const marcar = [];
            for (const g of grupos.values()) {
                const r = await enviar({
                    tipo: 'avisos.resumo', para: g.email, tenantId: g.tenantId,
                    dados: { nome: g.nome, empresa: g.empresa, appUrl: env.APP_URL || '',
                        avisos: g.avisos.map((a) => ({ titulo: a.titulo, texto: a.texto, link: a.link, criado_em: a.criado_em })) }
                }, { sb, env });
                // "registrado" = sem provedor de e-mail configurado: conta como tratado (não repete a cada 5 min)
                if (r && (r.status === 'enviado' || r.status === 'registrado')) { enviados++; marcar.push(...g.avisos.map((a) => a.id)); }
                else { falhas++; log('falha no e-mail de avisos', g.email.replace(/^(.).*@/, '$1***@'), r && r.erro); }
            }
            if (marcar.length) {
                const m = await sb.rpc('avisos_email_marcar', { p_ids: marcar });
                if (m.error) return { ok: false, resumo: 'e-mails saíram mas não consegui marcar: ' + m.error.message };
            }
            return { ok: falhas === 0, resumo: `${enviados} e-mail(s) com ${marcar.length} aviso(s)${falhas ? `, ${falhas} falha(s)` : ''}` };
        },
    },
];
