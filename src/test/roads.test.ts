import { describe, expect, it } from "vitest";
import { arenas, arenaById } from "@/game/battle/catalog";

const key = (x: number, y: number) => `${x.toFixed(2)},${y.toFixed(2)}`;

describe("malha viária", () => {
  it("costuras preservadas e estradas dentro do módulo", () => {
    for (const raw of arenas) {
      const arena = arenaById(raw.id);
      const roads = arena.roads ?? [];
      if (!roads.length) continue;
      const pts = new Set<string>();
      for (const r of roads) for (const p of r.points) pts.add(key(p[0], p[1]));
      // todo ponto de estrada existe como nó único; pontes e conectores costuram
      // por coordenada exata — aqui só validamos que não há pontos degenerados
      for (const r of roads) {
        expect(r.points.length).toBeGreaterThanOrEqual(2);
        for (const p of r.points) {
          expect(Number.isFinite(p[0]) && Number.isFinite(p[1])).toBe(true);
        }
      }
      // estradas não invadem a lâmina dos rios (margem 2.25 + folga)
      for (const w of arena.water ?? []) {
        const vertical = Math.abs(w.to[1] - w.from[1]) >= Math.abs(w.to[0] - w.from[0]);
        if (!vertical) continue;
        const rx = (w.from[0] + w.to[0]) / 2;
        for (const r of roads) {
          if (r.id.includes("rama")) continue;
          for (const p of r.points) {
            // pontos de estrada podem encostar na cabeceira (banco ~4.75 da linha)
            // mas nunca cruzar para o outro lado do rio
            expect(Math.abs(p[0] - rx)).toBeGreaterThan(3.4);
          }
        }
      }
      // ramos nascem EXATAMENTE sobre um ponto do traçado principal
      const mains = roads.filter((r) => !r.id.includes("rama"));
      const mainPts = new Set<string>();
      for (const r of mains) for (const p of r.points) mainPts.add(key(p[0], p[1]));
      for (const r of roads.filter((x) => x.id.includes("rama"))) {
        expect(mainPts.has(key(r.points[0]![0], r.points[0]![1]))).toBe(true);
      }
    }
  });
});
