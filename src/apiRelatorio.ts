import { dieselNoPeriodo, type Periodo } from './periodo';
import { montarRelatorioPagamento, TAXAS_PADRAO, valorPorTDoTalhao, type TaxasFrete } from './relatorioPagamento';
import type { Dados } from './tipos';

/**
 * Resposta da API do relatório de pagamento (GET /v1/relatorio-pagamento). Mesmas contas do Excel do app:
 * peso líquido por caminhão, separado por motorista e talhão, frete por talhão (trecho até as trincheiras),
 * valor, diesel e saldo. Sem dados bancários (CNPJ, banco, agência, conta, nota).
 *
 * Toneladas com 3 casas, reais com 2. Datas "AAAA-MM-DD"; data e hora "AAAA-MM-DDTHH:mm" (hora local).
 */
export const VERSAO_API = '1';

export interface RespostaRelatorioPagamento {
  versao: string;
  geradoEm: string;
  periodo: Periodo;
  taxasFrete: { ate10kmPorT: number; acima10kmPorT: number };
  totais: { cargas: number; toneladas: number; valor: number; diesel: number; saldo: number };
  caminhoes: {
    numero: number | null;
    placa: string;
    motoristaTitular: string;
    motoristas: string[];
    cargas: number;
    toneladas: number;
    valor: number;
    /** Diesel do caminhão nos meses do período; null se não lançado. */
    diesel: number | null;
    saldo: number;
    porTalhao: {
      motorista: string;
      talhaoId: string;
      talhao: string;
      colheita: { finalizada: boolean; data: string | null; texto: string };
      trecho: { acima10km: boolean; origem: string; linhaRetaKm: number | null };
      valorPorT: number;
      cargas: number;
      toneladas: number;
      valor: number;
    }[];
  }[];
  talhoes: {
    talhaoId: string;
    talhao: string;
    colheita: { finalizada: boolean; data: string | null; texto: string };
    trecho: { acima10km: boolean; origem: string; linhaRetaKm: number | null };
    valorPorT: number;
    cargas: number;
    toneladas: number;
    valor: number;
  }[];
  cargas: {
    romaneio: string;
    saidaEm: string;
    talhao: string;
    numero: number | null;
    placa: string;
    motorista: string;
    liquidoKg: number;
    /** Peso fora do normal (provável erro de lançamento na balança): conferir antes de pagar. */
    pesoSuspeito: boolean;
  }[];
  avisos: string[];
}

const t3 = (v: number) => Math.round(v * 1000) / 1000;
const r2 = (v: number) => Math.round(v * 100) / 100;
const km1 = (v: number | null) => (v == null ? null : Math.round(v * 10) / 10);

/** Monta a resposta da API com os dados do Firestore (cargas, talhões, veículos) e o diesel por mês. */
export function relatorioPagamentoApi(
  d: Pick<Dados, 'cargas' | 'talhoes' | 'veiculos'>,
  dieselPorMes: Record<string, Record<string, number>>,
  periodo: Periodo,
  taxas: TaxasFrete = TAXAS_PADRAO,
  agora: Date = new Date(),
): RespostaRelatorioPagamento {
  const rel = montarRelatorioPagamento(d, periodo);
  const situacaoTalhao = new Map(rel.talhoes.map((t) => [t.talhaoId, t]));
  const colheitaDe = (id: string) => {
    const t = situacaoTalhao.get(id);
    return { finalizada: t?.finalizada ?? false, data: t?.data ?? null, texto: t?.situacao ?? '' };
  };

  const caminhoes = rel.caminhoes.map((c) => {
    const porTalhao = c.linhas.map((l) => {
      const valorPorT = valorPorTDoTalhao(l.frete.acima10km, taxas);
      return {
        motorista: l.motorista,
        talhaoId: l.talhaoId,
        talhao: l.talhao,
        colheita: colheitaDe(l.talhaoId),
        trecho: { acima10km: l.frete.acima10km, origem: l.frete.origem, linhaRetaKm: km1(l.frete.linhaRetaKm) },
        valorPorT,
        cargas: l.n,
        toneladas: t3(l.t),
        valor: r2(l.t * valorPorT),
      };
    });
    const valor = r2(porTalhao.reduce((s, l) => s + l.valor, 0));
    const diesel = dieselNoPeriodo(dieselPorMes, c.placa, periodo);
    return {
      numero: c.numero,
      placa: c.placa,
      motoristaTitular: c.motorista,
      motoristas: c.motoristas,
      cargas: c.n,
      toneladas: t3(c.t),
      valor,
      diesel: diesel == null ? null : r2(diesel),
      saldo: r2(valor - (diesel ?? 0)),
      porTalhao,
    };
  });

  const talhoes = rel.talhoes.map((t) => {
    const valorPorT = valorPorTDoTalhao(t.frete.acima10km, taxas);
    return {
      talhaoId: t.talhaoId,
      talhao: t.talhao,
      colheita: { finalizada: t.finalizada, data: t.data, texto: t.situacao },
      trecho: { acima10km: t.frete.acima10km, origem: t.frete.origem, linhaRetaKm: km1(t.frete.linhaRetaKm) },
      valorPorT,
      cargas: t.n,
      toneladas: t3(t.t),
      valor: r2(t.t * valorPorT),
    };
  });

  const cargas = rel.cargas.map((c) => ({
    romaneio: c.romaneio,
    saidaEm: c.saidaEm,
    talhao: c.talhao,
    numero: c.numero,
    placa: c.placa,
    motorista: c.motorista,
    liquidoKg: c.liquidoKg,
    pesoSuspeito: c.suspeita,
  }));

  const avisos = [
    ...rel.cargas
      .filter((c) => c.suspeita)
      .map((c) => `Carga com peso fora do normal: romaneio ${c.romaneio || '—'} de ${c.saidaEm}, ${c.placa}, ${t3(c.liquidoKg / 1000)} t. Conferir antes de pagar.`),
    ...rel.talhoes.filter((t) => t.frete.origem === 'sem contorno').map((t) => `Talhão sem contorno no mapa e sem trecho informado: ${t.talhao} (usando mais de 10 km).`),
  ];

  const soma = (f: (c: (typeof caminhoes)[number]) => number) => caminhoes.reduce((s, c) => s + f(c), 0);
  return {
    versao: VERSAO_API,
    geradoEm: agora.toISOString(),
    periodo,
    taxasFrete: { ate10kmPorT: taxas.ate10km, acima10kmPorT: taxas.acima10km },
    totais: {
      cargas: soma((c) => c.cargas),
      toneladas: t3(soma((c) => c.toneladas)),
      valor: r2(soma((c) => c.valor)),
      diesel: r2(soma((c) => c.diesel ?? 0)),
      saldo: r2(soma((c) => c.saldo)),
    },
    caminhoes,
    talhoes,
    cargas,
    avisos,
  };
}
