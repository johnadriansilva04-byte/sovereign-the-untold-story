import { describe, expect, it } from "vitest";

import { commanders, startingDeck } from "@/game/battle/catalog";
import {
  createBattle,
  deployBatch,
  dist,
  issueOrder,
  reposition,
  stepBattle,
} from "@/game/battle/engine";
import { buildBattleConfig, defaultNation, missionById } from "@/game/battle/missions";
import type { BattleState } from "@/game/battle/types";
import { openAllBridges } from "./bridges";

// FORMAÇÃO: a tropa recebia todos os destinos no MESMO pixel e a separação abria o grupo
// num leque. Estes testes travam a correção: cada unidade ganha um posto próprio, o grupo
// mantém o centro no destino e a ordem de pelotão compartilha UM objetivo.
function stateWithGroup(): { state: BattleState; groupId: string } {
  const cfg = buildBattleConfig({
    nation: defaultNation,
    mission: missionById("m-apagao"),
    deck: startingDeck,
    commander: commanders[0]!,
    doctrine: commanders[0]!.doctrine,
    seed: 7,
  });
  const state = createBattle({ ...cfg, duration: 300 });
  openAllBridges(state); // isolamento: formação/marcha não depende da obra da ponte
  state.blue.command = 999;
  const res = deployBatch(state, "blue", [{ cardId: "inf-fuzileiros", count: 4 }], {
    x: 70,
    y: 95,
  });
  expect(res.ok).toBe(true);
  const units = state.blue.units.filter((u) => u.alive && !u.hero);
  expect(units.length).toBeGreaterThanOrEqual(4);
  const groupId = units[0]!.groupId!;
  const group = units.filter((u) => u.groupId === groupId);
  // Posições de origem conhecidas: linha de frente, para a formação ser previsível.
  group.forEach((u, i) => {
    u.x = 60 + i * 4;
    u.y = 95;
  });
  return { state, groupId };
}

describe("formação de tropa", () => {
  it("reposicionar um pelotão distribui postos em volta do destino", () => {
    const { state, groupId } = stateWithGroup();
    const group = state.blue.units.filter((u) => u.groupId === groupId);

    expect(reposition(state, "blue", { groupId }, { x: 140, y: 100 })).toBe(true);

    const goals = group.map((u) => ({ x: u.goalX!, y: u.goalY! }));
    for (let i = 0; i < goals.length; i++) {
      for (let j = i + 1; j < goals.length; j++) {
        expect(dist(goals[i]!.x, goals[i]!.y, goals[j]!.x, goals[j]!.y)).toBeGreaterThan(2.5);
      }
    }
    const cx = goals.reduce((a, g) => a + g.x, 0) / goals.length;
    const cy = goals.reduce((a, g) => a + g.y, 0) / goals.length;
    expect(dist(cx, cy, 140, 100)).toBeLessThan(4);
  });

  it("ordem de pelotão destaca UM soldado para o posto e manda o resto ao próximo", () => {
    const { state, groupId } = stateWithGroup();
    const group = state.blue.units.filter((u) => u.groupId === groupId);

    expect(issueOrder(state, "blue", "avancar", undefined, undefined, { groupId })).toBe(true);

    const detached = group.filter((u) => u.captureDetach);
    expect(detached).toHaveLength(1);
    const rest = group.filter((u) => !u.captureDetach);
    expect(rest.length).toBe(group.length - 1);
    expect(new Set(rest.map((u) => u.objectiveId)).size).toBe(1);
    expect(new Set(group.map((u) => u.objectiveId)).size).toBe(2);
    // O destacado fica no posto; o resto recebe postos separados no próximo objetivo.
    const restGoals = rest.map((u) => ({ x: u.goalX!, y: u.goalY! }));
    for (let i = 0; i < restGoals.length; i++) {
      for (let j = i + 1; j < restGoals.length; j++) {
        expect(
          dist(restGoals[i]!.x, restGoals[i]!.y, restGoals[j]!.x, restGoals[j]!.y),
        ).toBeGreaterThan(2.5);
      }
    }
  });

  it("o destacado captura o posto sozinho e o resto não para a marcha", () => {
    const { state, groupId } = stateWithGroup();
    const group = state.blue.units.filter((u) => u.groupId === groupId);
    expect(issueOrder(state, "blue", "avancar", undefined, undefined, { groupId })).toBe(true);
    const det = group.find((u) => u.captureDetach)!;
    const cpId = det.objectiveId!;
    const cp = state.config.arena.controlPoints.find((p) => p.id === cpId)!;
    // Ninguém atira: o teste é de captura e marcha, não de combate.
    for (const u of state.red.units) u.dmg = 0;
    for (const st of state.structures) st.dmg = 0;
    for (const u of group) {
      u.hp = 1e9;
      u.maxHp = 1e9;
    }

    for (let i = 0; i < 500 && state.running && cp.owner !== "blue"; i++) stepBattle(state, 0.1);

    expect(cp.owner).toBe("blue");
    // O destacado não fica preso no posto: volta ao objetivo seguinte do grupo.
    expect(det.captureDetach).toBeFalsy();
    const rest = group.filter((u) => u !== det && u.alive);
    expect(rest.length).toBeGreaterThan(0);
    // O grosso do pelotão seguiu adiante, em vez de parar todo no posto capturado.
    const restCx = rest.reduce((a, u) => a + u.x, 0) / rest.length;
    expect(dist(restCx, rest[0]!.y, cp.x, cp.y)).toBeGreaterThan(4);
  });

  it("a coluna marcha junta e chega compacta, sem abrir num leque", () => {
    const { state, groupId } = stateWithGroup();
    const group = state.blue.units.filter((u) => u.groupId === groupId);

    expect(reposition(state, "blue", { groupId }, { x: 58, y: 100 })).toBe(true);
    for (let i = 0; i < 400 && state.running; i++) stepBattle(state, 0.1);

    const alive = group.filter((u) => u.alive);
    expect(alive.length).toBe(group.length);

    let minGap = Infinity;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    let cx = 0;
    let cy = 0;
    for (const u of alive) {
      minX = Math.min(minX, u.x);
      maxX = Math.max(maxX, u.x);
      minY = Math.min(minY, u.y);
      maxY = Math.max(maxY, u.y);
      cx += u.x;
      cy += u.y;
    }
    cx /= alive.length;
    cy /= alive.length;
    for (let i = 0; i < alive.length; i++) {
      for (let j = i + 1; j < alive.length; j++) {
        minGap = Math.min(minGap, dist(alive[i]!.x, alive[i]!.y, alive[j]!.x, alive[j]!.y));
      }
    }

    expect(minGap).toBeGreaterThan(2.5);
    expect(Math.max(maxX - minX, maxY - minY)).toBeLessThan(24);
    expect(dist(cx, cy, 58, 100)).toBeLessThan(6);
  });

  it("unidade avulsa vai ao ponto exato", () => {
    const { state, groupId } = stateWithGroup();
    const unit = state.blue.units.find((u) => u.groupId === groupId)!;

    expect(reposition(state, "blue", { unitId: unit.id }, { x: 120, y: 80 })).toBe(true);

    expect(unit.goalX).toBeCloseTo(120, 5);
    expect(unit.goalY).toBeCloseTo(80, 5);
  });
});
