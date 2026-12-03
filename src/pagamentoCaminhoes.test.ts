import { describe, expect, it } from 'vitest';
import { dieselNoPeriodo, infoDoRelatorio, mesesDoPeriodo, mudancaDaPlanilha, type PagamentoCaminhoes } from './pagamentoCaminhoes';
import type { InfoPagamento } from './relatorioPagamento';

const pg: PagamentoCaminhoes = {
  porPlaca: { CPG0247: { nomeNota: 'Vitor', banco: 'Sicredi', agencia: '0001', conta: '123-4' } },
  diesel: { '2026-11': { CPG0247: 1189.18, CRY4H95: 693.85 }, '2026-12': { CPG0247: 100 } },
};

describe('dados de pagamento dos caminhões', () => {
  it('meses do período e diesel somado nos meses que ele toca', () => {
    expect(mesesDoPeriodo({ de: '2026-11-17', ate: '2027-01-05' })).toEqual(['2026-11', '2026-12', '2027-01']);
    expect(dieselNoPeriodo(pg, 'CPG0247', { de: '2026-11-01', ate: '2026-11-30' })).toBeCloseTo(1189.18);
    expect(dieselNoPeriodo(pg, 'CPG0247', { de: '2026-11-17', ate: '2026-12-03' })).toBeCloseTo(1289.18);
    expect(dieselNoPeriodo(pg, 'IBY9G34', { de: '2026-11-01', ate: '2026-11-30' })).toBeNull();
  });

  it('formato do relatório: só caminhões com algum dado', () => {
    const info = infoDoRelatorio(pg, ['CPG0247', 'CRY4H95', 'IBY9G34'], { de: '2026-11-01', ate: '2026-11-30' });
    expect([...info.keys()]).toEqual(['CPG0247', 'CRY4H95']);
    expect(info.get('CPG0247')).toMatchObject({ nomeNota: 'Vitor', banco: 'Sicredi', diesel: 1189.18, cnpj: '' });
    expect(info.get('CRY4H95')).toMatchObject({ diesel: 693.85, banco: '' });
  });

  it('da planilha para o app: dados bancários por placa e o diesel no mês; link da nota vira só o texto', () => {
    const vazio = { valorPorT: 17, diesel: null, nomeNota: '', nfse: null, cnpj: '', nomeConta: '', banco: '', agencia: '', conta: '' };
    const info = new Map<string, InfoPagamento>([
      ['CPG0247', { ...vazio, diesel: 1189.18, nomeNota: 'Vitor', nfse: { texto: 'Nota Vitor', formula: 'HYPERLINK("C:\\x.pdf","Nota Vitor")' }, banco: '0260' }],
      ['IBY9G34', { ...vazio, diesel: 1353.83 }],
    ]);
    expect(mudancaDaPlanilha(info, '2026-11')).toEqual({
      porPlaca: { CPG0247: { nomeNota: 'Vitor', nfse: 'Nota Vitor', banco: '0260' } },
      diesel: { '2026-11': { CPG0247: 1189.18, IBY9G34: 1353.83 } },
    });
  });
});
