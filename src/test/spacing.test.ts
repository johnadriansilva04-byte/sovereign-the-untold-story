import { describe, expect, it } from "vitest";

import { arenaById, commanders, startingDeck } from "@/game/battle/catalog";
import { createBattle, deploy, dist, stepBattle } from "@/game/battle/engine";
import { buildBattleConfig, defaultNation, missionById } from "@/game/battle/missions";
import type { BattleConfig, BattleState, Side } from "@/game/battle/types";

// ESPAÇAMENTO E STAND-OFF: as queixas eram "as unidades ficam amontoadas e girando" e
// "os tanques encostam um no outro em vez de atirar de longe". Estes testes travam a
// correção: (1) corpos terrestres mantêm folga (não se sobrepõem) e (2) armas de longo
// alcance param LONGE do alvo para atirar, sem encostar.
function testConfig(overrides: Partial<BattleConfig> = {}): BattleConfig {
  const base = buildBattleConfig({
    nation: defaultNation,
    mission: missionById("m-apagao"),
    deck: startingDeck,
    commander: commanders[0]!,
    doctrine: commanders[0]!.doctrine,
    seed: 11,
  });
  return { ...base, duration: 300, ...overrides };
}

/** As pontes começam como canteiros; para testar a travessia, entrega uma pronta. */
function addBridge(state: BattleState, bandId: string, y: number) {
  const band = state.config.arena.water!.find((w) => w.id === bandId)!;
  const centerX = (band.from[0] + band.to[0]) / 2;
  band.bridges.push({ x: centerX - band.width / 2, y, w: band.width, h: 3 });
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

describe("motor de batalha — espaçamento e distância de engajamento", () => {
  it("unidades paradas no mesmo ponto se afastam (não ficam empilhadas)", () => {
    const state = createBattle(testConfig({ duration: 60 }));
    // Seis soldados despejados no MESMO pixel, todos segurando posição: a separação
    // tem de abrir espaço entre eles.
    const units = Array.from({ length: 6 }, () => place(state, "blue", "inf-fuzileiros", 70, 46));
    for (const u of units) u.order = "manter";
    for (let step = 0; step < 60 && state.running; step++) stepBattle(state, 0.1);
    let minGap = Infinity;
    for (let i = 0; i < units.length; i++) {
      for (let j = i + 1; j < units.length; j++) {
        const a = units[i]!;
        const b = units[j]!;
        minGap = Math.min(minGap, dist(a.x, a.y, b.x, b.y) - (a.radius + b.radius));
      }
    }
    // Devem manter folga real entre si — nunca sobrepostos.
    expect(minGap).toBeGreaterThan(0.5);
  });

  it("pelotão em marcha não vira um amontoado no destino", () => {
    const state = createBattle(testConfig({ duration: 60 }));
    const units = ["inf-fuzileiros", "inf-assalto", "inf-fuzileiros", "inf-assalto"].map((id, i) =>
      place(state, "blue", id, 40 + (i % 2) * 1.5, 46 + Math.floor(i / 2) * 1.5),
    );
    for (const u of units) {
      u.goalX = 70;
      u.goalY = 46;
      u.order = "avancar";
      u.holdAtGoal = true;
    }
    // Deixa a coluna marchar e se acomodar no destino.
    for (let step = 0; step < 400 && state.running; step++) stepBattle(state, 0.1);
    let minGap = Infinity;
    for (let i = 0; i < units.length; i++) {
      for (let j = i + 1; j < units.length; j++) {
        const a = units[i]!;
        const b = units[j]!;
        if (!a.alive || !b.alive) continue;
        minGap = Math.min(minGap, dist(a.x, a.y, b.x, b.y) - (a.radius + b.radius));
      }
    }
    expect(minGap).toBeGreaterThan(-0.8);
  });

  it("tropa terrestre só atravessa o rio pela ponte (não corta a água)", () => {
    const state = createBattle(testConfig({ duration: 300, arena: arenaById("arena-rio") }));
    addBridge(state, "rio-parana-norte", 68.5);
    const unit = place(state, "blue", "inf-fuzileiros", 60, 70);
    unit.hp = 1e9;
    unit.maxHp = 1e9;
    unit.order = "avancar";
    unit.goalX = 150;
    unit.goalY = 70;
    unit.holdAtGoal = true;
    // Nenhum inimigo atrapalha o teste de travessia.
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
    // Atravessou para a margem leste...
    expect(unit.x).toBeGreaterThan(112);
    // ...e nunca pisou na água fora do tabuleiro.
    expect(wetFrames).toBe(0);
  });

  it("arena-rio tem quatro pontes: uma em cada ilha e duas no rio central", () => {
    const arena = arenaById("arena-rio");
    const bridges = (arena.water ?? []).flatMap((w) => w.bridges);
    expect(bridges).toHaveLength(4);
    // Duas no rio central (uma em cada braço da ilha), uma na saída da ilha azul e
    // uma na entrada da ilha vermelha.
    const central = arena.water!.filter((w) => w.id.startsWith("rio-parana"));
    expect(central).toHaveLength(2);
    expect(central.every((w) => w.bridges.length === 1)).toBe(true);
  });

  it("só entra na ilha da base principal pela ponte da ilha", () => {
    const state = createBattle(testConfig({ duration: 300, arena: arenaById("arena-rio") }));
    // Unidade vermelha no continente, a leste do fosso azul (x=20 no desenho).
    addBridge(state, "foz-azul", 35.5);
    const unit = place(state, "red", "inf-fuzileiros", 63, 37);
    unit.hp = 1e9;
    unit.maxHp = 1e9;
    unit.order = "avancar";
    unit.goalX = 25;
    unit.goalY = 37;
    unit.holdAtGoal = true;
    // Sem engajamento: o teste mede a travessia, não o duelo com a guarnição da margem.
    unit.jammed = 999;
    for (const u of state.blue.units) u.dmg = 0;
    for (const st of state.structures) if (st.side === "blue") st.dmg = 0;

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
    expect(unit.x).toBeLessThan(42);
    expect(wetFrames).toBe(0);
  });

  it("blindado estaciona no alcance e atira — não encosta no alvo", () => {
    const state = createBattle(testConfig({ duration: 60 }));
    const target = place(state, "red", "inf-fuzileiros", 60, 46);
    target.speed = 0;
    target.dmg = 0;
    target.revealed = 999;
    const tank = place(state, "blue", "bld-vbld", 30, 46);
    tank.order = "avancar";
    const hpBefore = target.hp;
    let closest = Infinity;
    for (let step = 0; step < 400 && state.running; step++) {
      stepBattle(state, 0.1);
      if (target.alive && tank.alive)
        closest = Math.min(closest, dist(tank.x, tank.y, target.x, target.y));
    }
    expect(closest).toBeGreaterThan(tank.range * 0.7);
    expect(target.hp).toBeLessThan(hpBefore);
  });

  it("artilharia de longo alcance para LONGE do alvo e atira (não encosta)", () => {
    const state = createBattle(testConfig({ duration: 60 }));
    // Alvo imóvel e inofensivo (dano 0): isola a posição de tiro do canhão. Revelado,
    // para que a fumaça de guerra não esconda o alvo do teste.
    const target = place(state, "red", "inf-fuzileiros", 48, 46);
    target.speed = 0;
    target.dmg = 0;
    target.revealed = 999;
    const cannon = place(state, "blue", "art-canhao", 28, 46);
    cannon.order = "avancar";
    const hpBefore = target.hp;
    let closest = Infinity;
    for (let step = 0; step < 400 && state.running; step++) {
      stepBattle(state, 0.1);
      if (target.alive && cannon.alive)
        closest = Math.min(closest, dist(cannon.x, cannon.y, target.x, target.y));
    }
    // O canhão tem alcance 24: deve estacionar bem antes de encostar no alvo.
    expect(closest).toBeGreaterThan(cannon.range * 0.6);
    // E o disparo tem de causar dano real.
    expect(target.hp).toBeLessThan(hpBefore);
  });
});
