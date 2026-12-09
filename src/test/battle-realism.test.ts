import { describe, expect, it } from "vitest";

import { commanders, startingDeck } from "@/game/battle/catalog";
import { createBattle, deploy, stepBattle } from "@/game/battle/engine";
import { buildBattleConfig, defaultNation, missionById } from "@/game/battle/missions";
import type { BattleConfig, BattleState, BattleUnit, Projectile, Side } from "@/game/battle/types";

function testConfig(overrides: Partial<BattleConfig> = {}): BattleConfig {
  const base = buildBattleConfig({
    nation: defaultNation,
    mission: missionById("m-apagao"),
    deck: startingDeck,
    commander: commanders[0]!,
    doctrine: commanders[0]!.doctrine,
    seed: 7,
  });
  return { ...base, duration: 300, ...overrides };
}

// Mesma técnica dos testes de mecânica: desdobra a carta na zona do lado e isola
// UM membro na coordenada pedida, para o teste não depender do resto do exército.
function place(state: BattleState, side: Side, cardId: string, x: number, y: number): BattleUnit {
  const cfg = side === "blue" ? state.blue : state.red;
  cfg.command = 999;
  cfg.deck.hand[0] = { cardId, ready: true };
  const z = state.config.arena.deployZone[side];
  const before = cfg.units.length;
  const ok = deploy(state, side, cardId, z.x + z.w / 2, z.y + z.h / 2);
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

function shellAt(x: number, y: number, splash: number): Projectile {
  return {
    id: `px${Math.random()}`,
    side: "red",
    kind: "shell",
    x,
    y,
    startX: x,
    startY: y,
    vx: 0,
    vy: 0,
    speed: 1,
    dmg: 60,
    splash,
    arc: false,
    homing: false,
    targetX: x,
    targetY: y,
    travelled: 0,
    totalDistance: 1,
    remaining: 0.05,
    alive: true,
  };
}

describe("ritmo de deslocamento", () => {
  it("unitSpeedScale reduz o avanço sem alterar as regras de combate", () => {
    const fast = createBattle(testConfig({ unitSpeedScale: 1 }));
    const slow = createBattle(testConfig({ unitSpeedScale: 0.5 }));
    const fastUnit = place(fast, "blue", "inf-fuzileiros", 20, 50);
    const slowUnit = place(slow, "blue", "inf-fuzileiros", 20, 50);
    for (const unit of [fastUnit, slowUnit]) {
      unit.order = "avancar";
      unit.goalX = 40;
      unit.goalY = 50;
      unit.holdAtGoal = true;
    }
    for (let i = 0; i < 10; i += 1) {
      stepBattle(fast, 0.1);
      stepBattle(slow, 0.1);
    }
    expect(fastUnit.x - 20).toBeGreaterThan(slowUnit.x - 20);
  });
});

describe("precisão e supressão", () => {
  it("explosão próxima suprime a unidade inimiga", () => {
    const state = createBattle(testConfig());
    const u = place(state, "blue", "inf-fuzileiros", 20, 20);
    state.projectiles.push(shellAt(21, 20, 6));
    stepBattle(state, 0.1);
    stepBattle(state, 0.1);
    expect(u.suppressed ?? 0).toBeGreaterThan(0);
  });

  it("explosão grande deixa marca de guerra (decal) no campo", () => {
    const state = createBattle(testConfig());
    place(state, "blue", "inf-fuzileiros", 20, 20);
    state.projectiles.push(shellAt(20, 20, 6));
    stepBattle(state, 0.1);
    stepBattle(state, 0.1);
    expect(state.effects.some((e) => e.kind === "decal")).toBe(true);
  });

  it("artilharia erra de verdade: o centro da explosão dispersa em torno do alvo", () => {
    const state = createBattle(testConfig());
    // Limpa o efetivo inicial para o teste medir SÓ o canhão sob controle.
    state.blue.units = [];
    state.red.units = [];
    // Alvo estacionário com vida enorme; um drone garante a visão do canhão.
    const target = place(state, "red", "inf-engenheiro", 30, 32);
    target.hp = target.maxHp * 50;
    target.order = "manter";
    const spotter = place(state, "blue", "rec-drone", 30, 22);
    spotter.order = "manter";
    const gun = place(state, "blue", "art-canhao", 30, 12);
    gun.order = "manter";
    delete target.goalX;
    delete target.goalY;
    delete spotter.goalX;
    delete spotter.goalY;
    delete gun.goalX;
    delete gun.goalY;

    const blasts: { x: number; y: number }[] = [];
    const seen = new Set<string>();
    for (let i = 0; i < 700 && state.running; i++) {
      stepBattle(state, 0.1);
      for (const e of state.effects) {
        if (seen.has(e.id)) continue;
        seen.add(e.id);
        // Só as explosões perto do alvo contam — o resto do campo não interfere.
        if (e.kind === "explosion" && Math.hypot(e.x - 30, e.y - 32) <= 12) {
          blasts.push({ x: e.x, y: e.y });
        }
      }
    }
    expect(blasts.length).toBeGreaterThan(4);
    // Sem dispersão, toda explosão cairia no centro (30,32). Com ela, os centros
    // se espalham — a distância máxima prova que o erro existe de verdade.
    const maxDev = Math.max(...blasts.map((b) => Math.hypot(b.x - 30, b.y - 32)));
    expect(maxDev).toBeGreaterThan(1.0);
  });
});

describe("moral e retirada", () => {
  it("unidade ferida, suprimida e isolada entra em retirada", () => {
    const state = createBattle(testConfig());
    const u = place(state, "blue", "inf-fuzileiros", 20, 20);
    u.hp = Math.round(u.maxHp * 0.25);
    u.suppressed = 3;
    u.order = "avancar";
    let routed = false;
    for (let i = 0; i < 600 && state.running; i++) {
      stepBattle(state, 0.1);
      if ((u.routed ?? 0) > 0) {
        routed = true;
        break;
      }
    }
    expect(routed).toBe(true);
  });
});

describe("aceleração", () => {
  it("a unidade parte do repouso e acelera até o ritmo de marcha", () => {
    const state = createBattle(testConfig());
    const u = place(state, "blue", "inf-fuzileiros", 20, 20);
    stepBattle(state, 0.1);
    expect(u.speedCur ?? 0).toBeGreaterThan(0);
    expect(u.speedCur ?? 0).toBeLessThan(u.speed);
    for (let i = 0; i < 30; i++) stepBattle(state, 0.1);
    // O terreno pode reduzir o teto (obstáculo lento); a inércia deve sair do repouso
    // e chegar perto do teto efetivo, não necessariamente da velocidade bruta.
    expect(u.speedCur ?? 0).toBeGreaterThan(u.speed * 0.6);
  });
});
