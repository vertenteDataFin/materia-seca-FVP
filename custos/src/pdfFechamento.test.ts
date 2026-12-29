// @vitest-environment jsdom
import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fechamentoDaConta, type PagamentoFrete } from '../../src/extratoFrete';
import type { Carga, Talhao, Veiculo } from '../../src/tipos';
import { montarFechamentoPdf } from './pdfExtrato';

const talhoes = [
  { id: 'cau', nome: 'Talhão 2A - CAU', fazenda: 'Caua', areaHa: 60, distanciaTrincheiraKm: 11 },
  { id: 'pd', nome: 'Talhão 18A - PD', fazenda: 'Pedra', areaHa: 52, distanciaTrincheiraKm: 3 },
] as Talhao[];
const veiculos: Veiculo[] = [
  { id: 'v5', numero: 5, motorista: 'Sebastião David', placa: 'CXJ7E24' },
  { id: 'v4', numero: 4, motorista: 'Claudinei Marques', placa: 'CRY4H95' },
];
const carga = (id: string, dia: string, talhaoId: string, t: number, placa: string, motorista: string): Carga => ({
  id, romaneio: id, talhaoId, saidaEm: `${dia}T10:00`, placa, motorista, pesoBrutoKg: 10000 + t * 1000, taraKg: 10000,
});
const cargas = [
  carga('1', '2026-11-20', 'cau', 10, 'CXJ7E24', 'Sebastião David'),
  carga('2', '2026-11-29', 'pd', 8, 'CXJ7E24', 'Sebastião David'),
  carga('3', '2026-12-02', 'pd', 10, 'CXJ7E24', 'Sebastião David'),
  carga('4', '2026-11-22', 'cau', 9, 'CRY4H95', 'José Cláudio'),
];
const informado: PagamentoFrete = {
  id: 'p1', motorista: 'Sebastião David', placa: 'CXJ7E24', periodo: { de: '2026-11-17', ate: '2026-11-30' }, toneladasPagas: 18, valorPorTPago: 0,
  fretePago: 274, diesel: 0, acertos: [], liquidoPago: 274, origem: 'conta', status: 'informado', porCaminhao: true, contaCorrente: true, pagoEm: '',
} as unknown as PagamentoFrete;
const dados = { cargas, talhoes, veiculos, pagamentos: [informado], lancamentosConta: [] };

describe('PDF do fechamento', () => {
  it('uma página por caminhão, na ordem dada', async () => {
    const itens = [
      { f: fechamentoDaConta(dados, 'Sebastião David', [informado], [], '2026-12-31'), caminhao: '5 · CXJ7E24' },
      { f: fechamentoDaConta(dados, 'Claudinei Marques', [informado], [], '2026-12-31'), caminhao: '4 · CRY4H95' },
    ].map((x) => ({ ...x, valorNota: x.f.valorNota }));
    const doc = await montarFechamentoPdf(itens);
    expect(doc.getNumberOfPages()).toBe(2);
    if (process.env.PDF_SAIDA) writeFileSync(process.env.PDF_SAIDA, Buffer.from(doc.output('arraybuffer')));
  });
});
