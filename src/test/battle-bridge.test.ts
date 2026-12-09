import { describe, expect, it } from "vitest";

import { arenaById, commanders, startingDeck } from "@/game/battle/catalog";
import { createBattle, deploy, stepBattle } from "@/game/battle/engine";
import { buildBattleConfig, defaultNation, missionById } from "@/game/battle/missions";
import type { BattleState, Side } from "@/game/battle/types";
import { WORLD_H } from "@/game/battle/world";

function testConfig() {
  return {
    ...buildBattleConfig({
      nation: defaultNation,
      mission: missionById("m-apagao"),
      deck: startingDeck,
      commander: commanders[0]!,
      doctrine: commanders[0]!.doctrine,
      seed: 11,
    }),
    duration: 300,
    arena: arenaById("arena-rio"),
  };
}

function place(state: BattleState, side: Side, cardId: string, x: number, y: number) {
  const cfg = side === "blue" ? state.blue : state.red;
  cfg.command = 999;
  cfg.deck.hand[0] = { cardId, ready: true };
  const z = state.config.arena.deployZone[side];
  const before = cfg.units.length;
  deploy(state, side, cardId, z.x + z.w / 2, z.y + z.h / 2);
  const spawned = cfg.units.slice(before);
  const unit = spawned[0]!;
  for (const u of spawned) {
    u.x = x;
    u.y = y;
    delete u.goalX;
    delete u.goalY;
    u.holdAtGoal = false;
  }
  for (const u of spawned.slice(1)) u.alive = false;
  cfg.units = cfg.units.filter((u) => u.alive);
  return unit;
}

describe("pontes do teatro", () => {
  it("cada fronteira tem uma única passagem, no centro do setor", () => {
    const arena = arenaById("arena-cidade");
    const bands = (arena.water ?? []).filter((w) => w.bridges.length > 0);
    expect(bands).toHaveLength(4);
    for (const band of bands) {
      expect(band.bridges).toHaveLength(1);
      const bridge = band.bridges[0]!;
      expect(bridge.y + bridge.h / 2).toBeCloseTo(WORLD_H / 2, 4);
    }
  });
});

describe("travessia por ponte construída", () => {
  it("atravessa o rio alinhada ao tabuleiro e sem pisar na água", () => {
    const state = createBattle(testConfig());
    const band = state.config.arena.water!.find((w) => w.id === "rio-parana-norte")!;
    const centerX = (band.from[0] + band.to[0]) / 2;
    // A arena é escalada por buildBattleConfig; o tabuleiro acompanha a largura do rio.
    band.bridges.push({
      x: centerX - band.width / 2,
      y: 68.5,
      w: band.width,
      h: 3,
    });

    const unit = place(state, "blue", "inf-fuzileiros", 60, 70);
    unit.hp = 1e9;
    unit.maxHp = 1e9;
    unit.order = "avancar";
    unit.goalX = 150;
    unit.goalY = 70;
    unit.holdAtGoal = true;
    for (const u of state.red.units) u.dmg = 0;
    for (const st of state.structures) if (st.side === "red") st.dmg = 0;

    const bands = state.config.arena.water ?? [];
    const wet = (x: number, y: number) =>
      bands.some((w) => {
        const [ax, ay] = w.from;
        const [bx, by] = w.to;
        const dx = bx - ax;
        const dy = by - ay;
        const len = dx * dx + dy * dy;
        const t = len === 0 ? 0 : Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len));
        const d = Math.hypot(x - (ax + t * dx), y - (ay + t * dy));
        if (d > w.width / 2) return false;
        return !w.bridges.some((b) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h);
      });

    let wetFrames = 0;
    for (let step = 0; step < 900 && state.running; step++) {
      stepBattle(state, 0.1);
      if (wet(unit.x, unit.y)) wetFrames += 1;
    }
    expect(unit.x).toBeGreaterThan(112);
    expect(wetFrames).toBe(0);
  });

  it("a campanha já nasce com pontes transitáveis e o rio bloqueia fora delas", () => {
    const state = createBattle(
      buildBattleConfig({
        nation: defaultNation,
        mission: missionById("m-apagao"),
        deck: startingDeck,
        commander: commanders[0]!,
        doctrine: commanders[0]!.doctrine,
        seed: 13,
      }),
    );
    const band = state.config.arena.water!.find((w) => w.id === "rio-curso-v1")!;
    const bridge = band.bridges[0]!;
    const unit = place(state, "blue", "inf-fuzileiros", bridge.x - 5, bridge.y + bridge.h / 2);
    unit.hp = 1e9;
    unit.maxHp = 1e9;
    unit.order = "avancar";
    unit.goalX = bridge.x + bridge.w + 8;
    unit.goalY = bridge.y + bridge.h / 2;
    unit.holdAtGoal = true;
    for (const u of state.red.units) u.dmg = 0;
    for (const st of state.structures) if (st.side === "red") st.dmg = 0;

    const bands = state.config.arena.water ?? [];
    const wet = (x: number, y: number) =>
      bands.some((w) => {
        const [ax, ay] = w.from;
        const [bx, by] = w.to;
        const dx = bx - ax;
        const dy = by - ay;
        const len = dx * dx + dy * dy;
        const t = len === 0 ? 0 : Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len));
        const d = Math.hypot(x - (ax + t * dx), y - (ay + t * dy));
        if (d > w.width / 2) return false;
        return !w.bridges.some((b) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h);
      });

    let wetFrames = 0;
    for (let step = 0; step < 600 && state.running; step++) {
      stepBattle(state, 0.1);
      if (wet(unit.x, unit.y)) wetFrames += 1;
    }
    expect(unit.x).toBeGreaterThan(bridge.x + bridge.w);
    expect(wetFrames).toBe(0);
  });
});
