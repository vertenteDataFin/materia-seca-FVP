import { adicionarVeiculo, atualizarAmostraColheita, atualizarCarga, atualizarVeiculo, dadosAtuais } from './dados';
import { normalizarPlaca } from './colheita';
import { numeroMotoristaDaObs } from './relatorioBalanca';
import type { Substituicao, Veiculo } from './tipos';

/**
 * Relação de veículos da silagem (planilha "RELAÇÃO DE VEÍCULOS SILAGEM.xlsx", versão de 22/12/2026).
 * O CPF da planilha não entra no app (dado pessoal que o app não usa).
 */
export const VEICULOS_INICIAIS: Omit<Veiculo, 'id'>[] = [
  { numero: 1, motorista: 'Vitor Alonso', placa: 'CPG0247' },
  { numero: 2, motorista: 'Fernando Alonso', placa: 'BXF7877' },
  { numero: 3, motorista: 'Joziclei Ancelmo', placa: 'IBY9G34' },
  { numero: 4, motorista: 'Claudinei Marques', placa: 'CRY4H95' },
  { numero: 5, motorista: 'Sebastião David', placa: 'CXJ7E24' },
  { numero: 6, motorista: 'Jonas Nogueira', placa: 'MUN2182' },
  { numero: 7, motorista: 'Luciano Bezerra', placa: 'IIX6E53' },
  { numero: 8, motorista: 'Paulo Cesar Meneses', placa: 'CKZ3D25' },
  { numero: 9, motorista: 'Luiz Carlos Rodriges', placa: 'BWQ8D01' },
  { numero: 10, motorista: 'Leandro Santana Dias', placa: 'BWN3F86' },
  { numero: 11, motorista: 'Paulo Cesar Meneses (Caburé)', placa: 'OOM8D25' },
  { numero: 12, motorista: 'Thiago Vasconcelos', placa: 'AGB3J41' },
  { numero: 13, motorista: 'Rigomar', placa: 'MWC8G01' },
  { numero: 21, motorista: 'Luis Antonio Alonso', placa: 'GMS0C59' },
];

// Correção de placas e busca do veículo pela placa ficam em placas.ts (sem o banco de dados; usados também pela API).
export { ehFrotaPropria, FROTA_PROPRIA, PLACAS_CORRIGIDAS, placaCorrigida, veiculoDaPlaca } from './placas';
import { ehFrotaPropria, PLACAS_CORRIGIDAS, placaCorrigida, veiculoDaPlaca } from './placas';

/** Nome do caminhão para mostrar: "Caminhão 1" pelo nº do cadastro; sem nº (placa fora da relação), a placa. */
export function nomeCaminhao(veiculos: Veiculo[], placa?: string): string {
  const n = veiculoDaPlaca(veiculos, placa ?? '')?.numero;
  if (n != null) return `Caminhão ${n}`;
  return ehFrotaPropria(placa) ? `Frota da fazenda (${placaCorrigida(placa)})` : placa || 'sem placa';
}

/**
 * Caminhão da carga: pela placa; se a balança não registrou uma placa válida (vazia, "SEM PLACA"),
 * pelo "MOTORISTA N" da observação, que é o nº de cadastro na relação de veículos.
 */
export function veiculoDaCarga(veiculos: Veiculo[], placa?: string | null, obs?: string | null): Veiculo | undefined {
  const v = veiculoDaPlaca(veiculos, placa);
  if (v) return v;
  if (placaValida(placaCorrigida(placa)) || ehFrotaPropria(placa)) return undefined; // placa de verdade (ou da frota da fazenda), só não cadastrada
  const n = numeroMotoristaDaObs(obs);
  return n == null ? undefined : veiculos.find((x) => x.numero === n);
}

/**
 * Cargas e amostras de colheita registradas com uma placa errada conhecida: passam para a placa certa
 * e para o motorista do cadastro (titular ou substituto do dia). Cargas sem placa válida ("SEM PLACA")
 * ganham a placa e o motorista do caminhão indicado na observação da balança ("MOTORISTA 4").
 * Idempotente. Devolve quantos mudaram.
 */
export function corrigirPlacasRegistradas(): number {
  const { cargas, amostrasColheita, veiculos } = dadosAtuais();
  const acerto = (placa: string | undefined, data: string) => {
    const p = normalizarPlaca(placa), nova = placaCorrigida(p);
    if (!p || nova === p) return null;
    const v = veiculos.find((x) => normalizarPlaca(x.placa) === nova);
    return { placa: nova, ...(v ? { motorista: motoristaNaData(v, data) } : {}) };
  };
  const pelaObs = (c: (typeof cargas)[number]) => {
    if (veiculoDaPlaca(veiculos, c.placa) || placaValida(placaCorrigida(c.placa)) || ehFrotaPropria(c.placa)) return null;
    const v = veiculoDaCarga(veiculos, c.placa, c.observacoes);
    return v ? { placa: normalizarPlaca(v.placa), motorista: motoristaNaData(v, c.saidaEm) } : null;
  };
  let n = 0;
  for (const c of cargas) { const a = acerto(c.placa, c.saidaEm) ?? pelaObs(c); if (a) { atualizarCarga(c.id, a); n++; } }
  for (const x of amostrasColheita) { const a = acerto(x.placa, x.coletadaEm); if (a) { atualizarAmostraColheita(x.id, a); n++; } }
  return n;
}

/** Último dia da substituição; em aberto = sem fim. */
export const SEM_FIM = '9999-12-31';
export const fimDaSubstituicao = (s: Pick<Substituicao, 'ate'>) => s.ate || SEM_FIM;

/** "21/11 a 27/11" ou, em aberto, "desde 02/12". */
export function textoPeriodo(s: Pick<Substituicao, 'de' | 'ate'>): string {
  const dm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
  return s.ate ? `${dm(s.de)} a ${dm(s.ate)}` : `desde ${dm(s.de)}`;
}

/** Substituição do motorista que vale nesta data ("AAAA-MM-DD…"), se houver. */
export function substituicaoNaData(v: Pick<Veiculo, 'substituicoes'>, data?: string | null): Substituicao | undefined {
  const d = (data ?? '').slice(0, 10);
  return d ? (v.substituicoes ?? []).find((s) => s.de <= d && d <= fimDaSubstituicao(s)) : undefined;
}

/**
 * Novo motorista no caminhão a partir de `de` (sem data de fim). O que estava em aberto e começou antes
 * termina na véspera. Devolve as substituições novas, ou a mensagem de erro.
 */
export function incluirMotorista(lista: Substituicao[], motorista: string, de: string): { substituicoes: Substituicao[]; encerrada?: Substituicao } | { erro: string } {
  const vespera = new Date(Date.parse(`${de}T12:00:00Z`) - 86400000).toISOString().slice(0, 10);
  let encerrada: Substituicao | undefined;
  const ajustadas = lista.map((s) => {
    if (s.ate || s.de >= de) return s;
    encerrada = s;
    return { ...s, ate: vespera };
  });
  const sobre = ajustadas.find((s) => s.de <= de && de <= fimDaSubstituicao(s)) ?? ajustadas.find((s) => s.de > de);
  if (sobre) return { erro: `Já há ${sobre.motorista} no caminhão ${textoPeriodo(sobre)}. Ajuste o último dia dele ou remova antes.` };
  const substituicoes = [...ajustadas, { motorista, de, ate: null }].sort((a, b) => a.de.localeCompare(b.de));
  return { substituicoes, encerrada };
}

/**
 * Edita o período inteiro de uma substituição (motorista, primeiro e último dia; último vazio = em
 * aberto). Não pode cruzar com outro período do mesmo caminhão. Devolve a lista nova ou o erro.
 */
export function editarSubstituicao(lista: Substituicao[], i: number, novo: Substituicao): { substituicoes: Substituicao[] } | { erro: string } {
  const motorista = novo.motorista.trim().replace(/\s+/g, ' ');
  if (!motorista) return { erro: 'Informe o nome do motorista.' };
  if (!novo.de) return { erro: 'Informe o primeiro dia.' };
  const ate = novo.ate || null;
  if (ate && ate < novo.de) return { erro: 'O último dia não pode ser antes do primeiro.' };
  const fim = ate || SEM_FIM;
  const outro = lista.find((s, j) => j !== i && s.de <= fim && novo.de <= fimDaSubstituicao(s));
  if (outro) return { erro: `O período cruza com o de ${outro.motorista} (${textoPeriodo(outro)}). Ajuste um dos dois.` };
  const substituicoes = lista.map((s, j) => (j === i ? { motorista, de: novo.de, ate } : s)).sort((a, b) => a.de.localeCompare(b.de));
  return { substituicoes };
}

/** Motorista do caminhão nesta data: o substituto do período, ou o titular. */
export function motoristaNaData(v: Pick<Veiculo, 'motorista' | 'substituicoes'>, data?: string | null): string {
  return substituicaoNaData(v, data)?.motorista ?? v.motorista;
}

/**
 * Acerta o motorista das cargas e amostras de colheita do caminhão já registradas, conforme o
 * titular e as substituições. Só olha os registros dos períodos indicados. Devolve quantos mudaram.
 */
export function acertarMotoristas(v: Veiculo, periodos: Pick<Substituicao, 'de' | 'ate'>[]): number {
  const { cargas, amostrasColheita } = dadosAtuais();
  const p = normalizarPlaca(v.placa);
  const noPeriodo = (data: string) => periodos.some((x) => x.de <= data.slice(0, 10) && data.slice(0, 10) <= fimDaSubstituicao(x));
  let n = 0;
  for (const c of cargas) {
    if (normalizarPlaca(c.placa) !== p || !noPeriodo(c.saidaEm)) continue;
    const m = motoristaNaData(v, c.saidaEm);
    if (c.motorista !== m) { atualizarCarga(c.id, { motorista: m }); n++; }
  }
  for (const a of amostrasColheita) {
    if (normalizarPlaca(a.placa) !== p || !noPeriodo(a.coletadaEm)) continue;
    const m = motoristaNaData(v, a.coletadaEm);
    if (a.motorista !== m) { atualizarAmostraColheita(a.id, { motorista: m }); n++; }
  }
  return n;
}

/** Placa válida: 7 caracteres (antiga ABC1234 ou Mercosul ABC1D23), já normalizada. */
export function placaValida(p: string): boolean {
  return /^[A-Z]{3}\d[A-Z0-9]\d{2}$/.test(p);
}

/** Próximo nº de cadastro livre. */
export function proximoNumero(veiculos: Veiculo[]): number {
  return veiculos.reduce((m, v) => Math.max(m, v.numero ?? 0), 0) + 1;
}

/**
 * Lança os veículos da planilha que ainda não estão cadastrados (pela placa). Devolve quantos entraram.
 * Se o nº de cadastro da planilha já foi usado por outro caminhão (cadastrado à mão), usa o próximo livre.
 */
export function importarVeiculosIniciais(): number {
  const atuais: Veiculo[] = [...dadosAtuais().veiculos];
  let n = 0;
  for (const { de, para } of PLACAS_CORRIGIDAS) {
    const antigo = veiculoDaPlaca(atuais, de);
    if (!antigo || veiculoDaPlaca(atuais, para)) continue;
    atualizarVeiculo(antigo.id, { placa: para });
    atuais[atuais.indexOf(antigo)] = { ...antigo, placa: para };
    n++;
  }
  for (const v of VEICULOS_INICIAIS) {
    if (veiculoDaPlaca(atuais, v.placa)) continue;
    const numeroLivre = v.numero != null && !atuais.some((x) => x.numero === v.numero) ? v.numero : proximoNumero(atuais);
    const novo = { ...v, numero: numeroLivre };
    adicionarVeiculo(novo);
    atuais.push({ id: '', ...novo });
    n++;
  }
  return n;
}
