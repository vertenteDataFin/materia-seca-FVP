import { describe, expect, it } from 'vitest';
import { contaCorrente, fechamentoDaConta, type PagamentoFrete } from './extratoFrete';
import { linhaParaImagem } from '../custos/src/imagemExtrato';
import type { Carga, Talhao, Veiculo } from './tipos';

const talhoes = [
  { id: 'cau', nome: 'Talhão 2A - CAU', fazenda: 'Faz. Caua', areaHa: 60, distanciaTrincheiraKm: 11 },
  { id: 'pd', nome: 'Talhão 18A - PD', fazenda: 'Pedra', areaHa: 52, distanciaTrincheiraKm: 3 },
] as Talhao[];
const veiculos: Veiculo[] = [{ id: 'v5', numero: 5, motorista: 'Sebastião David', placa: 'CXJ7E24' }];
const carga = (id: string, dia: string, talhaoId: string, t: number): Carga => ({
  id, romaneio: id, talhaoId, saidaEm: `${dia}T10:00`, placa: 'CXJ7E24', motorista: 'Sebastião David', pesoBrutoKg: 10000 + t * 1000, taraKg: 10000,
});
const d = { cargas: [carga('1', '2026-11-20', 'cau', 10), carga('2', '2026-11-29', 'pd', 8), carga('3', '2026-12-02', 'pd', 10)], talhoes, veiculos };
// nota de novembro com R$ 202 a mais: a carga de 02/12 entra nela
const nota: PagamentoFrete = {
  id: 'p1', motorista: 'Sebastião David', placa: 'CXJ7E24', periodo: { de: '2026-11-17', ate: '2026-11-30' }, pagoEm: '2026-12-02', toneladasPagas: 28, valorPorTPago: 17,
  fretePago: 476, diesel: 100, acertos: [], liquidoPago: 376, origem: 'planilha', notaFiscal: { numero: '55' },
} as PagamentoFrete;

describe('imagem do fechamento', () => {
  it('não fala do erro de cálculo: só as cargas contempladas na nota do fechamento anterior', () => {
    const f = fechamentoDaConta(d, 'Sebastião David', [nota], [], '2026-12-31');
    const linhas = contaCorrente(d, 'Sebastião David', [nota]).map((l) => ({ ...l, ...linhaParaImagem(l, f) }));
    const frete = linhas.find((l) => l.tipo === 'frete' && l.data === '2026-12-02')!;
    expect(frete.detalhe).toMatch(/já contemplados na nota 55 \(cargas de 17\/11 a 30\/11\) do fechamento anterior$/);
    const aj = linhas.find((l) => l.tipo === 'ajuste')!;
    expect(aj.descricao).toBe('Cargas contempladas na nota do fechamento anterior (cargas de 17/11 a 30/11) · nota 55');
    expect(aj.detalhe).toMatch(/^02\/12: 1 carga \(10,0 t\) = R\$\s?130,00; a nota também contempla R\$\s?72,00 das próximas cargas$/);
    const textos = linhas.map((l) => `${l.descricao} ${l.detalhe ?? ''}`).join('\n');
    expect(textos).not.toMatch(/erro|errad|certo era|a mais/i);
  });
});