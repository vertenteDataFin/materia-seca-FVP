import { distanciaM } from './geo';
import { siglaFazenda } from './kml';
import { centroTalhao } from './talhaoPorGps';
import type { Talhao } from './tipos';

/**
 * Frete da colheita por tonelada: depende do trecho do talhão até as trincheiras (até 10 km ou mais).
 *
 * As 7 trincheiras ficam lado a lado entre o confinamento e o Pivô 1 (conferido na imagem de satélite em
 * 03/12/2026); o ponto abaixo é o centro do conjunto (de uma ponta à outra são ~400 m).
 */
export const TRINCHEIRAS = { lat: -19.4252, lng: -52.6143 };

/**
 * Fazendas (sigla) com trecho pela estrada acima de 10 km mesmo estando mais perto em linha reta
 * (Cauaçu: ~5,5 km em linha reta, mais de 10 km pela estrada — informado pelo usuário em 03/12/2026).
 */
export const SIGLAS_ACIMA_10KM = ['CAU'];

export interface FaixaFrete {
  acima10km: boolean;
  /** De onde saiu a faixa. */
  origem: 'escolhida' | 'distância informada' | 'fazenda' | 'linha reta' | 'sem contorno';
  /** Distância em linha reta do centro do talhão até as trincheiras (km). */
  linhaRetaKm: number | null;
}

export function distanciaLinhaRetaKm(t: Pick<Talhao, 'geometria'>): number | null {
  const c = centroTalhao(t);
  return c ? distanciaM(c, TRINCHEIRAS) / 1000 : null;
}

function siglaDoTalhao(t: Pick<Talhao, 'nome' | 'fazenda'>): string {
  const doNome = t.nome.match(/-\s*([A-Za-z]{1,5})\s*$/)?.[1];
  return (doNome ?? siglaFazenda(t.fazenda ?? '', t.nome)).toUpperCase();
}

/**
 * Faixa do frete do talhão, nesta ordem: a escolhida no app (freteAcima10km); a distância pela estrada
 * informada (distanciaTrincheiraKm); fazenda conhecida por ter trecho longo (Cauaçu); a distância em linha
 * reta até as trincheiras. Sem contorno e sem nada informado, vale a faixa de mais de 10 km (conferir).
 */
export function faixaFrete(t: Pick<Talhao, 'nome' | 'fazenda' | 'geometria' | 'freteAcima10km' | 'distanciaTrincheiraKm'>): FaixaFrete {
  const linhaRetaKm = distanciaLinhaRetaKm(t);
  if (t.freteAcima10km != null) return { acima10km: t.freteAcima10km, origem: 'escolhida', linhaRetaKm };
  if (t.distanciaTrincheiraKm != null) return { acima10km: t.distanciaTrincheiraKm > 10, origem: 'distância informada', linhaRetaKm };
  if (SIGLAS_ACIMA_10KM.includes(siglaDoTalhao(t))) return { acima10km: true, origem: 'fazenda', linhaRetaKm };
  if (linhaRetaKm != null) return { acima10km: linhaRetaKm > 10, origem: 'linha reta', linhaRetaKm };
  return { acima10km: true, origem: 'sem contorno', linhaRetaKm };
}

export function textoFaixa(f: Pick<FaixaFrete, 'acima10km'>): string {
  return f.acima10km ? 'mais de 10 km' : 'até 10 km';
}
