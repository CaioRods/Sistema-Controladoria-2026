// Tarefas agendadas da OPERACAO (despachadas por api/sistema.js?r=cron).
//   operacao.copia_diaria (diario): garante a cópia diária do app_data de todas as empresas
//     (public.app_data_snapshot, da 003/004) quando o pg_cron do Supabase não estiver ligado.
//     Se a cópia de hoje já existe, não faz nada.
//   operacao.projecao (sempre): conta os erros de projeção da 009 nas últimas 24 h
//     (aw_projecao_erros) para aparecer no resumo do cron; sem a 009, pula.
// Desenvolvido por Caio Victor Rodrigues.
import { semMigracao } from '../_lib/tenant.js';

const hojeBrasilia = (agora) => new Date(agora.getTime() - 3 * 3600000).toISOString().slice(0, 10);

export const tarefas = [
    {
        nome: 'operacao.copia_diaria',
        quando: 'diario',
        async executar({ sb, agora, log }) {
            const hoje = hojeBrasilia(agora);
            const { data, error } = await sb.from('app_data_snapshots').select('dia').eq('dia', hoje).limit(1);
            if (error) return { ok: false, resumo: 'não consegui ler as cópias: ' + error.message };
            if (data && data.length) return { ok: true, resumo: 'cópia de ' + hoje + ' já existe' };
            const r = await sb.rpc('app_data_snapshot');
            if (r.error) return { ok: false, resumo: 'falha na cópia: ' + r.error.message };
            log('cópia feita', JSON.stringify(r.data));
            return { ok: true, resumo: 'cópia de ' + hoje + ' feita' };
        },
    },
    {
        nome: 'operacao.projecao',
        quando: 'sempre',
        async executar({ sb, agora }) {
            const desde = new Date(agora.getTime() - 86400000).toISOString();
            const { count, error } = await sb.from('aw_projecao_erros').select('id', { count: 'exact', head: true }).gte('quando', desde);
            if (error) {
                if (semMigracao(error)) return { ok: true, resumo: '009 não aplicada' };
                return { ok: false, resumo: error.message };
            }
            return { ok: true, resumo: `${count || 0} erro(s) de projeção nas últimas 24 h` };
        },
    },
];
