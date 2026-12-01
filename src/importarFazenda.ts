import { amostrasPorColeta, dadosAtuais, repositorio } from './dados';
import { chaveNome, lerKml, semAcento, siglaFazenda, sugerirCorrespondencias, type PoligonoKml } from './kml';
import { dentroDoTalhao } from './geo';
import type { Novo, Talhao } from './tipos';
import { chaveTalhao, lerTalhoesExcluidos } from './talhoesExcluidos';

export const KML_FAZENDA_URL = `${import.meta.env.BASE_URL}talhoes-fazenda.kml`;

/**
 * Polígonos "sem atividade" no KML que entram mesmo assim (pedido da fazenda), pelo nome do Placemark.
 * Chegam sem capim: o capim em uso é informado no app.
 */
const INCLUIR_SEM_ATIVIDADE = ['CAU - TALHAO 1', 'CAU - TALHAO 2 A'];

/** O polígono entra na sincronização: tem capim no KML ou está na lista acima. */
export function entraNaImportacao(p: Pick<PoligonoKml, 'capim' | 'nomeLimpo'>): boolean {
  return !!p.capim || INCLUIR_SEM_ATIVIDADE.some((n) => normalizar(n) === normalizar(p.nomeLimpo));
}

/**
 * Funde talhões duplicados (mesmo nome normalizado): mantém o primeiro, move as coletas dos
 * outros para ele e preenche campos vazios. Retorna quantos foram removidos.
 */
export function fundirDuplicados(): number {
  const d = dadosAtuais();
  const todos = [...d.talhoes].sort((a, b) => a.id.localeCompare(b.id));
  const porChave = new Map<string, Talhao[]>();
  for (const t of todos) porChave.set(chaveNome(t.nome), [...(porChave.get(chaveNome(t.nome)) ?? []), t]);
  const ops: Parameters<ReturnType<typeof repositorio>['lote']>[0] = [];
  let removidos = 0;
  for (const grupo of porChave.values()) {
    if (grupo.length < 2) continue;
    const [principal, ...resto] = grupo;
    const mesclado: Partial<Novo<Talhao>> = {};
    for (const dup of resto) {
      for (const k of ['capim', 'capimKml', 'areaKmlHa', 'fazenda', 'geometria', 'observacoes'] as const) {
        if (!principal[k] && dup[k]) (mesclado as Record<string, unknown>)[k] = dup[k];
      }
      if (!(principal.areaHa > 0) && dup.areaHa > 0) mesclado.areaHa = dup.areaHa;
      for (const c of d.coletas.filter((c) => c.talhaoId === dup.id)) {
        ops.push({ tipo: 'atualizar', colecao: 'coletas', id: c.id, dados: { talhaoId: principal.id } });
      }
      ops.push({ tipo: 'remover', colecao: 'talhoes', id: dup.id });
      removidos++;
    }
    if (Object.keys(mesclado).length) ops.push({ tipo: 'atualizar', colecao: 'talhoes', id: principal.id, dados: mesclado as Record<string, unknown> });
  }
  if (ops.length) repositorio().lote(ops);
  return removidos;
}

/** O nome atual ainda é derivado do KML (mesma chave, sem personalização do usuário)? */
function nomeEhDoKml(nomeAtual: string, p: PoligonoKml): boolean {
  return chaveNome(nomeAtual) === chaveNome(p.nome) || normalizar(nomeAtual) === normalizar(p.nomeApp);
}

const normalizar = (s: string) => semAcento(s).toUpperCase().replace(/\s+/g, ' ').trim();

/**
 * Área que o KML informa para o talhão: a declarada na descrição, salvo quando ela ficou velha
 * (talhão redesenhado/dividido e a descrição não acompanhou) — aí vale a área do contorno.
 */
export function areaDoKml(p: Pick<PoligonoKml, 'areaDeclaradaHa' | 'areaCalculadaHa'>): number {
  const calculada = Math.round(p.areaCalculadaHa * 100) / 100;
  const declarada = p.areaDeclaradaHa;
  return declarada && Math.abs(calculada / declarada - 1) <= 0.25 ? declarada : calculada;
}

export interface ResultadoSincronizacao {
  criados: number;
  atualizados: number;
  /** Talhões que vieram do KML, saíram do mapa e não tinham coletas. */
  removidos: number;
}

let emAndamento: Promise<ResultadoSincronizacao> | null = null;

/**
 * Carrega/atualiza os talhões com capim a partir do KML embutido no app.
 * Talhões existentes (pelo nome) recebem os dados do KML (capimKml, areaKmlHa, fazenda, contorno);
 * capim e área em uso só acompanham o KML se o usuário não os tiver alterado — edições são preservadas.
 * Talhões que vieram de um KML anterior, não existem mais no mapa e não têm coletas são removidos.
 * Chamadas simultâneas compartilham a mesma execução (evita duplicar no StrictMode).
 */
export function importarTalhoesFazenda(): Promise<ResultadoSincronizacao> {
  if (!emAndamento) emAndamento = executar().finally(() => (emAndamento = null));
  return emAndamento;
}

/**
 * Talhões divididos em partes no KML (pedido da fazenda). O talhão que já existe vira a primeira parte
 * (mantém coletas e histórico); as coletas com GPS cujos pontos caem na outra parte passam para ela.
 */
const DIVISOES: {
  talhao: string;
  sigla: string;
  partes: string[];
  /**
   * Separa por ponto: os pontos com GPS dentro de outra parte saem das coletas da primeira parte e viram
   * uma coleta na outra parte (mesma data). Sem isso, cada coleta vai inteira para a parte com mais pontos.
   */
  separarPontos?: boolean;
}[] = [
  // 18A: parte de cima, com as subdivisões; 18B: parte de baixo, sem subdivisões (2026-11-17)
  { talhao: '18', sigla: 'PD', partes: ['18A', '18B'] },
  // 18A: piquetes 1, 2 e 3 colhidos primeiro; o piquete 4 (sudoeste) vira o 18A-4, colhido depois (2026-12-01).
  // Cargas e amostras de caminhão ficam no 18A (foram dos piquetes 1 a 3).
  // Os pontos que caíram no piquete 4 (12/11 P1 e 07/11 P2) saem das coletas do 18A e viram coletas do 18A-4.
  { talhao: '18A', sigla: 'PD', partes: ['18A', '18A4'], separarPontos: true },
];

const doLocal = (sigla: string, fazenda: string | undefined, nome: string) => siglaFazenda(fazenda ?? '', nome).toUpperCase() === sigla.toUpperCase();

async function executar(): Promise<ResultadoSincronizacao> {
  const resp = await fetch(KML_FAZENDA_URL);
  if (!resp.ok) throw new Error('KML da fazenda não encontrado no app.');
  const polys = lerKml(await resp.text()).filter(entraNaImportacao);
  const excluidos = await lerTalhoesExcluidos();
  fundirDuplicados();
  const d = dadosAtuais();
  // Divisões: o talhão antigo passa a se chamar como a primeira parte, para casar com ela.
  const divididos = new Map<string, { nome: string; div: (typeof DIVISOES)[number] }>();
  for (const div of DIVISOES) {
    const original = d.talhoes.find((t) => chaveNome(t.nome) === div.talhao && doLocal(div.sigla, t.fazenda, t.nome));
    // Já dividido = alguma das outras partes já existe (a primeira pode ter o mesmo nome do talhão original).
    const jaDividido = d.talhoes.some((t) => div.partes.slice(1).includes(chaveNome(t.nome)) && doLocal(div.sigla, t.fazenda, t.nome));
    const primeira = polys.find((p) => chaveNome(p.nome) === div.partes[0] && doLocal(div.sigla, p.fazenda, p.nome));
    if (original && !jaDividido && primeira) divididos.set(original.id, { nome: primeira.nomeApp, div });
  }
  const existentes = d.talhoes.map((t) => (divididos.has(t.id) ? { ...t, nome: divididos.get(t.id)!.nome } : t));
  const corresp = sugerirCorrespondencias(polys, existentes);
  const idDoPoligono = new Map<number, string>();
  const ops: Parameters<ReturnType<typeof repositorio>['lote']>[0] = [];
  let criados = 0;
  let atualizados = 0;
  let removidos = 0;
  for (const [i, p] of polys.entries()) {
    const areaKml = areaDoKml(p);
    const doKml: Partial<Novo<Talhao>> = { capimKml: p.capim, areaKmlHa: areaKml, fazenda: p.fazenda, geometria: p.aneis };
    const id = corresp.get(i);
    if (id != null) {
      const atual = existentes.find((t) => t.id === id)!;
      const dividido = divididos.has(id);
      // Renomeia para o padrão do app se o nome ainda for o do KML ou uma abreviação dele (ex.: "TL 18").
      const nome = dividido || nomeEhDoKml(atual.nome, p) ? p.nomeApp : atual.nome;
      // Capim e área: mantém o que o usuário escolheu; se ainda eram os do KML (ou vazios), acompanham o KML.
      // Talhão que acabou de ser dividido: a área passa a ser a da parte.
      const capim = atual.capim && atual.capim !== atual.capimKml ? atual.capim : p.capim;
      const areaHa = !dividido && atual.areaHa > 0 && atual.areaHa !== atual.areaKmlHa ? atual.areaHa : areaKml;
      ops.push({ tipo: 'atualizar', colecao: 'talhoes', id, dados: { ...doKml, nome, capim, areaHa } as Record<string, unknown> });
      idDoPoligono.set(i, id);
      atualizados++;
    } else if (excluidos.has(chaveTalhao(p.nome, p.fazenda))) {
      // excluído no app de propósito: não volta pela sincronização
      continue;
    } else {
      const novo: Novo<Talhao> = { nome: p.nomeApp, capim: p.capim, areaHa: areaKml, observacoes: '', ...doKml };
      const novoId = repositorio().novoId();
      ops.push({ tipo: 'adicionar', colecao: 'talhoes', id: novoId, dados: novo as Record<string, unknown> });
      idDoPoligono.set(i, novoId);
      criados++;
    }
  }

  // Coletas do talhão dividido: vão para a parte onde está a maioria dos pontos com GPS.
  // Coletas sem GPS ficam na primeira parte (o talhão antigo).
  const porColeta = amostrasPorColeta(d.amostras);
  // Divisões por ponto: rodam sempre que as partes existem (idempotente: ponto já separado não está mais na 1ª parte).
  for (const div of DIVISOES.filter((x) => x.separarPontos)) {
    const partes = div.partes.map((chave) => {
      const i = polys.findIndex((p) => chaveNome(p.nome) === chave && doLocal(div.sigla, p.fazenda, p.nome));
      return i >= 0 && idDoPoligono.has(i) ? { id: idDoPoligono.get(i)!, aneis: polys[i].aneis } : null;
    });
    const [primeira, ...outras] = partes;
    if (!primeira || outras.some((p) => !p)) continue;
    const talhaoPrimeira = existentes.find((t) => t.id === primeira.id);
    for (const c of d.coletas.filter((c) => c.talhaoId === primeira.id)) {
      const pontos = porColeta.get(c.id) ?? [];
      for (const parte of outras as { id: string; aneis: [number, number][][] }[]) {
        const fora = pontos.filter(
          (a) => a.lat != null && a.lng != null && dentroDoTalhao(a.lng, a.lat, parte.aneis) && !dentroDoTalhao(a.lng, a.lat, primeira.aneis),
        );
        if (!fora.length) continue;
        if (fora.length === pontos.length) {
          // todos os pontos estão na outra parte: a coleta inteira muda
          ops.push({ tipo: 'atualizar', colecao: 'coletas', id: c.id, dados: { talhaoId: parte.id } });
          continue;
        }
        const novaId = repositorio().novoId();
        const [, mes, dia] = c.data.split('-');
        const obs = `Ponto(s) ${fora.map((a) => `P${a.ponto}`).join(', ')} separado(s) da coleta de ${dia}/${mes} do ${talhaoPrimeira?.nome ?? 'talhão de origem'} (caíram nesta parte).`;
        const nova = { talhaoId: parte.id, data: c.data, responsavel: c.responsavel, areaAmostralM2: c.areaAmostralM2, observacoes: obs, criadoEm: c.criadoEm ?? new Date().toISOString() };
        ops.push({ tipo: 'adicionar', colecao: 'coletas', id: novaId, dados: nova as Record<string, unknown> });
        for (const a of fora) ops.push({ tipo: 'atualizar', colecao: 'amostras', id: a.id, dados: { coletaId: novaId } });
      }
    }
  }
  for (const [idOriginal, { div }] of divididos) {
    if (div.separarPontos) continue;
    const partes = div.partes
      .map((chave) => polys.findIndex((p) => chaveNome(p.nome) === chave && doLocal(div.sigla, p.fazenda, p.nome)))
      .filter((i) => i >= 0 && idDoPoligono.has(i))
      .map((i) => ({ id: idDoPoligono.get(i)!, aneis: polys[i].aneis }));
    for (const c of d.coletas.filter((c) => c.talhaoId === idOriginal)) {
      const pontos = (porColeta.get(c.id) ?? []).filter((a) => a.lat != null && a.lng != null);
      if (!pontos.length) continue;
      const votos = partes.map((parte) => ({ id: parte.id, n: pontos.filter((a) => dentroDoTalhao(a.lng!, a.lat!, parte.aneis)).length }));
      const melhor = votos.sort((a, b) => b.n - a.n)[0];
      if (melhor && melhor.n > 0 && melhor.id !== idOriginal) {
        ops.push({ tipo: 'atualizar', colecao: 'coletas', id: c.id, dados: { talhaoId: melhor.id } });
      }
    }
  }
  const casados = new Set(corresp.values());
  for (const t of existentes) {
    if (casados.has(t.id) || !t.capimKml || d.coletas.some((c) => c.talhaoId === t.id)) continue;
    ops.push({ tipo: 'remover', colecao: 'talhoes', id: t.id });
    removidos++;
  }
  if (ops.length) repositorio().lote(ops);
  return { criados, atualizados, removidos };
}
