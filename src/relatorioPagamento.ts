import type ExcelJS from 'exceljs';
import { carregarModulo } from './carregarModulo';
import { cargaPesada, liquidoKg, normalizarPlaca } from './colheita';
import { semAcento } from './kml';
import { nomeComSigla } from './MapaTalhoes';
import type { Dados, Talhao, Veiculo } from './tipos';
import { veiculoDaPlaca } from './veiculos';
import { fmtData, hoje } from './util';

/**
 * Relatório de pagamento dos caminhões da colheita: peso líquido por caminhão, separado por talhão
 * (e por motorista, quando o caminhão teve substituto), com a situação da colheita de cada talhão.
 *
 * Os dados de pagamento (valor por t, diesel, nota, CNPJ, banco, agência e conta) vêm de uma planilha
 * escolhida na hora: ela é lida só no aparelho para montar o Excel e nada dela é gravado no app.
 */

export interface Periodo {
  /** "AAAA-MM-DD" (inclusive). */
  de: string;
  ate: string;
}

export interface LinhaTalhaoCaminhao {
  motorista: string;
  talhaoId: string;
  talhao: string;
  situacao: string;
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
  const situacao = new Map<string, ReturnType<typeof situacaoColheita>>();
  const sit = (id: string) => {
    if (!situacao.has(id)) situacao.set(id, situacaoColheita(talhaoPorId.get(id), ultima.get(id) ?? null));
    return situacao.get(id)!;
  };

  const doPeriodo = pesadas
    .filter((c) => c.saidaEm.slice(0, 10) >= periodo.de && c.saidaEm.slice(0, 10) <= periodo.ate)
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
      const g = grupos.get(k) ?? { motorista, talhaoId: c.talhaoId, talhao: nomeTalhao(c.talhaoId), situacao: sit(c.talhaoId).texto, n: 0, t: 0 };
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
    const g = porTalhao.get(c.talhaoId) ?? { talhaoId: c.talhaoId, talhao: nomeTalhao(c.talhaoId), finalizada: s.finalizada, data: s.data, situacao: s.texto, n: 0, t: 0 };
    g.n++;
    g.t += liquidoKg(c)! / 1000;
    porTalhao.set(c.talhaoId, g);
  }
  const talhoes = [...porTalhao.values()].sort((a, b) => a.talhao.localeCompare(b.talhao, 'pt-BR', { numeric: true }));

  return { periodo, caminhoes, talhoes, cargas };
}

// ---- Planilha de pagamento (lida no aparelho, não gravada) ----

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

type CelulaLida = ExcelJS.CellValue;

function textoDe(v: CelulaLida): string {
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

function numeroDe(v: CelulaLida): number | null {
  if (typeof v === 'number') return v;
  if (v && typeof v === 'object' && 'result' in v && typeof v.result === 'number') return v.result;
  const s = textoDe(v).replace(/[R$\s]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.');
  const n = s ? Number(s) : NaN;
  return Number.isFinite(n) ? n : null;
}

function formulaDe(v: CelulaLida): string | undefined {
  if (v && typeof v === 'object' && 'formula' in v && typeof v.formula === 'string') return v.formula;
  return undefined;
}

const cabecalho = (s: string) => semAcento(s).toUpperCase().replace(/\s+/g, ' ').trim();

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
const MOEDA = '"R$" #,##0.00';
const T = '#,##0.0';

/** Gera o .xlsx do relatório (conteúdo do arquivo). */
export async function gerarXlsxPagamento(rel: RelatorioPagamento, valorPorT: number, info: Map<string, InfoPagamento> | null): Promise<ArrayBuffer> {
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
  const ws = wb.addWorksheet('Pagamento por caminhão', { views: [{ state: 'frozen', ySplit: 5 }] });
  const colunas: [string, number, string?][] = [
    ['Nº', 6], ['Placa', 10], ['Motorista', 22], ['Talhão', 18], ['Situação da colheita do talhão', 30], ['Cargas', 8], ['Total (t)', 10, T],
    ['Média por carga (t)', 10, '0.0'], ['Valor (R$)', 13, MOEDA], ['Diesel (R$)', 12, MOEDA], ['Saldo (R$)', 13, MOEDA],
    ['Nome da nota', 16], ['NFSe', 14], ['CNPJ', 19], ['Nome da conta', 16], ['Banco', 10], ['Agência', 9], ['Conta', 13],
  ];
  ws.columns = colunas.map(([, w]) => ({ width: w }));
  fonte(ws.getCell('A1'), { bold: true, size: 13 });
  ws.getCell('A1').value = `Pagamento dos caminhões da colheita — ${periodoTxt}`;
  ws.getCell('A2').value = `Fonte: Silagem MS (cargas pesadas da balança), gerado em ${fmtData(hoje())}.${info ? ' Dados de pagamento da planilha escolhida.' : ''}`;
  fonte(ws.getCell('A2'), { italic: true, color: { argb: 'FF666666' } });
  ws.getCell('A3').value = 'Valor por tonelada (R$)';
  fonte(ws.getCell('A3'), { bold: true });
  const taxa = ws.getCell('D3');
  taxa.value = valorPorT;
  taxa.numFmt = MOEDA;
  fonte(taxa, { bold: true, color: { argb: 'FF0000FF' } });
  const TAXA = '$D$3';
  const cab = ws.getRow(5);
  cab.values = colunas.map(([t]) => t);
  estiloCab(cab);

  let r = 6;
  const linhasCaminhao: number[] = [];
  for (const c of rel.caminhoes) {
    const pg = info?.get(c.placa) ?? null;
    const rc = r;
    const primeira = rc + 1;
    const ultima = rc + c.linhas.length;
    linhasCaminhao.push(rc);
    const row = ws.getRow(rc);
    row.values = [
      c.numero ?? '', c.placa, c.motoristas.length > 1 ? `${c.motoristas.length} motoristas (titular ${c.motorista})` : c.motorista, 'Todos', '',
      { formula: `SUM(F${primeira}:F${ultima})`, result: c.n }, { formula: `SUM(G${primeira}:G${ultima})`, result: c.t },
      { formula: `IF(F${rc}>0,G${rc}/F${rc},"")`, result: c.n ? c.t / c.n : '' }, { formula: `SUM(I${primeira}:I${ultima})`, result: c.t * valorPorT },
      pg?.diesel ?? null, { formula: `I${rc}-J${rc}`, result: c.t * valorPorT - (pg?.diesel ?? 0) },
      pg?.nomeNota ?? '', pg?.nfse ? (pg.nfse.formula ? { formula: pg.nfse.formula, result: pg.nfse.texto } : pg.nfse.texto) : '',
      pg?.cnpj ?? '', pg?.nomeConta ?? '', pg?.banco ?? '', pg?.agencia ?? '', pg?.conta ?? '',
    ];
    row.eachCell({ includeEmpty: true }, (cel, i) => {
      fonte(cel, { bold: true, ...(i === 10 && pg?.diesel != null ? { color: { argb: 'FF0000FF' } } : {}), ...(i === 13 && pg?.nfse?.formula ? { underline: true, color: { argb: 'FF0563C1' } } : {}) });
      cel.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: FUNDO_CAMINHAO } };
      const f = colunas[i - 1]?.[2];
      if (f) cel.numFmt = f;
    });
    r++;
    for (const l of c.linhas) {
      const sub = ws.getRow(r);
      sub.values = [
        '', '', c.motoristas.length > 1 ? `   ↳ ${l.motorista}` : '', `   ↳ ${l.talhao}`, l.situacao, l.n, Math.round(l.t * 1000) / 1000,
        { formula: `IF(F${r}>0,G${r}/F${r},"")`, result: l.n ? l.t / l.n : '' }, { formula: `${TAXA}*G${r}`, result: l.t * valorPorT },
      ];
      sub.eachCell({ includeEmpty: true }, (cel, i) => {
        fonte(cel);
        const f = colunas[i - 1]?.[2];
        if (f) cel.numFmt = f;
      });
      r++;
    }
  }
  const tot = ws.getRow(r);
  const soma = (col: string) => ({ formula: linhasCaminhao.map((x) => `${col}${x}`).join('+') || '0' });
  tot.values = ['Todos', '', '', '', '', soma('F'), soma('G'), { formula: `IF(F${r}>0,G${r}/F${r},"")` }, soma('I'), soma('J'), soma('K')];
  tot.eachCell({ includeEmpty: true }, (cel, i) => {
    fonte(cel, { bold: true });
    cel.border = { top: { style: 'thin' } };
    const f = colunas[i - 1]?.[2];
    if (f) cel.numFmt = f;
  });
  r += 2;
  const notas = [
    'Linhas verdes: total do caminhão (soma das linhas ↳ de cada talhão). Valor = valor por tonelada (célula D3) × total; saldo = valor − diesel.',
    'Talhão finalizado: data em que a colheita foi finalizada no app. Em colheita: data da última carga pesada do talhão.',
    info ? 'Diesel, nota e dados bancários vêm da planilha de pagamento escolhida (não ficam gravados no app).' : 'Sem planilha de pagamento: diesel, nota e dados bancários em branco.',
  ];
  for (const t of notas) {
    ws.getCell(`A${r}`).value = t;
    fonte(ws.getCell(`A${r}`), { italic: true, color: { argb: 'FF666666' } });
    r++;
  }
  const semInfo = info ? rel.caminhoes.filter((c) => !info.has(c.placa)).map((c) => c.placa) : [];
  if (semInfo.length) {
    ws.getCell(`A${r}`).value = `Sem dados de pagamento na planilha: ${semInfo.join(', ')}.`;
    fonte(ws.getCell(`A${r}`), { bold: true, color: { argb: 'FFC0392B' } });
  }

  // 2. Por talhão
  const wt = wb.addWorksheet('Por talhão', { views: [{ state: 'frozen', ySplit: 1 }] });
  wt.columns = [{ width: 20 }, { width: 14 }, { width: 22 }, { width: 8 }, { width: 11 }, { width: 14 }];
  estiloCab(wt.addRow(['Talhão', 'Situação', 'Finalizada em / última carga', 'Cargas', 'Total (t)', 'Valor (R$)']));
  rel.talhoes.forEach((t, i) => {
    const row = wt.addRow([
      t.talhao, t.finalizada ? 'finalizada' : 'em colheita', t.data ? diaLocal(t.data) : null, t.n, Math.round(t.t * 1000) / 1000,
      { formula: `'Pagamento por caminhão'!${TAXA}*E${i + 2}`, result: t.t * valorPorT },
    ]);
    row.eachCell({ includeEmpty: true }, (cel, c) => {
      fonte(cel);
      cel.numFmt = ['', '', 'dd/mm/yyyy', '0', T, MOEDA][c - 1] || cel.numFmt;
    });
  });
  const n = rel.talhoes.length;
  const tt = wt.addRow(['Todos', '', '', { formula: `SUM(D2:D${n + 1})` }, { formula: `SUM(E2:E${n + 1})` }, { formula: `SUM(F2:F${n + 1})` }]);
  tt.eachCell({ includeEmpty: true }, (cel, c) => {
    fonte(cel, { bold: true });
    cel.numFmt = ['', '', '', '0', T, MOEDA][c - 1] || cel.numFmt;
  });

  // 3. Cargas do período
  const wc = wb.addWorksheet('Cargas', { views: [{ state: 'frozen', ySplit: 1 }] });
  wc.columns = [{ width: 11 }, { width: 16 }, { width: 18 }, { width: 6 }, { width: 10 }, { width: 22 }, { width: 12 }];
  estiloCab(wc.addRow(['Romaneio', 'Data e hora', 'Talhão', 'Nº', 'Placa', 'Motorista', 'Líquido (kg)']));
  for (const c of rel.cargas) {
    const row = wc.addRow([c.romaneio, dataHoraLocal(c.saidaEm), c.talhao, c.numero ?? '', c.placa, c.motorista, c.liquidoKg]);
    row.eachCell({ includeEmpty: true }, (cel, i) => {
      fonte(cel);
      if (i === 2) cel.numFmt = 'dd/mm/yyyy hh:mm';
      if (i === 7) cel.numFmt = '#,##0';
    });
  }
  if (rel.cargas.length) wc.autoFilter = { from: { row: 1, column: 1 }, to: { row: rel.cargas.length + 1, column: 7 } };

  return (await wb.xlsx.writeBuffer()) as ArrayBuffer;
}

/** Gera o .xlsx do relatório e dispara o download. */
export async function baixarRelatorioPagamento(rel: RelatorioPagamento, valorPorT: number, info: Map<string, InfoPagamento> | null) {
  const buf = await gerarXlsxPagamento(rel, valorPorT, info);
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
