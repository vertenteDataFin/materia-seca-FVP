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

export type SituacaoAdubacao = 'semCorte' | 'aguardando' | 'parcial' | 'completa';

export interface ResumoAdubacao {
  situacao: SituacaoAdubacao;
  /** Soma das áreas informadas (ha). */
  areaAdubadaHa: number;
  /** Fração da área do talhão já adubada (0–1); null sem área cadastrada. */
  fracao: number | null;
  /** Total aplicado por unidade (ex.: { t: 12 }). */
  totais: Partial<Record<UnidadeAdubo, number>>;
  ultimaData: string | null;
  registros: Adubacao[];
}

/** A partir de 95% da área do talhão, a adubação conta como completa (a área informada é estimada). */
const LIMIAR_COMPLETA = 0.95;

export function resumoAdubacao(t: Pick<Talhao, 'id' | 'areaHa' | 'colheitaFinalizadaEm'>, adubacoes: Adubacao[]): ResumoAdubacao {
  const registros = adubacoes.filter((a) => a.talhaoId === t.id).sort((a, b) => b.data.localeCompare(a.data) || b.criadoEm.localeCompare(a.criadoEm));
  const areaAdubadaHa = registros.reduce((s, a) => s + (a.areaHa > 0 ? a.areaHa : 0), 0);
  const totais: Partial<Record<UnidadeAdubo, number>> = {};
  for (const a of registros) totais[a.unidade] = (totais[a.unidade] ?? 0) + a.quantidade;
  const fracao = t.areaHa > 0 ? areaAdubadaHa / t.areaHa : null;
  const situacao: SituacaoAdubacao = !registros.length
    ? t.colheitaFinalizadaEm
      ? 'aguardando'
      : 'semCorte'
    : fracao != null && fracao < LIMIAR_COMPLETA
      ? 'parcial'
      : 'completa';
  return { situacao, areaAdubadaHa, fracao, totais, ultimaData: registros[0]?.data ?? null, registros };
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
