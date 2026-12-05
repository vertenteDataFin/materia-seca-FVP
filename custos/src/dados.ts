import { useEffect, useState } from 'react';
import { addDoc, collection, deleteDoc, doc, onSnapshot } from 'firebase/firestore';
import { obterFirebase } from '../../src/firebase';
import { FAZENDA_ID } from '../../src/firebaseConfig';
import { deDocumento } from '../../src/repositorioFirestore';
import type { PagamentoFrete } from '../../src/extratoFrete';
import type { Carga, Talhao, Veiculo } from '../../src/tipos';

/**
 * Dados do app de custos, direto do Firestore do Silagem MS: cargas, talhões e veículos (leitura) e os
 * pagamentos de frete já feitos (fazendas/<id>/pagamentosFrete: só os gestores de pagamento leem e gravam).
 */
export interface DadosCustos {
  cargas: Carga[];
  talhoes: Talhao[];
  veiculos: Veiculo[];
  pagamentos: PagamentoFrete[];
}

const COLECOES = ['cargas', 'talhoes', 'veiculos', 'pagamentosFrete'] as const;

export function useDadosCustos(ativo: boolean): { dados: DadosCustos | null; erro: string } {
  const [partes, setPartes] = useState<Partial<Record<(typeof COLECOES)[number], unknown[]>>>({});
  const [erro, setErro] = useState('');
  useEffect(() => {
    if (!ativo) return;
    const { firestore } = obterFirebase();
    const paradas = COLECOES.map((nome) =>
      onSnapshot(
        collection(firestore, 'fazendas', FAZENDA_ID, nome),
        (snap) => setPartes((p) => ({ ...p, [nome]: snap.docs.map((d) => deDocumento(d.id, d.data())) })),
        (e) => {
          console.error(nome, e);
          setErro(
            e.code === 'permission-denied'
              ? 'Sem permissão para ler os dados de custos com esta conta.'
              : `Não foi possível ler ${nome}: ${e.message}`,
          );
        },
      ),
    );
    return () => paradas.forEach((p) => p());
  }, [ativo]);
  const completo = COLECOES.every((c) => partes[c]);
  return {
    dados: completo
      ? {
          cargas: partes.cargas as Carga[],
          talhoes: partes.talhoes as Talhao[],
          veiculos: partes.veiculos as Veiculo[],
          pagamentos: (partes.pagamentosFrete as PagamentoFrete[]).sort((a, b) => a.pagoEm.localeCompare(b.pagoEm) || a.motorista.localeCompare(b.motorista)),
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

export async function excluirPagamento(id: string): Promise<void> {
  const { firestore } = obterFirebase();
  await deleteDoc(doc(firestore, 'fazendas', FAZENDA_ID, 'pagamentosFrete', id));
}
