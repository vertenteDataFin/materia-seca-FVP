import { cargaPesada, liquidoKg, normalizarPlaca } from './colheita';
import { faixaFrete, textoFaixa, type FaixaFrete } from './frete';
import { nomeComSigla } from './nomes';
import { ehFrotaPropria, veiculoDaPlaca } from './placas';
import type { Periodo } from './periodo';
import { TAXAS_PADRAO, valorPorTDoTalhao, type TaxasFrete } from './relatorioPagamento';
import type { Carga, Dados, Talhao } from './tipos';
import { fmtData } from './util';

/**
 * Extrato de frete por motorista (app de custos da colheita): as cargas do período, o frete devido pela
 * faixa de cada talhão (até 10 km das trincheiras R$ 13/t; mais de 10 km R$ 17/t), o diesel (só no
 * primeiro pagamento) e o acerto de pagamentos anteriores: o que foi pago a mais é descontado, e o que foi
 * pago a menos é acrescentado, sempre com o motivo escrito.
 */

/**
 * Lançamento de frete de um motorista num período (app de custos). Fluxo: o extrato é informado ao motorista
 * (status "informado", com o valor a pagar), ele emite a nota fiscal nesse valor ("nota"), a nota entra no
 * contas a pagar e, quando paga, registra-se quanto e quando ("pago"). Importado da planilha = já pago.
 */
/** Desconto ou acréscimo lançado à mão no extrato (ex.: diesel, adiantamento, ajuste combinado), com a observação. */
export interface AjusteManual {
  tipo: 'desconto' | 'acrescimo';
  valor: number;
  obs: string;
}

/** Soma dos ajustes manuais: acréscimos − descontos. */
export function totalAjustes(ajustes: AjusteManual[] = []): number {
  return r2(ajustes.reduce((s, a) => s + (a.tipo === 'acrescimo' ? a.valor : -a.valor), 0));
}

export interface PagamentoFrete {
  id: string;
  motorista: string;
  placa: string;
  periodo: Periodo;
  /** Situação; ausente = pago (registros antigos e os importados da planilha). */
  status?: 'informado' | 'nota' | 'pago';
  /** Dia em que o extrato foi passado ao motorista. */
  informadoEm?: string;
  /** Nota fiscal do fechamento: nº, data e quem emitiu (nome e CNPJ podem mudar de uma nota para outra). */
  notaFiscal?: { numero: string; data?: string; emitente?: string; cnpj?: string } | null;
  /** Arquivo da nota fiscal anexado (o conteúdo fica em pagamento/nf-<id>-<n>; só o app de custos lê). */
  notaArquivo?: { nome: string; tipo: string; tamanho: number; partes: number; enviadoEm: string } | null;
  /** Pagamento programado (a pagar): data e valor previstos; o pago de fato é comprovado depois. */
  aPagarEm?: string;
  valorAPagar?: number | null;
  /** Data do pagamento ("AAAA-MM-DD"); vazio enquanto não pago. */
  pagoEm: string;
  /** Valor efetivamente transferido; ausente = o combinado (liquidoPago). */
  valorPago?: number | null;
  /** Toneladas sobre as quais o frete foi pago. */
  toneladasPagas: number;
  /** R$/t usado no pagamento, quando foi um valor único (ex.: R$ 17 em tudo); null se variou por talhão. */
  valorPorTPago: number | null;
  /** Frete pago (antes do diesel e dos descontos). */
  fretePago: number;
  /** Diesel descontado neste pagamento (fechamentos antigos; os novos usam ajustes). */
  diesel: number;
  /** Descontos e acréscimos lançados à mão no extrato. */
  ajustes?: AjusteManual[];
  /** Acertos de pagamentos anteriores aplicados neste (positivo = desconto; negativo = acréscimo). */
  acertos: { pagamentoId: string; valor: number; motivo: string }[];
  /** Valor líquido combinado (o da nota fiscal): frete − diesel − acertos. */
  liquidoPago: number;
  origem: 'planilha' | 'app';
  /** Lançado por caminhão (motorista = titular; inclui as cargas dos substitutos). Ausente nos antigos, um por motorista. */
  porCaminhao?: boolean;
  /** Fechamento feito pela conta corrente: o valor da nota é o saldo da conta (sem acerto automático). */
  contaCorrente?: boolean;
  observacoes?: string;
  criadoEm?: string;
}

export interface CargaExtrato {
  id: string;
  romaneio: string;
  saidaEm: string;
  placa: string;
  /** Quem dirigiu (o titular ou um substituto). */
  motorista: string;
  talhaoId: string;
  talhao: string;
  toneladas: number;
  valorPorT: number;
  valor: number;
  frete: FaixaFrete;
}

export interface LinhaTalhaoExtrato {
  talhaoId: string;
  talhao: string;
  trecho: string;
  valorPorT: number;
  cargas: number;
  toneladas: number;
  valor: number;
}

export interface ItemAcerto {
  /** Explicação de uma parte da diferença. */
  texto: string;
  valor: number;
}

export interface DiferencaPagamento {
  pagamento: PagamentoFrete;
  /** Frete devido no período do pagamento, recalculado com os dados de hoje. */
  devido: number;
  toneladasReais: number;
  /** Pago − devido: positivo = recebeu a mais; negativo = recebeu a menos. */
  diferenca: number;
  /** De onde vem a diferença (tarifa por talhão, toneladas). */
  explicacao: ItemAcerto[];
  /** Quanto já foi acertado em pagamentos seguintes. */
  jaAcertado: number;
  /** Diferença que ainda falta acertar. */
  pendente: number;
}

export interface Extrato {
  /** Titular do caminhão (o extrato é por caminhão). */
  motorista: string;
  periodo: Periodo;
  placas: string[];
  /** Quem dirigiu e quanto (titular e substitutos). */
  motoristas: { nome: string; cargas: number; toneladas: number }[];
  cargas: CargaExtrato[];
  porTalhao: LinhaTalhaoExtrato[];
  toneladas: number;
  freteDevido: number;
  diesel: number;
  /** Descontos e acréscimos lançados à mão (com a observação). */
  ajustes: AjusteManual[];
  /**
   * Acertos de pagamentos anteriores (pendente positivo = desconto). aplicado: o que entra neste pagamento
   * (o desconto vai até zerar o pagamento); restante: o que fica para o próximo.
   */
  acertos: (DiferencaPagamento & { motivo: string; aplicado: number; restante: number })[];
  totalAcertos: number;
  /** Desconto que não coube neste pagamento e passa para o próximo. */
  saldoParaProximo: number;
  /** Frete devido − diesel − acertos aplicados (nunca negativo por causa de desconto). */
  aPagar: number;
  /**
   * Valor da nota (informado ao motorista) − aPagar, quando diferente do calculado (ex.: erro de cálculo):
   * positivo = acréscimo; depois de pago, vira acerto no próximo extrato. Só na tela, na imagem e no PDF.
   */
  ajusteNota?: number;
}

const r2 = (v: number) => Math.round(v * 100) / 100;
/** Diferença mínima que vira acerto (abaixo disso é arredondamento das toneladas da planilha). */
export const LIMIAR_ACERTO = 1;
const t3 = (v: number) => Math.round(v * 1000) / 1000;
const real = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const ton = (v: number) => `${v.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} t`;

/** Nome para comparar motoristas (sem acento, caixa e espaços extras). */
export function chaveMotorista(nome: string): string {
  return nome.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

type DadosFrete = Pick<Dados, 'cargas' | 'talhoes' | 'veiculos'>;

/** Motorista da carga: o gravado nela; sem nome, o titular do caminhão. */
export function motoristaDaCarga(d: DadosFrete, c: Carga): string {
  return c.motorista || veiculoDaPlaca(d.veiculos, c.placa)?.motorista || '—';
}

/**
 * De quem é o extrato da carga: o titular do caminhão (o extrato é por caminhão; as cargas dos substitutos
 * entram no do titular, que recebe na conta do caminhão). Placa fora da relação de veículos: o motorista da carga.
 */
export function responsavelDaCarga(d: DadosFrete, c: Carga): string {
  return veiculoDaPlaca(d.veiculos, c.placa)?.motorista || motoristaDaCarga(d, c);
}

const placasDe = (p: Pick<PagamentoFrete, 'placa'>) => p.placa.split(',').map((x) => normalizarPlaca(x)).filter(Boolean);

/**
 * Extrato a que o pagamento pertence: lançado por caminhão, o próprio; os antigos (um por motorista, como o
 * fechamento de novembro) vão para o titular do caminhão em que o motorista rodou.
 */
export function responsavelDoPagamento(d: DadosFrete, p: PagamentoFrete): string {
  if (p.porCaminhao) return p.motorista;
  const placa = placasDe(p)[0];
  return (placa && veiculoDaPlaca(d.veiculos, placa)?.motorista) || p.motorista;
}

/** Cargas pesadas do caminhão (do titular, com as dos substitutos) no período, com o frete de cada uma. */
export function cargasDoMotorista(d: DadosFrete, motorista: string, periodo: Periodo, taxas: TaxasFrete = TAXAS_PADRAO): CargaExtrato[] {
  const chave = chaveMotorista(motorista);
  return cargasComFrete(d, periodo, (c) => chaveMotorista(responsavelDaCarga(d, c)) === chave, taxas);
}

/** Cargas sobre as quais um pagamento foi feito: por caminhão, as do caminhão; os antigos, as do motorista naquelas placas. */
function cargasDoPagamento(d: DadosFrete, p: PagamentoFrete, taxas: TaxasFrete): CargaExtrato[] {
  if (p.porCaminhao) return cargasDoMotorista(d, p.motorista, p.periodo, taxas);
  const chave = chaveMotorista(p.motorista);
  const placas = placasDe(p).map((x) => veiculoDaPlaca(d.veiculos, x)?.placa ?? x).map((x) => normalizarPlaca(x));
  return cargasComFrete(
    d,
    p.periodo,
    (c) => chaveMotorista(motoristaDaCarga(d, c)) === chave && (!placas.length || placas.includes(normalizarPlaca(veiculoDaPlaca(d.veiculos, c.placa)?.placa ?? c.placa))),
    taxas,
  );
}

function cargasComFrete(d: DadosFrete, periodo: Periodo, filtro: (c: Carga) => boolean, taxas: TaxasFrete): CargaExtrato[] {
  const talhoes = new Map<string, Talhao>(d.talhoes.map((t) => [t.id, t]));
  return d.cargas
    // caminhões da própria fazenda não têm frete a pagar
    .filter((c) => cargaPesada(c) && !ehFrotaPropria(c.placa) && c.saidaEm.slice(0, 10) >= periodo.de && c.saidaEm.slice(0, 10) <= periodo.ate)
    .filter(filtro)
    .sort((a, b) => a.saidaEm.localeCompare(b.saidaEm))
    .map((c) => {
      const t = talhoes.get(c.talhaoId);
      const frete: FaixaFrete = t ? faixaFrete(t) : { acima10km: true, origem: 'sem contorno', linhaRetaKm: null };
      const valorPorT = valorPorTDoTalhao(frete.acima10km, taxas);
      const toneladas = liquidoKg(c)! / 1000;
      return {
        id: c.id,
        romaneio: c.romaneio ?? '',
        saidaEm: c.saidaEm,
        placa: c.placa ?? '',
        motorista: motoristaDaCarga(d, c),
        talhaoId: c.talhaoId,
        talhao: t ? nomeComSigla(t.nome, t.fazenda) : 'talhão removido',
        toneladas,
        valorPorT,
        valor: toneladas * valorPorT,
        frete,
      };
    });
}

/** Cargas agrupadas por talhão (com a faixa e o R$/t de cada um). */
export function porTalhao(cargas: CargaExtrato[]): LinhaTalhaoExtrato[] {
  const m = new Map<string, LinhaTalhaoExtrato>();
  for (const c of cargas) {
    const l = m.get(c.talhaoId) ?? { talhaoId: c.talhaoId, talhao: c.talhao, trecho: textoFaixa(c.frete), valorPorT: c.valorPorT, cargas: 0, toneladas: 0, valor: 0 };
    l.cargas++;
    l.toneladas += c.toneladas;
    l.valor += c.valor;
    m.set(c.talhaoId, l);
  }
  return [...m.values()].map((l) => ({ ...l, toneladas: t3(l.toneladas), valor: r2(l.valor) })).sort((a, b) => a.talhao.localeCompare(b.talhao, 'pt-BR', { numeric: true }));
}

/**
 * Valor da nota acima da conta por erro na precificação do frete: a nota foi calculada com a maior tarifa
 * (ex.: R$ 17/t, de mais de 10 km) também nos talhões de tarifa menor (R$ 13/t). Reconhecido quando a diferença
 * bate (até R$ 1) com as toneladas desses talhões × a diferença de tarifa. Uma parte por talhão.
 */
function erroDePrecificacao(cargas: CargaExtrato[], diferenca: number, taxas: TaxasFrete): { tarifa: number; toneladas: number; itens: ItemAcerto[] } | null {
  if (!cargas.length || diferenca < LIMIAR_ACERTO) return null;
  const tarifa = Math.max(taxas.acima10km, ...cargas.map((c) => c.valorPorT));
  const itens = porTalhao(cargas)
    .filter((l) => l.valorPorT < tarifa)
    .map((l) => ({
      texto: `Precificação do frete: ${l.talhao} (${l.trecho} das trincheiras) calculado a ${real(tarifa)}/t, o certo é ${real(l.valorPorT)}/t: ${ton(l.toneladas)} × ${real(tarifa - l.valorPorT)}`,
      valor: r2(l.toneladas * (tarifa - l.valorPorT)),
    }));
  const total = r2(itens.reduce((s, i) => s + i.valor, 0));
  if (!itens.length || Math.abs(total - diferenca) >= 1) return null;
  const resto = r2(diferenca - total);
  if (Math.abs(resto) >= 0.01) itens.push({ texto: 'Arredondamento das toneladas', valor: resto });
  return { tarifa, toneladas: t3(cargas.reduce((s, c) => s + c.toneladas, 0)), itens };
}

/**
 * Diferença de um pagamento feito: o devido no período (recalculado hoje, com a faixa certa de cada talhão
 * e as cargas corrigidas) contra o que foi pago, explicada em partes:
 *  - tarifa: talhão pago a um R$/t diferente do certo (ex.: TL 18A a R$ 17, o certo R$ 13);
 *  - toneladas: pago sobre mais (ou menos) toneladas do que as transportadas (ex.: carga lançada errada na balança).
 */
export function diferencaDoPagamento(d: DadosFrete, p: PagamentoFrete, pagamentos: PagamentoFrete[], taxas: TaxasFrete = TAXAS_PADRAO): DiferencaPagamento {
  // fechamento pela conta corrente: o saldo da conta já leva qualquer diferença
  if (p.contaCorrente) return { pagamento: p, devido: p.liquidoPago, toneladasReais: 0, diferenca: 0, explicacao: [], jaAcertado: 0, pendente: 0 };
  const cargas = cargasDoPagamento(d, p, taxas);
  const linhas = porTalhao(cargas);
  const devido = r2(cargas.reduce((s, c) => s + c.valor, 0));
  const toneladasReais = t3(cargas.reduce((s, c) => s + c.toneladas, 0));
  // transferido diferente do combinado (nota fiscal): também entra no acerto
  const difTransferido = r2((p.valorPago ?? p.liquidoPago) - p.liquidoPago);
  const base = r2(p.fretePago - devido);
  // valor informado ao motorista (o da nota) diferente do que o extrato dava: também entra no acerto
  const esperado = r2(p.fretePago - p.diesel + totalAjustes(p.ajustes) - p.acertos.reduce((s, a) => s + a.valor, 0));
  const difInformado = r2(p.liquidoPago - esperado);
  const diferenca = r2(base + difTransferido + difInformado);
  const explicacao: ItemAcerto[] = [];
  if (p.valorPorTPago != null) {
    for (const l of linhas) {
      const dif = p.valorPorTPago - l.valorPorT;
      if (Math.abs(dif) < 0.005) continue;
      explicacao.push({
        texto: `${l.talhao}: pago a ${real(p.valorPorTPago)}/t, o certo é ${real(l.valorPorT)}/t (talhão a ${l.trecho} das trincheiras): ${ton(l.toneladas)} × ${real(Math.abs(dif))}`,
        valor: r2(dif * l.toneladas),
      });
    }
    const difT = t3(p.toneladasPagas - toneladasReais);
    // diferença de toneladas que importa (abaixo de 50 kg é arredondamento da planilha)
    if (Math.abs(difT) >= 0.05) {
      explicacao.push({
        texto:
          difT > 0
            ? `Toneladas: pago sobre ${ton(p.toneladasPagas)}, mas as cargas somam ${ton(toneladasReais)} (carga corrigida ou excluída depois): ${ton(difT)} × ${real(p.valorPorTPago)}`
            : `Toneladas: pago sobre ${ton(p.toneladasPagas)}, mas as cargas somam ${ton(toneladasReais)} (cargas pesadas depois do pagamento): ${ton(-difT)} × ${real(p.valorPorTPago)}`,
        valor: r2(difT * p.valorPorTPago),
      });
    }
    // centavos de arredondamento das toneladas da planilha
    const resto = r2(base - explicacao.reduce((s, e) => s + e.valor, 0));
    if (Math.abs(resto) >= 0.01) explicacao.push({ texto: 'Arredondamento das toneladas na planilha do pagamento (1 casa decimal)', valor: resto });
  } else if (Math.abs(base) >= 0.01) {
    explicacao.push({ texto: `Frete do extrato ${real(p.fretePago)}; com as cargas de hoje, o devido no período é ${real(devido)}`, valor: base });
  }
  if (Math.abs(difInformado) >= 0.01) {
    const preco = erroDePrecificacao(cargas, difInformado, taxas);
    if (preco) explicacao.push(...preco.itens);
    else explicacao.push({ texto: `Valor da nota ${real(p.liquidoPago)}, o calculado era ${real(esperado)} (erro de cálculo)`, valor: difInformado });
  }
  if (Math.abs(difTransferido) >= 0.01) {
    explicacao.push({ texto: `Transferido ${real(p.valorPago ?? 0)}, o combinado (nota fiscal) era ${real(p.liquidoPago)}`, valor: difTransferido });
  }
  const jaAcertado = r2(pagamentos.flatMap((x) => x.acertos).filter((a) => a.pagamentoId === p.id).reduce((s, a) => s + a.valor, 0));
  return { pagamento: p, devido, toneladasReais, diferenca, explicacao, jaAcertado, pendente: r2(diferenca - jaAcertado) };
}

/** Texto do motivo de um acerto (vai no extrato e fica gravado no pagamento). */
export function motivoDoAcerto(x: DiferencaPagamento): string {
  const p = x.pagamento;
  const quando = `pagamento de ${fmtData(p.pagoEm)}${p.porCaminhao ? '' : ` a ${p.motorista}`} (cargas de ${fmtData(p.periodo.de)} a ${fmtData(p.periodo.ate)})`;
  const cab =
    x.pendente > 0
      ? `Desconto de ${real(x.pendente)}: no ${quando} foram pagos ${real(p.fretePago)} de frete, mas o devido era ${real(x.devido)}.`
      : `Acréscimo de ${real(-x.pendente)}: no ${quando} foram pagos ${real(p.fretePago)} de frete, mas o devido era ${real(x.devido)}.`;
  // uma parte por linha (o extrato na tela e o PDF mostram como lista)
  const partes = x.explicacao.map((e) => `• ${e.texto} = ${real(Math.abs(e.valor))}${e.valor < 0 ? ' a menos' : ' a mais'}`);
  if (x.jaAcertado) partes.push(`• Já acertados ${real(x.jaAcertado)} em pagamentos seguintes.`);
  return [cab, ...partes].join('\n');
}

/**
 * Explicação detalhada do erro de cálculo de um lançamento, linha a linha, para o motorista entender:
 * como foi pago (ou informado), como deveria ser (cargas pesadas, talhão por talhão, com a tarifa certa),
 * a diferença e de onde ela vem. Vazia quando não há diferença.
 */
export function explicacaoDoErro(d: DadosFrete, p: PagamentoFrete, pagamentos: PagamentoFrete[], taxas: TaxasFrete = TAXAS_PADRAO): string[] {
  if (p.contaCorrente) return [];
  const pago = estaPago(p);
  const x = diferencaDoPagamento(d, p, pagamentos, taxas);
  const valor = r2(pago ? (p.valorPago ?? p.liquidoPago) : p.liquidoPago);
  const ajustes = p.ajustes ?? [];
  const totalAcertos = r2(p.acertos.reduce((s, a) => s + a.valor, 0));
  const certo = r2(x.devido - p.diesel + totalAjustes(ajustes) - totalAcertos);
  const dif = r2(valor - certo);
  if (Math.abs(dif) < 0.01) return [];
  const descontos = (): string[] => [
    ...(p.diesel > 0 ? [`(−) Diesel: ${real(p.diesel)}`] : []),
    ...ajustes.map((a) => `(${a.tipo === 'desconto' ? '−' : '+'}) ${a.tipo === 'desconto' ? 'Desconto' : 'Acréscimo'}${a.obs ? ` (${a.obs})` : ''}: ${real(a.valor)}`),
    ...p.acertos.map((a) => `(${a.valor > 0 ? '−' : '+'}) Acerto de pagamento anterior: ${real(Math.abs(a.valor))}`),
  ];
  const out: string[] = [];
  out.push(`${pago ? 'COMO FOI PAGO' : 'COMO FOI INFORMADO'} (cargas de ${fmtData(p.periodo.de)} a ${fmtData(p.periodo.ate)})`);
  const calculado = r2(p.fretePago - p.diesel + totalAjustes(ajustes) - totalAcertos);
  const erroInformado = r2(p.liquidoPago - calculado);
  const preco = p.valorPorTPago == null ? erroDePrecificacao(cargasDoPagamento(d, p, taxas), erroInformado, taxas) : null;
  if (preco) {
    // a nota saiu com a maior tarifa em todos os talhões: é assim que o valor informado foi calculado
    out.push(`Frete: ${ton(preco.toneladas)} × ${real(preco.tarifa)} (a mesma tarifa em todos os talhões) = ${real(r2(p.fretePago + erroInformado))}`);
    out.push(...descontos());
    out.push(`= Valor da nota informado: ${real(p.liquidoPago)}`);
  } else {
    out.push(p.valorPorTPago != null ? `Frete: ${ton(p.toneladasPagas)} × ${real(p.valorPorTPago)} (todos os talhões) = ${real(p.fretePago)}` : `Frete: ${real(p.fretePago)}`);
    out.push(...descontos());
  }
  if (!preco && Math.abs(erroInformado) >= 0.01) {
    out.push(`= Resultado da conta: ${real(calculado)}`);
    out.push(`Valor da nota informado: ${real(p.liquidoPago)} (${real(Math.abs(erroInformado))} ${erroInformado > 0 ? 'a mais' : 'a menos'} que a própria conta: erro ao passar o valor)`);
  } else if (!preco) {
    out.push(`= Valor da nota: ${real(p.liquidoPago)}`);
  }
  if (pago && Math.abs(valor - p.liquidoPago) >= 0.01) out.push(`Transferido: ${real(valor)}`);
  out.push('');
  out.push('COMO DEVERIA SER (cargas pesadas na balança, tarifa de cada talhão)');
  for (const l of porTalhao(cargasDoPagamento(d, p, taxas))) {
    out.push(`${l.talhao}: ${ton(l.toneladas)} × ${real(l.valorPorT)} (${l.trecho} das trincheiras) = ${real(l.valor)}`);
  }
  out.push(`Frete devido: ${ton(x.toneladasReais)} = ${real(x.devido)}`);
  out.push(...descontos());
  out.push(`= Valor certo: ${real(certo)}`);
  out.push('');
  out.push(`DIFERENÇA: ${real(valor)} − ${real(certo)} = ${real(Math.abs(dif))} ${dif > 0 ? (pago ? 'pagos a mais' : 'a mais na nota') : pago ? 'pagos a menos' : 'a menos na nota'}`);
  const soPreco = x.explicacao.length > 0 && x.explicacao.every((e) => e.texto.startsWith('Precificação') || e.texto.startsWith('Arredondamento') || /: pago a R\$/.test(e.texto));
  if (preco || soPreco) {
    out.push(`O erro de cálculo é proveniente da diferença na precificação dos fretes: talhão a até 10 km das trincheiras calculado com a tarifa de mais de 10 km.`);
  }
  if (x.explicacao.length) {
    out.push('DE ONDE VEM A DIFERENÇA');
    for (const e of x.explicacao) out.push(`• ${e.texto} = ${real(Math.abs(e.valor))}${e.valor < 0 ? ' a menos' : ' a mais'}`);
  }
  const int = dif > 0 ? inteirarNotas(d, responsavelDoPagamento(d, p), pagamentos, taxas).find((i) => i.pagamento.id === p.id) : undefined;
  if (int && int.coberto > 0) {
    out.push('');
    out.push('COMO FICA: EM VEZ DE DESCONTO, A NOTA INCLUI AS CARGAS SEGUINTES');
    out.push(...textoInteirar(int));
    out.push(`= Cargas incluídas: ${real(int.coberto)}`);
    out.push('Essas cargas (ou a parte delas) já estão pagas nesta nota e não entram no próximo fechamento.');
    if (int.falta >= 0.01) out.push(`Faltam ${real(int.falta)}: entram as próximas cargas transportadas.`);
  }
  return out;
}

/**
 * Extrato do motorista no período: cargas, frete devido, diesel (só no primeiro pagamento) e os acertos
 * pendentes de pagamentos anteriores dele.
 */
export function montarExtrato(
  d: DadosFrete,
  motorista: string,
  periodo: Periodo,
  pagamentos: PagamentoFrete[],
  diesel = 0,
  taxas: TaxasFrete = TAXAS_PADRAO,
  ajustes: AjusteManual[] = [],
): Extrato {
  const manuais = ajustes.filter((a) => a.valor > 0);
  const liquidoManuais = totalAjustes(manuais);
  const cargas = cargasDoMotorista(d, motorista, periodo, taxas);
  const chave = chaveMotorista(motorista);
  // só os já pagos geram acerto (o que ainda está aguardando nota ou pagamento não tem diferença a acertar)
  const anteriores = pagamentos.filter((p) => chaveMotorista(responsavelDoPagamento(d, p)) === chave && p.periodo.ate < periodo.de && estaPago(p));
  // o lançamento deste mesmo período (já informado) não conta como acerto feito: senão o extrato perde o desconto que ele mesmo leva
  const outros = pagamentos.filter((p) => !(chaveMotorista(responsavelDoPagamento(d, p)) === chave && p.periodo.de === periodo.de && p.periodo.ate === periodo.ate));
  const pendentes = anteriores
    .map((p) => diferencaDoPagamento(d, p, outros, taxas))
    // abaixo de R$ 1,00 é só arredondamento das toneladas da planilha: não vira acerto
    .filter((x) => Math.abs(x.pendente) >= LIMIAR_ACERTO)
    .sort((a, b) => a.pendente - b.pendente); // acréscimos (negativos) primeiro: aumentam o que dá para descontar
  const freteDevido = r2(cargas.reduce((s, c) => s + c.valor, 0));
  // o desconto vai até zerar o pagamento; o que sobrar fica para o próximo
  let capacidade = r2(freteDevido - diesel + liquidoManuais);
  // nota anterior com valor a mais: ela inclui cargas deste período para inteirar o valor (não é um desconto solto)
  const inteiradas = pendentes.some((x) => x.pendente > 0) ? inteirarNotas(d, motorista, outros, taxas) : [];
  const acertos = pendentes.map((x) => {
    const aplicado = x.pendente < 0 ? x.pendente : r2(Math.min(x.pendente, Math.max(0, capacidade)));
    capacidade = r2(capacidade - aplicado);
    const int = inteiradas.find((i) => i.pagamento.id === x.pagamento.id);
    const aqui = int && { ...int, pedacos: int.pedacos.filter((c) => c.carga.saidaEm.slice(0, 10) >= periodo.de && c.carga.saidaEm.slice(0, 10) <= periodo.ate) };
    const motivo =
      aqui && aqui.pedacos.length
        ? [
            `Cargas já pagas: a nota de ${fmtData(x.pagamento.pagoEm || x.pagamento.informadoEm || x.pagamento.periodo.ate)} (cargas de ${fmtData(x.pagamento.periodo.de)} a ${fmtData(x.pagamento.periodo.ate)}) saiu com ${real(x.pendente)} a mais e inclui estas cargas para inteirar o valor:`,
            ...textoInteirar(aqui),
            ...x.explicacao.map((e) => `• Por que a mais: ${e.texto} = ${real(Math.abs(e.valor))}`),
          ].join('\n')
        : motivoDoAcerto(x);
    return { ...x, aplicado, restante: r2(x.pendente - aplicado), motivo };
  });
  const totalAcertos = r2(acertos.reduce((s, a) => s + a.aplicado, 0));
  const saldoParaProximo = r2(acertos.reduce((s, a) => s + a.restante, 0));
  return {
    motorista,
    periodo,
    placas: [...new Set(cargas.map((c) => c.placa))],
    motoristas: porMotorista(cargas),
    cargas,
    porTalhao: porTalhao(cargas),
    toneladas: t3(cargas.reduce((s, c) => s + c.toneladas, 0)),
    freteDevido,
    diesel: r2(diesel),
    ajustes: manuais,
    acertos,
    totalAcertos,
    saldoParaProximo,
    aPagar: r2(freteDevido - diesel + liquidoManuais - totalAcertos),
  };
}

/** Quem dirigiu no extrato e quanto (o titular primeiro). */
function porMotorista(cargas: CargaExtrato[]): { nome: string; cargas: number; toneladas: number }[] {
  const m = new Map<string, { nome: string; cargas: number; toneladas: number }>();
  for (const c of cargas) {
    const k = chaveMotorista(c.motorista);
    const l = m.get(k) ?? { nome: c.motorista, cargas: 0, toneladas: 0 };
    l.cargas++;
    l.toneladas += c.toneladas;
    m.set(k, l);
  }
  return [...m.values()].map((l) => ({ ...l, toneladas: t3(l.toneladas) })).sort((a, b) => b.toneladas - a.toneladas);
}

/** Titulares dos caminhões com carga no período (ou com acerto pendente), em ordem de nome: um extrato por caminhão. */
export function motoristasDoPeriodo(d: DadosFrete, periodo: Periodo, pagamentos: PagamentoFrete[] = []): string[] {
  const nomes = new Map<string, string>();
  for (const c of d.cargas) {
    if (!cargaPesada(c) || ehFrotaPropria(c.placa) || c.saidaEm.slice(0, 10) < periodo.de || c.saidaEm.slice(0, 10) > periodo.ate) continue;
    const m = responsavelDaCarga(d, c);
    nomes.set(chaveMotorista(m), m);
  }
  for (const p of pagamentos) {
    const r = responsavelDoPagamento(d, p);
    if (p.periodo.ate < periodo.de && !nomes.has(chaveMotorista(r))) nomes.set(chaveMotorista(r), r);
  }
  return [...nomes.values()].sort((a, b) => a.localeCompare(b, 'pt-BR'));
}

/** Lançamento já pago (registros antigos e importados não têm status: valem como pagos). */
export function estaPago(p: Pick<PagamentoFrete, 'status'>): boolean {
  return (p.status ?? 'pago') === 'pago';
}

/**
 * Corrige o valor informado ao motorista (o da nota fiscal). Informado a mais: os descontos deste lançamento
 * deixam de valer até cobrir a diferença (voltam a ficar pendentes e entram no próximo extrato, com o motivo
 * original); o que sobrar, e o informado a menos, viram acerto deste lançamento depois de pago.
 */
export function corrigirValorInformado(l: Pick<PagamentoFrete, 'liquidoPago' | 'acertos'>, novo: number): Pick<PagamentoFrete, 'liquidoPago' | 'acertos'> {
  let sobra = r2(novo - l.liquidoPago);
  const acertos = [...l.acertos].reverse().map((a) => {
    if (sobra <= 0 || a.valor <= 0) return a;
    const tira = Math.min(sobra, a.valor);
    sobra = r2(sobra - tira);
    return { ...a, valor: r2(a.valor - tira) };
  });
  return { liquidoPago: r2(novo), acertos: acertos.reverse().filter((a) => Math.abs(a.valor) >= 0.005) };
}

/** Lançamento do extrato informado ao motorista (o que vai para o Firestore): aguarda a nota fiscal e o pagamento. */
export function lancamentoDoExtrato(e: Extrato, informadoEm: string, observacoes = ''): Omit<PagamentoFrete, 'id'> {
  return {
    motorista: e.motorista,
    placa: e.placas.join(', '),
    periodo: e.periodo,
    status: 'informado',
    informadoEm,
    pagoEm: '',
    valorPago: null,
    toneladasPagas: e.toneladas,
    valorPorTPago: null,
    fretePago: e.freteDevido,
    diesel: e.diesel,
    ...(e.ajustes.length ? { ajustes: e.ajustes } : {}),
    acertos: e.acertos.filter((a) => a.aplicado !== 0).map((a) => ({ pagamentoId: a.pagamento.id, valor: a.aplicado, motivo: a.motivo })),
    liquidoPago: e.aPagar,
    origem: 'app',
    porCaminhao: true,
    ...(observacoes ? { observacoes } : {}),
  };
}

/**
 * Linha da conta corrente do caminhão (como extrato de banco): o frete das cargas entra como crédito do
 * motorista; diesel, descontos e pagamentos feitos saem como débito. Saldo positivo = a empresa deve ao
 * motorista; negativo = ele recebeu a mais. Nota informada e pagamento programado aparecem só para
 * consulta (não mexem no saldo). Os acertos automáticos não entram: o saldo já mostra o pago a mais.
 */
export interface LinhaConta {
  data: string;
  tipo: 'frete' | 'diesel' | 'desconto' | 'acrescimo' | 'pagamento' | 'ajuste' | 'programado';
  descricao: string;
  detalhe?: string;
  credito: number;
  debito: number;
  saldo: number;
  /** Só informação (nota informada, pagamento programado): não entra no saldo. */
  informativa?: boolean;
  /** Lançamento feito à mão na conta (pode ser excluído). */
  manualId?: string;
  /** Frete do dia: lançamentos (fechamentos) que contemplam as cargas do dia e quantas ainda não estão em nenhum. */
  cobertura?: { pagamentos: PagamentoFrete[]; aFechar: number };
  /** Linha de um lançamento (nota informada, a pagar, pagamento). */
  pagamentoId?: string;
  /** Explicação detalhada do erro de cálculo (ver explicacaoDoErro), uma linha por item. */
  explicacao?: string[];
}

/** Lançamentos do caminhão (os antigos por motorista vão para o titular), os de extrato antes dos de conta. */
function pagamentosDoCaminhao(d: DadosFrete, titular: string, pagamentos: PagamentoFrete[]): PagamentoFrete[] {
  const chave = chaveMotorista(titular);
  return pagamentos
    .filter((p) => chaveMotorista(responsavelDoPagamento(d, p)) === chave)
    .sort((a, b) => Number(!!a.contaCorrente) - Number(!!b.contaCorrente) || a.periodo.de.localeCompare(b.periodo.de));
}

/** Lançamento que contempla a carga: o período cobre o dia e, nos antigos (por motorista), o motorista é o da carga. */
function pagamentoDaCarga(c: CargaExtrato, doCaminhao: PagamentoFrete[]): PagamentoFrete | undefined {
  const dia = c.saidaEm.slice(0, 10);
  return doCaminhao.find((p) => p.periodo.de <= dia && dia <= p.periodo.ate && (p.porCaminhao || chaveMotorista(p.motorista) === chaveMotorista(c.motorista)));
}

/** Pedaço de uma carga que entra numa nota para inteirar o valor dela (a carga toda ou só parte). */
export interface PedacoCarga {
  carga: CargaExtrato;
  valor: number;
  toneladas: number;
  /** Só parte da carga (o resto fica para o fechamento seguinte). */
  parcial: boolean;
}

/**
 * Nota que saiu com valor a mais (erro de cálculo, transferido a mais): em vez de virar débito na conta,
 * ela inclui as cargas seguintes do caminhão até inteirar o valor; a última pode entrar só em parte.
 * Essas cargas (ou a parte delas) não entram no próximo fechamento.
 */
export interface Inteirar {
  pagamento: PagamentoFrete;
  /** Valor a mais da nota, a cobrir com cargas seguintes. */
  excesso: number;
  pedacos: PedacoCarga[];
  /** Valor das cargas incluídas (até o excesso). */
  coberto: number;
  /** O que ainda falta inteirar (ainda não há cargas suficientes). */
  falta: number;
}

/**
 * Notas do caminhão com valor a mais e as cargas que as inteiram: as cargas depois do período da nota, em
 * ordem, que não estão no período de outro extrato (os fechamentos pela conta corrente já descontavam o a mais).
 */
export function inteirarNotas(d: DadosFrete, titular: string, pagamentos: PagamentoFrete[], taxas: TaxasFrete = TAXAS_PADRAO): Inteirar[] {
  const extratos = pagamentosDoCaminhao(d, titular, pagamentos).filter((p) => !p.contaCorrente);
  const notas = extratos
    .map((p) => ({ p, excesso: diferencaDoPagamento(d, p, pagamentos, taxas).pendente }))
    .filter((x) => x.excesso >= LIMIAR_ACERTO)
    .sort((a, b) => a.p.periodo.ate.localeCompare(b.p.periodo.ate) || a.p.periodo.de.localeCompare(b.p.periodo.de));
  if (!notas.length) return [];
  const livres = cargasDoMotorista(d, titular, { de: '0000-01-01', ate: '9999-12-31' }, taxas).filter((c) => !pagamentoDaCarga(c, extratos));
  const usado = new Map<string, number>();
  return notas.map(({ p, excesso }) => {
    let falta = excesso;
    const pedacos: PedacoCarga[] = [];
    for (const c of livres) {
      if (falta < 0.005) break;
      if (c.saidaEm.slice(0, 10) <= p.periodo.ate) continue;
      const total = r2(c.valor);
      const livre = r2(total - (usado.get(c.id) ?? 0));
      if (livre < 0.005) continue;
      const v = r2(Math.min(livre, falta));
      usado.set(c.id, r2((usado.get(c.id) ?? 0) + v));
      pedacos.push({ carga: c, valor: v, toneladas: total > 0 ? t3((c.toneladas * v) / total) : 0, parcial: v < total - 0.005 });
      falta = r2(falta - v);
    }
    const coberto = r2(pedacos.reduce((s, x) => s + x.valor, 0));
    return { pagamento: p, excesso, pedacos, coberto, falta: r2(excesso - coberto) };
  });
}

/** Pedaços de cada carga que inteiram notas anteriores (por id da carga), com a nota de cada um. */
function pedacosPorCarga(xs: Inteirar[]): Map<string, (PedacoCarga & { pagamento: PagamentoFrete })[]> {
  const m = new Map<string, (PedacoCarga & { pagamento: PagamentoFrete })[]>();
  for (const i of xs) for (const x of i.pedacos) m.set(x.carga.id, [...(m.get(x.carga.id) ?? []), { ...x, pagamento: i.pagamento }]);
  return m;
}

/** As cargas que inteiram a nota, por dia: "01/12: 2 cargas (20,6 t) = R$ 280,00", "02/12: parte de 1 carga (0,4 de 10,3 t) = R$ 5,58". */
export function textoInteirar(i: Inteirar): string[] {
  const dias = new Map<string, PedacoCarga[]>();
  for (const x of i.pedacos) {
    const dia = x.carga.saidaEm.slice(0, 10);
    dias.set(dia, [...(dias.get(dia) ?? []), x]);
  }
  const out: string[] = [];
  for (const [dia, xs] of dias) {
    const inteiras = xs.filter((x) => !x.parcial);
    const partes = xs.filter((x) => x.parcial);
    const dd = fmtData(dia).slice(0, 5);
    if (inteiras.length) {
      out.push(`• ${dd}: ${inteiras.length} carga${inteiras.length > 1 ? 's' : ''} (${ton(inteiras.reduce((s, x) => s + x.toneladas, 0))}) = ${real(r2(inteiras.reduce((s, x) => s + x.valor, 0)))}`);
    }
    for (const x of partes) {
      out.push(`• ${dd}: parte da carga ${x.carga.romaneio ? `romaneio ${x.carga.romaneio} ` : ''}(${ton(x.toneladas)} de ${ton(x.carga.toneladas)}) = ${real(x.valor)}`);
    }
  }
  return out;
}

/** Cargas do dia num grupo (fechamento); inteirar: entra para inteirar a nota; toneladasTotal: só parte da carga. */
export type CargaNoGrupo = CargaExtrato & { inteirar?: boolean; toneladasTotal?: number };

export interface DiaCargas {
  data: string;
  cargas: CargaNoGrupo[];
  toneladas: number;
  valor: number;
}

/** Cargas contempladas por um lançamento (ou ainda sem fechamento, quando pagamento = null). */
export interface GrupoCargas {
  pagamento: PagamentoFrete | null;
  dias: DiaCargas[];
  cargas: number;
  toneladas: number;
  valor: number;
}

/** Cargas do caminhão agrupadas pelo fechamento que as contempla, dia a dia; as ainda não fechadas no fim. */
export function cargasPorFechamento(d: DadosFrete, titular: string, pagamentos: PagamentoFrete[], ate = '9999-12-31', taxas: TaxasFrete = TAXAS_PADRAO): GrupoCargas[] {
  const doCaminhao = pagamentosDoCaminhao(d, titular, pagamentos);
  const pedacos = pedacosPorCarga(inteirarNotas(d, titular, pagamentos, taxas));
  const grupos = new Map<string, GrupoCargas>();
  const adicionar = (p: PagamentoFrete | null, c: CargaNoGrupo) => {
    const k = p?.id ?? '';
    let g = grupos.get(k);
    if (!g) grupos.set(k, (g = { pagamento: p, dias: [], cargas: 0, toneladas: 0, valor: 0 }));
    const data = c.saidaEm.slice(0, 10);
    let dia = g.dias.find((x) => x.data === data);
    if (!dia) g.dias.push((dia = { data, cargas: [], toneladas: 0, valor: 0 }));
    dia.cargas.push(c);
    dia.toneladas = t3(dia.toneladas + c.toneladas);
    dia.valor = r2(dia.valor + c.valor);
    g.cargas++;
    g.toneladas = t3(g.toneladas + c.toneladas);
    g.valor = r2(g.valor + c.valor);
  };
  for (const c of cargasDoMotorista(d, titular, { de: '0000-01-01', ate }, taxas)) {
    // a carga (ou parte dela) que inteira uma nota anterior fica com ela; o resto, com o fechamento do período
    const ps = pedacos.get(c.id) ?? [];
    for (const x of ps) adicionar(x.pagamento, { ...c, toneladas: x.toneladas, valor: x.valor, inteirar: true, ...(x.parcial ? { toneladasTotal: c.toneladas } : {}) });
    const usado = r2(ps.reduce((s, x) => s + x.valor, 0));
    const resto = r2(c.valor - usado);
    if (resto < 0.005) continue;
    adicionar(pagamentoDaCarga(c, doCaminhao) ?? null, usado ? { ...c, toneladas: t3(c.toneladas - ps.reduce((s, x) => s + x.toneladas, 0)), valor: resto, toneladasTotal: c.toneladas } : c);
  }
  return [...grupos.values()].sort((a, b) => {
    if (!a.pagamento || !b.pagamento) return Number(!a.pagamento) - Number(!b.pagamento);
    return a.dias[0].data.localeCompare(b.dias[0].data);
  });
}

/** Desconto ou acréscimo lançado à mão na conta corrente do caminhão (diesel, adiantamento, ajuste...). */
export interface LancamentoConta {
  id: string;
  /** Titular do caminhão. */
  motorista: string;
  data: string;
  tipo: 'desconto' | 'acrescimo';
  valor: number;
  obs: string;
}

/** Valor da nota acima do que o extrato dava (erro de cálculo), num lançamento. */
function erroNota(p: PagamentoFrete): number {
  return r2(p.liquidoPago - (p.fretePago - p.diesel + totalAjustes(p.ajustes) - p.acertos.reduce((s, a) => s + a.valor, 0)));
}

export function contaCorrente(
  d: DadosFrete,
  titular: string,
  pagamentos: PagamentoFrete[],
  ate = '9999-12-31',
  taxas: TaxasFrete = TAXAS_PADRAO,
  manuais: LancamentoConta[] = [],
): LinhaConta[] {
  const linhas: Omit<LinhaConta, 'saldo'>[] = [];
  for (const m of manuais) {
    if (chaveMotorista(m.motorista) !== chaveMotorista(titular) || m.data > ate || !(m.valor > 0)) continue;
    linhas.push({
      data: m.data,
      tipo: m.tipo,
      descricao: `${m.tipo === 'desconto' ? 'Desconto' : 'Acréscimo'}${m.obs ? `: ${m.obs}` : ''}`,
      credito: m.tipo === 'acrescimo' ? r2(m.valor) : 0,
      debito: m.tipo === 'desconto' ? r2(m.valor) : 0,
      manualId: m.id,
    });
  }
  // frete: uma linha por dia, com os talhões
  const porDia = new Map<string, CargaExtrato[]>();
  for (const c of cargasDoMotorista(d, titular, { de: '0000-01-01', ate }, taxas)) {
    const dia = c.saidaEm.slice(0, 10);
    porDia.set(dia, [...(porDia.get(dia) ?? []), c]);
  }
  const doCaminhao = pagamentosDoCaminhao(d, titular, pagamentos);
  // notas com valor a mais: inteiradas com as cargas seguintes (a parte delas já paga sai do frete do dia)
  const inteiradas = inteirarNotas(d, titular, pagamentos, taxas);
  const inteiradaDe = new Map(inteiradas.map((i) => [i.pagamento.id, i]));
  const pedacos = pedacosPorCarga(inteiradas);
  for (const [dia, cs] of porDia) {
    const t = cs.reduce((s, c) => s + c.toneladas, 0);
    const ps = cs.flatMap((c) => pedacos.get(c.id) ?? []);
    const jaPago = r2(ps.reduce((s, x) => s + x.valor, 0));
    // carga ainda a fechar: sem fechamento do período e não paga inteira por uma nota anterior
    const cobertos = cs.map((c) => pagamentoDaCarga(c, doCaminhao));
    const aFechar = cs.filter((c, i) => !cobertos[i] && r2(c.valor - (pedacos.get(c.id) ?? []).reduce((s, x) => s + x.valor, 0)) >= 0.005).length;
    const outros = [...new Set(cs.map((c) => c.motorista))].filter((m) => chaveMotorista(m) !== chaveMotorista(titular));
    const notasAnt = [...new Set(ps.map((x) => x.pagamento))];
    linhas.push({
      data: dia,
      tipo: 'frete',
      descricao: `Frete: ${cs.length} carga${cs.length > 1 ? 's' : ''}, ${ton(t)}${outros.length ? ` (${outros.join(', ')})` : ''}`,
      detalhe: [
        porTalhao(cs).map((l) => `${l.talhao}: ${ton(l.toneladas)} × ${real(l.valorPorT)}`).join(' · '),
        jaPago
          ? `${real(r2(cs.reduce((s, c) => s + c.valor, 0)))} de frete, ${real(jaPago)} já pagos na nota ${notasAnt.map((p) => `${p.notaFiscal?.numero ? `${p.notaFiscal.numero} ` : ''}(cargas de ${fmtData(p.periodo.de).slice(0, 5)} a ${fmtData(p.periodo.ate).slice(0, 5)})`).join(' e ')} para inteirar o valor dela`
          : '',
      ].filter(Boolean).join(' · '),
      credito: r2(cs.reduce((s, c) => s + c.valor, 0) - jaPago),
      debito: 0,
      cobertura: { pagamentos: [...new Set([...notasAnt, ...cobertos.filter((p): p is PagamentoFrete => !!p)])], aFechar },
    });
  }
  const chave = chaveMotorista(titular);
  for (const p of pagamentos) {
    if (chaveMotorista(responsavelDoPagamento(d, p)) !== chave) continue;
    const quem = chaveMotorista(p.motorista) === chave ? '' : ` (${p.motorista})`;
    const ref = `cargas de ${fmtData(p.periodo.de).slice(0, 5)} a ${fmtData(p.periodo.ate).slice(0, 5)}`;
    const nota = p.notaFiscal?.numero ? `nota ${p.notaFiscal.numero}` : '';
    const dataLanc = p.informadoEm || p.pagoEm || p.periodo.ate;
    if (dataLanc > ate && (!estaPago(p) || (p.pagoEm || p.periodo.ate) > ate)) continue;
    if (p.contaCorrente) {
      // fechamento da conta: só o pagamento mexe no saldo
      const fech = `fechamento até ${fmtData(p.periodo.ate)}`;
      if (estaPago(p)) {
        const data = p.pagoEm || p.periodo.ate;
        if (data <= ate) linhas.push({ data, tipo: 'pagamento', descricao: `Pagamento${quem}`, detalhe: [fech, nota].filter(Boolean).join(' · '), credito: 0, debito: r2(p.valorPago ?? p.liquidoPago), pagamentoId: p.id });
      } else {
        linhas.push({
          // agendado: na data do pagamento; o dia em que foi registrado vai no detalhe
          data: p.aPagarEm || dataLanc,
          tipo: 'programado',
          descricao: p.aPagarEm ? `A pagar ${real(p.valorAPagar ?? p.liquidoPago)} em ${fmtData(p.aPagarEm)}` : `Nota a emitir: ${real(p.liquidoPago)}`,
          detalhe: [
            p.aPagarEm && p.informadoEm ? `registrado em ${fmtData(p.informadoEm)}` : '',
            fech,
            nota ? `nota ${p.notaFiscal!.numero} de ${real(p.liquidoPago)}` : 'aguardando nota fiscal',
          ].filter(Boolean).join(' · '),
          credito: 0,
          debito: 0,
          informativa: true,
          pagamentoId: p.id,
        });
      }
      continue;
    }
    // diesel: informado no fim do período a que pertence (o de novembro, em 30/11)
    if (p.diesel > 0) {
      linhas.push({ data: p.periodo.ate, tipo: 'diesel', descricao: `Diesel${quem}`, detalhe: `informado em ${fmtData(p.periodo.ate)}, descontado no pagamento das ${ref}`, credito: 0, debito: r2(p.diesel), pagamentoId: p.id });
    }
    // descontos e acréscimos do extrato (ex.: diesel lançado como desconto): também no fim do período
    for (const a of p.ajustes ?? []) {
      linhas.push({
        data: p.periodo.ate,
        tipo: a.tipo,
        descricao: `${a.tipo === 'desconto' ? 'Desconto' : 'Acréscimo'}${a.obs ? `: ${a.obs}` : ''}${quem}`,
        detalhe: `informado em ${fmtData(p.periodo.ate)}, descontado no pagamento das ${ref}`,
        pagamentoId: p.id,
        credito: a.tipo === 'acrescimo' ? r2(a.valor) : 0,
        debito: a.tipo === 'desconto' ? r2(a.valor) : 0,
      });
    }
    if (estaPago(p)) {
      const data = p.pagoEm || p.periodo.ate;
      if (data <= ate) {
        // pago a mais (ex.: valor da nota calculado errado no primeiro fechamento): o pagamento se divide em
        // o devido e o ajuste, com o motivo; o saldo fica igual, mas a causa aparece no débito
        const pago = r2(p.valorPago ?? p.liquidoPago);
        const x = diferencaDoPagamento(d, p, pagamentos, taxas);
        const aMais = x.diferenca >= LIMIAR_ACERTO ? x.diferenca : 0;
        linhas.push({ data, tipo: 'pagamento', descricao: `Pagamento${quem}`, detalhe: [ref, nota, aMais ? `pago ${real(pago)}` : ''].filter(Boolean).join(' · '), credito: 0, debito: r2(pago - aMais), pagamentoId: p.id });
        if (aMais) {
          // o a mais paga as cargas seguintes (que saem do frete delas); só o que não couber nelas fica de débito
          const int = inteiradaDe.get(p.id);
          const cob = int?.coberto ?? 0;
          const resta = r2(aMais - cob);
          linhas.push({
            data,
            tipo: 'ajuste',
            descricao: cob
              ? `Nota com ${real(aMais)} a mais: inclui as cargas seguintes para inteirar o valor${quem}`
              : `Ajuste: cálculo errado no valor da nota (pago a mais)${quem}`,
            detalhe: [
              `no pagamento das ${ref}: pago ${real(pago)}, o certo era ${real(r2(pago - aMais))}`,
              cob ? `cargas incluídas: ${textoInteirar(int!).map((s) => s.replace(/^• /, '')).join('; ')}` : '',
              int && int.falta >= 0.01 ? `faltam ${real(int.falta)}, inteirados com as próximas cargas` : '',
              resta - (int?.falta ?? 0) >= 0.01 ? `${real(r2(resta - (int?.falta ?? 0)))} já descontados no pagamento seguinte` : '',
            ].filter(Boolean).join(' · '),
            credito: 0,
            debito: resta,
            pagamentoId: p.id,
            explicacao: explicacaoDoErro(d, p, pagamentos, taxas),
          });
        }
      }
    } else {
      const valor = p.valorAPagar ?? p.liquidoPago;
      linhas.push({
        // agendado: na data do pagamento; o dia em que foi registrado vai no detalhe
        data: p.aPagarEm || dataLanc,
        tipo: 'programado',
        descricao: p.aPagarEm ? `A pagar ${real(valor)} em ${fmtData(p.aPagarEm)}${quem}` : `Informado ao motorista: ${real(p.liquidoPago)}${quem}`,
        detalhe: [
          p.aPagarEm && p.informadoEm ? `registrado em ${fmtData(p.informadoEm)}` : '',
          ref,
          nota || 'aguardando nota fiscal',
          p.aPagarEm && Math.abs(valor - p.liquidoPago) >= 0.01 ? `valor da nota ${real(p.liquidoPago)}` : '',
          erroNota(p) >= 0.01
            ? `inclui ${real(erroNota(p))} a mais por cálculo errado no valor da nota${erroDePrecificacao(cargasDoPagamento(d, p, taxas), erroNota(p), taxas) ? ', proveniente da diferença na precificação dos fretes' : ''}`
            : '',
          inteiradaDe.get(p.id)?.coberto
            ? `inteirado com as cargas seguintes: ${textoInteirar(inteiradaDe.get(p.id)!).map((s) => s.replace(/^• /, '')).join('; ')}${inteiradaDe.get(p.id)!.falta >= 0.01 ? ` (faltam ${real(inteiradaDe.get(p.id)!.falta)}, inteirados com as próximas cargas)` : ''}`
            : '',
        ].filter(Boolean).join(' · '),
        credito: 0,
        debito: 0,
        informativa: true,
        pagamentoId: p.id,
        ...(erroNota(p) >= 0.01 ? { explicacao: explicacaoDoErro(d, p, pagamentos, taxas) } : {}),
      });
    }
  }
  // em ordem de data; no mesmo dia: fretes, depois descontos, depois pagamentos
  const ordem: Record<LinhaConta['tipo'], number> = { frete: 0, acrescimo: 1, diesel: 2, desconto: 3, programado: 4, pagamento: 5, ajuste: 6 };
  linhas.sort((a, b) => a.data.localeCompare(b.data) || ordem[a.tipo] - ordem[b.tipo]);
  let saldo = 0;
  return linhas.map((l) => {
    saldo = r2(saldo + l.credito - l.debito);
    return { ...l, saldo };
  });
}
/** Situação da conta para um novo fechamento até a data: o que o motorista deve faturar agora. */
export interface FechamentoConta {
  titular: string;
  /** Primeiro dia ainda não fechado (dia seguinte ao último fechamento ou lançamento). */
  desde: string;
  ate: string;
  saldoAnterior: number;
  /** Lançamentos da conta de "desde" até "ate" (sem os informativos). */
  movimentos: LinhaConta[];
  /** Saldo da conta na data (fretes − descontos − pagamentos feitos). */
  saldo: number;
  /** Notas já informadas e ainda não pagas: saem do valor desta nota. */
  abertos: PagamentoFrete[];
  /** Valor da nota deste fechamento = saldo − notas em aberto. */
  valorNota: number;
  /** Explicação do erro de cálculo das notas em aberto que têm erro (por id do lançamento). */
  explicacoes: Record<string, string[]>;
  /** Notas com valor a mais inteiradas com cargas seguintes (por id do lançamento). */
  inteiradas: Record<string, Inteirar>;
}

/**
 * Quanto da nota em aberto sai do saldo: o valor da nota menos a parte que paga cargas seguintes (para inteirar
 * o valor); essa parte já saiu do frete dessas cargas na conta.
 */
export function valorEmAberto(p: PagamentoFrete, inteirada?: Inteirar): number {
  return r2(p.liquidoPago - (inteirada?.coberto ?? 0));
}

export function fechamentoDaConta(
  d: DadosFrete,
  titular: string,
  pagamentos: PagamentoFrete[],
  manuais: LancamentoConta[],
  ate: string,
  taxas: TaxasFrete = TAXAS_PADRAO,
): FechamentoConta {
  const chave = chaveMotorista(titular);
  const doCaminhao = pagamentos.filter((p) => chaveMotorista(responsavelDoPagamento(d, p)) === chave);
  const ultimo = doCaminhao.map((p) => p.periodo.ate).filter((x) => x < ate).sort().pop();
  const desde = ultimo ? proximoDia(ultimo) : '0000-01-01';
  const linhas = contaCorrente(d, titular, pagamentos, ate, taxas, manuais).filter((l) => !l.informativa);
  const antes = linhas.filter((l) => l.data < desde);
  const saldoAnterior = antes.length ? antes[antes.length - 1].saldo : 0;
  const saldo = linhas.length ? linhas[linhas.length - 1].saldo : 0;
  // nota em aberto = fechamento não pago cujas cargas começam até a data: as cargas dele já estão no saldo, não
  // importa quando foi informado (antes contava só o informado até a data, e fechar até ontem um caminhão
  // informado hoje faturava as mesmas cargas de novo)
  const abertos = doCaminhao.filter((p) => !estaPago(p) && p.periodo.de <= ate);
  const inteiradas = Object.fromEntries(inteirarNotas(d, titular, pagamentos, taxas).filter((i) => i.coberto > 0).map((i) => [i.pagamento.id, i]));
  return {
    titular,
    desde,
    ate,
    saldoAnterior,
    movimentos: linhas.filter((l) => l.data >= desde),
    saldo,
    abertos,
    inteiradas,
    valorNota: r2(saldo - abertos.reduce((s, p) => s + valorEmAberto(p, inteiradas[p.id]), 0)),
    explicacoes: Object.fromEntries(abertos.map((p) => [p.id, explicacaoDoErro(d, p, pagamentos, taxas)]).filter(([, e]) => e.length)),
  };
}

function proximoDia(data: string): string {
  const dt = new Date(`${data}T12:00:00`);
  dt.setDate(dt.getDate() + 1);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

/** Lançamento do fechamento da conta (o que vai para o Firestore): informado ao motorista, aguarda nota e pagamento. */
export function lancamentoDaConta(f: FechamentoConta, placa: string, informadoEm: string, valorNota = f.valorNota): Omit<PagamentoFrete, 'id'> {
  return {
    motorista: f.titular,
    placa,
    periodo: { de: f.desde === '0000-01-01' ? (f.movimentos[0]?.data ?? f.ate) : f.desde, ate: f.ate },
    status: 'informado',
    informadoEm,
    pagoEm: '',
    valorPago: null,
    toneladasPagas: 0,
    valorPorTPago: null,
    fretePago: r2(valorNota),
    diesel: 0,
    acertos: [],
    liquidoPago: r2(valorNota),
    origem: 'app',
    porCaminhao: true,
    contaCorrente: true,
  };
}