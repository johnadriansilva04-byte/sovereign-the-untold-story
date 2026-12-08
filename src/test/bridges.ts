import type { BattleState } from "@/game/battle/types";

// Inaugura TODAS as travessias do mapa (equivale ao engenheiro ter concluído a
// obra). Testes que verificam OUTRA mecânica — captura, cerco, produção — usam
// isto para não esperar os ~50 s de construção da ponte em cada simulação.
export function openAllBridges(state: BattleState): void {
  for (const site of state.bridges ?? []) {
    if (site.built) continue;
    site.built = true;
    const band = state.config.arena.water?.[site.bandIndex];
    if (band) {
      band.bridges.push({
        x: site.x - site.w / 2,
        y: site.y - site.h / 2,
        w: site.w,
        h: site.h,
      });
    }
  }
}
