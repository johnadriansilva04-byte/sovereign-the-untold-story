import { describe, expect, it } from "vitest";

import { normalizeBattleConfig } from "@/components/battle/BattleScreen";
import { commanders, startingDeck } from "@/game/battle/catalog";
import { createBattle, stepBattle } from "@/game/battle/engine";
import { buildBattleConfig, defaultNation, missionById } from "@/game/battle/missions";

function configFor(missionId = "m-apagao") {
  return buildBattleConfig({
    nation: defaultNation,
    mission: missionById(missionId),
    deck: startingDeck,
    commander: commanders[0]!,
    doctrine: commanders[0]!.doctrine,
    seed: 7,
  });
}

describe("duração da partida", () => {
  it("nenhuma missão fica abaixo de 15 min nem acima de 30 min", () => {
    const base = configFor();
    for (const duration of [60, 300, 360, 420, 600, 900, 1800, 3600]) {
      const normalized = normalizeBattleConfig({ ...base, duration });
      expect(normalized.duration).toBeGreaterThanOrEqual(15 * 60);
      expect(normalized.duration).toBeLessThanOrEqual(30 * 60);
    }
  });

  it("partida curta vira 15 min e o ritmo global é reduzido sem depender da câmera", () => {
    const normalized = normalizeBattleConfig({ ...configFor(), duration: 300 });
    expect(normalized.duration).toBe(15 * 60);
    expect(normalized.unitSpeedScale).toBe(0.55);
    expect(normalized.operationalGateSeconds).toBe(15 * 60);
  });

  it("objetivo operacional não encerra a partida antes do piso de 15 min", () => {
    const config = normalizeBattleConfig({ ...configFor(), duration: 300 });
    const state = createBattle(config);
    const point = state.config.arena.controlPoints.find(
      (p) => p.id === state.config.operationalTarget?.controlPointId,
    )!;
    point.owner = "red";
    // Isola a regra do objetivo: sem efetivo desdobrado, a falência de recursos não
    // pode encerrar a partida antes do piso.
    state.blue.deployed = 0;
    state.red.deployed = 0;
    state.t = 5 * 60;
    stepBattle(state, 60);
    expect(state.running).toBe(true);
    expect(point.owner).toBe("red");
    expect(state.holds["red-op"]).toBeGreaterThan(0);
    // No piso, a captura antiga passa a valer e a operação é decidida.
    state.t = 15 * 60;
    stepBattle(state, 1);
    expect(state.running).toBe(false);
    expect(state.outcome).toBe("derrota");
  });
});
