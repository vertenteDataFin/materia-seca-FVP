import { useEffect, useState } from 'react';
import { collection, deleteDoc, doc, onSnapshot, setDoc } from 'firebase/firestore';
import { FIREBASE_ATIVO, obterFirebase } from './firebase';
import { FAZENDA_ID } from './firebaseConfig';
import { gerarId } from './repositorio';
import type { Talhao } from './tipos';

/**
 * Adubação depois do corte, informada à mão enquanto não há fonte de dados (em teste: só GESTORES_ADUBACAO).
 * Fica numa coleção à parte (fazendas/<id>/adubacoes), fora do carregamento geral do app: só quem vê o mapa
 * de adubação baixa esses registros.
 */

export const UNIDADES_ADUBO = ['t', 'kg', 'm³', 'L'] as const;
export type UnidadeAdubo = (typeof UNIDADES_ADUBO)[number];

export interface Adubacao {
  id: string;
  talhaoId: string;
  /** Dia da aplicação (AAAA-MM-DD). */
  data: string;
  /** Quantidade estimada aplicada, na unidade escolhida. */
  quantidade: number;
  unidade: UnidadeAdubo;
  /** Área que recebeu essa quantidade (ha). */
  areaHa: number;
  /** Adubo usado (ex.: ureia, esterco), se informado. */
  produto?: string;
  observacoes?: string;
  /** E-mail de quem registrou. */
  autor?: string;
  criadoEm: string;
}

export type NovaAdubacao = Omit<Adubacao, 'id' | 'autor' | 'criadoEm'>;

/** Dose por hectare (quantidade ÷ área). */
export function doseHa(a: Pick<Adubacao, 'quantidade' | 'areaHa'>): number | null {
  return a.areaHa > 0 ? a.quantidade / a.areaHa : null;
}

/** Adubos do programa da fazenda e a dose padrão (kg/ha); o composto orgânico ainda não tem dose definida. */
export interface ProdutoAdubo {
  nome: string;
  dosePadraoHa: number | null;
  unidade: UnidadeAdubo;
}
export const PRODUTOS_ADUBO: ProdutoAdubo[] = [
  { nome: 'Ureia', dosePadraoHa: 150, unidade: 'kg' },
  { nome: 'KCl', dosePadraoHa: 150, unidade: 'kg' },
  { nome: 'Composto orgânico', dosePadraoHa: null, unidade: 't' },
];
/** Registro sem adubo informado. */
export const OUTRO_ADUBO = 'Outro';

export function produtoAdubo(nome: string | undefined): ProdutoAdubo | undefined {
  const n = (nome ?? '').trim().toLowerCase();
  return PRODUTOS_ADUBO.find((p) => p.nome.toLowerCase() === n);
}

export type SituacaoAdubacao = 'semCorte' | 'aguardando' | 'parcial' | 'completa';

/** O que já foi aplicado de um adubo no talhão. */
export interface AplicacaoProduto {
  produto: string;
  /** Soma das áreas informadas para esse adubo (ha). */
  areaHa: number;
  /** Total aplicado por unidade (ex.: { kg: 6000 }). */
  totais: Partial<Record<UnidadeAdubo, number>>;
  dosePadraoHa: number | null;
}

export interface ResumoAdubacao {
  situacao: SituacaoAdubacao;
  /** Maior área adubada entre os adubos (ha): ureia e KCl na mesma área não somam duas vezes. */
  areaAdubadaHa: number;
  /** Fração da área do talhão já adubada (0–1); null sem área cadastrada. */
  fracao: number | null;
  /** Por adubo, na ordem do programa (Ureia, KCl, Composto) e depois os outros. */
  porProduto: AplicacaoProduto[];
  ultimaData: string | null;
  registros: Adubacao[];
}

/** A partir de 95% da área do talhão, a adubação conta como completa (a área informada é estimada). */
const LIMIAR_COMPLETA = 0.95;

export function nomeProduto(a: Pick<Adubacao, 'produto'>): string {
  return produtoAdubo(a.produto)?.nome ?? (a.produto?.trim() || OUTRO_ADUBO);
}

export function resumoAdubacao(t: Pick<Talhao, 'id' | 'areaHa' | 'colheitaFinalizadaEm'>, adubacoes: Adubacao[]): ResumoAdubacao {
  const registros = adubacoes.filter((a) => a.talhaoId === t.id).sort((a, b) => b.data.localeCompare(a.data) || b.criadoEm.localeCompare(a.criadoEm));
  const m = new Map<string, AplicacaoProduto>();
  for (const a of registros) {
    const nome = nomeProduto(a);
    const p = m.get(nome) ?? { produto: nome, areaHa: 0, totais: {}, dosePadraoHa: produtoAdubo(nome)?.dosePadraoHa ?? null };
    p.areaHa += a.areaHa > 0 ? a.areaHa : 0;
    p.totais[a.unidade] = (p.totais[a.unidade] ?? 0) + a.quantidade;
    m.set(nome, p);
  }
  const ordem = (n: string) => {
    const i = PRODUTOS_ADUBO.findIndex((p) => p.nome === n);
    return i < 0 ? PRODUTOS_ADUBO.length : i;
  };
  const porProduto = [...m.values()].sort((a, b) => ordem(a.produto) - ordem(b.produto) || a.produto.localeCompare(b.produto, 'pt-BR'));
  const areaAdubadaHa = Math.max(0, ...porProduto.map((p) => p.areaHa));
  const fracao = t.areaHa > 0 ? areaAdubadaHa / t.areaHa : null;
  const situacao: SituacaoAdubacao = !registros.length
    ? t.colheitaFinalizadaEm
      ? 'aguardando'
      : 'semCorte'
    : fracao != null && fracao < LIMIAR_COMPLETA
      ? 'parcial'
      : 'completa';
  return { situacao, areaAdubadaHa, fracao, porProduto, ultimaData: registros[0]?.data ?? null, registros };
}
// ---- Gravação e leitura ----

/** Sem Firebase (modo só neste aparelho): registros só na memória desta aba. */
const locais = new Map<string, Adubacao>();
const ouvintesLocais = new Set<() => void>();
const avisarLocais = () => ouvintesLocais.forEach((cb) => cb());

function colecao() {
  return collection(obterFirebase().firestore, 'fazendas', FAZENDA_ID, 'adubacoes');
}

function semVazios(a: NovaAdubacao): NovaAdubacao {
  const r = { ...a };
  if (!r.produto?.trim()) delete r.produto;
  if (!r.observacoes?.trim()) delete r.observacoes;
  return r;
}

/** Grava (sem sinal, o Firestore guarda e envia depois). Devolve a promessa para mostrar o erro, se houver. */
export function salvarAdubacao(a: NovaAdubacao, id: string = gerarId()): Promise<void> {
  const dados = semVazios(a);
  if (!FIREBASE_ATIVO) {
    locais.set(id, { ...dados, id, criadoEm: locais.get(id)?.criadoEm ?? new Date().toISOString() });
    avisarLocais();
    return Promise.resolve();
  }
  const autor = (obterFirebase().auth.currentUser?.email ?? '').toLowerCase();
  return setDoc(doc(colecao(), id), { ...dados, autor, criadoEm: new Date().toISOString() });
}

export function excluirAdubacao(id: string): Promise<void> {
  if (!FIREBASE_ATIVO) {
    locais.delete(id);
    avisarLocais();
    return Promise.resolve();
  }
  return deleteDoc(doc(colecao(), id));
}

/** Registros de adubação (undefined enquanto carrega; [] se desligado ou sem permissão). */
export function useAdubacoes(ativo: boolean): { adubacoes: Adubacao[] | undefined; erro: string } {
  const [adubacoes, setAdubacoes] = useState<Adubacao[] | undefined>(undefined);
  const [erro, setErro] = useState('');
  useEffect(() => {
    if (!ativo) {
      setAdubacoes([]);
      return;
    }
    if (!FIREBASE_ATIVO) {
      const ler = () => setAdubacoes([...locais.values()]);
      ler();
      ouvintesLocais.add(ler);
      return () => void ouvintesLocais.delete(ler);
    }
    return onSnapshot(
      colecao(),
      (snap) => {
        setErro('');
        setAdubacoes(
          snap.docs.map((d) => {
            const x = d.data();
            return {
              id: d.id,
              talhaoId: String(x.talhaoId ?? ''),
              data: String(x.data ?? ''),
              quantidade: Number(x.quantidade ?? 0),
              unidade: (UNIDADES_ADUBO as readonly string[]).includes(x.unidade) ? (x.unidade as UnidadeAdubo) : 't',
              areaHa: Number(x.areaHa ?? 0),
              produto: typeof x.produto === 'string' ? x.produto : undefined,
              observacoes: typeof x.observacoes === 'string' ? x.observacoes : undefined,
              autor: typeof x.autor === 'string' ? x.autor : undefined,
              criadoEm: String(x.criadoEm ?? ''),
            };
          }),
        );
      },
      (e) => {
        console.warn('Adubação indisponível', e);
        setErro((e as { code?: string }).code === 'permission-denied' ? 'As regras do banco ainda não liberam a adubação (falta publicar as regras).' : (e as Error).message);
        setAdubacoes([]);
      },
    );
  }, [ativo]);
  return { adubacoes, erro };
}
