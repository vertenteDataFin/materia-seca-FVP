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

/**
 * Servidor HTTP da API (sem dependência do Firestore: recebe a função que lê os dados).
 *   GET /saude                                → { ok: true } (sem chave)
 *   GET /v1/relatorio-pagamento?mes=AAAA-MM   (ou ?de=AAAA-MM-DD&ate=AAAA-MM-DD)
 * Chave: "Authorization: Bearer <chave>" ou "X-API-Key: <chave>".
 */
export function criarServidor(opcoes: { chaves: string[]; lerDados: () => Promise<DadosApi> }): Server {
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

  return createServer(async (req, res) => {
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
  });
}
