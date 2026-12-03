import { siglaFazenda } from './kml';

/**
 * Nome curto com a identificação do local, como no KML: "Talhão 18 - PD" → "TL 18 - PD";
 * "Pivô 1 - Conf" → "Pivô 1 - Conf"; "PD - TALHAO 17 A" → "TL 17A - PD". Sem sigla no nome, usa a da fazenda.
 */
export function nomeComSigla(nome: string, fazenda = ''): string {
  const semAtividade = nome.replace(/\s*—.*$/, '').trim();
  const sigla =
    semAtividade.match(/\s+-\s+([A-Za-z]{1,5})$/)?.[1] ??
    semAtividade.match(/^([A-Za-z]{1,5})\s*-\s*/)?.[1] ??
    (fazenda ? siglaFazenda(fazenda) : '');
  const curto = nomeCurto(nome);
  if (!sigla) return curto;
  // Sigla em maiúsculas como no KML, exceto "Conf" (já é o padrão do app).
  const s = sigla.toUpperCase() === 'CONF' ? 'Conf' : sigla.toUpperCase();
  return `${curto} - ${s}`;
}

export function nomeCurto(nome: string): string {
  const s = nome
    .replace(/\s*—.*$/, '')
    .replace(/^[A-Z]+\s*-\s*/i, '')
    .replace(/\s+-\s+[A-Za-z]{1,5}$/, '')
    .trim();
  const pivo = s.match(/^PIV[OÔ]\s*0*(\d+)$/i);
  if (pivo) return `Pivô ${pivo[1]}`;
  const tl = s.match(/^TALH[AÃ]O\s*(\d+)\s*([A-Z]?)(\s+\S.*)?$/i);
  if (tl) return `TL ${tl[1]}${tl[2].toUpperCase()}${tl[3] ?? ''}`;
  return s.replace(/^TALH[AÃ]O\s*/i, '');
}
