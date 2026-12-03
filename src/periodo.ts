/** Período de datas "AAAA-MM-DD" (inclusive). */
export interface Periodo {
  de: string;
  ate: string;
}

/** Meses ("AAAA-MM") que o período toca. */
export function mesesDoPeriodo(p: Periodo): string[] {
  const r: string[] = [];
  let [a, m] = p.de.slice(0, 7).split('-').map(Number);
  const fim = p.ate.slice(0, 7);
  for (let i = 0; i < 120; i++) {
    const am = `${a}-${String(m).padStart(2, '0')}`;
    if (am > fim) break;
    r.push(am);
    m++;
    if (m > 12) { m = 1; a++; }
  }
  return r;
}

/** Diesel do caminhão no período: soma dos meses que o período toca (null se nenhum lançado). */
export function dieselNoPeriodo(diesel: Record<string, Record<string, number>>, placa: string, p: Periodo): number | null {
  const vals = mesesDoPeriodo(p).map((m) => diesel[m]?.[placa]).filter((v): v is number => typeof v === 'number');
  return vals.length ? vals.reduce((s, v) => s + v, 0) : null;
}

/** Último dia do mês "AAAA-MM". */
export function fimDoMes(am: string): string {
  const [a, m] = am.split('-').map(Number);
  return `${am}-${String(new Date(a, m, 0).getDate()).padStart(2, '0')}`;
}

const DATA = /^\d{4}-\d{2}-\d{2}$/;

/** Período a partir de "mes=AAAA-MM" ou "de=AAAA-MM-DD&ate=AAAA-MM-DD"; devolve o erro em texto. */
export function periodoDosParametros(q: { mes?: string | null; de?: string | null; ate?: string | null }): Periodo | { erro: string } {
  if (q.mes) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(q.mes)) return { erro: 'mes deve ser AAAA-MM (ex.: 2026-11).' };
    return { de: `${q.mes}-01`, ate: fimDoMes(q.mes) };
  }
  if (!q.de || !q.ate) return { erro: 'Informe mes=AAAA-MM ou de=AAAA-MM-DD e ate=AAAA-MM-DD.' };
  if (!DATA.test(q.de) || !DATA.test(q.ate)) return { erro: 'de e ate devem ser AAAA-MM-DD.' };
  if (q.de > q.ate) return { erro: 'de não pode ser depois de ate.' };
  return { de: q.de, ate: q.ate };
}
