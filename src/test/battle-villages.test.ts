import { describe, expect, it } from "vitest";

import { commanders, startingDeck } from "@/game/battle/catalog";
import { createBattle, stepBattle } from "@/game/battle/engine";
import { buildBattleConfig, defaultNation, missionById } from "@/game/battle/missions";
import { tacticsFor } from "@/game/battle/troops";
import type { BattleConfig, BattleState } from "@/game/battle/types";

function testConfig(overrides: Partial<BattleConfig> = {}): BattleConfig {
  const base = buildBattleConfig({
    nation: defaultNation,
    mission: missionById("m-apagao"),
    deck: startingDeck,
    commander: commanders[0]!,
    doctrine: commanders[0]!.doctrine,
    seed: 11,
  });
  return { ...base, duration: 600, troopRules: true, troopPool: 300, ...overrides };
}

function villageOf(state: BattleState, side: "blue" | "red") {
  const t = state.territories.find((x) => x.village);
  if (!t) throw new Error("arena sem vilarejo");
  t.owner = side;
  return t;
}

describe("vilarejos de produção", () => {
  it("cada vilarejo tem uma especialidade de carta", () => {
    const state = createBattle(testConfig());
    const villages = state.territories.filter((t) => t.village);
    expect(villages.length).toBeGreaterThanOrEqual(4);
    expect(new Set(villages.map((t) => t.village!.cardId)).size).toBeGreaterThanOrEqual(3);
    expect(villages.some((t) => t.village!.cardId === "bld-tanque")).toBe(true);
    expect(villages.some((t) => t.village!.cardId === "inf-fuzileiros")).toBe(true);
  });

  it("vilarejo controlado entrega a peça da especialidade sem cobrar efetivo", () => {
    const state = createBattle(testConfig());
    const t = villageOf(state, "blue");
    t.village!.progress = 99.9;
    state.blue.command = 9999;
    state.blue.troops = 300;
    const before = state.blue.units.filter((u) => u.alive).length;
    const troopsBefore = state.blue.troops;
    stepBattle(state, 0.2);
    const spawned = state.blue.units.filter((u) => u.alive && u.cardId === t.village!.cardId);
    expect(spawned.length).toBeGreaterThanOrEqual(1);
    expect(state.blue.units.filter((u) => u.alive).length).toBeGreaterThan(before);
    // No teatro de soldados a fábrica do mapa produz sem gastar os 200 iniciais.
    expect(state.blue.troops).toBe(troopsBefore);
    expect(t.village!.progress).toBeLessThan(5);
  });

  it("inimigo dentro do perímetro sabota a linha e impede a entrega", () => {
    const state = createBattle(testConfig());
    const t = villageOf(state, "blue");
    t.village!.progress = 99;
    state.blue.command = 9999;
    state.blue.troops = 300;
    // Um inimigo vivo no perímetro pausa/recua a obra.
    state.red.units.push({
      ...state.blue.units[0]!,
      id: "u-village-raider",
      side: "red",
      x: t.x,
      y: t.y,
      alive: true,
      cardId: "inf-fuzileiros",
    });
    const before = state.blue.units.filter((u) => u.alive && u.cardId === t.village!.cardId).length;
    stepBattle(state, 0.2);
    const after = state.blue.units.filter((u) => u.alive && u.cardId === t.village!.cardId).length;
    expect(after).toBe(before);
    expect(t.village!.progress).toBeLessThan(99);
  });
});

describe("perfis táticos", () => {
  it("assalto encosta, sniper/artilharia seguram o alcance máximo", () => {
    expect(tacticsFor("inf-assalto").standoff).toBeLessThan(0.6);
    expect(tacticsFor("inf-sniper").standoff).toBe(1);
    expect(tacticsFor("art-obus").standoff).toBe(1);
    expect(tacticsFor("inf-assalto").flanker).toBe(true);
    expect(tacticsFor("inf-fuzileiros").focus).toBe(true);
  });
});
