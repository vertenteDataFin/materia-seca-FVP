import type ExcelJS from 'exceljs';
import { carregarModulo } from './carregarModulo';
import { cargaPesada, liquidoKg, normalizarPlaca, pesoSuspeito } from './colheita';
import { semAcento } from './kml';
import { nomeComSigla } from './nomes';
import type { Dados, Talhao, Veiculo } from './tipos';
import { ehFrotaPropria, veiculoDaPlaca } from './placas';
import { faixaFrete, textoFaixa, type FaixaFrete } from './frete';
import { fmtData, hoje } from './util';

/**
 * Relatório de pagamento dos caminhões da colheita: peso líquido por caminhão, separado por talhão
 * (e por motorista, quando o caminhão teve substituto), com a situação da colheita de cada talhão.
 *
 * Os dados de pagamento (diesel, nota, CNPJ, banco, agência e conta) vêm do cadastro de pagamento do app
 * (pagamentoCaminhoes.ts, visível só aos gestores de pagamento), que pode ser importado da planilha.
 */

export type { Periodo } from './periodo';
import type { Periodo } from './periodo';

export interface LinhaTalhaoCaminhao {
  motorista: string;
  talhaoId: string;
  talhao: string;
  situacao: string;
  /** Faixa do frete (até 10 km ou mais) e a distância em linha reta até as trincheiras. */
  frete: FaixaFrete;
  n: number;
  t: number;
}

export interface CaminhaoPagamento {
  placa: string;
  numero: number | null;
  /** Titular (ou, sem cadastro, o motorista das cargas). */
  motorista: string;
  motoristas: string[];
  linhas: LinhaTalhaoCaminhao[];
  n: number;
  t: number;
}

export interface TalhaoPagamento {
  talhaoId: string;
  talhao: string;
  finalizada: boolean;
  frete: FaixaFrete;
  /** Data de finalização ou, em colheita, a da última carga ("AAAA-MM-DD"). */
  data: string | null;
  situacao: string;
  n: number;
  t: number;
}

export interface CargaPagamento {
  romaneio: string;
  saidaEm: string;
  talhao: string;
  placa: string;
  numero: number | null;
  motorista: string;
  liquidoKg: number;
  /** Peso impossível para um caminhão (erro de lançamento na balança): conferir antes de pagar. */
  suspeita: boolean;
}

export interface RelatorioPagamento {
  periodo: Periodo;
  caminhoes: CaminhaoPagamento[];
  talhoes: TalhaoPagamento[];
  cargas: CargaPagamento[];
}

/** Situação da colheita do talhão: data de finalização, ou a última carga (de todo o histórico). */
export function situacaoColheita(t: Talhao | undefined, ultimaCarga: string | null): { finalizada: boolean; data: string | null; texto: string } {
  if (t?.colheitaFinalizadaEm) return { finalizada: true, data: t.colheitaFinalizadaEm, texto: `Finalizada em ${fmtData(t.colheitaFinalizadaEm)}` };
  return { finalizada: false, data: ultimaCarga, texto: ultimaCarga ? `Em colheita · última carga ${fmtData(ultimaCarga)}` : 'Em colheita' };
}

/** Monta o relatório (dados puros, testável) com as cargas pesadas do período. */
export function montarRelatorioPagamento(d: Pick<Dados, 'cargas' | 'talhoes' | 'veiculos'>, periodo: Periodo): RelatorioPagamento {
  const talhaoPorId = new Map(d.talhoes.map((t) => [t.id, t]));
  const nomeTalhao = (id: string) => {
    const t = talhaoPorId.get(id);
    return t ? nomeComSigla(t.nome, t.fazenda) : 'talhão removido';
  };
  const pesadas = d.cargas.filter(cargaPesada);
  // última carga de cada talhão (todo o histórico, não só o período)
  const ultima = new Map<string, string>();
  for (const c of pesadas) {
    const dia = c.saidaEm.slice(0, 10);
    if (dia > (ultima.get(c.talhaoId) ?? '')) ultima.set(c.talhaoId, dia);
  }
  const freteDe = (id: string): FaixaFrete => {
    const t = talhaoPorId.get(id);
    return t ? faixaFrete(t) : { acima10km: true, origem: 'sem contorno', linhaRetaKm: null };
  };
  const situacao = new Map<string, ReturnType<typeof situacaoColheita>>();
  const sit = (id: string) => {
    if (!situacao.has(id)) situacao.set(id, situacaoColheita(talhaoPorId.get(id), ultima.get(id) ?? null));
    return situacao.get(id)!;
  };

  // caminhões da própria fazenda (CA03, CA04) não têm frete a pagar: ficam fora do relatório
  const doPeriodo = pesadas
    .filter((c) => !ehFrotaPropria(c.placa) && c.saidaEm.slice(0, 10) >= periodo.de && c.saidaEm.slice(0, 10) <= periodo.ate)
    .sort((a, b) => a.saidaEm.localeCompare(b.saidaEm));
  const cargas: CargaPagamento[] = doPeriodo.map((c) => {
    const v = veiculoDaPlaca(d.veiculos, c.placa);
    return {
      romaneio: c.romaneio ?? '',
      saidaEm: c.saidaEm,
      talhao: nomeTalhao(c.talhaoId),
      placa: normalizarPlaca(c.placa),
      numero: v?.numero ?? null,
      motorista: c.motorista || v?.motorista || '—',
      liquidoKg: liquidoKg(c)!,
      suspeita: pesoSuspeito(c),
    };
  });

  // Por caminhão → motorista × talhão
  const porPlaca = new Map<string, typeof doPeriodo>();
  for (const c of doPeriodo) {
    const p = normalizarPlaca(c.placa) || 'SEM PLACA';
    porPlaca.set(p, [...(porPlaca.get(p) ?? []), c]);
  }
  const caminhoes: CaminhaoPagamento[] = [...porPlaca.entries()].map(([placa, cs]) => {
    const v: Veiculo | undefined = veiculoDaPlaca(d.veiculos, placa);
    const titular = v?.motorista ?? '';
    const grupos = new Map<string, LinhaTalhaoCaminhao>();
    for (const c of cs) {
      const motorista = c.motorista || titular || '—';
      const k = `${motorista}|${c.talhaoId}`;
      const g = grupos.get(k) ?? { motorista, talhaoId: c.talhaoId, talhao: nomeTalhao(c.talhaoId), situacao: sit(c.talhaoId).texto, frete: freteDe(c.talhaoId), n: 0, t: 0 };
      g.n++;
      g.t += liquidoKg(c)! / 1000;
      grupos.set(k, g);
    }
    const linhas = [...grupos.values()].sort(
      (a, b) => Number(b.motorista === titular) - Number(a.motorista === titular) || a.motorista.localeCompare(b.motorista) || a.talhao.localeCompare(b.talhao, 'pt-BR', { numeric: true }),
    );
    const motoristas = [...new Set(linhas.map((l) => l.motorista))];
    return {
      placa,
      numero: v?.numero ?? null,
      motorista: titular || motoristas[0] || '—',
      motoristas,
      linhas,
      n: cs.length,
      t: linhas.reduce((s, l) => s + l.t, 0),
    };
  });
  caminhoes.sort((a, b) => (a.numero ?? Infinity) - (b.numero ?? Infinity) || a.placa.localeCompare(b.placa));

  // Por talhão
  const porTalhao = new Map<string, TalhaoPagamento>();
  for (const c of doPeriodo) {
    const s = sit(c.talhaoId);
    const g = porTalhao.get(c.talhaoId) ?? { talhaoId: c.talhaoId, talhao: nomeTalhao(c.talhaoId), finalizada: s.finalizada, frete: freteDe(c.talhaoId), data: s.data, situacao: s.texto, n: 0, t: 0 };
    g.n++;
    g.t += liquidoKg(c)! / 1000;
    porTalhao.set(c.talhaoId, g);
  }
  const talhoes = [...porTalhao.values()].sort((a, b) => a.talhao.localeCompare(b.talhao, 'pt-BR', { numeric: true }));

  return { periodo, caminhoes, talhoes, cargas };
}

// ---- Planilha de pagamento (importada para o cadastro de pagamento do app) ----

/** Célula de texto, número ou fórmula (com o resultado e, no caso de link, a fórmula original). */
export interface CelulaPagamento {
  texto: string;
  formula?: string;
}

export interface InfoPagamento {
  /** R$ por tonelada, se a coluna "valor" tiver a fórmula (=17*F5) ou o valor por t. */
  valorPorT: number | null;
  diesel: number | null;
  nomeNota: string;
  nfse: CelulaPagamento | null;
  cnpj: string;
  nomeConta: string;
  banco: string;
  agencia: string;
  conta: string;
}

export type CelulaLida = ExcelJS.CellValue;

export function textoDe(v: CelulaLida): string {
  if (v == null) return '';
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return String(v).trim();
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'object') {
    if ('richText' in v && Array.isArray(v.richText)) return v.richText.map((r) => r.text).join('').trim();
    if ('text' in v && typeof v.text === 'string') return v.text.trim();
    if ('result' in v && v.result != null && typeof v.result !== 'object') return String(v.result).trim();
  }
  return '';
}

export function numeroDe(v: CelulaLida): number | null {
  if (typeof v === 'number') return v;
  if (v && typeof v === 'object' && 'result' in v && typeof v.result === 'number') return v.result;
  const s = textoDe(v).replace(/[R$\s]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.');
  const n = s ? Number(s) : NaN;
  return Number.isFinite(n) ? n : null;
}

export function formulaDe(v: CelulaLida): string | undefined {
  if (v && typeof v === 'object' && 'formula' in v && typeof v.formula === 'string') return v.formula;
  return undefined;
}

export const cabecalho = (s: string) => semAcento(s).toUpperCase().replace(/\s+/g, ' ').trim();

/**
 * Lê a planilha de pagamento (ex.: "Colheita - peso liquido por caminhao mes 1126.xlsx"): procura a linha
 * de cabeçalho com "Placa" e lê, por placa, valor (fórmula =17*F5 → 17 R$/t), DIESEL, Nome da nota,
 * NFSe (o link é mantido), CNPJ, Nome da conta, Banco, Agencia e Conta. Colunas que faltarem ficam vazias.
 */
export function lerInfoPagamento(linhas: CelulaLida[][]): Map<string, InfoPagamento> {
  const iCab = linhas.findIndex((l) => l.some((c) => cabecalho(textoDe(c)) === 'PLACA'));
  if (iCab < 0) throw new Error('Não achei a coluna "Placa" na planilha de pagamento.');
  const cab = linhas[iCab].map((c) => cabecalho(textoDe(c)));
  const col = (...nomes: string[]) => cab.findIndex((c) => nomes.includes(c));
  const iPlaca = col('PLACA');
  const iValor = col('VALOR', 'VALOR (R$)');
  const iDiesel = col('DIESEL', 'DIESEL (R$)');
  const iNota = col('NOME DA NOTA');
  const iNfse = col('NFSE', 'NFS-E', 'NOTA');
  const iCnpj = col('CNPJ', 'CNPJ/CPF', 'CPF/CNPJ');
  const iNomeConta = col('NOME DA CONTA', 'TITULAR');
  const iBanco = col('BANCO');
  const iAgencia = col('AGENCIA');
  const iConta = col('CONTA');
  const em = (l: CelulaLida[], i: number) => (i >= 0 ? l[i] : undefined);

  const r = new Map<string, InfoPagamento>();
  for (const l of linhas.slice(iCab + 1)) {
    // fim da tabela (a planilha do fechamento tem outra tabela embaixo, sem dados bancários)
    if (/^todos$/i.test(textoDe(l[0]))) break;
    const placa = normalizarPlaca(textoDe(em(l, iPlaca)));
    if (!placa) continue;
    const vValor = em(l, iValor);
    const f = formulaDe(vValor);
    const taxa = f?.match(/^=?\s*([\d.,]+)\s*\*/) ?? f?.match(/\*\s*([\d.,]+)\s*$/);
    const vNfse = em(l, iNfse);
    const textoNfse = textoDe(vNfse);
    r.set(placa, {
      valorPorT: taxa ? Number(taxa[1].replace(',', '.')) : null,
      diesel: numeroDe(em(l, iDiesel)),
      nomeNota: textoDe(em(l, iNota)),
      nfse: textoNfse || formulaDe(vNfse) ? { texto: textoNfse, formula: formulaDe(vNfse) } : null,
      cnpj: textoDe(em(l, iCnpj)),
      nomeConta: textoDe(em(l, iNomeConta)),
      banco: textoDe(em(l, iBanco)),
      agencia: textoDe(em(l, iAgencia)),
      conta: textoDe(em(l, iConta)),
    });
  }
  return r;
}

/** Valor por t mais comum na planilha de pagamento (para o campo do relatório). */
export function valorPorTDaPlanilha(info: Map<string, InfoPagamento>): number | null {
  const cont = new Map<number, number>();
  for (const i of info.values()) if (i.valorPorT != null) cont.set(i.valorPorT, (cont.get(i.valorPorT) ?? 0) + 1);
  return [...cont.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

/** Lê a planilha de pagamento escolhida (primeira aba). */
export async function lerArquivoPagamento(arquivo: File): Promise<Map<string, InfoPagamento>> {
  return lerXlsxPagamento(await arquivo.arrayBuffer());
}

/** Lê o conteúdo da planilha de pagamento (primeira aba). */
export async function lerXlsxPagamento(conteudo: ArrayBuffer): Promise<Map<string, InfoPagamento>> {
  const { Workbook } = (await carregarModulo(() => import('exceljs'))).default;
  const wb: ExcelJS.Workbook = new Workbook();
  await wb.xlsx.load(conteudo);
  const ws = wb.worksheets[0];
  if (!ws) throw new Error('A planilha está vazia.');
  const linhas: CelulaLida[][] = [];
  ws.eachRow({ includeEmpty: true }, (row, i) => {
    const vals = row.values as CelulaLida[];
    linhas[i - 1] = vals.slice(1);
  });
  return lerInfoPagamento(Array.from(linhas, (l) => l ?? []));
}

// ---- Excel ----

const VERDE = 'FF2F6B3A';
const FUNDO_CAMINHAO = 'FFE8F3D6';
const LARANJA = 'FFFCE4CC';
const MOEDA = '"R$" #,##0.00';
const T = '#,##0.0';

/** Valor do frete por tonelada conforme a distância do talhão até a trincheira. */
export interface TaxasFrete {
  /** Até 10 km (inclusive). */
  ate10km: number;
  /** Mais de 10 km. */
  acima10km: number;
}

export const TAXAS_PADRAO: TaxasFrete = { ate10km: 13, acima10km: 17 };

/** R$/t do talhão pela faixa do frete (frete.ts): até 10 km a taxa menor; mais de 10 km a maior. */
export function valorPorTDoTalhao(acima10km: boolean, taxas: TaxasFrete = TAXAS_PADRAO): number {
  return acima10km ? taxas.acima10km : taxas.ate10km;
}

/** Gera o .xlsx do relatório (conteúdo do arquivo). */
export async function gerarXlsxPagamento(rel: RelatorioPagamento, taxas: TaxasFrete, info: Map<string, InfoPagamento> | null): Promise<ArrayBuffer> {
  const { Workbook } = (await carregarModulo(() => import('exceljs'))).default;
  const wb: ExcelJS.Workbook = new Workbook();
  wb.creator = 'Silagem MS';
  const periodoTxt = `${fmtData(rel.periodo.de)} a ${fmtData(rel.periodo.ate)}`;
  const fonte = (cel: ExcelJS.Cell, extra: Partial<ExcelJS.Font> = {}) => (cel.font = { name: 'Arial', size: 10, ...extra });
  const estiloCab = (row: ExcelJS.Row) => {
    row.height = 30;
    row.eachCell((cel) => {
      fonte(cel, { bold: true, color: { argb: 'FFFFFFFF' } });
      cel.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: VERDE } };
      cel.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    });
  };

  // 1. Pagamento por caminhão
  const ws = wb.addWorksheet('Pagamento por caminhão', { views: [{ state: 'frozen', ySplit: 6 }] });
  const colunas: [string, number, string?][] = [
    ['Nº', 6], ['Placa', 10], ['Motorista', 22], ['Talhão', 18], ['Situação da colheita do talhão', 30], ['Trecho até as trincheiras', 14],
    ['R$ por t', 10, MOEDA], ['Cargas', 8], ['Total (t)', 10, T], ['Média por carga (t)', 10, '0.0'], ['Valor (R$)', 13, MOEDA],
    ['Diesel (R$)', 12, MOEDA], ['Saldo (R$)', 13, MOEDA],
    ['Nome da nota', 16], ['NFSe', 14], ['CNPJ', 19], ['Nome da conta', 16], ['Banco', 10], ['Agência', 9], ['Conta', 13],
  ];
  ws.columns = colunas.map(([, w]) => ({ width: w }));
  fonte(ws.getCell('A1'), { bold: true, size: 13 });
  ws.getCell('A1').value = `Pagamento dos caminhões da colheita — ${periodoTxt}`;
  ws.getCell('A2').value = `Fonte: Silagem MS (cargas pesadas da balança), gerado em ${fmtData(hoje())}.${info ? ' Dados de pagamento do cadastro do app.' : ''}`;
  fonte(ws.getCell('A2'), { italic: true, color: { argb: 'FF666666' } });
  const taxaCel = (linha: number, rotulo: string, valor: number) => {
    ws.getCell(`A${linha}`).value = rotulo;
    fonte(ws.getCell(`A${linha}`), { bold: true });
    const c = ws.getCell(`E${linha}`);
    c.value = valor;
    c.numFmt = MOEDA;
    fonte(c, { bold: true, color: { argb: 'FF0000FF' } });
  };
  taxaCel(3, 'R$ por tonelada — trecho até 10 km das trincheiras', taxas.ate10km);
  taxaCel(4, 'R$ por tonelada — trecho de mais de 10 km', taxas.acima10km);
  const PERTO = '$E$3';
  const LONGE = '$E$4';
  const taxaFormula = (r: number) => `IF(F${r}="mais de 10 km",${LONGE},${PERTO})`;
  const cab = ws.getRow(6);
  cab.values = colunas.map(([t]) => t);
  estiloCab(cab);

  let r = 7;
  const linhasCaminhao: number[] = [];
  for (const c of rel.caminhoes) {
    const pg = info?.get(c.placa) ?? null;
    const rc = r;
    const primeira = rc + 1;
    const ultima = rc + c.linhas.length;
    const valorC = c.linhas.reduce((s, l) => s + l.t * valorPorTDoTalhao(l.frete.acima10km, taxas), 0);
    linhasCaminhao.push(rc);
    const row = ws.getRow(rc);
    row.values = [
      c.numero ?? '', c.placa, c.motoristas.length > 1 ? `${c.motoristas.length} motoristas (titular ${c.motorista})` : c.motorista, 'Todos', '', '', '',
      { formula: `SUM(H${primeira}:H${ultima})`, result: c.n }, { formula: `SUM(I${primeira}:I${ultima})`, result: c.t },
      { formula: `IF(H${rc}>0,I${rc}/H${rc},"")`, result: c.n ? c.t / c.n : '' }, { formula: `SUM(K${primeira}:K${ultima})`, result: valorC },
      pg?.diesel ?? null, { formula: `K${rc}-L${rc}`, result: valorC - (pg?.diesel ?? 0) },
      pg?.nomeNota ?? '', pg?.nfse ? (pg.nfse.formula ? { formula: pg.nfse.formula, result: pg.nfse.texto } : pg.nfse.texto) : '',
      pg?.cnpj ?? '', pg?.nomeConta ?? '', pg?.banco ?? '', pg?.agencia ?? '', pg?.conta ?? '',
    ];
    row.eachCell({ includeEmpty: true }, (cel, i) => {
      fonte(cel, { bold: true, ...(i === 12 && pg?.diesel != null ? { color: { argb: 'FF0000FF' } } : {}), ...(i === 15 && pg?.nfse?.formula ? { underline: true, color: { argb: 'FF0563C1' } } : {}) });
      cel.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: FUNDO_CAMINHAO } };
      const f = colunas[i - 1]?.[2];
      if (f) cel.numFmt = f;
    });
    r++;
    for (const l of c.linhas) {
      const sub = ws.getRow(r);
      const taxa = valorPorTDoTalhao(l.frete.acima10km, taxas);
      sub.values = [
        '', '', c.motoristas.length > 1 ? `   ↳ ${l.motorista}` : '', `   ↳ ${l.talhao}`, l.situacao, textoFaixa(l.frete),
        { formula: taxaFormula(r), result: taxa }, l.n, Math.round(l.t * 1000) / 1000,
        { formula: `IF(H${r}>0,I${r}/H${r},"")`, result: l.n ? l.t / l.n : '' }, { formula: `G${r}*I${r}`, result: l.t * taxa },
      ];
      sub.eachCell({ includeEmpty: true }, (cel, i) => {
        fonte(cel, i === 6 ? { color: { argb: 'FF0000FF' } } : {});
        if (i === 6 && l.frete.origem === 'sem contorno') cel.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: LARANJA } };
        const f = colunas[i - 1]?.[2];
        if (f) cel.numFmt = f;
      });
      r++;
    }
  }
  const tot = ws.getRow(r);
  const soma = (col: string) => ({ formula: linhasCaminhao.map((x) => `${col}${x}`).join('+') || '0' });
  tot.values = ['Todos', '', '', '', '', '', '', soma('H'), soma('I'), { formula: `IF(H${r}>0,I${r}/H${r},"")` }, soma('K'), soma('L'), soma('M')];
  tot.eachCell({ includeEmpty: true }, (cel, i) => {
    fonte(cel, { bold: true });
    cel.border = { top: { style: 'thin' } };
    const f = colunas[i - 1]?.[2];
    if (f) cel.numFmt = f;
  });
  r += 2;
  const semDistancia = rel.talhoes.filter((t) => t.frete.origem === 'sem contorno').map((t) => t.talhao);
  const notas = [
    'Linhas verdes: total do caminhão (soma das linhas ↳ de cada talhão). Valor = R$ por t do talhão × toneladas; saldo = valor − diesel.',
    'R$ por t: trecho até 10 km vale a célula E3; mais de 10 km, a E4. O trecho vem do app (escolhido, distância informada, Cauã acima de 10 km pela estrada, ou linha reta até as trincheiras); pode ser trocado aqui escrevendo até 10 km / mais de 10 km.',
    'Talhão finalizado: data em que a colheita foi finalizada no app. Em colheita: data da última carga pesada do talhão.',
    info ? 'Diesel, nota e dados bancários: cadastro de pagamento do app (visível só para quem gerencia pagamentos).' : 'Sem dados de pagamento: diesel, nota e dados bancários em branco.',
  ];
  for (const t of notas) {
    ws.getCell(`A${r}`).value = t;
    fonte(ws.getCell(`A${r}`), { italic: true, color: { argb: 'FF666666' } });
    r++;
  }
  const avisos = [
    ...rel.cargas.filter((x) => x.suspeita).map((x) => `ATENÇÃO: carga com peso fora do normal (erro de lançamento na balança?) — romaneio ${x.romaneio || '—'}, ${dataTexto(x.saidaEm)}, ${x.placa} (${x.motorista}), ${x.talhao}: ${(x.liquidoKg / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} t. Corrija antes de pagar.`),
    ...(semDistancia.length ? [`Talhão sem contorno no mapa e sem trecho informado (em laranja, usando mais de 10 km): ${semDistancia.join(', ')}.`] : []),
    ...(info && rel.caminhoes.some((c) => !info.has(c.placa)) ? [`Sem dados de pagamento cadastrados: ${rel.caminhoes.filter((c) => !info.has(c.placa)).map((c) => c.placa).join(', ')}.`] : []),
  ];
  for (const t of avisos) {
    ws.getCell(`A${r}`).value = t;
    fonte(ws.getCell(`A${r}`), { bold: true, color: { argb: 'FFC0392B' } });
    r++;
  }

  // 2. Por talhão
  const wt = wb.addWorksheet('Por talhão', { views: [{ state: 'frozen', ySplit: 1 }] });
  wt.columns = [{ width: 20 }, { width: 14 }, { width: 22 }, { width: 11 }, { width: 14 }, { width: 20 }, { width: 10 }, { width: 8 }, { width: 11 }, { width: 14 }];
  estiloCab(wt.addRow(['Talhão', 'Situação', 'Finalizada em / última carga', 'Linha reta até as trincheiras (km)', 'Trecho até as trincheiras', 'De onde vem o trecho', 'R$ por t', 'Cargas', 'Total (t)', 'Valor (R$)']));
  const ref = (cel: string) => `'Pagamento por caminhão'!${cel}`;
  const origem = { escolhida: 'escolhido no app', 'distância informada': 'distância informada', fazenda: 'Cauã: mais de 10 km pela estrada', 'linha reta': 'linha reta', 'sem contorno': 'sem contorno (conferir)' };
  rel.talhoes.forEach((t, i) => {
    const lr = i + 2;
    const taxa = valorPorTDoTalhao(t.frete.acima10km, taxas);
    const row = wt.addRow([
      t.talhao, t.finalizada ? 'finalizada' : 'em colheita', t.data ? diaLocal(t.data) : null, t.frete.linhaRetaKm != null ? Math.round(t.frete.linhaRetaKm * 10) / 10 : '',
      textoFaixa(t.frete), origem[t.frete.origem],
      { formula: `IF(E${lr}="mais de 10 km",${ref(LONGE)},${ref(PERTO)})`, result: taxa }, t.n, Math.round(t.t * 1000) / 1000,
      { formula: `G${lr}*I${lr}`, result: t.t * taxa },
    ]);
    row.eachCell({ includeEmpty: true }, (cel, c) => {
      fonte(cel, c === 5 ? { color: { argb: 'FF0000FF' } } : {});
      if (c === 5 && t.frete.origem === 'sem contorno') cel.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: LARANJA } };
      cel.numFmt = ['', '', 'dd/mm/yyyy', '0.0', '', '', MOEDA, '0', T, MOEDA][c - 1] || cel.numFmt;
    });
  });
  const n = rel.talhoes.length;
  const tt = wt.addRow(['Todos', '', '', '', '', '', '', { formula: `SUM(H2:H${n + 1})` }, { formula: `SUM(I2:I${n + 1})` }, { formula: `SUM(J2:J${n + 1})` }]);
  tt.eachCell({ includeEmpty: true }, (cel, c) => {
    fonte(cel, { bold: true });
    cel.numFmt = ['', '', '', '', '', '', '', '0', T, MOEDA][c - 1] || cel.numFmt;
  });

  // 3. Cargas do período
  const wc = wb.addWorksheet('Cargas', { views: [{ state: 'frozen', ySplit: 1 }] });
  wc.columns = [{ width: 11 }, { width: 16 }, { width: 18 }, { width: 6 }, { width: 10 }, { width: 22 }, { width: 12 }];
  estiloCab(wc.addRow(['Romaneio', 'Data e hora', 'Talhão', 'Nº', 'Placa', 'Motorista', 'Líquido (kg)']));
  for (const c of rel.cargas) {
    const row = wc.addRow([c.romaneio, dataHoraLocal(c.saidaEm), c.talhao, c.numero ?? '', c.placa, c.motorista, c.liquidoKg]);
    row.eachCell({ includeEmpty: true }, (cel, i) => {
      fonte(cel, c.suspeita ? { bold: true, color: { argb: 'FFC0392B' } } : {});
      if (c.suspeita) cel.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: LARANJA } };
      if (i === 2) cel.numFmt = 'dd/mm/yyyy hh:mm';
      if (i === 7) cel.numFmt = '#,##0';
    });
  }
  if (rel.cargas.length) wc.autoFilter = { from: { row: 1, column: 1 }, to: { row: rel.cargas.length + 1, column: 7 } };

  return (await wb.xlsx.writeBuffer()) as ArrayBuffer;
}

/** Gera o .xlsx do relatório e dispara o download. */
export async function baixarRelatorioPagamento(rel: RelatorioPagamento, taxas: TaxasFrete, info: Map<string, InfoPagamento> | null) {
  const buf = await gerarXlsxPagamento(rel, taxas, info);
  const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `Colheita - pagamento por caminhao ${rel.periodo.de} a ${rel.periodo.ate}.xlsx`;
  a.click();
  URL.revokeObjectURL(url);
}

function diaLocal(iso: string): Date | null {
  const [a, m, d] = iso.slice(0, 10).split('-').map(Number);
  return a && m && d ? new Date(a, m - 1, d) : null;
}

function dataHoraLocal(iso: string): Date | null {
  const dia = diaLocal(iso);
  if (!dia) return null;
  const [h, m] = (iso.split('T')[1] ?? '00:00').split(':').map(Number);
  dia.setHours(h || 0, m || 0);
  return dia;
}

function dataTexto(iso: string): string {
  return `${fmtData(iso.slice(0, 10))} ${iso.slice(11, 16)}`.trim();
}
