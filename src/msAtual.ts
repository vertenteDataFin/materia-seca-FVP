import type { Amostra, AmostraColheita, Coleta } from './tipos';
import { resumoColeta } from './calc';
import { msColheitaPorTalhao } from './colheita';

/** MS atual de um talhão: a da amostragem mais recente com MS, de campo ou de caminhão. */
export interface MSAtual {
  msPct: number;
  /** Dia da amostragem ("AAAA-MM-DD"). */
  data: string;
  origem: 'campo' | 'caminhão';
  /** Nº de amostras de caminhão do dia (só origem caminhão). */
  n?: number;
}

/**
 * Por talhão, a MS da amostragem mais recente, considerando sempre as duas: a última coleta de campo com MS e o
 * último dia com amostras de caminhão com MS (média do dia). No mesmo dia, vale a do caminhão (é o que está entrando
 * no silo). Talhão sem nenhuma MS fica de fora.
 */
export function msAtualPorTalhao(coletas: Coleta[], porColeta: Map<string, Amostra[]>, amostrasColheita: AmostraColheita[]): Map<string, MSAtual> {
  const r = new Map<string, MSAtual>();
  for (const c of coletas) {
    const ms = resumoColeta(c, porColeta.get(c.id) ?? []).msPct;
    if (ms == null) continue;
    const atual = r.get(c.talhaoId);
    if (!atual || c.data > atual.data) r.set(c.talhaoId, { msPct: ms, data: c.data, origem: 'campo' });
  }
  for (const [talhaoId, m] of msColheitaPorTalhao(amostrasColheita)) {
    const dias = [...m.porDia.keys()].sort();
    const dia = dias[dias.length - 1];
    if (!dia) continue;
    const atual = r.get(talhaoId);
    if (!atual || dia >= atual.data) r.set(talhaoId, { msPct: m.porDia.get(dia)!.media, data: dia, origem: 'caminhão', n: m.porDia.get(dia)!.n });
  }
  return r;
}
