import { useEffect, useState } from 'react';
import { doc, onSnapshot, setDoc } from 'firebase/firestore';
import { FIREBASE_ATIVO, obterFirebase } from './firebase';
import { FAZENDA_ID } from './firebaseConfig';
import { normalizarPlaca } from './colheita';
import type { InfoPagamento, Periodo } from './relatorioPagamento';

/**
 * Dados de pagamento dos caminhões (nota, CNPJ, titular da conta, banco, agência, conta) e o diesel de
 * cada mês. Ficam em fazendas/<id>/pagamento/caminhoes, que só os gestores de pagamento leem e gravam
 * (regras do Firestore). Não entram no histórico nem no backup.
 */
export interface DadosBancarios {
  nomeNota: string;
  nfse: string;
  cnpj: string;
  nomeConta: string;
  banco: string;
  agencia: string;
  conta: string;
}

export const CAMPOS_BANCARIOS: { campo: keyof DadosBancarios; rotulo: string }[] = [
  { campo: 'nomeNota', rotulo: 'Nome da nota' },
  { campo: 'nfse', rotulo: 'NFSe' },
  { campo: 'cnpj', rotulo: 'CNPJ' },
  { campo: 'nomeConta', rotulo: 'Nome da conta' },
  { campo: 'banco', rotulo: 'Banco' },
  { campo: 'agencia', rotulo: 'Agência' },
  { campo: 'conta', rotulo: 'Conta' },
];

export interface PagamentoCaminhoes {
  /** Por placa normalizada. */
  porPlaca: Record<string, Partial<DadosBancarios>>;
  /** Diesel (R$) por mês ("AAAA-MM") e placa. */
  diesel: Record<string, Record<string, number>>;
}

export const PAGAMENTO_VAZIO: PagamentoCaminhoes = { porPlaca: {}, diesel: {} };
const CHAVE_LOCAL = 'silagem-ms:pagamento-caminhoes';

function limpar(d: Record<string, unknown> | undefined): PagamentoCaminhoes {
  const porPlaca = (d?.porPlaca && typeof d.porPlaca === 'object' ? d.porPlaca : {}) as PagamentoCaminhoes['porPlaca'];
  const diesel = (d?.diesel && typeof d.diesel === 'object' ? d.diesel : {}) as PagamentoCaminhoes['diesel'];
  return { porPlaca, diesel };
}

/** Lê e acompanha os dados de pagamento (só chamar para quem pode ver). */
export function usePagamentoCaminhoes(ativo: boolean): { dados: PagamentoCaminhoes | null; erro: string } {
  const [dados, setDados] = useState<PagamentoCaminhoes | null>(null);
  const [erro, setErro] = useState('');
  useEffect(() => {
    if (!ativo) return;
    if (!FIREBASE_ATIVO) {
      const ler = () => {
        try {
          setDados(limpar(JSON.parse(localStorage.getItem(CHAVE_LOCAL) ?? '{}')));
        } catch {
          setDados(PAGAMENTO_VAZIO);
        }
      };
      ler();
      window.addEventListener('storage', ler);
      return () => window.removeEventListener('storage', ler);
    }
    const { firestore } = obterFirebase();
    return onSnapshot(
      doc(firestore, 'fazendas', FAZENDA_ID, 'pagamento', 'caminhoes'),
      (snap) => { setDados(limpar(snap.data())); setErro(''); },
      (e) => { console.warn('Dados de pagamento indisponíveis', e); setErro('Não foi possível ler os dados de pagamento (sem permissão ou sem conexão).'); },
    );
  }, [ativo]);
  return { dados, erro };
}

/** Grava mudanças (mescla): dados bancários de placas e/ou diesel de meses. */
export async function salvarPagamento(mudanca: Partial<PagamentoCaminhoes>, atual: PagamentoCaminhoes): Promise<void> {
  if (!FIREBASE_ATIVO) {
    const novo: PagamentoCaminhoes = {
      porPlaca: { ...atual.porPlaca, ...Object.fromEntries(Object.entries(mudanca.porPlaca ?? {}).map(([p, v]) => [p, { ...atual.porPlaca[p], ...v }])) },
      diesel: { ...atual.diesel, ...Object.fromEntries(Object.entries(mudanca.diesel ?? {}).map(([m, v]) => [m, { ...atual.diesel[m], ...v }])) },
    };
    localStorage.setItem(CHAVE_LOCAL, JSON.stringify(novo));
    window.dispatchEvent(new StorageEvent('storage', { key: CHAVE_LOCAL }));
    return;
  }
  const { firestore } = obterFirebase();
  await setDoc(doc(firestore, 'fazendas', FAZENDA_ID, 'pagamento', 'caminhoes'), { ...mudanca, atualizadoEm: new Date().toISOString() }, { merge: true });
}

/** Meses ("AAAA-MM") que o período toca. */
export function mesesDoPeriodo(p: Periodo): string[] {
  const r: string[] = [];
  let [a, m] = p.de.slice(0, 7).split('-').map(Number);
  const fim = p.ate.slice(0, 7);
  for (let i = 0; i < 120; i++) {
    const am = `${a}-${String(m).padStart(2, '0')}`;
    if (am > fim) break;
    r.push(am);
    m++;
    if (m > 12) { m = 1; a++; }
  }
  return r;
}

/** Diesel do caminhão no período: soma dos meses que o período toca (null se nenhum lançado). */
export function dieselNoPeriodo(pg: PagamentoCaminhoes, placa: string, p: Periodo): number | null {
  const vals = mesesDoPeriodo(p).map((m) => pg.diesel[m]?.[placa]).filter((v): v is number => typeof v === 'number');
  return vals.length ? vals.reduce((s, v) => s + v, 0) : null;
}

/** Converte para o formato do relatório (por placa). */
export function infoDoRelatorio(pg: PagamentoCaminhoes, placas: string[], p: Periodo): Map<string, InfoPagamento> {
  const m = new Map<string, InfoPagamento>();
  for (const placa of placas) {
    const b = pg.porPlaca[placa] ?? {};
    const diesel = dieselNoPeriodo(pg, placa, p);
    if (!Object.values(b).some(Boolean) && diesel == null) continue;
    m.set(placa, {
      valorPorT: null,
      diesel,
      nomeNota: b.nomeNota ?? '',
      nfse: b.nfse ? { texto: b.nfse } : null,
      cnpj: b.cnpj ?? '',
      nomeConta: b.nomeConta ?? '',
      banco: b.banco ?? '',
      agencia: b.agencia ?? '',
      conta: b.conta ?? '',
    });
  }
  return m;
}

/**
 * Da planilha de pagamento para o app: dados bancários de cada placa e o diesel no mês indicado.
 * O link da NFSe (arquivo no computador) não é guardado; só o texto.
 */
export function mudancaDaPlanilha(info: Map<string, InfoPagamento>, mes: string): Partial<PagamentoCaminhoes> {
  const porPlaca: PagamentoCaminhoes['porPlaca'] = {};
  const diesel: Record<string, number> = {};
  for (const [placa, i] of info) {
    const p = normalizarPlaca(placa);
    const b: Partial<DadosBancarios> = {};
    if (i.nomeNota) b.nomeNota = i.nomeNota;
    if (i.nfse?.texto) b.nfse = i.nfse.texto;
    if (i.cnpj) b.cnpj = i.cnpj;
    if (i.nomeConta) b.nomeConta = i.nomeConta;
    if (i.banco) b.banco = i.banco;
    if (i.agencia) b.agencia = i.agencia;
    if (i.conta) b.conta = i.conta;
    if (Object.keys(b).length) porPlaca[p] = b;
    if (i.diesel != null) diesel[p] = i.diesel;
  }
  return { porPlaca, ...(Object.keys(diesel).length ? { diesel: { [mes]: diesel } } : {}) };
}
