import { describe, expect, it } from "vitest";

import { allCards, cardById, unitsPerDeploy } from "@/game/battle/catalog";
import { createBattle, deploy, stepBattle } from "@/game/battle/engine";
import { arenaById } from "@/game/battle/catalog";
import { buildBattleConfig, defaultNation, missionById } from "@/game/battle/missions";
import {
  activeSignature,
  COUNTER_BONUS,
  COUNTER_PENALTY,
  COUNTER_RING,
  MEN_PER_UNIT,
  predatorOf,
  preyOf,
  counterMultiplier,
  signatureOf,
  TROOP_POOL,
} from "@/game/battle/troops";
import type { BattleConfig } from "@/game/battle/types";

const DECK = [
  "inf-fuzileiros",
  "inf-assalto",
  "bld-vbld",
  "art-canhao",
  "def-aa",
  "inf-engenheiro",
  "rec-drone",
  "sup-gas",
];

function config(overrides: Partial<BattleConfig> = {}): BattleConfig {
  const base = buildBattleConfig({
    nation: defaultNation,
    mission: missionById("m-castello"),
    deck: DECK,
    commander: {
      id: "cmd-varela",
      name: "Cel. Varela",
      personality: "Metódico",
      doctrine: "Operações combinadas",
      note: "",
    },
    doctrine: "Operações combinadas",
    seed: 42,
    troopRules: true,
  });
  return { ...base, ...overrides };
}

describe("efetivo de soldados", () => {
  it("os dois chanceleres entram com o mesmo efetivo", () => {
    const state = createBattle(config());

    expect(state.blue.troops).toBe(TROOP_POOL);
    expect(state.red.troops).toBe(TROOP_POOL);
    expect(state.blue.troopCap).toBe(state.red.troopCap);
  });

  it("enviar uma carta gasta homens do efetivo", () => {
    const state = createBattle(config());
    const card = cardById("inf-fuzileiros");
    const before = state.blue.troops;

    expect(deploy(state, "blue", "inf-fuzileiros", 50, 85)).toBe(true);

    const expected =
      MEN_PER_UNIT.infantaria *
      (card.kind === "militar" ? (card.squad?.base ?? 1) : 1) *
      unitsPerDeploy(1);
    expect(state.blue.troops).toBe(before - expected);
    expect(state.blue.troops).toBeLessThan(TROOP_POOL);
  });

  it("sem efetivo a carta não sai, mesmo com Sov de sobra", () => {
    const state = createBattle(config({ troopPool: 5 }));

    expect(deploy(state, "blue", "inf-fuzileiros", 50, 85)).toBe(false);
    expect(state.blue.command).toBeGreaterThan(0);
  });

  it("no cerco da ilha, ficar sem soldados encerra a partida mesmo com a base de pé", () => {
    const state = createBattle(
      config({
        arena: arenaById("arena-rio"),
        victory: "annihilation",
        troopRules: true,
        troopPool: 50,
      }),
    );
    state.blue.deployed = 1;
    state.red.deployed = 1;
    for (const u of state.blue.units) u.alive = false;
    state.blue.troops = 0;
    for (let i = 0; i < 200; i++) stepBattle(state, 0.1);
    expect(state.outcome).toBe("derrota");
    expect(state.blue.structuresDestroyed).toBe(0);
  });

  it("conquistar território não devolve soldados", () => {
    const state = createBattle(config());
    deploy(state, "blue", "inf-fuzileiros", 50, 85);
    const afterDeploy = state.blue.troops;
    for (let i = 0; i < 200; i++) stepBattle(state, 0.1);

    expect(state.blue.troops).toBe(afterDeploy);
    expect(state.blue.troops).toBeLessThanOrEqual(TROOP_POOL);
  });
});

describe("ciclo de contrapesos", () => {
  it("o canhão vence o fuzileiro e perde para o reconhecimento", () => {
    expect(counterMultiplier("artilharia", "infantaria")).toBe(COUNTER_BONUS);
    expect(counterMultiplier("artilharia", "blindado")).toBe(COUNTER_PENALTY);
    expect(counterMultiplier("artilharia", "reconhecimento")).toBe(1);
  });

  it("o anel fecha em seis pontas, sem categoria imbatível", () => {
    expect(COUNTER_RING).toHaveLength(6);
    for (const category of COUNTER_RING) {
      expect(predatorOf(preyOf(category))).toBe(category);
      expect(predatorOf(category)).not.toBe(category);
      expect(preyOf(category)).not.toBe(category);
    }
  });

  it("toda carta tem assinatura própria e um nemesis de outra categoria", () => {
    for (const card of allCards) {
      const signature = signatureOf(card);
      expect(signature.name.length).toBeGreaterThan(0);
      expect(signature.weakTo).not.toBe(card.category);
      // O nemesis existe no catálogo e vence a carta no anel.
      expect(counterMultiplier(signature.weakTo, card.category)).toBe(COUNTER_BONUS);
    }
  });
});

describe("habilidade ativa da carta", () => {
  // A assinatura tem duas camadas: o NOME/nemesis (texto de ficha, já testado acima) e
  // a HABILIDADE ATIVA, que muda o comportamento no motor. Aqui cobramos a ligação: as
  // cartas que declaram efeito ativo são únicas, têm id válido e o resto continua sem
  // efeito (não existe carta "meio ativa").
  const WITH_ACTIVE = [
    "inf-fuzileiros",
    "inf-assalto",
    "inf-antitanque",
    "inf-engenheiro",
    "bld-caca-tanques",
    "art-canhao",
    "rec-drone-combate",
  ];

  it("cada habilidade ativa tem id, nome e texto, sem repetir id", () => {
    const ids = new Set<string>();
    for (const cardId of WITH_ACTIVE) {
      const active = activeSignature(cardId);
      expect(active, cardId).toBeTruthy();
      expect(active!.name.length).toBeGreaterThan(0);
      expect(active!.text.length).toBeGreaterThan(0);
      expect(ids.has(active!.id)).toBe(false);
      ids.add(active!.id);
    }
    expect(ids.size).toBe(WITH_ACTIVE.length);
  });

  it("a carta expõe a habilidade ativa dentro da assinatura", () => {
    const cannon = signatureOf(cardById("art-canhao"));
    expect(cannon.active?.id).toBe("rajada");
    expect(cannon.active?.name).toBe("Rajada de três");
    // O nemesis continua sendo a categoria que a vence no ciclo.
    expect(cannon.weakTo).toBe(predatorOf("artilharia"));
  });

  it("carta fora do mapa não ganha habilidade ativa inventada", () => {
    expect(activeSignature("bld-tanque")).toBeNull();
    expect(signatureOf(cardById("bld-tanque")).active).toBeUndefined();
  });
});
