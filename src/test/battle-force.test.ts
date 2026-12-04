import { describe, expect, it } from "vitest";

import { commanders, startingDeck } from "@/game/battle/catalog";
import { createBattle, deploy } from "@/game/battle/engine";
import { formatForce, sideForce, territoryForce, unitForce } from "@/game/battle/force";
import { buildBattleConfig, defaultNation, missionById } from "@/game/battle/missions";
import type { BattleConfig, BattleState, BattleUnit, Side } from "@/game/battle/types";

function testConfig(): BattleConfig {
  return buildBattleConfig({
    nation: defaultNation,
    mission: missionById("m-apagao"),
    deck: startingDeck,
    commander: commanders[0]!,
    doctrine: commanders[0]!.doctrine,
    seed: 11,
    troopRules: true,
    troopPool: 500,
  });
}

function place(state: BattleState, side: Side, cardId: string, x: number, y: number): BattleUnit {
  const cfg = side === "blue" ? state.blue : state.red;
  cfg.command = 9999;
  cfg.troops = 500;
  cfg.deck.hand[0] = { cardId, ready: true };
  const zone = state.config.arena.deployZone[side];
  const before = cfg.units.length;
  const ok = deploy(state, side, cardId, zone.x + zone.w / 2, zone.y + zone.h / 2);
  if (!ok) throw new Error(`falha ao desdobrar ${cardId}`);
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

describe("força territorial", () => {
  it("cada tropa tem força própria e a tropa ferida vale menos", () => {
    const state = createBattle(testConfig());
    const t = state.territories[0]!;
    const fuzileiro = place(state, "blue", "inf-fuzileiros", t.x, t.y);
    const assalto = place(state, "blue", "inf-assalto", t.x + 1, t.y + 1);

    expect(unitForce(fuzileiro)).toBeGreaterThan(0);
    expect(unitForce(assalto)).toBeGreaterThan(0);
    expect(unitForce(fuzileiro)).not.toBe(unitForce(assalto));

    const full = unitForce(fuzileiro);
    fuzileiro.hp = fuzileiro.maxHp / 2;
    expect(unitForce(fuzileiro)).toBeLessThan(full);
  });

  it("a força do território é a soma das tropas dentro dele e cai ao remover uma tropa", () => {
    const state = createBattle(testConfig());
    const t = state.territories[0]!;
    const a = place(state, "blue", "inf-fuzileiros", t.x, t.y);
    const b = place(state, "blue", "inf-assalto", t.x + 1, t.y - 1);
    place(state, "blue", "inf-fuzileiros", t.x + t.radius + 20, t.y);

    const aForce = unitForce(a);
    const bForce = unitForce(b);
    expect(territoryForce(state, t.id, "blue")).toBe(aForce + bForce);
    expect(territoryForce(state, t.id)).toBe(aForce + bForce);

    b.alive = false;
    expect(territoryForce(state, t.id, "blue")).toBe(aForce);
  });

  it("a força macro é a soma de todas as tropas do lado", () => {
    const state = createBattle(testConfig());
    const t = state.territories[0]!;
    const baseline = sideForce(state, "blue");
    const a = place(state, "blue", "inf-fuzileiros", t.x, t.y);
    const b = place(state, "blue", "bld-vbld", t.x + t.radius + 20, t.y);

    expect(sideForce(state, "blue")).toBe(baseline + unitForce(a) + unitForce(b));
    b.alive = false;
    expect(sideForce(state, "blue")).toBe(baseline + unitForce(a));
  });

  it("formata números grandes para o HUD", () => {
    expect(formatForce(942)).toBe("942");
    expect(formatForce(1280)).toBe("1,3k");
  });
});
