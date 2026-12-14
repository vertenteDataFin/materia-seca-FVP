import { describe, expect, it } from 'vitest';
import { mensagemFechamento } from './imagemExtrato';
import type { CargaExtrato, FechamentoConta } from '../../src/extratoFrete';

const carga = (talhaoId: string, talhao: string, t: number, valorPorT: number, acima10km: boolean): CargaExtrato => ({
  id: `${talhaoId}-${t}`,
  romaneio: '',
  saidaEm: '2026-12-05T08:00',
  placa: 'CPG0247',
  motorista: 'Vitor Alonso',
  talhaoId,
  talhao,
  toneladas: t,
  valorPorT,
  valor: t * valorPorT,
  frete: { acima10km, origem: 'escolhida', linhaRetaKm: null },
});

const f = (extra: Partial<FechamentoConta> = {}): FechamentoConta => ({
  titular: 'Vitor Alonso',
  desde: '2026-12-01',
  ate: '2026-12-13',
  saldoAnterior: 0,
  movimentos: [
    { data: '2026-12-05', tipo: 'frete', descricao: 'Fretes', detalhe: '', credito: 130, debito: 0, saldo: 130 },
    { data: '2026-12-06', tipo: 'frete', descricao: 'Fretes', detalhe: '', credito: 170, debito: 0, saldo: 300 },
    { data: '2026-12-07', tipo: 'diesel', descricao: 'Diesel', detalhe: '', credito: 0, debito: 50, saldo: 250 },
  ] as FechamentoConta['movimentos'],
  saldo: 250,
  abertos: [],
  valorNota: 250,
  explicacoes: {},
  inteiradas: {},
  ...extra,
});

describe('mensagemFechamento', () => {
  const cargas = [carga('t21', 'TL 21 - Conf', 10, 13, false), carga('t23', 'TL 23 - Conf', 10, 17, true)];

  it('detalha o serviço: cargas por talhão com trecho e R$/t, total, descontos e o valor em destaque', () => {
    const m = mensagemFechamento({ caminhao: 'Caminhão 1 · CPG0247', titular: 'Vitor Alonso', f: f(), valorNota: 250, cargas });
    expect(m).toContain('Serviço de transporte de 01/12/2026 a 13/12/2026');
    expect(m).toMatch(/• TL 21 - Conf \(até 10 km, R\$\s?13,00\/t\): 1 carga · 10,0 t = R\$\s?130,00/);
    expect(m).toMatch(/• TL 23 - Conf \(mais de 10 km, R\$\s?17,00\/t\): 1 carga · 10,0 t = R\$\s?170,00/);
    expect(m).toMatch(/Total: 2 cargas · 20,0 t = \*R\$\s?300,00\*/);
    expect(m).toMatch(/• 07\/12 Diesel: − R\$\s?50,00/);
    expect(m).toMatch(/\*VALOR DA NOTA: R\$\s?250,00\*/);
  });

  it('valor digitado diferente do calculado aparece como ajuste', () => {
    const m = mensagemFechamento({ caminhao: '', titular: 'Vitor Alonso', f: f(), valorNota: 200, cargas });
    expect(m).toMatch(/Ajuste no valor da nota: − R\$\s?50,00/);
    expect(m).toMatch(/\*VALOR DA NOTA: R\$\s?200,00\*/);
  });

  it('cargas já pagas na nota anterior saem do total; saldo anterior e nota em aberto que se anulam não aparecem', () => {
    // a conta só credita R$ 250 dos R$ 300 das cargas: R$ 50 já tinham sido pagos a mais na nota anterior
    const movs = f().movimentos.map((l, i) => (i === 1 ? { ...l, credito: 120 } : l));
    const aberta = { id: 'n1', periodo: { de: '2026-11-17', ate: '2026-11-30' }, liquidoPago: 400 } as unknown as FechamentoConta['abertos'][number];
    const m = mensagemFechamento({
      caminhao: '',
      titular: 'Vitor Alonso',
      f: f({ movimentos: movs, saldoAnterior: 400, saldo: 600, abertos: [aberta], valorNota: 200 }),
      valorNota: 200,
      cargas,
    });
    expect(m).toMatch(/Total: 2 cargas · 20,0 t = \*R\$\s?300,00\*/);
    expect(m).toMatch(/Cargas já pagas na nota anterior: − R\$\s?50,00/);
    expect(m).not.toMatch(/Saldo de fechamentos anteriores/);
    expect(m).toMatch(/\*VALOR DA NOTA: R\$\s?200,00\*/);
  });
});
