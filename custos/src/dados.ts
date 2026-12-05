import { useEffect, useState } from 'react';
import { addDoc, collection, deleteDoc, doc, onSnapshot, setDoc, updateDoc } from 'firebase/firestore';
import { obterFirebase } from '../../src/firebase';
import { FAZENDA_ID } from '../../src/firebaseConfig';
import { deDocumento } from '../../src/repositorioFirestore';
import { chaveMotorista, type PagamentoFrete } from '../../src/extratoFrete';
import type { Carga, Talhao, Veiculo } from '../../src/tipos';

/**
 * Dados do app de custos, direto do Firestore do Silagem MS: cargas, talhões e veículos (leitura), os
 * lançamentos de frete (fazendas/<id>/pagamentosFrete) e os dados bancários de cada motorista
 * (fazendas/<id>/pagamento/motoristas). Lançamentos e dados bancários: só os gestores de pagamento.
 */
export interface DadosBancariosMotorista {
  /** Nome do motorista como nas cargas. */
  nome?: string;
  /** Quem emite a nota fiscal (nome ou razão social). */
  nomeNota: string;
  cnpj: string;
  /** Titular da conta. */
  nomeConta: string;
  banco: string;
  agencia: string;
  conta: string;
  pix: string;
}

export const CAMPOS_BANCO: { campo: keyof Omit<DadosBancariosMotorista, 'nome'>; rotulo: string }[] = [
  { campo: 'nomeNota', rotulo: 'Nome na nota fiscal' },
  { campo: 'cnpj', rotulo: 'CNPJ' },
  { campo: 'nomeConta', rotulo: 'Titular da conta' },
  { campo: 'banco', rotulo: 'Banco' },
  { campo: 'agencia', rotulo: 'Agência' },
  { campo: 'conta', rotulo: 'Conta' },
  { campo: 'pix', rotulo: 'PIX' },
];

export interface DadosCustos {
  cargas: Carga[];
  talhoes: Talhao[];
  veiculos: Veiculo[];
  pagamentos: PagamentoFrete[];
  /** Por chaveMotorista(nome). */
  bancarios: Record<string, Partial<DadosBancariosMotorista>>;
  /** Dados bancários antigos, por placa (planilha de novembro): sugestão para o titular do caminhão. */
  porPlaca: Record<string, Partial<DadosBancariosMotorista>>;
}

const COLECOES = ['cargas', 'talhoes', 'veiculos', 'pagamentosFrete'] as const;

export function useDadosCustos(ativo: boolean): { dados: DadosCustos | null; erro: string } {
  const [partes, setPartes] = useState<Partial<Record<(typeof COLECOES)[number], unknown[]>>>({});
  const [bancarios, setBancarios] = useState<DadosCustos['bancarios'] | null>(null);
  const [porPlaca, setPorPlaca] = useState<DadosCustos['porPlaca'] | null>(null);
  const [erro, setErro] = useState('');
  useEffect(() => {
    if (!ativo) return;
    const { firestore } = obterFirebase();
    const falha = (nome: string) => (e: { code?: string; message: string }) => {
      console.error(nome, e);
      setErro(e.code === 'permission-denied' ? 'Sem permissão para ler os dados de custos com esta conta.' : `Não foi possível ler ${nome}: ${e.message}`);
    };
    const paradas = COLECOES.map((nome) =>
      onSnapshot(
        collection(firestore, 'fazendas', FAZENDA_ID, nome),
        (snap) => setPartes((p) => ({ ...p, [nome]: snap.docs.map((d) => deDocumento(d.id, d.data())) })),
        falha(nome),
      ),
    );
    paradas.push(
      onSnapshot(doc(firestore, 'fazendas', FAZENDA_ID, 'pagamento', 'motoristas'), (s) => setBancarios((s.get('porMotorista') as DadosCustos['bancarios']) ?? {}), falha('dados bancários')),
      onSnapshot(doc(firestore, 'fazendas', FAZENDA_ID, 'pagamento', 'caminhoes'), (s) => setPorPlaca((s.get('porPlaca') as DadosCustos['porPlaca']) ?? {}), falha('dados dos caminhões')),
    );
    return () => paradas.forEach((p) => p());
  }, [ativo]);
  const completo = COLECOES.every((c) => partes[c]) && bancarios && porPlaca;
  return {
    dados: completo
      ? {
          cargas: partes.cargas as Carga[],
          talhoes: partes.talhoes as Talhao[],
          veiculos: partes.veiculos as Veiculo[],
          pagamentos: (partes.pagamentosFrete as PagamentoFrete[]).sort((a, b) => a.periodo.de.localeCompare(b.periodo.de) || a.motorista.localeCompare(b.motorista)),
          bancarios: bancarios!,
          porPlaca: porPlaca!,
        }
      : null,
    erro,
  };
}

export async function gravarPagamento(p: Omit<PagamentoFrete, 'id'>, quem: string): Promise<string> {
  const { firestore } = obterFirebase();
  const r = await addDoc(collection(firestore, 'fazendas', FAZENDA_ID, 'pagamentosFrete'), { ...p, criadoEm: new Date().toISOString(), criadoPor: quem });
  return r.id;
}

export async function atualizarPagamento(id: string, campos: Partial<PagamentoFrete>): Promise<void> {
  const { firestore } = obterFirebase();
  await updateDoc(doc(firestore, 'fazendas', FAZENDA_ID, 'pagamentosFrete', id), { ...campos, atualizadoEm: new Date().toISOString() });
}

export async function excluirPagamento(id: string): Promise<void> {
  const { firestore } = obterFirebase();
  await deleteDoc(doc(firestore, 'fazendas', FAZENDA_ID, 'pagamentosFrete', id));
}

export async function salvarBancarios(motorista: string, dados: Partial<DadosBancariosMotorista>): Promise<void> {
  const { firestore } = obterFirebase();
  await setDoc(
    doc(firestore, 'fazendas', FAZENDA_ID, 'pagamento', 'motoristas'),
    { porMotorista: { [chaveMotorista(motorista)]: { ...dados, nome: motorista } }, atualizadoEm: new Date().toISOString() },
    { merge: true },
  );
}
