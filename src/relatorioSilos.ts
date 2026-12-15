import type { Parametros } from './calc';
import { amostrasPorColeta } from './dados';
import { cargaPesada, liquidoKg, msColheitaPorTalhao, msDaCarga, referenciaDoTalhao } from './colheita';
import { FAIXAS_IDEAIS_PENN, PENEIRAS, dentroDaFaixa, msColheita, pennState } from './amostragemColheita';
import { peFdnDaAmostra, type ConfigFdn } from './fdn';
import { METAS_MILHO, MS_MILHO, granulometriaMilho, msMilho, situacaoMSMilho } from './milhoReidratado';
import { SILOS, nomeSilo } from './silos';
import { compararNomes, type Dados } from './tipos';

/**
 * Relatório de formação de cada silo (trincheira): como foi enchido (cargas da balança), de onde veio
 * (talhões), as camadas de cada dia e a qualidade do que entrou (MS, Penn State, peFDN e, no milho
 * reidratado, granulometria e MS), com os alertas e a cobertura da amostragem.
 */

export interface OrigemSilo {
  talhaoId: string;
  nome: string;
  capim: string;
  cargas: number;
  tMV: number;
  pct: number;
}

export interface MediaPenn {
  n: number;
  /** % média de cada peneira (média simples das amostras), na ordem de PENEIRAS. */
  pct: number[];
  /** % das amostras dentro de cada meta (null: peneira sem meta), na ordem de PENEIRAS. */
  pctDentro: (number | null)[];
  /** % das amostras dentro de todas as metas. */
  pctTodasMetas: number;
}

export interface CamadaSilo {
  dia: string;
  cargas: number;
  tMV: number;
  /** Massa verde acumulada no silo até o fim do dia (t). */
  tMVacumulado: number;
  talhoes: string[];
  /** Toneladas de cada talhão no dia (mais de um = mistura na camada). */
  porTalhao: { talhaoId: string; nome: string; cargas: number; tMV: number }[];
  /** Cargas do dia, na ordem de saída, para conferir talhão e silo com o relatório da balança. */
  lista: { saidaEm: string; romaneio: string; placa: string; talhao: string; tMV: number; msPct: number | null }[];
  /** MS do dia: média das cargas ponderada pelo peso (só as que têm MS). */
  msPct: number | null;
  /** Amostras de caminhão do silo no dia. */
  amostras: number;
  penn: MediaPenn | null;
  peFdn: number | null;
  alertas: string[];
}

export interface MilhoSilo {
  n: number;
  inicio: string;
  fim: string;
  /** % média de cada meta (soma das peneiras) e % das amostras dentro, na ordem de METAS_MILHO. */
  metas: { rotulo: string; texto: string; pct: number; pctDentro: number }[];
  nGranulometria: number;
  msPct: number | null;
  nMS: number;
  /** Amostras com MS dentro da meta (60–64%). */
  pctMSok: number | null;
}

export interface RelatorioSilo {
  silo: string;
  inicio: string | null;
  fim: string | null;
  /** Dias corridos do primeiro ao último dia com carga (contando os dois). */
  diasCorridos: number;
  diasComCarga: number;
  /** Dias sem carga no meio do enchimento. */
  pausas: { de: string; ate: string; dias: number }[];
  cargas: number;
  tMV: number;
  tMS: number | null;
  /** Massa verde das cargas com MS (base da MS média). */
  tMVcomMS: number;
  msPct: number | null;
  ritmoTdia: number | null;
  volumeM3: number | null;
  origem: OrigemSilo[];
  camadas: CamadaSilo[];
  /** MS das cargas fora da faixa ideal (t). */
  tMSbaixa: number;
  tMSalta: number;
  amostras: number;
  amostrasSemMS: number;
  amostrasPor100t: number | null;
  penn: MediaPenn | null;
  peFdn: number | null;
  /** Dias com carga e sem amostra de caminhão neste silo. */
  diasSemAmostra: { dia: string; tMV: number }[];
  milho: MilhoSilo | null;
  alertas: string[];
}

export interface RelatorioSilos {
  silos: RelatorioSilo[];
  /** Cargas pesadas sem silo informado. */
  semSilo: { cargas: number; tMV: number };
}

const media = (v: number[]) => (v.length ? v.reduce((s, x) => s + x, 0) / v.length : null);
const fmt1 = (v: number) => v.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const fmt0 = (v: number) => v.toLocaleString('pt-BR', { maximumFractionDigits: 0 });
const dataCurta = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const diasEntre = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);

function somarDia(iso: string, n: number): string {
  const d = new Date(`${iso}T12:00:00`);
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Média do Penn State das amostras (só as com os 4 pesos). */
export function mediaPenn(amostras: Dados['amostrasColheita']): MediaPenn | null {
  const ps = amostras.map(pennState).filter((p): p is NonNullable<typeof p> => !!p);
  if (!ps.length) return null;
  const pct = PENEIRAS.map((_, i) => media(ps.map((p) => p.pct[i]))!);
  const pctDentro = PENEIRAS.map((_, i) => (FAIXAS_IDEAIS_PENN[i] ? (ps.filter((p) => dentroDaFaixa(i, p.pct[i])).length / ps.length) * 100 : null));
  const todas = ps.filter((p) => PENEIRAS.every((_, i) => dentroDaFaixa(i, p.pct[i]) !== false)).length;
  return { n: ps.length, pct, pctDentro, pctTodasMetas: (todas / ps.length) * 100 };
}

/** Peneiras cuja média ficou fora da meta: "19 mm 14,2% (meta < 12%)". */
export function pennForaDaMeta(p: MediaPenn): string[] {
  return PENEIRAS.flatMap((pen, i) => (dentroDaFaixa(i, p.pct[i]) === false ? [`${pen.rotulo} ${fmt1(p.pct[i])}% (meta ${FAIXAS_IDEAIS_PENN[i]!.rotulo})`] : []));
}

function ordemSilo(a: string, b: string): number {
  const ia = SILOS.indexOf(a);
  const ib = SILOS.indexOf(b);
  return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || compararNomes(a, b);
}

export function relatorioSilos(
  d: Pick<Dados, 'talhoes' | 'cargas' | 'coletas' | 'amostras' | 'amostrasColheita' | 'amostrasMilho'>,
  p: Parametros,
  cfgFdn: ConfigFdn,
): RelatorioSilos {
  const talhoes = new Map(d.talhoes.map((t) => [t.id, t]));
  const porColeta = amostrasPorColeta(d.amostras);
  const msCol = msColheitaPorTalhao(d.amostrasColheita);
  const refs = new Map<string, ReturnType<typeof referenciaDoTalhao>>();
  const refDe = (id: string) => {
    if (!refs.has(id)) refs.set(id, referenciaDoTalhao(id, d.coletas, porColeta, talhoes.get(id)?.coletaReferenciaId));
    return refs.get(id)!;
  };
  const pesadas = d.cargas.filter(cargaPesada);
  const semSiloCargas = pesadas.filter((c) => !nomeSilo(c.silo));
  const nomes = new Set<string>([
    ...pesadas.map((c) => nomeSilo(c.silo)),
    ...d.amostrasColheita.map((a) => nomeSilo(a.silo)),
    ...d.amostrasMilho.map((a) => nomeSilo(a.silo)),
  ]);
  nomes.delete('');

  const silos: RelatorioSilo[] = [...nomes].sort(ordemSilo).map((silo) => {
    const cargas = pesadas.filter((c) => nomeSilo(c.silo) === silo).sort((a, b) => a.saidaEm.localeCompare(b.saidaEm));
    const amostras = d.amostrasColheita.filter((a) => nomeSilo(a.silo) === silo);
    const capimDe = (talhaoId: string) => talhoes.get(talhaoId)?.capim ?? '';
    const peFdnDe = (as: typeof amostras) =>
      media(as.map((a) => peFdnDaAmostra(a, capimDe(a.talhaoId), cfgFdn)[cfgFdn.pef === '8' ? 'peFdn8' : 'peFdn4']).filter((v): v is number => v != null));

    // cargas: peso e MS
    let tMV = 0;
    let tMS = 0;
    let tMVcomMS = 0;
    let tMSbaixa = 0;
    let tMSalta = 0;
    const linhas = cargas.map((c) => {
      const t = liquidoKg(c)! / 1000;
      const ms = msDaCarga(c, msCol.get(c.talhaoId), refDe(c.talhaoId));
      tMV += t;
      if (ms != null) {
        tMS += (t * ms) / 100;
        tMVcomMS += t;
        if (ms < p.msMin) tMSbaixa += t;
        else if (ms > p.msMax) tMSalta += t;
      }
      return { c, t, ms, dia: c.saidaEm.slice(0, 10) };
    });

    // origem
    const porTalhao = new Map<string, { cargas: number; tMV: number }>();
    for (const l of linhas) {
      const o = porTalhao.get(l.c.talhaoId) ?? { cargas: 0, tMV: 0 };
      o.cargas++;
      o.tMV += l.t;
      porTalhao.set(l.c.talhaoId, o);
    }
    const origem: OrigemSilo[] = [...porTalhao.entries()]
      .map(([id, o]) => ({ talhaoId: id, nome: talhoes.get(id)?.nome ?? 'talhão removido', capim: capimDe(id), cargas: o.cargas, tMV: o.tMV, pct: tMV ? (o.tMV / tMV) * 100 : 0 }))
      .sort((a, b) => b.tMV - a.tMV);

    // camadas por dia
    const dias = [...new Set(linhas.map((l) => l.dia))].sort();
    let acumulado = 0;
    const camadas: CamadaSilo[] = dias.map((dia) => {
      const ls = linhas.filter((l) => l.dia === dia);
      const t = ls.reduce((s, l) => s + l.t, 0);
      acumulado += t;
      const comMS = ls.filter((l) => l.ms != null);
      const tComMS = comMS.reduce((s, l) => s + l.t, 0);
      const msPct = tComMS ? comMS.reduce((s, l) => s + l.t * l.ms!, 0) / tComMS : null;
      const doDia = amostras.filter((a) => a.coletadaEm.slice(0, 10) === dia);
      const penn = mediaPenn(doDia);
      const alertas: string[] = [];
      if (msPct != null && msPct < p.msMin) alertas.push(`MS ${fmt1(msPct)}% abaixo de ${fmt0(p.msMin)}%`);
      if (msPct != null && msPct > p.msMax) alertas.push(`MS ${fmt1(msPct)}% acima de ${fmt0(p.msMax)}%`);
      if (penn) alertas.push(...pennForaDaMeta(penn));
      if (!doDia.length) alertas.push('sem amostra de caminhão');
      const nomeT = (id: string) => talhoes.get(id)?.nome ?? 'talhão removido';
      const porTalhaoDia = [...new Set(ls.map((l) => l.c.talhaoId))]
        .map((id) => { const x = ls.filter((l) => l.c.talhaoId === id); return { talhaoId: id, nome: nomeT(id), cargas: x.length, tMV: x.reduce((s, l) => s + l.t, 0) }; })
        .sort((a, b) => b.tMV - a.tMV);
      if (porTalhaoDia.length > 1) alertas.unshift(`mistura de ${porTalhaoDia.length} talhões no dia`);
      return {
        dia,
        cargas: ls.length,
        tMV: t,
        tMVacumulado: acumulado,
        talhoes: porTalhaoDia.map((x) => x.nome),
        porTalhao: porTalhaoDia,
        lista: ls.map((l) => ({ saidaEm: l.c.saidaEm, romaneio: l.c.romaneio ?? '', placa: l.c.placa ?? '', talhao: nomeT(l.c.talhaoId), tMV: l.t, msPct: l.ms })),
        msPct,
        amostras: doDia.length,
        penn,
        peFdn: peFdnDe(doDia),
        alertas,
      };
    });
    const pausas: RelatorioSilo['pausas'] = [];
    for (let i = 1; i < dias.length; i++) {
      const vazio = diasEntre(dias[i - 1], dias[i]) - 1;
      if (vazio > 0) pausas.push({ de: somarDia(dias[i - 1], 1), ate: somarDia(dias[i], -1), dias: vazio });
    }

    const inicio = dias[0] ?? null;
    const fim = dias[dias.length - 1] ?? null;
    const diasCorridos = inicio && fim ? diasEntre(inicio, fim) + 1 : 0;
    const penn = mediaPenn(amostras);
    const peFdn = peFdnDe(amostras);
    const amostrasSemMS = amostras.filter((a) => msColheita(a) == null).length;
    const diasSemAmostra = camadas.filter((c) => !c.amostras).map((c) => ({ dia: c.dia, tMV: c.tMV }));

    // milho reidratado
    const am = d.amostrasMilho.filter((a) => nomeSilo(a.silo) === silo).sort((a, b) => a.coletadaEm.localeCompare(b.coletadaEm));
    let milho: MilhoSilo | null = null;
    if (am.length) {
      const gs = am.map(granulometriaMilho).filter((g): g is NonNullable<typeof g> => !!g);
      const mss = am.map(msMilho).filter((v): v is number => v != null);
      milho = {
        n: am.length,
        inicio: am[0].coletadaEm.slice(0, 10),
        fim: am[am.length - 1].coletadaEm.slice(0, 10),
        nGranulometria: gs.length,
        metas: METAS_MILHO.map((m, i) => ({
          rotulo: m.rotulo,
          texto: m.texto,
          pct: media(gs.map((g) => g.metas[i].pct)) ?? 0,
          pctDentro: gs.length ? (gs.filter((g) => g.metas[i].ok).length / gs.length) * 100 : 0,
        })),
        msPct: media(mss),
        nMS: mss.length,
        pctMSok: mss.length ? (mss.filter((v) => situacaoMSMilho(v) === 'ok').length / mss.length) * 100 : null,
      };
    }

    const msPct = tMVcomMS ? (tMS / tMVcomMS) * 100 : null;
    const alertas: string[] = [];
    if (msPct != null && (msPct < p.msMin || msPct > p.msMax)) alertas.push(`MS média de ${fmt1(msPct)}%, fora da faixa ideal de ${fmt0(p.msMin)}–${fmt0(p.msMax)}%.`);
    if (tMSbaixa >= 0.05) alertas.push(`${fmt0(tMSbaixa)} t (${fmt0((tMSbaixa / tMV) * 100)}%) entraram com MS abaixo de ${fmt0(p.msMin)}%: risco de efluente e de fermentação indesejada.`);
    if (tMSalta >= 0.05) alertas.push(`${fmt0(tMSalta)} t (${fmt0((tMSalta / tMV) * 100)}%) entraram com MS acima de ${fmt0(p.msMax)}%: mais difícil de compactar.`);
    if (tMV - tMVcomMS >= 0.05) alertas.push(`${fmt0(tMV - tMVcomMS)} t sem MS (nem da carga, nem de amostra de caminhão, nem do campo).`);
    if (penn) {
      const fora = pennForaDaMeta(penn);
      if (fora.length) alertas.push(`Penn State médio fora da meta: ${fora.join('; ')}.`);
    }
    if (cargas.length && !amostras.length) alertas.push('Nenhuma amostra de caminhão neste silo: sem Penn State nem MS da colheita.');
    else if (diasSemAmostra.length)
      alertas.push(
        `${diasSemAmostra.length} dia(s) de enchimento sem amostra de caminhão (${fmt0(diasSemAmostra.reduce((s, x) => s + x.tMV, 0))} t): ${diasSemAmostra.map((x) => dataCurta(x.dia)).join(', ')}.`,
      );
    if (amostrasSemMS) alertas.push(`${amostrasSemMS} amostra(s) de caminhão ainda sem MS (aguardando o laboratório).`);
    const misturas = camadas.filter((c) => c.porTalhao.length > 1);
    if (misturas.length)
      alertas.push(
        `Mistura de talhões na mesma camada em ${misturas.length} dia(s): ${misturas
          .map((c) => `${dataCurta(c.dia)} (${c.porTalhao.map((x) => `${x.nome} ${fmt0(x.tMV)} t`).join(', ')})`)
          .join('; ')}. Confira o talhão e o silo das cargas desses dias.`,
      );
    for (const pz of pausas) alertas.push(`Enchimento parado ${pz.dias} dia(s) (${pz.dias === 1 ? dataCurta(pz.de) : `${dataCurta(pz.de)} a ${dataCurta(pz.ate)}`}): a face fica exposta.`);
    if (milho) {
      for (const m of milho.metas) if (milho.nGranulometria && m.pctDentro < 100) alertas.push(`Milho: ${m.rotulo} com média de ${fmt1(m.pct)}% (meta ${m.texto}); ${fmt0(100 - m.pctDentro)}% das amostras fora.`);
      if (milho.msPct != null && situacaoMSMilho(milho.msPct) !== 'ok') alertas.push(`Milho: MS média de ${fmt1(milho.msPct)}% (${MS_MILHO.texto}).`);
    }

    return {
      silo,
      inicio,
      fim,
      diasCorridos,
      diasComCarga: dias.length,
      pausas,
      cargas: cargas.length,
      tMV,
      tMS: tMVcomMS ? tMS : null,
      tMVcomMS,
      msPct,
      ritmoTdia: dias.length ? tMV / dias.length : null,
      volumeM3: tMV && p.densidadeKgM3 > 0 ? (tMV * 1000) / p.densidadeKgM3 : null,
      origem,
      camadas,
      tMSbaixa,
      tMSalta,
      amostras: amostras.length,
      amostrasSemMS,
      amostrasPor100t: tMV ? amostras.length / (tMV / 100) : null,
      penn,
      peFdn,
      diasSemAmostra,
      milho,
      alertas,
    };
  });

  return { silos, semSilo: { cargas: semSiloCargas.length, tMV: semSiloCargas.reduce((s, c) => s + liquidoKg(c)! / 1000, 0) } };
}
