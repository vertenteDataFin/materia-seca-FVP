/** Área de produção (talhão). */
export interface Talhao {
  id: string;
  nome: string;
  areaHa: number;
  /** Capim em uso (editável; começa igual ao do KML). */
  capim: string;
  /** Capim/atividade conforme o KML importado. */
  capimKml?: string;
  /** Área declarada no KML (ha). */
  areaKmlHa?: number;
  fazenda?: string;
  /** Contorno do talhão (anéis externos [lng, lat]), importado de KML. */
  geometria?: [number, number][][];
  observacoes?: string;
  /** Colheita marcada como finalizada (data AAAA-MM-DD); null/ausente = não finalizada. */
  colheitaFinalizadaEm?: string | null;
  /**
   * Área colhida informada pelo setor agrícola (ha) até o fim do dia `data` (AAAA-MM-DD).
   * Com ela, a produtividade real da colheita (t entregues ÷ ha colhidos) refaz a estimativa de produção.
   */
  areaColhidaInformada?: AreaInformada | null;
  /** Todas as áreas colhidas informadas (uma por data); a de data mais recente fica também em areaColhidaInformada. */
  historicoAreaColhida?: AreaInformada[];
  /**
   * Coleta escolhida para estimar a colheita (ex.: a última saiu fora da curva). Vazio = automática
   * (a mais recente com produção e MS).
   */
  coletaReferenciaId?: string | null;
  /** Distância pela estrada do talhão até as trincheiras (km), se informada: define o frete (até 10 km ou mais). */
  distanciaTrincheiraKm?: number | null;
  /** Faixa do frete escolhida à mão (true = mais de 10 km); vazio = automática (frete.ts). */
  freteAcima10km?: boolean | null;
}

/** Área colhida informada pelo setor agrícola até o fim do dia `data`. */
export interface AreaInformada {
  ha: number;
  data: string; // AAAA-MM-DD
  /** Quando foi registrada no app (ISO). */
  registradoEm?: string;
}

/** Evento de amostragem em um talhão (uma ida a campo). */
export interface Coleta {
  id: string;
  talhaoId: string;
  data: string; // AAAA-MM-DD
  responsavel: string;
  /** Área do quadro/moldura de amostragem, em m² (ex.: 1 m², 0,25 m²). */
  areaAmostralM2: number;
  observacoes?: string;
  /** Instante de criação (ISO) — desempate na ordenação. */
  criadoEm?: string;
}

/** Um ponto amostrado dentro de uma coleta. */
export interface Amostra {
  id: string;
  coletaId: string;
  ponto: number;
  /** Massa verde cortada dentro do quadro, em kg. */
  pesoVerdeKg: number | null;
  /** Subamostra para umidade: peso úmido (g), já descontada a tara. */
  pesoUmidoG: number | null;
  /** Subamostra para umidade: peso seco após estufa/micro-ondas (g), já descontada a tara. */
  pesoSecoG: number | null;
  /** Posição GPS do ponto coletado (WGS84). */
  lat?: number | null;
  lng?: number | null;
  /** Precisão informada pelo GPS, em metros. */
  precisaoM?: number | null;
  /** Instante da captura (ISO). */
  capturadoEm?: string | null;
  /** De onde veio a posição: lida no GPS do aparelho ou marcada tocando no mapa. Pontos antigos sem o campo: ver origemPosicao(). */
  origemPos?: 'gps' | 'mapa' | null;
  observacoes?: string;
}

/**
 * Carga de silagem (um caminhão). Registrada em duas etapas: no campo (talhão e saída) e na balança
 * (pesos). A carga fica "aguardando pesagem" até o peso ser lançado; com o peso, está encerrada.
 */
export interface Carga {
  id: string;
  talhaoId: string;
  /** Saída do campo (ISO, data e hora local "AAAA-MM-DDTHH:mm"). */
  saidaEm: string;
  placa?: string;
  /** Motorista do caminhão (copiado do cadastro de veículos ao registrar a carga). */
  motorista?: string;
  silo?: string;
  /** Peso bruto na balança (kg). */
  pesoBrutoKg: number | null;
  /** Tara do caminhão (kg). */
  taraKg: number | null;
  /** Instante da pesagem (ISO). */
  pesadoEm?: string | null;
  /** Nº do romaneio da balança. */
  romaneio?: string;
  /** MS da carga (%), se amostrada na colheita; sem ela vale a MS da última amostragem do talhão. */
  msPct?: number | null;
  observacoes?: string;
  criadoEm?: string;
}

/** Veículo da colheita (caminhão): motorista e placa. A tara vem das pesagens da placa. */
export interface Veiculo {
  id: string;
  /** Nº de cadastro (da relação de veículos). */
  numero?: number;
  motorista: string;
  /** Placa em maiúsculas, sem hífen (ex.: "CPG0247"). */
  placa: string;
  /** Motoristas que substituem o titular por um período (datas "AAAA-MM-DD", inclusive). */
  substituicoes?: Substituicao[];
  criadoEm?: string;
}

export interface Substituicao {
  motorista: string;
  /** Primeiro dia dele no caminhão. */
  de: string;
  /** Último dia trabalhado; vazio = ainda no caminhão (em aberto). */
  ate?: string | null;
}

/**
 * Amostra de colheita: o time de campo amostra o caminhão (talhão de origem, silo de destino),
 * faz o Penn State na hora (4 peneiras, peso em g) e a MS depois (úmido/seco, como no laboratório).
 * Fica separada das coletas de campo: não entra na estimativa de produtividade.
 */
export interface AmostraColheita {
  id: string;
  /** Código automático da etiqueta: talhão, dia/mês e sequência do talhão no dia ("TL18-1711-C2"). */
  codigo?: string;
  talhaoId: string;
  /** Data e hora local da amostragem ("AAAA-MM-DDTHH:mm"). */
  coletadaEm: string;
  /** Placa do caminhão (maiúsculas, sem hífen). */
  placa: string;
  motorista?: string;
  /** Silo para onde vai o caminhão. */
  silo: string;
  responsavel?: string;
  /** Penn State: peso retido em cada peneira (g). */
  peneira19G: number | null;
  peneira8G: number | null;
  peneira4G: number | null;
  fundoG: number | null;
  /** MS: subamostra úmida (g, padrão 100) e peso seco (g). */
  pesoUmidoG: number | null;
  pesoSecoG: number | null;
  /** FDN da análise de laboratório (% da MS); sem ela, vale a FDN de referência do capim. */
  fdnPct?: number | null;
  observacoes?: string;
  criadoEm?: string;
}

/**
 * Amostra de silagem de milho reidratado: granulometria (peneiras de 6 · 3,25 · 2 · 1,25 mm e fundo, peso em g)
 * e MS (úmido/seco). Não tem talhão nem caminhão: identifica-se pelo silo e pela data.
 */
export interface AmostraMilho {
  id: string;
  /** Código automático da etiqueta: "MR-2611-1" (dia/mês e sequência do dia). */
  codigo?: string;
  /** Data e hora local da amostragem ("AAAA-MM-DDTHH:mm"). */
  coletadaEm: string;
  silo: string;
  responsavel?: string;
  peneira6G: number | null;
  peneira325G: number | null;
  peneira2G: number | null;
  peneira125G: number | null;
  fundoG: number | null;
  pesoUmidoG: number | null;
  pesoSecoG: number | null;
  observacoes?: string;
  criadoEm?: string;
}

/** Registro ainda sem id (antes de gravar). */
export type Novo<T extends { id: string }> = Omit<T, 'id'>;

export interface Dados {
  talhoes: Talhao[];
  coletas: Coleta[];
  amostras: Amostra[];
  cargas: Carga[];
  veiculos: Veiculo[];
  amostrasColheita: AmostraColheita[];
  amostrasMilho: AmostraMilho[];
}

export type Colecao = keyof Dados;
export type Entidade<C extends Colecao> = Dados[C][number];

export const COLECOES: Colecao[] = ['talhoes', 'coletas', 'amostras', 'cargas', 'veiculos', 'amostrasColheita', 'amostrasMilho'];

/** Estado vazio (todas as coleções). */
export function dadosVazios(): Dados {
  return { talhoes: [], coletas: [], amostras: [], cargas: [], veiculos: [], amostrasColheita: [], amostrasMilho: [] };
}

/** Completa um estado salvo antes de existirem coleções novas (ex.: cargas). */
export function completarDados(d: Partial<Dados> | undefined): Dados {
  return { ...dadosVazios(), ...(d ?? {}) };
}

/** Ordem natural de nomes: "Talhão 13" < "Talhão 17A" < "Talhão 18" < "Talhão C3" (não 1, 10, 13, 2…). */
export function compararNomes(a: string, b: string): number {
  return a.localeCompare(b, 'pt-BR', { numeric: true, sensitivity: 'base' });
}

/** Mais recente primeiro: por data, depois por instante de criação, depois id. */
export function compararColetasDesc(a: Coleta, b: Coleta): number {
  return b.data.localeCompare(a.data) || (b.criadoEm ?? '').localeCompare(a.criadoEm ?? '') || b.id.localeCompare(a.id);
}
