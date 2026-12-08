import { describe, expect, it } from "vitest";

import { arenaById, commanders, startingDeck } from "@/game/battle/catalog";
import {
  addProduction,
  createBattle,
  deploy,
  holdsStrategic,
  productionLines,
  queueProductionOrder,
  setBridgeMission,
  setProduction,
  setProductionRepeat,
  stepBattle,
  takeoverProduction,
} from "@/game/battle/engine";
import { aiTickSide } from "@/game/battle/ai";
import { buildBattleConfig, defaultNation, missionById } from "@/game/battle/missions";
import type { BattleConfig, BattleState, BattleUnit, Side } from "@/game/battle/types";
import { openAllBridges } from "./bridges";

function testConfig(overrides: Partial<BattleConfig> = {}): BattleConfig {
  const base = buildBattleConfig({
    nation: defaultNation,
    mission: missionById("m-apagao"),
    deck: startingDeck,
    commander: commanders[0]!,
    doctrine: commanders[0]!.doctrine,
    seed: 7,
  });
  return { ...base, duration: 600, troopRules: true, troopPool: 300, ...overrides };
}

function place(state: BattleState, side: Side, cardId: string, x: number, y: number): BattleUnit {
  const cfg = side === "blue" ? state.blue : state.red;
  cfg.command = 9999;
  cfg.troops = 300;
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

function ownedTerritory(state: BattleState, side: Side) {
  // Garante um território do lado para o canteiro de produção.
  const t = state.territories.find((x) => x.owner === side) ?? state.territories[0]!;
  t.owner = side;
  return t;
}

describe("produção territorial", () => {
  it("engenheiro postado no território fabrica a fila e a peça nasce como tropa nova", () => {
    const state = createBattle(testConfig());
    const eng = place(state, "blue", "inf-engenheiro", 0, 0);
    const terr = ownedTerritory(state, "blue");
    eng.x = terr.x;
    eng.y = terr.y;

    const troopsBefore = state.blue.troops;
    const unitsBefore = state.blue.units.filter((u) => u.alive).length;
    const assigned = setProduction(state, "blue", { unitId: eng.id }, ["inf-fuzileiros"], terr.id);
    expect(assigned).toBe(1);

    // Fuzileiro leva 30s de obra — roda o motor até concluir (margem generosa).
    for (
      let i = 0;
      i < 60 * 45 && !state.blue.units.some((u) => u.cardId === "inf-fuzileiros");
      i++
    ) {
      stepBattle(state, 1 / 10);
    }
    const produced = state.blue.units.filter((u) => u.alive && u.cardId === "inf-fuzileiros");
    expect(produced.length).toBeGreaterThanOrEqual(1);
    // Nasceu como pelotão próprio em guarnição.
    expect(produced[0]!.order).toBe("manter");
    expect(produced[0]!.groupLabel).toMatch(/^Tropa /);
    // A fábrica NÃO debita a reserva de 200: a peça é tropa nova somada ao campo.
    expect(state.blue.troops).toBe(troopsBefore);
    expect(state.blue.units.filter((u) => u.alive).length).toBeGreaterThan(unitsBefore);
  });

  it("duas linhas no mesmo canteiro produzem em paralelo", () => {
    const state = createBattle(testConfig());
    const terr = ownedTerritory(state, "blue");
    const e1 = place(state, "blue", "inf-engenheiro", terr.x - 4, terr.y);
    const e2 = place(state, "blue", "inf-engenheiro", terr.x + 4, terr.y);
    setProduction(state, "blue", { unitId: e1.id }, ["inf-fuzileiros"], terr.id);
    setProduction(state, "blue", { unitId: e2.id }, ["inf-fuzileiros"], terr.id);

    expect(productionLines(state, "blue", terr.id)).toHaveLength(2);
    for (
      let i = 0;
      i < 60 * 45 &&
      state.blue.units.filter((u) => u.alive && u.cardId === "inf-fuzileiros").length < 2;
      i++
    ) {
      stepBattle(state, 1 / 10);
    }
    const produced = state.blue.units.filter((u) => u.alive && u.cardId === "inf-fuzileiros");
    expect(produced.length).toBeGreaterThanOrEqual(2);
  });

  it("infantaria produzida auto-garnesse uma arma pesada aliada", () => {
    const state = createBattle(testConfig());
    openAllBridges(state); // o canteiro fica além do rio: o engenheiro precisa da travessia
    const tower = state.structures.find((s) => s.side === "blue" && s.kind === "torre")!;
    const terr = ownedTerritory(state, "blue");
    const eng = place(state, "blue", "inf-engenheiro", tower.x, tower.y);
    setProduction(state, "blue", { unitId: eng.id }, ["inf-fuzileiros"], terr.id);

    for (
      let i = 0;
      i < 60 * 45 && !state.blue.units.some((u) => u.alive && u.cardId === "inf-fuzileiros");
      i++
    ) {
      stepBattle(state, 1 / 10);
    }
    const produced = state.blue.units.find((u) => u.alive && u.cardId === "inf-fuzileiros")!;
    expect(produced.garrisonStructureId).toBeTruthy();
    const garrison = state.structures.find((s) => s.id === produced.garrisonStructureId)!;
    expect(garrison.side).toBe("blue");
    expect(garrison.dmg).toBeGreaterThan(0);
    expect(produced.order).toBe("manter");
    expect(produced.goalX).toBeTypeOf("number");
  });

  it("ordem preditiva define o destino da peça antes de ela nascer", () => {
    const state = createBattle(testConfig());
    const terr = ownedTerritory(state, "blue");
    const eng = place(state, "blue", "inf-engenheiro", terr.x, terr.y);
    const targetX = terr.x + 12;
    const targetY = terr.y + 9;
    const orderId = queueProductionOrder(state, "blue", terr.id, {
      cardId: "inf-fuzileiros",
      order: "avancar",
      x: targetX,
      y: targetY,
    });
    expect(orderId).toBeTruthy();
    setProduction(state, "blue", { unitId: eng.id }, ["inf-fuzileiros"], terr.id);

    for (
      let i = 0;
      i < 60 * 45 && !state.blue.units.some((u) => u.alive && u.cardId === "inf-fuzileiros");
      i++
    ) {
      stepBattle(state, 1 / 10);
    }
    const produced = state.blue.units.find((u) => u.alive && u.cardId === "inf-fuzileiros")!;
    expect(produced.order).toBe("avancar");
    expect(produced.goalX).toBeTypeOf("number");
    expect(produced.goalY).toBeTypeOf("number");
    expect(produced.garrisonStructureId).toBeUndefined();
    expect(state.pendingOrders).toHaveLength(0);
  });

  it("engenheiros automáticos distribuem as linhas entre canteiros", () => {
    const cfg = testConfig({ warPlan: { production: { blue: ["inf-fuzileiros"], red: [] } } });
    const state = createBattle(cfg);
    const [t1, t2] = state.territories;
    t1!.owner = "blue";
    t2!.owner = "blue";
    place(state, "blue", "inf-engenheiro", t1!.x, t1!.y);
    place(state, "blue", "inf-engenheiro", t2!.x, t2!.y);

    stepBattle(state, 1 / 10);
    expect(productionLines(state, "blue", t1!.id)).toHaveLength(1);
    expect(productionLines(state, "blue", t2!.id)).toHaveLength(1);
  });

  it("especialista assume a fábrica e troca a fila", () => {
    const state = createBattle(testConfig());
    const terr = ownedTerritory(state, "blue");
    const common = place(state, "blue", "inf-engenheiro", terr.x, terr.y);
    const specialist = place(state, "blue", "inf-eng-canhao", terr.x + 4, terr.y);
    setProduction(state, "blue", { unitId: common.id }, ["inf-fuzileiros"], terr.id);

    expect(
      takeoverProduction(state, "blue", { unitId: specialist.id }, terr.id, ["art-canhao"]),
    ).toBe(1);
    expect(common.prodQueue).toBeUndefined();
    expect(specialist.prodQueue).toEqual(["art-canhao"]);
    expect(productionLines(state, "blue", terr.id)).toHaveLength(1);
  });

  it("Nó Central é estratégico, dobra a renda e acelera a produção", () => {
    const base = createBattle(testConfig());
    const central = base.territories.find((t) => t.strategic)!;
    expect(central.id).toBe("t-c");
    central.owner = "blue";
    expect(holdsStrategic(base, "blue")).toBe(true);
    expect(holdsStrategic(base, "red")).toBe(false);

    const withNode = createBattle(testConfig());
    withNode.territories.find((t) => t.strategic)!.owner = "blue";
    const withoutNode = createBattle(testConfig());
    for (const state of [withNode, withoutNode]) {
      const terr = ownedTerritory(state, "blue");
      const eng = place(state, "blue", "inf-engenheiro", terr.x, terr.y);
      setProduction(state, "blue", { unitId: eng.id }, ["inf-fuzileiros"], terr.id);
    }
    // A fábrica leva 18s para ficar de pé; só depois a produção começa.
    for (let i = 0; i < 400; i++) {
      stepBattle(withNode, 1 / 10);
      stepBattle(withoutNode, 1 / 10);
    }
    const fast = withNode.blue.units.find((u) => u.cardId === "inf-engenheiro")!;
    const slow = withoutNode.blue.units.find((u) => u.cardId === "inf-engenheiro")!;
    expect(fast.prodProgress).toBeGreaterThan(slow.prodProgress ?? 0);
  });

  it("fila respeita a ordem: tanque (60s) só conclui depois do prazo", () => {
    const state = createBattle(testConfig());
    const eng = place(state, "blue", "inf-eng-blindado", 0, 0);
    const terr = ownedTerritory(state, "blue");
    eng.x = terr.x;
    eng.y = terr.y;
    setProduction(state, "blue", { unitId: eng.id }, ["bld-tanque"], terr.id);

    for (let i = 0; i < 60 * 40; i++) stepBattle(state, 1 / 10);
    expect(state.blue.units.some((u) => u.alive && u.cardId === "bld-tanque")).toBe(true);
  });

  it("território perdido interrompe a produção", () => {
    const state = createBattle(testConfig());
    const eng = place(state, "blue", "inf-engenheiro", 0, 0);
    const terr = ownedTerritory(state, "blue");
    eng.x = terr.x;
    eng.y = terr.y;
    setProduction(state, "blue", { unitId: eng.id }, ["inf-fuzileiros"], terr.id);
    for (let i = 0; i < 60 * 5; i++) stepBattle(state, 1 / 10);
    terr.owner = "red";
    for (let i = 0; i < 60 * 60; i++) stepBattle(state, 1 / 10);
    // Sem território aliado, nada nasce — e a fila é limpa.
    expect(state.blue.units.some((u) => u.alive && u.cardId === "inf-fuzileiros")).toBe(false);
    expect(eng.prodQueue).toBeUndefined();
  });
});

describe("ponte construível", () => {
  it("rio nasce intransitável; engenheiro ergue o tabuleiro e a travessia abre", () => {
    const cfg = testConfig();
    delete cfg.operationalTarget; // canteiros fechados: a prova é a obra, não a missão
    cfg.arena = arenaById("arena-rio");
    const state = createBattle(cfg);

    // Toda ponte do teatro começa como canteiro — a água bloqueia tudo.
    expect(state.bridges?.length).toBeGreaterThanOrEqual(4);
    expect(state.config.arena.water?.every((w) => w.bridges.length === 0)).toBe(true);

    const site = state.bridges![0]!;
    const eng = place(state, "blue", "inf-engenheiro", site.x, site.y);
    expect(setBridgeMission(state, "blue", { unitId: eng.id }, site.id)).toBe(1);

    for (let i = 0; i < 60 * 50 && !site.built; i++) stepBattle(state, 1 / 10);
    expect(site.built).toBe(true);
    // O tabuleiro voltou para a lista de pontes do rio — cruzamento liberado.
    const band = state.config.arena.water![site.bandIndex]!;
    expect(band.bridges.length).toBe(1);
  });
});

describe("economia de guerra da IA", () => {
  it("engenheiro ocioso assume o canteiro e a fábrica entrega uma tropa", () => {
    const state = createBattle(testConfig());
    openAllBridges(state); // pontes prontas: o engenheiro ocioso vai para a produção
    const terr = ownedTerritory(state, "red");
    const eng = place(state, "red", "inf-engenheiro", terr.x, terr.y);
    const before = state.red.units.filter((u) => u.alive).length;

    state.t = 20;
    aiTickSide(state, "red", 0.1);
    expect(eng.prodTerritoryId).toBe(terr.id);
    expect(eng.prodQueue?.length ?? 0).toBeGreaterThan(0);

    for (
      let i = 0;
      i < 60 * 70 && state.red.units.filter((u) => u.alive).length <= before;
      i++
    ) {
      stepBattle(state, 1 / 10);
    }
    expect(state.red.units.filter((u) => u.alive).length).toBeGreaterThan(before);
  });

  it("doutrina de pontes destaca engenheiro para erguer a travessia", () => {
    const cfg = testConfig({ enemyDoctrine: "pontes" });
    delete cfg.operationalTarget;
    cfg.arena = arenaById("arena-rio");
    const state = createBattle(cfg);
    const base = state.structures.find((s) => s.side === "red" && s.kind === "base-principal")!;
    const eng = place(state, "red", "inf-engenheiro", base.x, base.y);

    state.t = 20;
    aiTickSide(state, "red", 0.1);
    expect(eng.bridgeSiteId).toBeTruthy();
    expect(state.bridges?.some((b) => b.id === eng.bridgeSiteId)).toBe(true);
  });

  it("IA azul constrói ponte sem doutrina quando não há nenhuma travessia", () => {
    const cfg = testConfig();
    delete cfg.operationalTarget;
    cfg.arena = arenaById("arena-rio");
    const state = createBattle(cfg);
    const base = state.structures.find((s) => s.side === "blue" && s.kind === "base-principal")!;
    const eng = place(state, "blue", "inf-engenheiro", base.x, base.y);

    state.t = 20;
    aiTickSide(state, "blue", 0.1);
    expect(eng.bridgeSiteId).toBeTruthy();
    expect(state.bridges?.some((b) => b.id === eng.bridgeSiteId)).toBe(true);
  });
});

describe("defesas de terreno", () => {
  it("campo minado fere a coluna inimiga", () => {
    const state = createBattle(testConfig());
    const red = place(state, "red", "inf-fuzileiros", 0, 0);
    state.blue.command = 999;
    state.blue.deck.hand[0] = { cardId: "sup-minas", ready: true };
    expect(deploy(state, "blue", "sup-minas", red.x, red.y)).toBe(true);

    const redHp = red.hp;
    for (let i = 0; i < 20; i++) stepBattle(state, 0.1);
    expect(red.hp).toBeLessThan(redHp);
  });

  it("ninho de metralhadora atira com guarnição aliada próxima", () => {
    const state = createBattle(testConfig());
    const blue = place(state, "blue", "inf-fuzileiros", 0, 0);
    state.blue.command = 999;
    state.blue.deck.hand[0] = { cardId: "sup-ninho", ready: true };
    expect(deploy(state, "blue", "sup-ninho", blue.x, blue.y)).toBe(true);
    const nest = state.structures.find((s) => s.kind === "ninho");
    expect(nest).toBeTruthy();

    const red = place(state, "red", "inf-fuzileiros", blue.x + 12, blue.y);
    const redHp = red.hp;
    for (let i = 0; i < 40; i++) stepBattle(state, 0.1);
    expect(red.hp).toBeLessThan(redHp);
  });

  it("blindado sai sem tripulação e o fuzileiro de outra fábrica vai assumi-lo", () => {
    const state = createBattle(testConfig());
    const terr = ownedTerritory(state, "blue");
    // DUAS FÁBRICAS no mesmo campo: um engenheiro levanta a de blindados, outro a de
    // fuzileiros. O tanque nasce vazio; o fuzileiro da fábrica vizinha o tripula.
    const engArmor = place(state, "blue", "inf-eng-blindado", terr.x - 4, terr.y);
    const engInf = place(state, "blue", "inf-engenheiro", terr.x + 4, terr.y);
    for (const u of state.blue.units) {
      if (u.id !== engArmor.id && u.id !== engInf.id) u.alive = false;
    }
    state.blue.units = state.blue.units.filter((u) => u.alive);
    setProduction(state, "blue", { unitId: engArmor.id }, ["bld-tanque"], terr.id);
    setProduction(state, "blue", { unitId: engInf.id }, ["inf-fuzileiros"], terr.id, true);

    let tank: BattleUnit | undefined;
    for (let i = 0; i < 60 * 140; i++) {
      stepBattle(state, 1 / 10);
      tank = state.blue.units.find((u) => u.alive && u.cardId === "bld-tanque");
      if (tank && !tank.unmanned) break;
    }
    expect(tank).toBeTruthy();
    expect(tank!.unmanned).toBe(false);
    expect(tank!.crewUnitId).toBeTruthy();
    expect(engArmor.factoryType).toBe("blindado");
    expect(engInf.factoryType).toBe("infantaria");
  });

  it("fábrica em ciclo repete a fila e produz sem nova ordem", () => {
    const state = createBattle(testConfig());
    const terr = ownedTerritory(state, "blue");
    const eng = place(state, "blue", "inf-engenheiro", terr.x, terr.y);
    addProduction(state, "blue", { unitId: eng.id }, "inf-fuzileiros", terr.id);
    setProductionRepeat(state, "blue", { unitId: eng.id }, true);

    for (let i = 0; i < 60 * 100; i++) stepBattle(state, 1 / 10);
    const produced = state.blue.units.filter(
      (u) => u.alive && u.cardId === "inf-fuzileiros" && u.groupLabel?.startsWith("Tropa"),
    );
    expect(produced.length).toBeGreaterThanOrEqual(2);
    expect(eng.prodRepeat).toBe(true);
  });
});
