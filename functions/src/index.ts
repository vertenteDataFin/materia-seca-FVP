/**
 * Cloud Function "api" do Silagem MS (região São Paulo). Rotas e formato: api/app.ts e API.md.
 *   https://southamerica-east1-silagem-ms.cloudfunctions.net/api/v1/relatorio-pagamento?mes=2026-11
 *
 * Roda dentro do projeto silagem-ms com a conta de serviço padrão (sem chave do banco em lugar nenhum).
 * A chave da API fica no Secret Manager (segredo API_KEYS; várias separadas por vírgula).
 * Só lê do Firestore: talhões, cargas, veículos e o diesel por mês; os dados bancários não saem na resposta.
 */
import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { defineSecret } from 'firebase-functions/params';
import { onRequest } from 'firebase-functions/v2/https';
import { criarTratador, deDocumentoApi, type DadosApi } from '../../api/app';

const API_KEYS = defineSecret('API_KEYS');
const FAZENDA_ID = 'vertente';

initializeApp();
const db = getFirestore();

/** Lê os dados do Firestore, com cache de 60 s por instância (cada consulta lê todas as cargas). */
let cache: { em: number; v: DadosApi } | null = null;
async function lerDados(): Promise<DadosApi> {
  if (cache && Date.now() - cache.em < 60_000) return cache.v;
  const base = db.collection('fazendas').doc(FAZENDA_ID);
  const colecao = async <T>(nome: string) => (await base.collection(nome).get()).docs.map((d) => deDocumentoApi<T>(d.id, d.data()));
  const [cargas, talhoes, veiculos, pagamento] = await Promise.all([
    colecao<DadosApi['dados']['cargas'][number]>('cargas'),
    colecao<DadosApi['dados']['talhoes'][number]>('talhoes'),
    colecao<DadosApi['dados']['veiculos'][number]>('veiculos'),
    base.collection('pagamento').doc('caminhoes').get(),
  ]);
  const dieselBruto = pagamento.exists ? pagamento.get('diesel') : null;
  const diesel = dieselBruto && typeof dieselBruto === 'object' ? (dieselBruto as DadosApi['diesel']) : {};
  const v = { dados: { cargas, talhoes, veiculos }, diesel };
  cache = { em: Date.now(), v };
  return v;
}

let tratar: ReturnType<typeof criarTratador> | null = null;

export const api = onRequest(
  { region: 'southamerica-east1', secrets: [API_KEYS], memory: '256MiB', maxInstances: 2, timeoutSeconds: 60, invoker: 'public' },
  async (req, res) => {
    tratar ??= criarTratador({
      chaves: API_KEYS.value().split(',').map((s) => s.trim()).filter((s) => s.length >= 24),
      lerDados,
    });
    await tratar(req, res);
  },
);
