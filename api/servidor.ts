/**
 * API do Silagem MS (serviço Node, hospedado no Railway). Rotas e formato: api/app.ts, src/apiRelatorio.ts e API.md.
 *
 * Variáveis de ambiente:
 *   FIREBASE_SERVICE_ACCOUNT  JSON da conta de serviço do Firebase (projeto silagem-ms), numa linha
 *   API_KEYS                  chaves aceitas (24+ caracteres), separadas por vírgula (uma por sistema que consome)
 *   FAZENDA_ID                padrão "vertente"
 *   PORT                      porta (o Railway define)
 *
 * Só lê do Firestore: talhões, cargas, veículos e o diesel por mês. Os dados bancários (mesmo documento
 * do diesel) não saem na resposta.
 */
import { cert, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { criarServidor, type DadosApi } from './app';

const FAZENDA_ID = process.env.FAZENDA_ID || 'vertente';
const PORT = Number(process.env.PORT) || 8080;
const CHAVES = (process.env.API_KEYS ?? '').split(',').map((s) => s.trim()).filter((s) => s.length >= 24);
if (!CHAVES.length) throw new Error('Defina API_KEYS (ao menos uma chave com 24+ caracteres).');
if (!process.env.FIREBASE_SERVICE_ACCOUNT) throw new Error('Defina FIREBASE_SERVICE_ACCOUNT (JSON da conta de serviço).');

initializeApp({ credential: cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)) });
const db = getFirestore();

/** Lê os dados do Firestore, com cache de 60 s (cada consulta lê todas as cargas). */
let cache: { em: number; v: DadosApi } | null = null;
async function lerDados(): Promise<DadosApi> {
  if (cache && Date.now() - cache.em < 60_000) return cache.v;
  const base = db.collection('fazendas').doc(FAZENDA_ID);
  // igual a deDocumento (src/repositorioFirestore.ts): o contorno do talhão fica em geometriaJson (o Firestore não guarda listas de listas)
  const colecao = async <T>(nome: string) =>
    (await base.collection(nome).get()).docs.map((d) => {
      const { geometriaJson, ...resto } = d.data();
      const r: Record<string, unknown> = { ...resto, id: d.id };
      if (typeof geometriaJson === 'string') {
        try {
          r.geometria = JSON.parse(geometriaJson);
        } catch {
          /* contorno ilegível: sem linha reta, o frete fica em "sem contorno" */
        }
      }
      return r as T;
    });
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

criarServidor({ chaves: CHAVES, lerDados }).listen(PORT, () => console.log(`API do Silagem MS na porta ${PORT}`));
