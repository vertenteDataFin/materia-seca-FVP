import type ExcelJS from 'exceljs';
import { carregarModulo } from './carregarModulo';
import { normalizarPlaca } from './colheita';
import { chaveMotorista, motoristaDaCarga, type PagamentoFrete } from './extratoFrete';
import type { Periodo } from './periodo';
import { veiculoDaPlaca } from './placas';
import { cabecalho, formulaDe, lerInfoPagamento, numeroDe, textoDe, type CelulaLida, type InfoPagamento } from './relatorioPagamento';
import type { Dados } from './tipos';

/**
 * Pagamentos já feitos, lidos da planilha de pagamento (ex.: "Colheita - pagamento por caminhao
 * 2026-11-17 a 2026-11-30.xlsx", parte "valor que realmente foi pago"): por caminhão, as cargas, as
 * toneladas pagas, o valor (fórmula =17*F45 → R$ 17/t) e o diesel; caminhão com mais de um motorista tem
 * uma linha "↳ nome" para cada um. Vira um pagamento por motorista. O diesel do caminhão vai para o titular.
 */
export interface LeituraPagamentos {
  pagamentos: Omit<PagamentoFrete, 'id'>[];
  avisos: string[];
  /** Dados bancários por placa (parte de cima da planilha: Nome da nota, CNPJ, Banco, Agência, Conta), se houver. */
  bancoPorPlaca: Map<string, InfoPagamento>;
}

interface LinhaPlanilha {
  placa: string;
  nome: string;
  toneladas: number;
  valorPorT: number | null;
  diesel: number;
  sub: { nome: string; toneladas: number }[];
}

export function lerPagamentosDaPlanilha(
  linhas: CelulaLida[][],
  d: Pick<Dados, 'cargas' | 'talhoes' | 'veiculos'>,
  periodo: Periodo,
  pagoEm: string,
): LeituraPagamentos {
  // a seção do que foi pago tem as colunas Período, valor e DIESEL (a do relatório novo tem "Valor (R$)")
  const iCab = linhas.findIndex((l) => {
    const c = l.map((x) => cabecalho(textoDe(x)));
    return c.includes('PLACA') && c.includes('PERIODO') && c.includes('VALOR') && c.includes('DIESEL');
  });
  if (iCab < 0) throw new Error('Não achei a parte do que foi pago (colunas Placa, Período, valor e DIESEL).');
  const cab = linhas[iCab].map((x) => cabecalho(textoDe(x)));
  const col = (nome: string) => cab.indexOf(nome);
  const [iPlaca, iMot, iTotal, iValor, iDiesel] = [col('PLACA'), col('MOTORISTA'), col('TOTAL (T)'), col('VALOR'), col('DIESEL')];
  if ([iPlaca, iMot, iTotal, iValor, iDiesel].some((i) => i < 0)) throw new Error('Faltam colunas na parte do que foi pago (Placa, Motorista, Total (t), valor, DIESEL).');

  const lidas: LinhaPlanilha[] = [];
  for (const l of linhas.slice(iCab + 1)) {
    const primeira = textoDe(l[0]);
    if (/^todos$/i.test(primeira)) break;
    const placa = normalizarPlaca(textoDe(l[iPlaca]));
    const nome = textoDe(l[iMot]).replace(/^[\s↳]+/, '').trim();
    const t = numeroDe(l[iTotal]);
    if (placa) {
      const f = formulaDe(l[iValor]);
      const taxa = f?.match(/^=?\s*([\d.,]+)\s*\*/) ?? f?.match(/\*\s*([\d.,]+)\s*$/);
      // fórmula compartilhada do Excel (=17*F46 copiada da linha de cima) não traz o texto: vale o valor calculado ÷ toneladas,
      // e, sem ele, o R$/t da linha anterior
      const valor = numeroDe(l[iValor]);
      const porValor = valor != null && t ? Math.round((valor / t) * 100) / 100 : null;
      const valorPorT = taxa ? Number(taxa[1].replace(',', '.')) : (porValor ?? lidas[lidas.length - 1]?.valorPorT ?? null);
      lidas.push({ placa, nome, toneladas: t ?? 0, valorPorT, diesel: numeroDe(l[iDiesel]) ?? 0, sub: [] });
    } else if (nome && lidas.length && /↳/.test(textoDe(l[iMot]))) {
      lidas[lidas.length - 1].sub.push({ nome, toneladas: t ?? 0 });
    }
  }

  const avisos: string[] = [];
  const pagamentos: Omit<PagamentoFrete, 'id'>[] = [];
  const noPeriodo = (dia: string) => dia >= periodo.de && dia <= periodo.ate;
  for (const c of lidas) {
    const motoristasNoApp = [
      ...new Set(d.cargas.filter((x) => normalizarPlaca(x.placa) === c.placa && noPeriodo(x.saidaEm.slice(0, 10))).map((x) => motoristaDaCarga(d, x))),
    ];
    const taxa = c.valorPorT;
    if (taxa == null) avisos.push(`${c.placa}: não achei o R$/t na coluna valor (esperava uma fórmula como =17*F45).`);
    // nome como está nas cargas do app (para o extrato achar o motorista)
    const nomeNoApp = (nomePlanilha: string) =>
      motoristasNoApp.find((m) => chaveMotorista(m) === chaveMotorista(nomePlanilha)) ??
      motoristasNoApp.find((m) => chaveMotorista(m).startsWith(chaveMotorista(nomePlanilha)) || chaveMotorista(nomePlanilha).startsWith(chaveMotorista(m))) ??
      (motoristasNoApp.length === 1 && !c.sub.length ? motoristasNoApp[0] : nomePlanilha);
    const partes = c.sub.length ? c.sub : [{ nome: c.nome, toneladas: c.toneladas }];
    const titular = veiculoDaPlaca(d.veiculos, c.placa)?.motorista ?? '';
    const iDieselNo = Math.max(0, partes.findIndex((p) => chaveMotorista(nomeNoApp(p.nome)) === chaveMotorista(titular)));
    partes.forEach((p, i) => {
      const motorista = nomeNoApp(p.nome);
      if (!motoristasNoApp.some((m) => chaveMotorista(m) === chaveMotorista(motorista))) {
        avisos.push(`${c.placa}: "${p.nome}" não tem carga no app neste período (confira o nome).`);
      }
      const fretePago = Math.round((taxa ?? 0) * p.toneladas * 100) / 100;
      const diesel = i === iDieselNo ? c.diesel : 0;
      pagamentos.push({
        motorista,
        placa: c.placa,
        periodo,
        pagoEm,
        toneladasPagas: p.toneladas,
        valorPorTPago: taxa,
        fretePago,
        diesel,
        acertos: [],
        liquidoPago: Math.round((fretePago - diesel) * 100) / 100,
        origem: 'planilha',
        observacoes: c.sub.length ? `Caminhão ${c.placa} com ${c.sub.length} motoristas; diesel do caminhão no extrato de ${partes[iDieselNo].nome}.` : undefined,
      });
    });
  }
  // dados bancários: a primeira tabela da planilha (cabeçalho com Placa) traz nota, CNPJ e conta por caminhão
  let bancoPorPlaca = new Map<string, InfoPagamento>();
  try {
    bancoPorPlaca = lerInfoPagamento(linhas);
  } catch {
    /* planilha sem dados bancários */
  }
  return { pagamentos: pagamentos.map((p) => (p.observacoes ? p : (({ observacoes: _o, ...r }) => r)(p))), avisos, bancoPorPlaca };
}

/** Lê a planilha (primeira aba). */
export async function lerXlsxPagamentos(conteudo: ArrayBuffer, d: Pick<Dados, 'cargas' | 'talhoes' | 'veiculos'>, periodo: Periodo, pagoEm: string): Promise<LeituraPagamentos> {
  const { Workbook } = (await carregarModulo(() => import('exceljs'))).default;
  const wb: ExcelJS.Workbook = new Workbook();
  await wb.xlsx.load(conteudo);
  const ws = wb.worksheets[0];
  if (!ws) throw new Error('A planilha está vazia.');
  const linhas: CelulaLida[][] = [];
  ws.eachRow({ includeEmpty: true }, (row, i) => {
    linhas[i - 1] = (row.values as CelulaLida[]).slice(1);
  });
  return lerPagamentosDaPlanilha(Array.from(linhas, (l) => l ?? []), d, periodo, pagoEm);
}
