import { normalizarPlaca } from './colheita';
import type { Veiculo } from './tipos';

/** Placas corrigidas na planilha: o caminhão já cadastrado troca de placa em vez de virar outro caminhão. */
export const PLACAS_CORRIGIDAS: { de: string; para: string }[] = [
  { de: 'CHJ7E24', para: 'CXJ7E24' }, // Sebastião David (19/11/2026)
];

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
