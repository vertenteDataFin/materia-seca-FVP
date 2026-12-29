import { normalizarPlaca } from './colheita';
import type { Veiculo } from './tipos';

/** Placas corrigidas na planilha: o caminhão já cadastrado troca de placa em vez de virar outro caminhão. */
export const PLACAS_CORRIGIDAS: { de: string; para: string }[] = [
  { de: 'CHJ7E24', para: 'CXJ7E24' }, // Sebastião David (19/11/2026)
  // caminhões da própria fazenda: a balança registra com e sem o zero (22/12/2026)
  { de: 'CA3', para: 'CA03' },
  { de: 'CA4', para: 'CA04' },
];

/**
 * Caminhões da própria fazenda (frota própria): as cargas contam na colheita do talhão, mas não têm frete
 * a pagar (não entram nos fechamentos, no relatório de pagamento nem na API de pagamento).
 */
export const FROTA_PROPRIA = ['CA03', 'CA04'];

/** A carga é de um caminhão da própria fazenda (CA03/CA3, CA04/CA4). */
export function ehFrotaPropria(placa?: string | null): boolean {
  return FROTA_PROPRIA.includes(placaCorrigida(placa));
}

/** Placa normalizada, já com as correções conhecidas (ex.: CHJ7E24, digitada errado, vira CXJ7E24). */
export function placaCorrigida(placa?: string | null): string {
  const p = normalizarPlaca(placa);
  return PLACAS_CORRIGIDAS.find((x) => x.de === p)?.para ?? p;
}

/** Veículo cadastrado com esta placa (comparação sem hífen/espaço e sem diferenciar maiúsculas). */
export function veiculoDaPlaca(veiculos: Veiculo[], placa?: string | null): Veiculo | undefined {
  const p = normalizarPlaca(placa);
  if (!p) return undefined;
  const corrigida = placaCorrigida(p);
  return veiculos.find((v) => normalizarPlaca(v.placa) === p) ?? veiculos.find((v) => normalizarPlaca(v.placa) === corrigida);
}
