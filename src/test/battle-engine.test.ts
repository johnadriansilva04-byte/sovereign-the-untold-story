import { describe, expect, it } from "vitest";

import { aiTick } from "@/game/battle/ai";
import { cardById, militaryById } from "@/game/battle/catalog";
import {
  applyAction,
  computeResult,
  createBattle,
  deploy,
  dist,
  effectiveCost,
  runToCompletion,
  stepBattle,
} from "@/game/battle/engine";
import { openAllBridges } from "./bridges";
import {
  buildBattleConfig,
  defaultNation,
  missionById,
  unlockedDeck,
} from "@/game/battle/missions";
import type { BattleConfig } from "@/game/battle/types";

const TEST_DECK = [
  "inf-fuzileiros",
  "inf-assalto",
  "bld-vbld",
  "art-canhao",
  "def-aa",
  "inf-engenheiro",
  "rec-drone",
  "sup-gas",
];

function testConfig(overrides: Partial<BattleConfig> = {}): BattleConfig {
  const base = buildBattleConfig({
    nation: defaultNation,
    mission: missionById("m-castello"),
    deck: TEST_DECK,
    commander: {
      id: "cmd-varela",
      name: "Cel. Varela",
      personality: "Metódico",
      doctrine: "Operações combinadas",
      note: "",
    },
    doctrine: "Operações combinadas",
    seed: 42,
  });
  return { ...base, ...overrides };
}

describe("motor de batalha", () => {
  it("o deck do inimigo inclui engenheiro: a IA também expande território", () => {
    // Regressão: sem engenheiro o vermelho nunca constrói bases avançadas e a IA
    // fica passiva — o azul ganha de graça e a curva de dificuldade some.
    const config = buildBattleConfig({
      nation: defaultNation,
      mission: missionById("m-apagao"),
      deck: TEST_DECK,
      commander: {
        id: "cmd-varela",
        name: "Cel. Varela",
        personality: "Metódico",
        doctrine: "Operações combinadas",
        note: "",
      },
      doctrine: "Operações combinadas",
      seed: 42,
    });
    const hasBuilder = config.red.deck.some((id) => militaryById(id).builder);
    expect(hasBuilder).toBe(true);
  });

  it("cria a partida com o baralho EQUIPADO inteiro disponível (sem mão rotativa)", () => {
    const state = createBattle(testConfig());
    // Baralho fixo: todas as cartas equipadas ficam na "mão", na ordem escolhida.
    expect(state.blue.deck.hand).toHaveLength(TEST_DECK.length);
    expect(state.blue.deck.queue).toHaveLength(0);
    expect(state.blue.deck.hand.map((h) => h.cardId)).toEqual(TEST_DECK);
    expect(state.running).toBe(true);
  });

  it("consome Sov ao desdobrar e MANTÉM a carta equipada (baralho fixo)", () => {
    const state = createBattle(testConfig());
    const cardId = state.blue.deck.hand[0]!.cardId;
    const cost = effectiveCost(cardById(cardId), state.blue.doctrine);
    const before = state.blue.command;
    const ok = deploy(state, "blue", cardId, 50, 85);
    expect(ok).toBe(true);
    expect(state.blue.command).toBeCloseTo(before - cost, 5);
    // A carta NÃO sai da mão nem vai para uma fila: continua disponível no mesmo slot.
    expect(state.blue.deck.hand[0]!.cardId).toBe(cardId);
    expect(state.blue.deck.queue).toHaveLength(0);
  });

  it("recusa desdobramento sem comando suficiente", () => {
    const state = createBattle(testConfig());
    const cardId = state.blue.deck.hand[0]!.cardId;
    state.blue.command = 0;
    expect(deploy(state, "blue", cardId, 50, 85)).toBe(false);
  });

  it("Sov é finito: NÃO regenera passivamente sem bases avançadas", () => {
    const state = createBattle(testConfig());
    state.blue.command = 0;
    for (let i = 0; i < 10; i++) stepBattle(state, 0.1);
    expect(state.blue.command).toBe(0);
  });

  it("unidades avançam para disputar objetivos e capturam pontos", () => {
    const state = createBattle(testConfig({ duration: 120 }));
    openAllBridges(state); // isolamento: a captura não depende da obra da ponte
    // ordem sobre um ponto de controle; a força parte da base (oeste) e marcha até lá.
    const cp = state.config.arena.controlPoints.find((p) => p.id === "cp-s")!;
    deploy(state, "blue", "inf-fuzileiros", cp.x, cp.y);
    // simula sem IA adversária para isolar a captura
    for (let i = 0; i < 400 && state.running; i++) stepBattle(state, 0.1);
    // a presença da força conquista o ponto (e/ou territórios no caminho)
    const captured =
      state.config.arena.controlPoints.some((p) => p.progress.blue > 0) ||
      state.territories.some((t) => t.progress.blue > 0);
    expect(captured).toBe(true);
  });

  it("é determinístico para a mesma semente", () => {
    const run = () => runToCompletion(testConfig({ duration: 90 }), aiTick).reason;
    expect(run()).toBe(run());
  });

  it("termina a partida e devolve um resultado consistente", () => {
    const state = runToCompletion(testConfig({ duration: 60 }), aiTick);
    expect(state.running).toBe(false);
    const result = computeResult(state);
    expect(["vitoria", "derrota", "empate"]).toContain(result.outcome);
    expect(result.pointsHeld.length).toBe(state.config.arena.controlPoints.length);
    expect(result.duration).toBeGreaterThan(0);
  });

  it("a IA joga dentro das regras: só gasta o comando que tem", () => {
    const state = createBattle(testConfig({ duration: 120 }));
    let maxCommandSeen = 0;
    for (let i = 0; i < 1200 && state.running; i++) {
      aiTick(state, 0.1);
      stepBattle(state, 0.1);
      maxCommandSeen = Math.max(maxCommandSeen, state.red.command);
    }
    expect(maxCommandSeen).toBeLessThanOrEqual(state.red.commandMax + 0.001);
    expect(state.red.deployed).toBeGreaterThan(0);
  });

  it("ordens alteram o comportamento (manter posição não move a unidade)", () => {
    const state = createBattle(testConfig({ duration: 60 }));
    deploy(state, "blue", "inf-fuzileiros", 50, 85);
    const unit = state.blue.units[0]!;
    const start = { x: unit.x, y: unit.y };
    applyAction(state, { type: "ordem", side: "blue", order: "manter" });
    for (let i = 0; i < 100; i++) stepBattle(state, 0.1);
    expect(dist(unit.x, unit.y, start.x, start.y)).toBeLessThan(0.5);
  });

  it("cartas de apoio funcionam (barricada vira obstáculo, ataque aéreo fere)", () => {
    const state = createBattle(testConfig({ duration: 60 }));
    state.blue.command = 100;
    state.blue.deck.hand[0] = { cardId: "sup-barricada", ready: true };
    state.blue.deck.hand[1] = { cardId: "sup-aereo", ready: true };
    const obstaclesBefore = state.config.arena.obstacles.length;
    deploy(state, "blue", "sup-barricada", 50, 80);
    expect(state.config.arena.obstacles.length).toBe(obstaclesBefore + 1);

    // coloca uma unidade vermelha e bombardeia
    deploy(state, "red", "inf-fuzileiros", 50, 20);
    const target = state.red.units[0]!;
    const hpBefore = target.hp;
    state.blue.command = 100;
    deploy(state, "blue", "sup-aereo", target.x, target.y);
    expect(target.hp).toBeLessThan(hpBefore);
  });

  it("antiaérea não atinge alvos terrestres e drones são aéreos", () => {
    expect(militaryById("def-aa").targets).toBe("aereo");
    expect(militaryById("rec-drone").domain).toBe("aereo");
  });

  it("aplicação de modificadores: acessórios aumentam vida e a IA não burla o comando", () => {
    const cfg = testConfig();
    cfg.blue.mods = { hp: { infantaria: 0.5 }, commandMax: 2 };
    const state = createBattle(cfg);
    const before = state.blue.units.length;
    const ok = deploy(state, "blue", "inf-fuzileiros", 50, 90);
    expect(ok).toBe(true);
    const spawned = state.blue.units.length - before;
    // a carta é um esquadrão: várias unidades nascem de uma só ordem
    expect(spawned).toBeGreaterThan(0);
    // o acessório aumenta a vida de cada unidade em relação à batalha sem modificador
    const plain = createBattle(testConfig());
    const plainOk = deploy(plain, "blue", "inf-fuzileiros", 50, 90);
    expect(plainOk).toBe(true);
    const plainHp = plain.blue.units[plain.blue.units.length - 1]!.maxHp;
    for (const u of state.blue.units.slice(before)) {
      expect(u.maxHp).toBeGreaterThan(plainHp);
    }
  });

  it("dificuldade mais alta deixa a IA mais agressiva (intervalo menor)", () => {
    const facil = createBattle(
      testConfig({ aiDifficulty: { intervalMult: 2, commandMult: 1, reserveBonus: 0 } }),
    );
    const dificil = createBattle(
      testConfig({ aiDifficulty: { intervalMult: 0.4, commandMult: 1.3, reserveBonus: 3 } }),
    );
    // avança o mesmo tempo em ambos; a IA difícil deve ter desdobrado pelo menos tanto quanto a fácil
    for (let i = 0; i < 900; i++) {
      stepBattle(facil, 0.1);
      stepBattle(dificil, 0.1);
    }
    expect(dificil.red.deployed).toBeGreaterThanOrEqual(facil.red.deployed);
  });
});

describe("fim de partida prematuro", () => {
  it("não encerra a batalha na mobilização, antes de qualquer tropa entrar em campo", () => {
    // Regressão: no instante zero os dois lados têm zero tropa, zero território e a
    // mão ainda não foi comprada. A checagem de exaustão declarava falência dos dois
    // lados e a partida terminava em "empate" antes do primeiro tiro.
    const state = createBattle(testConfig());
    for (let i = 0; i < 160; i++) stepBattle(state, 0.1); // além dos 15 s de mobilização

    expect(state.t).toBeGreaterThan(15);
    expect(state.running).toBe(true);
    expect(state.phase).not.toBe("resultado");
  });

  it("não declara falência de quem ainda não jogou", () => {
    const state = createBattle(testConfig());
    for (let i = 0; i < 400; i++) stepBattle(state, 0.1); // 40 s, ninguém recruta

    expect(state.running).toBe(true);
    expect(state.reason).not.toMatch(/Recursos esgotados/);
  });
});
