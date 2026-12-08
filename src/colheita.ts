import { resumoColeta, teorMS } from './calc';
import { compararColetasDesc, type Amostra, type AreaInformada,type AmostraColheita, type Carga, type Coleta, type Talhao } from './tipos';

/**
 * Acompanhamento da colheita: as cargas pesadas de cada talhão, convertidas em área colhida pela
 * estimativa da última amostragem disponível.
 *
 * Conta em matéria seca: t MS entregue = Σ peso líquido × MS da carga (ou, sem ela, a MS da última
 * amostragem); área colhida = t MS entregue ÷ t MS/ha da amostragem. Enquanto as cargas usam a MS da
 * própria amostragem, isso dá o mesmo que massa verde ÷ t MV/ha; a MS da carga (quando amostrada na
 * colheita) corrige o efeito do emurchecimento, que deixa a carga mais leve que o capim em pé.
 */

/** Peso líquido da carga (kg); null enquanto não foi pesada (ou pesos inválidos). */
export function liquidoKg(c: Pick<Carga, 'pesoBrutoKg' | 'taraKg'>): number | null {
  const { pesoBrutoKg: b, taraKg: t } = c;
  if (b == null || t == null || !(b > 0) || t < 0 || b <= t) return null;
  return b - t;
}

/**
 * Limites de uma carga de verdade: os caminhões da silagem levam ~7 a 12 t (o maior visto, ~22 t).
 * Acima disso é erro de lançamento na balança (ex.: 30/11/2026, romaneio 12924, bruto 185.220 kg no
 * lugar de ~18.500 kg, lançado errado no Agro 1).
 */
export const LIQUIDO_MAX_KG = 30000;
export const BRUTO_MAX_KG = 60000;

/** Peso fora do possível para um caminhão (provável erro de digitação na balança). */
export function pesoSuspeito(c: Pick<Carga, 'pesoBrutoKg' | 'taraKg'>): boolean {
  const l = liquidoKg(c);
  return (l != null && l > LIQUIDO_MAX_KG) || (c.pesoBrutoKg != null && c.pesoBrutoKg > BRUTO_MAX_KG);
}

/**
 * Talhão já em colheita (tem carga) ou com a colheita finalizada: não precisa mais de amostragem de campo
 * (a estimativa dele passa a vir das cargas). Devolve o motivo, ou null se ainda pode ser amostrado.
 */
export function motivoSemAmostragem(t: Pick<Talhao, 'id' | 'colheitaFinalizadaEm'>, cargas: Pick<Carga, 'talhaoId'>[]): string | null {
  if (t.colheitaFinalizadaEm) return 'colheita finalizada';
  if (cargas.some((c) => c.talhaoId === t.id)) return 'em colheita';
  return null;
}

/** Talhões que ainda podem receber amostragem de campo (sem carga e sem colheita finalizada). */
export function talhoesParaAmostragem<T extends Pick<Talhao, 'id' | 'colheitaFinalizadaEm'>>(talhoes: T[], cargas: Pick<Carga, 'talhaoId'>[]): T[] {
  const comCarga = new Set(cargas.map((c) => c.talhaoId));
  return talhoes.filter((t) => !t.colheitaFinalizadaEm && !comCarga.has(t.id));
}

/** Carga já passou pela balança (com peso válido): está encerrada. */
export function cargaPesada(c: Pick<Carga, 'pesoBrutoKg' | 'taraKg'>): boolean {
  return liquidoKg(c) != null;
}

/** Estimativa usada para converter peso em área: a última coleta do talhão com produção (e, se houver, MS). */
export interface ReferenciaAmostragem {
  coletaId: string;
  data: string;
  tMVha: number;
  msPct: number | null;
  tMSha: number | null;
}

/** Amostragem do talhão que pode servir de estimativa (tem produção), com o nº de pontos. */
export interface OpcaoReferencia extends ReferenciaAmostragem {
  nPontos: number;
}

/** Coletas do talhão com produção, da mais recente para a mais antiga. */
export function amostragensDoTalhao(talhaoId: string, coletas: Coleta[], porColeta: Map<string, Amostra[]>): OpcaoReferencia[] {
  return coletas
    .filter((c) => c.talhaoId === talhaoId)
    .sort(compararColetasDesc)
    .map((c) => ({ c, r: resumoColeta(c, porColeta.get(c.id) ?? []) }))
    .filter(({ r }) => r.tMVha != null && r.tMVha > 0)
    .map(({ c, r }) => ({ coletaId: c.id, data: c.data, tMVha: r.tMVha!, msPct: r.msPct, tMSha: r.tMSha, nPontos: r.nPontos }));
}

/**
 * Estimativa do talhão: a coleta escolhida (coletaReferenciaId), se ainda tiver produção; senão a
 * última com MS aferida; se nenhuma tiver, a última com massa verde.
 */
export function referenciaDoTalhao(talhaoId: string, coletas: Coleta[], porColeta: Map<string, Amostra[]>, escolhida?: string | null): ReferenciaAmostragem | null {
  const opcoes = amostragensDoTalhao(talhaoId, coletas, porColeta);
  const ref = (escolhida && opcoes.find((o) => o.coletaId === escolhida)) || opcoes.find((o) => o.tMSha != null && o.tMSha > 0) || opcoes[0];
  return ref ? { coletaId: ref.coletaId, data: ref.data, tMVha: ref.tMVha, msPct: ref.msPct, tMSha: ref.tMSha } : null;
}

/** MS das amostras de caminhão (amostragem de colheita) de um talhão: média geral e por dia. */
export interface MSColheitaTalhao {
  /** Média simples das amostras com MS (%). */
  media: number;
  n: number;
  /** Por dia ("AAAA-MM-DD"): média e nº de amostras. */
  porDia: Map<string, { media: number; n: number }>;
}

/** Agrupa a MS das amostras de caminhão por talhão (só as que já têm o peso seco). */
export function msColheitaPorTalhao(amostras: AmostraColheita[]): Map<string, MSColheitaTalhao> {
  const soma = new Map<string, { s: number; n: number; dias: Map<string, { s: number; n: number }> }>();
  for (const a of amostras) {
    const ms = teorMS(a);
    if (ms == null) continue;
    const t = soma.get(a.talhaoId) ?? { s: 0, n: 0, dias: new Map() };
    t.s += ms;
    t.n++;
    const dia = a.coletadaEm.slice(0, 10);
    const d = t.dias.get(dia) ?? { s: 0, n: 0 };
    d.s += ms;
    d.n++;
    t.dias.set(dia, d);
    soma.set(a.talhaoId, t);
  }
  const r = new Map<string, MSColheitaTalhao>();
  for (const [id, t] of soma) {
    r.set(id, {
      media: t.s / t.n,
      n: t.n,
      porDia: new Map([...t.dias].map(([dia, d]) => [dia, { media: d.s / d.n, n: d.n }])),
    });
  }
  return r;
}

/**
 * MS (%) usada para uma carga: a informada na carga; senão a dos caminhões amostrados do talhão no mesmo dia;
 * senão a média dos caminhões do talhão; senão a da amostragem de campo.
 */
export function msDaCarga(c: Pick<Carga, 'msPct' | 'saidaEm'>, msCol: MSColheitaTalhao | null | undefined, ref: ReferenciaAmostragem | null): number | null {
  return c.msPct ?? msCol?.porDia.get(c.saidaEm.slice(0, 10))?.media ?? msCol?.media ?? ref?.msPct ?? null;
}

export interface AndamentoTalhao {
  talhao: Talhao;
  /** MS das amostras de caminhão do talhão (null sem amostragem de colheita com MS). */
  msColheita: MSColheitaTalhao | null;
  cargas: Carga[];
  /** Cargas que saíram do campo e ainda não foram pesadas. */
  pendentes: number;
  pesadas: number;
  /** Massa verde entregue (t, peso líquido da balança). */
  tMV: number;
  /** Matéria seca entregue (t); null sem MS (nem da carga nem da amostragem). */
  tMS: number | null;
  /** Massa verde (t) cuja MS veio das amostras de caminhão do mesmo dia. */
  tMVcomMSdoDia: number;
  ref: ReferenciaAmostragem | null;
  /** Área colhida estimada (ha); null sem amostragem de referência. */
  areaColhidaHa: number | null;
  /** % da área do talhão (pode passar de 100% se a amostragem subestimou). */
  pctColhida: number | null;
  /** Dias com carga pesada. */
  diasAtivos: number;
  /** Duração da colheita em dias corridos, do 1º ao último dia com carga pesada (contando os dois). */
  duracaoDias: number | null;
  /** Massa verde por dia de colheita (t/dia). */
  ritmoTdia: number | null;
  /** Dias de colheita que faltam, no ritmo atual. */
  diasRestantes: number | null;
  inicio: string | null;
  ultima: string | null;
  finalizada: boolean;
  /** Produtividade realizada (t MV/ha sobre a área do talhão): só faz sentido com a colheita finalizada. */
  tMVhaReal: number | null;
  /** De onde vem a área colhida: informada pelo setor agrícola (mais o que entrou depois) ou estimada pela amostragem. */
  fonteArea: 'informada' | 'amostragem' | null;
  /** Área colhida informada pelo setor agrícola, com a data. */
  informada: { ha: number; data: string } | null;
  /** Massa verde entregue até o fim do dia da área informada (t). */
  tMVateInformada: number | null;
  /** Produtividade da colheita (t MV/ha): entregue até a data ÷ área informada. */
  tMVhaColhido: number | null;
  /** Teto: produção estimada pela amostragem de campo no talhão todo (t MV). */
  producaoAmostragemT: number | null;
  /** Nova estimativa: produtividade da colheita × área do talhão (t MV); finalizada = o entregue. */
  producaoEstimadaT: number | null;
  /** Histórico das áreas informadas (em ordem de data), com a produtividade acumulada e a de cada período. */
  historicoArea: LinhaHistoricoArea[];
  /**
   * Estimativa usada para a área pela amostragem: t MN/ha do campo × MS dos caminhões amostrados na colheita
   * (quando houver; senão a MS do campo). null sem amostragem de referência.
   */
  estimativa: { tMVha: number; msPct: number | null; tMSha: number | null; fonteMS: 'caminhoes' | 'campo' | null } | null;
}

export interface LinhaHistoricoArea extends AreaInformada {
  /** Entregue até o fim do dia (t MV). */
  tMVate: number;
  /** Produtividade acumulada: entregue até a data ÷ área informada (t MV/ha). */
  tMVha: number | null;
  /** Desde a informação anterior: área a mais (ha), entregue no período (t) e produtividade do período (t/ha). */
  haPeriodo: number | null;
  tPeriodo: number | null;
  tMVhaPeriodo: number | null;
  /** Matéria seca entregue até o fim do dia (t MS, pela MS de cada carga: caminhões amostrados ou, na falta, o campo); null se faltar MS. */
  tMSate: number | null;
  /** Produtividade em matéria seca: MS entregue até a data ÷ área informada (t MS/ha). */
  tMSha: number | null;
  /** MS média do que entrou até a data (%), ponderada pelo peso. */
  msPctAte: number | null;
}

/** Áreas informadas do talhão, uma por data, em ordem de data (inclui a atual, se for de antes do histórico). */
export function areasInformadas(t: Pick<Talhao, 'areaColhidaInformada' | 'historicoAreaColhida'>): AreaInformada[] {
  const porData = new Map<string, AreaInformada>();
  for (const a of t.historicoAreaColhida ?? []) if (a.ha > 0) porData.set(a.data, a);
  const atual = t.areaColhidaInformada;
  if (atual && atual.ha > 0 && !porData.has(atual.data)) porData.set(atual.data, atual);
  return [...porData.values()].sort((a, b) => a.data.localeCompare(b.data));
}

/** Campos do talhão para gravar o histórico com uma área a mais (a mesma data é substituída) ou a menos. */
export function camposAreaInformada(
  t: Pick<Talhao, 'areaColhidaInformada' | 'historicoAreaColhida'>,
  mudanca: { incluir: AreaInformada } | { remover: string },
): Pick<Talhao, 'areaColhidaInformada' | 'historicoAreaColhida'> {
  let lista = areasInformadas(t);
  if ('incluir' in mudanca) lista = [...lista.filter((a) => a.data !== mudanca.incluir.data), mudanca.incluir];
  else lista = lista.filter((a) => a.data !== mudanca.remover);
  lista.sort((a, b) => a.data.localeCompare(b.data));
  return { historicoAreaColhida: lista, areaColhidaInformada: lista[lista.length - 1] ?? null };
}

export function andamentoTalhao(
  talhao: Talhao,
  cargas: Carga[],
  ref: ReferenciaAmostragem | null,
  msColheita: MSColheitaTalhao | null = null,
): AndamentoTalhao {
  const minhas = cargas.filter((c) => c.talhaoId === talhao.id);
  const pesadas = minhas.filter(cargaPesada);
  const tMV = pesadas.reduce((s, c) => s + liquidoKg(c)! / 1000, 0);

  // MS entregue: MS dos caminhões amostrados (colheita); a amostragem de campo só na falta deles.
  let tMS: number | null = 0;
  let tMVcomMSdoDia = 0;
  for (const c of pesadas) {
    const ms = msDaCarga(c, msColheita, ref);
    if (ms == null) { tMS = null; break; }
    tMS += (liquidoKg(c)! / 1000) * (ms / 100);
    if (c.msPct == null && msColheita?.porDia.has(c.saidaEm.slice(0, 10))) tMVcomMSdoDia += liquidoKg(c)! / 1000;
  }

  // Área colhida informada pelo setor agrícola: a produtividade real (entregue até aquela data ÷ ha)
  // estende a área com o que entrou depois e refaz a estimativa de produção do talhão.
  const entregueAte = (data: string) => pesadas.filter((c) => c.saidaEm.slice(0, 10) <= data).reduce((s, c) => s + liquidoKg(c)! / 1000, 0);
  const msEntregueAte = (data: string): number | null => {
    let s = 0;
    for (const c of pesadas) {
      if (c.saidaEm.slice(0, 10) > data) continue;
      const ms = msDaCarga(c, msColheita, ref);
      if (ms == null) return null;
      s += (liquidoKg(c)! / 1000) * (ms / 100);
    }
    return s;
  };
  const historicoArea: LinhaHistoricoArea[] = [];
  for (const a of areasInformadas(talhao)) {
    const tMVate = entregueAte(a.data);
    const tMSate = tMVate > 0 ? msEntregueAte(a.data) : null;
    const ant = historicoArea[historicoArea.length - 1];
    const haPeriodo = ant ? a.ha - ant.ha : null;
    const tPeriodo = ant ? tMVate - ant.tMVate : null;
    historicoArea.push({
      ...a,
      tMVate,
      tMVha: tMVate > 0 ? tMVate / a.ha : null,
      haPeriodo,
      tPeriodo,
      tMVhaPeriodo: haPeriodo && haPeriodo > 0 && tPeriodo != null ? tPeriodo / haPeriodo : null,
      tMSate,
      tMSha: tMSate != null ? tMSate / a.ha : null,
      msPctAte: tMSate != null && tMVate > 0 ? (tMSate / tMVate) * 100 : null,
    });
  }
  const inf = historicoArea.length ? historicoArea[historicoArea.length - 1] : null;
  const tMVateInformada = inf ? inf.tMVate : null;
  const tMVhaColhido = inf && tMVateInformada ? tMVateInformada / inf.ha : null;

  let areaColhidaHa: number | null = null;
  let fonteArea: AndamentoTalhao['fonteArea'] = null;
  // MS da estimativa: a dos caminhões amostrados na colheita (o ponto real de corte); sem eles, a do campo
  const msEst = msColheita ? msColheita.media : ref?.msPct ?? null;
  const estimativa: AndamentoTalhao['estimativa'] = ref
    ? { tMVha: ref.tMVha, msPct: msEst, tMSha: msEst != null ? (ref.tMVha * msEst) / 100 : null, fonteMS: msColheita ? 'caminhoes' : ref.msPct != null ? 'campo' : null }
    : null;
  if (inf) {
    areaColhidaHa = inf.ha + (tMVhaColhido ? (tMV - (tMVateInformada ?? 0)) / tMVhaColhido : 0);
    fonteArea = 'informada';
  } else if (ref) {
    areaColhidaHa = pesadas.length ? (tMS != null && estimativa?.tMSha ? tMS / estimativa.tMSha : tMV / ref.tMVha) : 0;
    fonteArea = 'amostragem';
  }
  const pctColhida = areaColhidaHa != null && talhao.areaHa > 0 ? (areaColhidaHa / talhao.areaHa) * 100 : null;

  const dias = new Set(pesadas.map((c) => c.saidaEm.slice(0, 10)));
  const diasAtivos = dias.size;
  const ritmoTdia = diasAtivos ? tMV / diasAtivos : null;
  const finalizada = !!talhao.colheitaFinalizadaEm;
  let diasRestantes: number | null = null;
  if (!finalizada && areaColhidaHa && diasAtivos && talhao.areaHa > 0) {
    const haPorDia = areaColhidaHa / diasAtivos;
    diasRestantes = Math.max(0, (talhao.areaHa - areaColhidaHa) / haPorDia);
  }
  const datas = minhas.map((c) => c.saidaEm).sort();
  const diasOrdenados = [...dias].sort();
  const duracaoDias = diasOrdenados.length
    ? Math.round((Date.parse(diasOrdenados[diasOrdenados.length - 1]) - Date.parse(diasOrdenados[0])) / 86_400_000) + 1
    : null;

  return {
    talhao,
    msColheita,
    cargas: minhas,
    pendentes: minhas.length - pesadas.length,
    pesadas: pesadas.length,
    tMV,
    tMS: pesadas.length ? tMS : null,
    tMVcomMSdoDia,
    ref,
    areaColhidaHa,
    pctColhida,
    diasAtivos,
    duracaoDias,
    ritmoTdia,
    diasRestantes,
    inicio: datas[0] ?? null,
    ultima: datas[datas.length - 1] ?? null,
    finalizada,
    tMVhaReal: talhao.areaHa > 0 && pesadas.length ? tMV / talhao.areaHa : null,
    fonteArea,
    estimativa,
    informada: inf ? { ha: inf.ha, data: inf.data } : null,
    historicoArea,
    tMVateInformada,
    tMVhaColhido,
    producaoAmostragemT: ref && talhao.areaHa > 0 ? ref.tMVha * talhao.areaHa : null,
    producaoEstimadaT: finalizada && pesadas.length ? tMV : tMVhaColhido && talhao.areaHa > 0 ? tMVhaColhido * talhao.areaHa : null,
  };
}

/** Data e hora local no formato do campo datetime-local ("AAAA-MM-DDTHH:mm"). */
export function agoraLocal(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** "14/11 07:30" */
export function fmtSaida(iso: string): string {
  const [data, hora] = iso.split('T');
  const [, m, d] = data.split('-');
  return `${d}/${m}${hora ? ` ${hora.slice(0, 5)}` : ''}`;
}

/** Placa normalizada para comparar: maiúsculas, sem espaço nem hífen ("abc-1d23" = "ABC1D23"). */
export function normalizarPlaca(placa?: string | null): string {
  return (placa ?? '').toUpperCase().replace(/[\s-]/g, '');
}

/**
 * Tara de cada caminhão (pela placa): a da pesagem mais recente daquela placa.
 * A tara é do caminhão, então a próxima carga dele já vem com ela.
 */
export function tarasPorPlaca(cargas: Carga[]): Map<string, number> {
  const ordem = cargas
    .filter((c) => c.taraKg != null && normalizarPlaca(c.placa))
    .sort((a, b) => (a.pesadoEm ?? a.saidaEm).localeCompare(b.pesadoEm ?? b.saidaEm));
  const m = new Map<string, number>();
  for (const c of ordem) m.set(normalizarPlaca(c.placa), c.taraKg as number);
  return m;
}

/** % colhida para mostrar: talhão finalizado conta 100%; em colheita, a estimativa limitada a 100%. */
/** Colheita concluída: finalizada, ou o setor agrícola já informou a área toda do talhão. */
export function colheitaConcluida(a: AndamentoTalhao): boolean {
  return a.finalizada || (a.informada != null && a.talhao.areaHa > 0 && a.informada.ha >= a.talhao.areaHa - 0.05);
}

/** Resultado de um talhão já colhido: o que entrou na balança ÷ área do talhão. */
export interface ResultadoColheita {
  /** t MN/ha = MN entregue ÷ área do talhão. */
  tMVha: number;
  /** MS da colheita (%) = MS entregue ÷ MN entregue (cada carga com a MS dos caminhões amostrados no mesmo dia). */
  msPct: number | null;
  /** t MS/ha = MS entregue ÷ área do talhão. */
  tMSha: number | null;
  tMV: number;
  tMS: number | null;
}

/** Resultado da colheita do talhão; null se ainda não foi concluída (ou sem carga/área). */
export function resultadoColheita(a: AndamentoTalhao | undefined): ResultadoColheita | null {
  if (!a || !colheitaConcluida(a) || !(a.talhao.areaHa > 0) || !(a.tMV > 0)) return null;
  const area = a.talhao.areaHa;
  return {
    tMVha: a.tMV / area,
    msPct: a.tMS != null ? (a.tMS / a.tMV) * 100 : null,
    tMSha: a.tMS != null ? a.tMS / area : null,
    tMV: a.tMV,
    tMS: a.tMS,
  };
}

/**
 * Números da colheita de um talhão já colhido ou em colheita:
 * t MN/ha = entregue ÷ área do talhão (finalizada) ou a produtividade real da área informada (em colheita);
 * MS = MS entregue ÷ MN entregue (média ponderada pelo peso das cargas).
 */
export function numerosDaColheita(a: AndamentoTalhao | undefined): { tMVha: number | null; msPct: number | null } {
  if (!a || !(a.tMV > 0)) return { tMVha: null, msPct: null };
  const tMVha = a.finalizada && a.talhao.areaHa > 0 ? a.tMV / a.talhao.areaHa : a.tMVhaColhido;
  return { tMVha, msPct: a.tMS != null ? (a.tMS / a.tMV) * 100 : null };
}

export function progressoColheita(a: AndamentoTalhao): number | null {
  if (a.finalizada) return 100;
  return a.pctColhida == null ? null : Math.min(100, a.pctColhida);
}

/** Texto curto do % colhido: "6%", "100% ✓" (finalizada) ou "—" (sem como estimar). */
export function textoProgresso(a: AndamentoTalhao): string {
  const pct = progressoColheita(a);
  return a.finalizada ? '100% ✓' : pct == null ? '—' : `${Math.round(pct)}%`;
}

/** Explicação do % colhido (dica ao passar o mouse). */
export function tituloProgresso(a: AndamentoTalhao): string {
  if (a.finalizada) return 'Colheita finalizada';
  if (a.areaColhidaHa != null) return `${a.areaColhidaHa.toFixed(1).replace('.', ',')} de ${a.talhao.areaHa.toFixed(1).replace('.', ',')} ha colhidos`;
  return 'Em colheita, sem amostragem para estimar a área';
}

export interface ResumoColheita {
  /** Andamento de cada talhão que já teve carga. */
  porTalhao: Map<string, AndamentoTalhao>;
  areaColhidaHa: number;
  /** Área dos talhões com carga sem amostragem de referência (não entra na área colhida). */
  semReferencia: number;
  tMV: number;
  tMS: number | null;
  emColheita: number;
  finalizados: number;
  pesadas: number;
  pendentes: number;
  diasAtivos: number;
  ritmoTdia: number | null;
  /**
   * MS da colheita (%): com cargas pesadas, MS entregue ÷ MV entregue (ponderada pelo peso);
   * sem cargas, a média das amostras de caminhão. null sem amostragem de colheita com MS.
   */
  msColheitaPct: number | null;
  /** Amostras de caminhão com MS. */
  nAmostrasColheita: number;
}

/** Totais da colheita na fazenda (para o Painel). A MS vem dos caminhões amostrados (amostragem de colheita). */
export function resumoColheita(
  talhoes: Talhao[],
  cargas: Carga[],
  coletas: Coleta[],
  porColeta: Map<string, Amostra[]>,
  amostrasColheita: AmostraColheita[] = [],
): ResumoColheita {
  const msPorTalhao = msColheitaPorTalhao(amostrasColheita);
  const comCarga = new Set(cargas.map((c) => c.talhaoId));
  const porTalhao = new Map<string, AndamentoTalhao>();
  for (const t of talhoes) {
    if (comCarga.has(t.id)) {
      porTalhao.set(t.id, andamentoTalhao(t, cargas, referenciaDoTalhao(t.id, coletas, porColeta, t.coletaReferenciaId), msPorTalhao.get(t.id) ?? null));
    }
  }
  let areaColhidaHa = 0;
  let semReferencia = 0;
  let tMV = 0;
  let tMS: number | null = 0;
  let emColheita = 0;
  let finalizados = 0;
  let pesadas = 0;
  let pendentes = 0;
  for (const a of porTalhao.values()) {
    const pct = progressoColheita(a);
    if (pct == null) semReferencia++;
    else areaColhidaHa += (pct / 100) * a.talhao.areaHa;
    tMV += a.tMV;
    if (a.pesadas) tMS = tMS != null && a.tMS != null ? tMS + a.tMS : null;
    if (a.finalizada) finalizados++;
    else emColheita++;
    pesadas += a.pesadas;
    pendentes += a.pendentes;
  }
  const dias = new Set(cargas.filter(cargaPesada).map((c) => c.saidaEm.slice(0, 10)));
  // Só caminhões amostrados entram na MS da colheita (a de campo fica no resumo de produtividade).
  let somaMS = 0;
  let nAmostrasColheita = 0;
  for (const m of msPorTalhao.values()) {
    somaMS += m.media * m.n;
    nAmostrasColheita += m.n;
  }
  const tMVcomMSColheita = [...porTalhao.values()].filter((a) => a.msColheita && a.tMS != null).reduce((s, a) => s + a.tMV, 0);
  const tMScomMSColheita = [...porTalhao.values()].filter((a) => a.msColheita && a.tMS != null).reduce((s, a) => s + (a.tMS ?? 0), 0);
  const msColheitaPct = tMVcomMSColheita > 0 ? (tMScomMSColheita / tMVcomMSColheita) * 100 : nAmostrasColheita ? somaMS / nAmostrasColheita : null;
  return {
    msColheitaPct,
    nAmostrasColheita,
    porTalhao,
    areaColhidaHa,
    semReferencia,
    tMV,
    tMS: pesadas ? tMS : null,
    emColheita,
    finalizados,
    pesadas,
    pendentes,
    diasAtivos: dias.size,
    ritmoTdia: dias.size ? tMV / dias.size : null,
  };
}

export interface PrevisaoFimColheita {
  /** Data estimada para terminar a colheita (AAAA-MM-DD). */
  data: string;
  /** Dias corridos que faltam, contados do último dia com carga (ou de hoje, se já passou). */
  dias: number;
  /** Ritmo em hectares por dia corrido (domingos e dias parados entram na conta). */
  haPorDia: number;
  faltamHa: number;
}

/**
 * Previsão de término da colheita da fazenda: área que falta ÷ ritmo em ha por dia corrido, do primeiro ao último dia
 * com carga pesada (assim os dias parados já entram no ritmo). null sem colheita ou com tudo colhido.
 */
export function previsaoFimColheita(areaTotalHa: number, areaColhidaHa: number, cargas: Carga[], hojeIso: string): PrevisaoFimColheita | null {
  const dias = [...new Set(cargas.filter(cargaPesada).map((c) => c.saidaEm.slice(0, 10)))].sort();
  const faltamHa = areaTotalHa - areaColhidaHa;
  if (!dias.length || !(areaColhidaHa > 0) || faltamHa <= 0.05) return null;
  const corridos = Math.round((Date.parse(dias[dias.length - 1]) - Date.parse(dias[0])) / 86_400_000) + 1;
  const haPorDia = areaColhidaHa / corridos;
  const n = Math.ceil(faltamHa / haPorDia);
  const base = dias[dias.length - 1] > hojeIso ? dias[dias.length - 1] : hojeIso;
  const d = new Date(`${base}T12:00:00`);
  d.setDate(d.getDate() + n);
  const data = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return { data, dias: n, haPorDia, faltamHa };
}

/** Placas e silos já usados (para sugerir ao digitar), do mais usado ao menos. */
export function sugestoes(cargas: Carga[], campo: 'placa' | 'silo'): string[] {
  const n = new Map<string, number>();
  for (const c of cargas) {
    const v = c[campo]?.trim();
    if (v) n.set(v, (n.get(v) ?? 0) + 1);
  }
  return [...n.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([v]) => v);
}
