import { describe, expect, it } from "vitest";

import { commanders } from "@/game/battle/catalog";
import { defaultIdentity } from "@/game/battle/chancellor";
import { createBattle } from "@/game/battle/engine";
import { buildPvpConfig } from "@/game/progress/pvp";
import { campaignLegacy, legacyRankFor } from "@/game/progress/legacy";
import {
  applyChapterResult,
  createProfile,
  effectiveDeck,
  type ProfileState,
} from "@/game/progress/profile";

function progressedProfile(): ProfileState {
  const base = createProfile("Teste");
  const chapters = { ...base.chapters };
  for (const id of ["c1", "c2", "c3"]) {
    chapters[id] = {
      status: "concluido",
      outcome: "vitoria",
      attempts: 1,
      bestScore: 82,
      completedAt: new Date().toISOString(),
    };
  }
  return {
    ...base,
    chapters,
    cardLevels: { "inf-fuzileiros": 3, "bld-vbld": 2 },
    nation: { ...base.nation, techs: ["t1", "t2"] },
    chancellor: {
      identity: { ...defaultIdentity(), name: "Davi" },
      ownedGear: ["gear-fal", "gear-colete"],
      equipped: ["gear-fal", "gear-colete"],
      created: true,
    },
  };
}

function pvpConfig(profile: ProfileState) {
  return buildPvpConfig({
    profile,
    deck: effectiveDeck(profile),
    accessories: [],
    commander: commanders[0]!,
    doctrine: "Operações combinadas",
    opponentName: "Teste",
    opponentFlag: "⚙️",
    opponentCommander: commanders[1]!,
    opponentDoctrine: "Mecanizada",
    opponentDeck: effectiveDeck(profile),
    difficulty: "elite",
    terrain: "Cidade",
    seed: 42,
  });
}

describe("legado de campanha", () => {
  it("começa em Reserva com força inicial padrão", () => {
    const legacy = campaignLegacy(createProfile());
    expect(legacy.points).toBe(0);
    expect(legacy.rank.name).toBe("Reserva");
    expect(legacy.initialForce).toBe(500);
    expect(legacy.startSovBonus).toBe(0);
    expect(legacy.carriedCards).toHaveLength(8);
  });

  it("converte capítulos, níveis, peças e tecnologia em legado permanente", () => {
    const profile = progressedProfile();
    const legacy = campaignLegacy(profile);
    expect(legacy.chaptersWon).toBe(3);
    expect(legacy.points).toBeGreaterThan(0);
    expect(legacy.initialForce + legacy.startSovBonus).toBeGreaterThan(500);
    expect(legacy.startSovBonus).toBeGreaterThan(0);
    expect(legacy.carriedGear.map((g) => g.name)).toEqual(["Fuzil FAL 7,62", "Colete de aço"]);
    expect(legacy.honors.some((h) => h.id === "primeira-vitoria")).toBe(true);
  });

  it("uma vitória de campanha já aumenta o legado que o PvP recebe", () => {
    const base = createProfile();
    const applied = applyChapterResult(base, {
      chapterId: "c1",
      difficulty: "recruta",
      recordId: "r-legado",
      createdAt: new Date().toISOString(),
      rewards: { cards: ["inf-fuzileiros"], sovereigns: 100 },
      result: {
        configId: "m1",
        missionName: "Ruído",
        outcome: "vitoria",
        duration: 120,
        kills: { blue: 8, red: 3 },
        losses: { blue: 2, red: 8 },
        territorialScore: { blue: 82, red: 18 },
        prizeCardWon: null,
        capturedCards: [],
      },
    });
    const legacy = campaignLegacy(applied.profile);
    expect(legacy.chaptersWon).toBe(1);
    expect(legacy.points).toBeGreaterThan(0);
    expect(legacy.initialForce + legacy.startSovBonus).toBeGreaterThan(500);
    expect(legacy.carriedCards).toHaveLength(8);
  });

  it("escala de rank é monotônica e limitada", () => {
    expect(legacyRankFor(0).name).toBe("Reserva");
    expect(legacyRankFor(250).name).toBe("Expedicionário");
    expect(legacyRankFor(700).name).toBe("Veterano");
    expect(legacyRankFor(99999).name).toBe("Soberano");
    expect(legacyRankFor(99999).progress).toBe(100);
  });

  it("o PvP recebe a força inicial, a economia e o chanceler do legado", () => {
    const profile = progressedProfile();
    const legacy = campaignLegacy(profile);
    const cfg = pvpConfig(profile);
    expect(cfg.blue.startSov).toBe(500 + legacy.startSovBonus);
    expect(cfg.blue.startSov!).toBeGreaterThan(cfg.red.startSov ?? 500);
    expect(cfg.blue.economyBonus).toBeGreaterThan(cfg.red.economyBonus);
    expect(cfg.blue.hero?.name).toBe("Davi");
    const state = createBattle(cfg);
    expect(state.blue.command).toBe(500 + legacy.startSovBonus);
  });

  it("perfil novo entra no PvP com a força inicial padrão", () => {
    const cfg = pvpConfig(createProfile());
    expect(cfg.blue.startSov).toBe(500);
    expect(cfg.blue.economyBonus).toBe(cfg.red.economyBonus);
  });
});
