import { cargaPesada, liquidoKg, progressoColheita, resumoColheita } from './colheita';
import type { Amostra, AmostraColheita, Carga, Coleta, Talhao } from './tipos';

/**
 * Máquinas da colheita (Cottica & Grisuk): cobradas por hectare colhido. A forma de colher muda conforme o dia:
 * só a colhedora (R$ 650/ha) ou colhedora com cortadeira e enleirador (R$ 850/ha); a compactação com trator
 * (R$ 150/ha) entra em toda a área. A fatura sai quando a colheita do talhão termina e vence 10 dias depois.
 */
export const PRESTADOR_MAQUINAS = 'Cottica & Grisuk';
export type FormaColher = 'colhedora' | 'conjunto';
export const FORMAS_COLHER: { forma: FormaColher; rotulo: string; curto: string; porHa: number }[] = [
  { forma: 'colhedora', rotulo: 'Colhedora', curto: 'Colhedora', porHa: 650 },
  { forma: 'conjunto', rotulo: 'Colhedora, cortadeira e enleirador', curto: 'Colh. + cort. + enl.', porHa: 850 },
];
/** No dia em que se colheu das duas maneiras: parte da área só com a colhedora, o resto com o conjunto. */
export type FormaDia = FormaColher | 'ambas';
export const PCT_COLHEDORA_PADRAO = 50;
export const COMPACTACAO_POR_HA = 150;
export const DIAS_PAGAMENTO = 10;

export interface ConfigMaquinas {
  /** Forma de colher por talhão e dia (AAAA-MM-DD). */
  formas: Record<string, Record<string, FormaDia>>;
  /** Dias colhidos das duas maneiras: % da área do dia só com a colhedora (padrão 50%), por talhão e dia. */
  pctColhedora?: Record<string, Record<string, number>>;
  /** Dias em que o trator de compactação não trabalhou, por talhão (o padrão é trabalhar). */
  semCompactacao?: Record<string, Record<string, true>>;
  /** Faturas pagas, por talhão. */
  pagas: Record<string, { data: string; valor: number; nota?: string }>;
}

export interface DiaMaquinas {
  dia: string;
  /** Massa verde do dia (t). */
  t: number;
  /** Área colhida no dia (ha): a área colhida do talhão repartida pela massa verde de cada dia. */
  ha: number;
  forma: FormaDia | null;
  /** Das duas maneiras: % da área do dia só com a colhedora; o resto com colhedora, cortadeira e enleirador. */
  pctColhedora: number | null;
  /** Colheita do dia (ha × preço da forma); null sem a forma de colher. */
  colheita: number | null;
  /** O trator de compactação trabalhou no dia (padrão). */
  trator: boolean;
  compactacao: number;
}

export interface FaturaMaquinas {
  talhao: Talhao;
  dias: DiaMaquinas[];
  /** Área colhida (ha): a do talhão quando finalizado; senão a estimada; null sem como estimar. */
  areaHa: number | null;
  finalizada: boolean;
  /** Último dia com carga (fim da colheita, quando finalizada). */
  fim: string | null;
  /** Data de pagamento: fim + 10 dias (só finalizada). */
  vencimento: string | null;
  colheita: number;
  compactacao: number;
  total: number;
  /** Dias sem a forma de colher: o total ainda não está completo. */
  semForma: number;
  situacao: 'em colheita' | 'a vencer' | 'vencida' | 'paga';
  paga: ConfigMaquinas['pagas'][string] | null;
}

const centavos = (v: number) => Math.round(v * 100) / 100;

export function somarDias(iso: string, n: number): string {
  const d = new Date(`${iso}T12:00:00`);
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export const precoDaForma = (f: FormaColher) => FORMAS_COLHER.find((x) => x.forma === f)!.porHa;

export function faturasMaquinas(
  talhoes: Talhao[],
  cargas: Carga[],
  coletas: Coleta[],
  porColeta: Map<string, Amostra[]>,
  amostrasColheita: AmostraColheita[],
  config: ConfigMaquinas,
  hojeIso: string,
): FaturaMaquinas[] {
  const resumo = resumoColheita(talhoes, cargas, coletas, porColeta, amostrasColheita);
  const faturas: FaturaMaquinas[] = [];
  for (const a of resumo.porTalhao.values()) {
    const pesadas = a.cargas.filter(cargaPesada);
    if (!pesadas.length) continue;
    const t = a.talhao;
    const pct = progressoColheita(a);
    const areaHa = pct == null ? null : (pct / 100) * t.areaHa;
    const porDia = new Map<string, number>();
    for (const c of pesadas) porDia.set(c.saidaEm.slice(0, 10), (porDia.get(c.saidaEm.slice(0, 10)) ?? 0) + liquidoKg(c)! / 1000);
    const tTotal = [...porDia.values()].reduce((s, v) => s + v, 0);
    const formas = config.formas[t.id] ?? {};
    const semTrator = config.semCompactacao?.[t.id] ?? {};
    const pcts = config.pctColhedora?.[t.id] ?? {};
    const dias: DiaMaquinas[] = [...porDia.entries()]
      .sort((x, y) => x[0].localeCompare(y[0]))
      .map(([dia, tDia]) => {
        const ha = areaHa == null || !tTotal ? 0 : (areaHa * tDia) / tTotal;
        const forma = formas[dia] ?? null;
        const trator = !semTrator[dia];
        const pctColhedora = forma === 'ambas' ? Math.min(100, Math.max(0, pcts[dia] ?? PCT_COLHEDORA_PADRAO)) : null;
        const colheita = !forma
          ? null
          : forma === 'ambas'
            ? ha * (pctColhedora! / 100) * precoDaForma('colhedora') + ha * (1 - pctColhedora! / 100) * precoDaForma('conjunto')
            : ha * precoDaForma(forma);
        return { dia, t: tDia, ha, forma, pctColhedora, colheita, trator, compactacao: trator ? ha * COMPACTACAO_POR_HA : 0 };
      });
    const colheita = centavos(dias.reduce((s, d) => s + (d.colheita ?? 0), 0));
    const compactacao = centavos(dias.reduce((s, d) => s + d.compactacao, 0));
    const fim = dias[dias.length - 1].dia;
    const finalizada = a.finalizada;
    const vencimento = finalizada ? somarDias(fim, DIAS_PAGAMENTO) : null;
    const paga = config.pagas[t.id] ?? null;
    faturas.push({
      talhao: t,
      dias,
      areaHa,
      finalizada,
      fim: finalizada ? fim : null,
      vencimento,
      colheita,
      compactacao,
      total: centavos(colheita + compactacao),
      semForma: areaHa == null ? 0 : dias.filter((d) => !d.forma).length,
      situacao: paga ? 'paga' : !finalizada ? 'em colheita' : vencimento! < hojeIso ? 'vencida' : 'a vencer',
      paga,
    });
  }
  // finalizadas primeiro, pelo vencimento; depois as em colheita, pela primeira carga
  return faturas.sort(
    (x, y) => Number(y.finalizada) - Number(x.finalizada) || (x.vencimento ?? x.dias[0].dia).localeCompare(y.vencimento ?? y.dias[0].dia) || x.talhao.nome.localeCompare(y.talhao.nome),
  );
}

export interface TotaisMaquinas {
  areaHa: number;
  /** Faturado (talhões finalizados) ainda não pago. */
  aPagar: number;
  vencido: number;
  pago: number;
  /** Acumulado dos talhões em colheita (ainda não faturado). */
  emColheita: number;
}

export function totaisMaquinas(faturas: FaturaMaquinas[]): TotaisMaquinas {
  const r: TotaisMaquinas = { areaHa: 0, aPagar: 0, vencido: 0, pago: 0, emColheita: 0 };
  for (const f of faturas) {
    r.areaHa += f.areaHa ?? 0;
    if (f.situacao === 'paga') r.pago += f.paga!.valor;
    else if (f.situacao === 'em colheita') r.emColheita += f.total;
    else {
      r.aPagar += f.total;
      if (f.situacao === 'vencida') r.vencido += f.total;
    }
  }
  return { areaHa: r.areaHa, aPagar: centavos(r.aPagar), vencido: centavos(r.vencido), pago: centavos(r.pago), emColheita: centavos(r.emColheita) };
}
