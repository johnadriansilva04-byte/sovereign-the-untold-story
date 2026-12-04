import type { BattleState, BattleUnit, Side } from "./types";

/**
 * Força de uma tropa: um número único que resume o quanto ela vale em combate.
 * A vida entra proporcionalmente (tropa ferida vale menos), o dano e o alcance
 * definem o impacto. É a MESMA escala no mapa inteiro, então 90 perde para 100.
 */
export function forceFromStats(maxHp: number, dmg: number, range: number): number {
  return Math.round(maxHp * 0.25 + dmg * 2 + range * 2);
}

export function unitForce(unit: BattleUnit): number {
  if (!unit.alive) return 0;
  const health = unit.maxHp > 0 ? Math.max(0, Math.min(1, unit.hp / unit.maxHp)) : 0;
  return Math.round(forceFromStats(unit.maxHp, unit.dmg, unit.range) * health);
}

/** Soma das forças das tropas vivas de um lado (a força macro da guerra). */
export function sideForce(state: BattleState, side: Side): number {
  return state[side].units.reduce((sum, unit) => sum + unitForce(unit), 0);
}

/**
 * Força de um território: soma das tropas nele. Sem `side`, soma os dois lados
 * (leitura de disputa); com `side`, só a guarnição daquele dono.
 */
export function territoryForce(
  state: BattleState,
  territoryId: string,
  side?: Side | "neutro",
): number {
  const territory = state.territories.find((t) => t.id === territoryId);
  if (!territory) return 0;
  const units =
    side === "blue"
      ? state.blue.units
      : side === "red"
        ? state.red.units
        : side === "neutro"
          ? []
          : [...state.blue.units, ...state.red.units];
  return units.reduce((sum, unit) => {
    if (!unit.alive) return sum;
    const inside =
      Math.hypot(unit.x - territory.x, unit.y - territory.y) <= territory.radius + unit.radius;
    return inside ? sum + unitForce(unit) : sum;
  }, 0);
}

/** Formata a força para o HUD: 942 → "942", 1280 → "1,3k". */
export function formatForce(value: number): string {
  if (value >= 1000) return `${(value / 1000).toFixed(1).replace(".", ",")}k`;
  return String(Math.max(0, Math.round(value)));
}
