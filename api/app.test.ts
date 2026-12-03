import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import { criarServidor } from './app';

const CHAVE = 'chave-de-teste-com-mais-de-24-caracteres';
const servidor = criarServidor({
  chaves: [CHAVE],
  lerDados: async () => ({
    dados: {
      talhoes: [{ id: 't18', nome: 'Talhão 18A - PD', fazenda: 'Pedra', areaHa: 50, distanciaTrincheiraKm: 3, capim: '' }],
      veiculos: [{ id: 'v5', numero: 5, motorista: 'Sebastião David', placa: 'CXJ7E24' }],
      cargas: [{ id: 'k1', talhaoId: 't18', saidaEm: '2026-11-30T11:24', placa: 'CXJ7E24', motorista: 'Sebastião David', pesoBrutoKg: 18360, taraKg: 9960, romaneio: '12902' }],
    },
    diesel: { '2026-11': { CXJ7E24: 450.51 } },
  }),
});
let base = '';

beforeAll(async () => {
  await new Promise<void>((r) => servidor.listen(0, r));
  base = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => servidor.close(() => r())));

describe('API HTTP', () => {
  it('saúde sem chave; relatório exige chave', async () => {
    expect((await fetch(`${base}/saude`)).status).toBe(200);
    expect((await fetch(`${base}/v1/relatorio-pagamento?mes=2026-11`)).status).toBe(401);
    expect((await fetch(`${base}/v1/relatorio-pagamento?mes=2026-11`, { headers: { Authorization: 'Bearer errada' } })).status).toBe(401);
  });

  it('relatório do mês com Bearer ou X-API-Key', async () => {
    const r = await fetch(`${base}/v1/relatorio-pagamento?mes=2026-11`, { headers: { Authorization: `Bearer ${CHAVE}` } });
    expect(r.status).toBe(200);
    const j = await r.json();
    expect(j.periodo).toEqual({ de: '2026-11-01', ate: '2026-11-30' });
    expect(j.totais).toEqual({ cargas: 1, toneladas: 8.4, valor: 109.2, diesel: 450.51, saldo: -341.31 });
    const r2 = await fetch(`${base}/v1/relatorio-pagamento?de=2026-12-01&ate=2026-12-03`, { headers: { 'X-API-Key': CHAVE } });
    expect((await r2.json()).totais.cargas).toBe(0);
  });

  it('erros: período inválido, rota inexistente, método', async () => {
    const h = { Authorization: `Bearer ${CHAVE}` };
    expect((await fetch(`${base}/v1/relatorio-pagamento?mes=11-2026`, { headers: h })).status).toBe(400);
    expect((await fetch(`${base}/v2/x`, { headers: h })).status).toBe(404);
    expect((await fetch(`${base}/v1/relatorio-pagamento?mes=2026-11`, { method: 'POST', headers: h })).status).toBe(405);
  });
});
