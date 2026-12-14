import { describe, expect, it } from 'vitest';
import { mensagemFechamento } from './imagemExtrato';

describe('mensagemFechamento', () => {
  it('destaca o valor da nota em negrito e traz o período das cargas', () => {
    const m = mensagemFechamento('Caminhão 4 · CRY4H95', 'Claudinei Marques', '2026-12-05', '2026-12-14', 1234.5);
    expect(m).toContain('*VALOR DA NOTA: R$');
    expect(m).toMatch(/1\.234,50\*/);
    expect(m).toContain('Cargas de 05/12/2026 a 14/12/2026');
    expect(m).toContain('Caminhão 4 · CRY4H95 · Claudinei Marques');
  });
  it('sem data inicial, fala só até quando', () => {
    expect(mensagemFechamento('', 'Fulano', undefined, '2026-12-14', 10)).toContain('Cargas até 14/12/2026');
  });
});
