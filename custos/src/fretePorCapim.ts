import { cargasPorFechamento, chaveMotorista, estaPago, responsavelDoPagamento, type GrupoCargas, type PagamentoFrete } from '../../src/extratoFrete';
import type { FaturaMaquinas } from '../../src/custoMaquinas';
import type { Carga, Talhao, Veiculo } from '../../src/tipos';

/**
 * Centro de custo dos fretes por capim (controle interno; não vai para os motoristas). Cada nota paga as cargas
 * que ela contempla (as mesmas de "Cargas por fechamento"): o valor da nota é dividido entre os capins na
 * proporção do frete dessas cargas, pelo capim do talhão de cada carga. Diesel, descontos e acertos da nota
 * entram na mesma proporção.
 */

export const SEM_CAPIM = 'sem capim';
export const SEM_CARGAS = 'sem cargas';

export interface ParteCapim {
  capim: string;
  cargas: number;
  toneladas: number;
  /** Frete das cargas deste capim que a nota paga. */
  frete: number;
  /** Parte do valor da nota que cabe a este capim. */
  valor: number;
}

export interface NotaPorCapim {
  pagamento: PagamentoFrete;
  titular: string;
  /** Valor da nota (o combinado com o motorista). */
  valorNota: number;
  /** Frete das cargas que a nota paga. */
  frete: number;
  partes: ParteCapim[];
}

export interface CentroCusto {
  notas: NotaPorCapim[];
  /** Cargas ainda sem nota, por capim (valor = frete). */
  aFechar: ParteCapim[];
}

type DadosCentro = { cargas: Carga[]; talhoes: Talhao[]; veiculos: Veiculo[]; pagamentos: PagamentoFrete[] };

const r2 = (v: number) => Math.round(v * 100) / 100;
const t3 = (v: number) => Math.round(v * 1000) / 1000;
const chave = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
const PRIMEIROS = ['mombaca', 'miyagi'];

/** Ordem dos capins: Mombaça, Miyagi, os outros em ordem alfabética; sem capim e sem cargas no fim. */
export function compararCapins(a: string, b: string): number {
  const peso = (c: string) => {
    const i = PRIMEIROS.indexOf(chave(c));
    if (i >= 0) return i;
    return c === SEM_CAPIM ? 98 : c === SEM_CARGAS ? 99 : 50;
  };
  return peso(a) - peso(b) || a.localeCompare(b, 'pt-BR');
}

/** Capim do talhão como está no cadastro (Talhões); sem capim cadastrado, "sem capim". */
function capimDe(talhoes: Map<string, Talhao>, talhaoId: string): string {
  return talhoes.get(talhaoId)?.capim?.trim() || SEM_CAPIM;
}

/** Cargas do grupo somadas por capim (nomes iguais sem acento e caixa ficam juntos). */
function partesDoGrupo(g: GrupoCargas, talhoes: Map<string, Talhao>): ParteCapim[] {
  const m = new Map<string, ParteCapim>();
  for (const dia of g.dias) {
    for (const c of dia.cargas) {
      const capim = capimDe(talhoes, c.talhaoId);
      const k = chave(capim);
      const p = m.get(k) ?? { capim, cargas: 0, toneladas: 0, frete: 0, valor: 0 };
      // pedaço de carga (só parte dela entra nesta nota): conta como fração de carga
      p.cargas += c.toneladasTotal ? c.toneladas / c.toneladasTotal : 1;
      p.toneladas += c.toneladas;
      p.frete += c.valor;
      m.set(k, p);
    }
  }
  return [...m.values()].map((p) => ({ ...p, cargas: Math.round(p.cargas * 100) / 100, toneladas: t3(p.toneladas), frete: r2(p.frete) }));
}

/**
 * Divide o valor entre as partes na proporção do frete; os centavos do arredondamento vão para a maior parte,
 * para a soma bater com o valor da nota.
 */
export function ratear(valor: number, partes: ParteCapim[]): ParteCapim[] {
  const frete = partes.reduce((s, p) => s + p.frete, 0);
  if (!partes.length || frete <= 0) return [{ capim: SEM_CARGAS, cargas: 0, toneladas: 0, frete: 0, valor: r2(valor) }];
  const out = partes.map((p) => ({ ...p, valor: r2((valor * p.frete) / frete) }));
  const resto = r2(valor - out.reduce((s, p) => s + p.valor, 0));
  if (resto) {
    const maior = out.reduce((a, b) => (b.frete > a.frete ? b : a));
    maior.valor = r2(maior.valor + resto);
  }
  return out.sort((a, b) => compararCapins(a.capim, b.capim));
}

/** Notas (lançamentos de frete) divididas por capim, e as cargas que ainda não estão em nenhuma nota. */
export function centroDeCusto(d: DadosCentro): CentroCusto {
  const talhoes = new Map(d.talhoes.map((t) => [t.id, t]));
  const titulares = new Map<string, string>();
  for (const p of d.pagamentos) {
    const t = responsavelDoPagamento(d, p);
    titulares.set(chaveMotorista(t), t);
  }
  const notas: NotaPorCapim[] = [];
  const vistos = new Set<string>();
  const aFechar = new Map<string, ParteCapim>();
  for (const titular of titulares.values()) {
    for (const g of cargasPorFechamento(d, titular, d.pagamentos)) {
      const partes = partesDoGrupo(g, talhoes);
      if (!g.pagamento) {
        for (const p of partes) {
          const k = chave(p.capim);
          const a = aFechar.get(k) ?? { capim: p.capim, cargas: 0, toneladas: 0, frete: 0, valor: 0 };
          aFechar.set(k, { ...a, cargas: a.cargas + p.cargas, toneladas: t3(a.toneladas + p.toneladas), frete: r2(a.frete + p.frete), valor: r2(a.valor + p.frete) });
        }
        continue;
      }
      vistos.add(g.pagamento.id);
      notas.push({ pagamento: g.pagamento, titular, valorNota: r2(g.pagamento.liquidoPago), frete: r2(partes.reduce((s, p) => s + p.frete, 0)), partes: ratear(g.pagamento.liquidoPago, partes) });
    }
  }
  // nota sem nenhuma carga no período dela (ex.: só acerto): fica em "sem cargas"
  for (const p of d.pagamentos) {
    if (vistos.has(p.id)) continue;
    notas.push({ pagamento: p, titular: responsavelDoPagamento(d, p), valorNota: r2(p.liquidoPago), frete: 0, partes: ratear(p.liquidoPago, []) });
  }
  notas.sort((a, b) => b.pagamento.periodo.de.localeCompare(a.pagamento.periodo.de) || a.titular.localeCompare(b.titular, 'pt-BR'));
  return { notas, aFechar: [...aFechar.values()].sort((a, b) => compararCapins(a.capim, b.capim)) };
}

/** Soma das notas por capim. */
export function totaisPorCapim(notas: NotaPorCapim[]): ParteCapim[] {
  const m = new Map<string, ParteCapim>();
  for (const n of notas) {
    for (const p of n.partes) {
      const k = chave(p.capim);
      const a = m.get(k) ?? { capim: p.capim, cargas: 0, toneladas: 0, frete: 0, valor: 0 };
      m.set(k, { capim: a.capim, cargas: Math.round((a.cargas + p.cargas) * 100) / 100, toneladas: t3(a.toneladas + p.toneladas), frete: r2(a.frete + p.frete), valor: r2(a.valor + p.valor) });
    }
  }
  return [...m.values()].sort((a, b) => compararCapins(a.capim, b.capim));
}

/** Situação curta da nota: "paga", "a pagar", "aguardando nota". */
export function situacaoDaNota(p: PagamentoFrete): string {
  if (estaPago(p)) return 'paga';
  if (p.status === 'nota' || p.aPagarEm) return 'a pagar';
  return 'aguardando nota';
}

/** Máquinas da colheita somadas por capim (a fatura é por talhão: o capim do talhão). */
export interface MaquinasCapim {
  capim: string;
  talhoes: number;
  areaHa: number;
  colheita: number;
  compactacao: number;
  /** Valor da fatura: o pago, nas pagas; o calculado, nas outras. */
  valor: number;
  pago: number;
  /** Faturado e ainda não pago. */
  aPagar: number;
  /** Talhões ainda em colheita (a faturar). */
  emColheita: number;
}

/** Valor da fatura das máquinas: o pago, se paga; senão o calculado. */
export const valorFatura = (f: FaturaMaquinas) => (f.situacao === 'paga' && f.paga ? f.paga.valor : f.total);

export function capimDoTalhao(t: Pick<Talhao, 'capim'>): string {
  return t.capim?.trim() || SEM_CAPIM;
}

export function maquinasPorCapim(faturas: FaturaMaquinas[]): MaquinasCapim[] {
  const m = new Map<string, MaquinasCapim>();
  for (const f of faturas) {
    const capim = capimDoTalhao(f.talhao);
    const k = chave(capim);
    const a = m.get(k) ?? { capim, talhoes: 0, areaHa: 0, colheita: 0, compactacao: 0, valor: 0, pago: 0, aPagar: 0, emColheita: 0 };
    const v = valorFatura(f);
    a.talhoes++;
    a.areaHa += f.areaHa ?? 0;
    a.colheita += f.colheita;
    a.compactacao += f.compactacao;
    a.valor += v;
    if (f.situacao === 'paga') a.pago += v;
    else if (f.situacao === 'em colheita') a.emColheita += v;
    else a.aPagar += v;
    m.set(k, a);
  }
  return [...m.values()]
    .map((a) => ({ ...a, areaHa: Math.round(a.areaHa * 100) / 100, colheita: r2(a.colheita), compactacao: r2(a.compactacao), valor: r2(a.valor), pago: r2(a.pago), aPagar: r2(a.aPagar), emColheita: r2(a.emColheita) }))
    .sort((a, b) => compararCapins(a.capim, b.capim));
}
