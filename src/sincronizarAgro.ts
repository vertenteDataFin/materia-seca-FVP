import { carregarModulo } from './carregarModulo';
import { cargaPesada, normalizarPlaca } from './colheita';
import { semAcento } from './kml';
import { dataHoraDaCarga, lerObs, nomeMotorista } from './relatorioBalanca';
import type { Carga } from './tipos';

/**
 * Relatório de lançamentos da colheita do Agro 1 (printLancamentoColheita….xlsx): uma linha por romaneio,
 * já conferido pelo escritório. Serve de referência para refazer as cargas do app.
 */
export interface LinhaAgro {
  romaneio: string;
  /** Dia da carga ("AAAA-MM-DD"). */
  dia: string;
  /** Dia + hora de entrada (caminhão cheio): "AAAA-MM-DDTHH:mm". */
  pesadoEm: string;
  totalKg: number;
  taraKg: number;
  liquidoKg: number;
  /** Talhão como vem no Agro ("CAU - TALHAO 2"). */
  talhaoAgro: string;
  /** Normalizado para sugerir o talhão do app ("CAU TALHÃO 2"). */
  textoTalhao: string;
  silo: string;
  /** Depósito como vem no Agro ("PD - DEPOSITO TRINCHEIRA 02"); silo vazio com depósito preenchido = não reconhecido. */
  deposito: string;
  /** "Código Depósito" do Agro (668 = Trincheira 1, 669 = Trincheira 2...), quando o relatório traz. */
  codigoDeposito?: string;
  placa: string;
  motoristaRelatorio: string;
}

type Celula = string | number | Date | null | undefined;

const num = (v: Celula): number | null => {
  if (v == null || v === '') return null;
  const n = typeof v === 'number' ? v : Number(String(v).replace(/\./g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : null;
};
const texto = (v: Celula) => (v == null || v instanceof Date ? '' : String(v).trim());
const chave = (s: string) => semAcento(s).toUpperCase().replace(/\s+/g, ' ').trim();

/** Converte a planilha do Agro 1 (cabeçalho + linhas). Procura o cabeçalho pela coluna "Número Romaneio". */
export function lerLinhasAgro(tabela: Celula[][]): LinhaAgro[] {
  const iCab = tabela.findIndex((l) => l.some((c) => chave(texto(c)) === 'NUMERO ROMANEIO'));
  if (iCab < 0) throw new Error('Não achei a coluna "Número Romaneio": este arquivo não parece ser o relatório de lançamentos da colheita do Agro 1.');
  const cab = tabela[iCab].map((c) => chave(texto(c)));
  const v = (l: Celula[], nome: string): Celula => (cab.indexOf(nome) >= 0 ? l[cab.indexOf(nome)] : undefined);
  const r: LinhaAgro[] = [];
  for (const l of tabela.slice(iCab + 1)) {
    const rom = num(v(l, 'NUMERO ROMANEIO'));
    const data = v(l, 'DATA CARGA');
    const total = num(v(l, 'PESO TOTAL'));
    const tara = num(v(l, 'PESO TARA'));
    if (rom == null || !(data instanceof Date) || total == null || tara == null) continue;
    const pesadoEm = dataHoraDaCarga({ data, dataEntrada: data, horaEntrada: v(l, 'HORA ENTRADA') });
    const talhaoAgro = texto(v(l, 'TALHAO'));
    const [placa, ...resto] = texto(v(l, 'PLACA MOTORISTA')).split(' - ');
    r.push({
      romaneio: String(rom),
      dia: pesadoEm.slice(0, 10),
      pesadoEm,
      totalKg: total,
      taraKg: tara,
      liquidoKg: num(v(l, 'PESO LIQUIDO')) ?? total - tara,
      talhaoAgro,
      textoTalhao: lerObs(talhaoAgro).textoTalhao || talhaoAgro,
      silo: lerObs(texto(v(l, 'DEPOSITO'))).silo,
      deposito: texto(v(l, 'DEPOSITO')),
      codigoDeposito: texto(v(l, 'CODIGO DEPOSITO')),
      placa: normalizarPlaca(placa ?? ''),
      motoristaRelatorio: nomeMotorista(resto.join(' ')),
    });
  }
  return completarSilos(r);
}

/**
 * Depósito com nome fora do padrão: usa o silo de outra linha com o mesmo "Código Depósito".
 * Exportada para valer também entre arquivos escolhidos juntos.
 */
export function completarSilos(linhas: LinhaAgro[]): LinhaAgro[] {
  const porCodigo = new Map<string, string>();
  for (const l of linhas) if (l.silo && l.codigoDeposito) porCodigo.set(l.codigoDeposito, l.silo);
  return linhas.map((l) => (!l.silo && l.codigoDeposito && porCodigo.has(l.codigoDeposito) ? { ...l, silo: porCodigo.get(l.codigoDeposito)! } : l));
}

export async function lerArquivoAgro(arquivo: File): Promise<LinhaAgro[]> {
  const { Workbook } = (await carregarModulo(() => import('exceljs'))).default;
  const wb = new Workbook();
  await wb.xlsx.load(await arquivo.arrayBuffer());
  const ws = wb.worksheets[0];
  if (!ws) throw new Error('A planilha está vazia.');
  const tabela: Celula[][] = [];
  ws.eachRow({ includeEmpty: false }, (row) => {
    tabela.push(
      (row.values as unknown[]).slice(1).map((c) => {
        if (c && typeof c === 'object' && !(c instanceof Date)) {
          const o = c as { result?: unknown; text?: unknown; richText?: { text: string }[] };
          if (o.result !== undefined) return o.result as Celula;
          if (o.richText) return o.richText.map((x) => x.text).join('');
          if (o.text !== undefined) return String(o.text);
        }
        return c as Celula;
      }),
    );
  });
  return lerLinhasAgro(tabela);
}

export type CampoMudado = 'talhão' | 'data' | 'peso' | 'silo';

export interface Correcao {
  carga: Carga;
  linha: LinhaAgro;
  campos: Partial<Pick<Carga, 'talhaoId' | 'saidaEm' | 'pesadoEm' | 'pesoBrutoKg' | 'taraKg' | 'silo'>>;
  mudou: CampoMudado[];
}

export interface PlanoAgro {
  /** Primeiro e último dia dos relatórios: só as cargas do app nesse intervalo são comparadas. */
  de: string;
  ate: string;
  iguais: number;
  corrigir: Correcao[];
  incluir: LinhaAgro[];
  /** Linhas cujo talhão não foi ligado a um talhão do app: ficam de fora. */
  semTalhao: LinhaAgro[];
  excluir: Carga[];
}

const diaDa = (c: Pick<Carga, 'saidaEm'>) => c.saidaEm.slice(0, 10);
const distanciaDias = (a: string, b: string) => Math.abs(Date.parse(`${a}T12:00:00Z`) - Date.parse(`${b}T12:00:00Z`)) / 86400000;

/**
 * Compara as cargas do app com o Agro 1. Cada linha do Agro casa com a carga do mesmo romaneio no mesmo dia;
 * sem ela, com a do mesmo romaneio e caminhão até 5 dias de distância (data lançada diferente, como a 3303).
 * Casada: corrige talhão, data, pesos e silo que estiverem diferentes (motorista, MS e observações ficam).
 * Sem carga: incluir. Carga do app no período dos relatórios, de um talhão que vem nos relatórios, que nenhuma linha casou: excluir.
 * A numeração do romaneio é por produtor (Pedra, Confinamento...): o mesmo nº num talhão da Pedra e num do
 * Confinamento são cargas diferentes. Com produtorDe, só casa com carga de talhão do mesmo produtor.
 */
export function planoAgro(
  linhas: LinhaAgro[],
  cargas: Carga[],
  talhaoDe: (l: LinhaAgro) => string | undefined,
  produtorDe: (talhaoId: string) => string | undefined = () => undefined,
): PlanoAgro {
  const dias = linhas.map((l) => l.dia).sort();
  const de = dias[0] ?? '';
  const ate = dias[dias.length - 1] ?? '';
  // só as pesadas: as que aguardam pesagem (marcadas no campo) ficam como estão
  const pesadas = cargas.filter(cargaPesada);
  const noPeriodo = pesadas.filter((c) => diaDa(c) >= de && diaDa(c) <= ate);
  const usadas = new Set<string>();
  const par = new Map<LinhaAgro, Carga>();
  // mesmo produtor (sem produtor conhecido de um dos lados, não restringe)
  const mesmoProdutor = (l: LinhaAgro, c: Carga) => {
    const t = talhaoDe(l);
    const a = t ? produtorDe(t) : undefined;
    const b = produtorDe(c.talhaoId);
    return !a || !b || a === b;
  };
  // primeiro romaneio + dia + caminhão: a balança às vezes repete o nº no mesmo dia para caminhões diferentes
  // (14111 em 21/12); sem olhar a placa, as duas cargas casavam cruzadas e pareciam ter o peso trocado
  const mesmaPlaca = (l: LinhaAgro, x: Carga) => normalizarPlaca(x.placa) === l.placa;
  for (const exigePlaca of [true, false]) {
    for (const l of linhas) {
      if (par.has(l)) continue;
      const c = noPeriodo.find((x) => !usadas.has(x.id) && x.romaneio === l.romaneio && diaDa(x) === l.dia && (!exigePlaca || mesmaPlaca(l, x)) && mesmoProdutor(l, x));
      if (c) { usadas.add(c.id); par.set(l, c); }
    }
  }
  for (const l of linhas) {
    if (par.has(l)) continue;
    const c = pesadas.find((x) => !usadas.has(x.id) && x.romaneio === l.romaneio && normalizarPlaca(x.placa) === l.placa && distanciaDias(diaDa(x), l.dia) <= 5 && mesmoProdutor(l, x));
    if (c) { usadas.add(c.id); par.set(l, c); }
  }
  const corrigir: Correcao[] = [];
  const incluir: LinhaAgro[] = [];
  const semTalhao: LinhaAgro[] = [];
  let iguais = 0;
  for (const l of linhas) {
    const c = par.get(l);
    const talhaoId = talhaoDe(l);
    if (!c) {
      (talhaoId ? incluir : semTalhao).push(l);
      continue;
    }
    const campos: Correcao['campos'] = {};
    const mudou: CampoMudado[] = [];
    if (talhaoId && c.talhaoId !== talhaoId) { campos.talhaoId = talhaoId; mudou.push('talhão'); }
    if (diaDa(c) !== l.dia) { campos.saidaEm = l.pesadoEm; campos.pesadoEm = new Date(l.pesadoEm).toISOString(); mudou.push('data'); }
    if (c.pesoBrutoKg !== l.totalKg || c.taraKg !== l.taraKg) { campos.pesoBrutoKg = l.totalKg; campos.taraKg = l.taraKg; mudou.push('peso'); }
    if (l.silo && (c.silo ?? '') !== l.silo) { campos.silo = l.silo; mudou.push('silo'); }
    if (mudou.length) corrigir.push({ carga: c, linha: l, campos, mudou });
    else iguais++;
  }
  // só exclui de talhões que vêm nos relatórios: um arquivo só do TL23 não mexe nas cargas do TL21 no mesmo período
  const talhoesDosArquivos = new Set(linhas.map(talhaoDe).filter((t): t is string => !!t));
  const excluir = noPeriodo
    .filter((c) => !usadas.has(c.id) && talhoesDosArquivos.has(c.talhaoId))
    .sort((a, b) => a.saidaEm.localeCompare(b.saidaEm));
  return { de, ate, iguais, corrigir, incluir, semTalhao, excluir };
}
