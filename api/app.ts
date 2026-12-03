import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { relatorioPagamentoApi } from '../src/apiRelatorio';
import { periodoDosParametros } from '../src/periodo';
import type { Carga, Talhao, Veiculo } from '../src/tipos';

export interface DadosApi {
  dados: { cargas: Carga[]; talhoes: Talhao[]; veiculos: Veiculo[] };
  /** Diesel (R$) por mês "AAAA-MM" e placa. */
  diesel: Record<string, Record<string, number>>;
}

export interface OpcoesApi {
  /** Chaves aceitas (cada sistema que consome tem a sua). */
  chaves: string[];
  lerDados: () => Promise<DadosApi>;
}

/**
 * Trata um pedido da API (usado pela Cloud Function e pelos testes; sem dependência do Firestore).
 *   GET /saude                                → { ok: true } (sem chave)
 *   GET /v1/relatorio-pagamento?mes=AAAA-MM   (ou ?de=AAAA-MM-DD&ate=AAAA-MM-DD)
 * Chave: "Authorization: Bearer <chave>" ou "X-API-Key: <chave>".
 */
export function criarTratador(opcoes: OpcoesApi) {
  const chaves = opcoes.chaves.map((k) => Buffer.from(k));

  const chaveValida = (req: IncomingMessage): boolean => {
    const auth = req.headers.authorization ?? '';
    const recebida = auth.startsWith('Bearer ') ? auth.slice(7).trim() : String(req.headers['x-api-key'] ?? '').trim();
    if (!recebida) return false;
    const b = Buffer.from(recebida);
    return chaves.some((a) => a.length === b.length && timingSafeEqual(a, b));
  };

  const responder = (res: ServerResponse, status: number, corpo: unknown) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(corpo));
  };

  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    try {
      if (req.method !== 'GET') return responder(res, 405, { erro: 'Só GET.' });
      if (url.pathname === '/saude') return responder(res, 200, { ok: true });
      if (url.pathname !== '/v1/relatorio-pagamento') return responder(res, 404, { erro: 'Rota não encontrada.' });
      if (!chaveValida(req)) return responder(res, 401, { erro: 'Chave de API ausente ou inválida.' });
      const p = url.searchParams;
      const periodo = periodoDosParametros({ mes: p.get('mes'), de: p.get('de'), ate: p.get('ate') });
      if ('erro' in periodo) return responder(res, 400, { erro: periodo.erro });
      const { dados, diesel } = await opcoes.lerDados();
      return responder(res, 200, relatorioPagamentoApi(dados, diesel, periodo));
    } catch (e) {
      console.error(e);
      return responder(res, 500, { erro: 'Erro interno.' });
    }
  };
}

/** Servidor HTTP com o tratador (testes e execução local). */
export function criarServidor(opcoes: OpcoesApi): Server {
  const tratar = criarTratador(opcoes);
  return createServer((req, res) => void tratar(req, res));
}

/**
 * Converte os documentos do Firestore como o app faz (deDocumento em src/repositorioFirestore.ts):
 * o contorno do talhão fica em geometriaJson, porque o Firestore não guarda listas de listas.
 */
export function deDocumentoApi<T>(id: string, dados: Record<string, unknown>): T {
  const { geometriaJson, ...resto } = dados;
  const r: Record<string, unknown> = { ...resto, id };
  if (typeof geometriaJson === 'string') {
    try {
      r.geometria = JSON.parse(geometriaJson);
    } catch {
      /* contorno ilegível: sem linha reta, o frete fica em "sem contorno" */
    }
  }
  return r as T;
}
