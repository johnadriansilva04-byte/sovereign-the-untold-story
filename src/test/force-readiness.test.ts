import { describe, expect, it } from "vitest";

import { analyzeForce, suggestForce } from "@/components/battle/ForceReadiness";

const balanced = [
  "inf-fuzileiros",
  "inf-antitanque",
  "art-canhao",
  "bld-vbld",
  "def-aa",
  "rec-drone",
  "inf-engenheiro",
  "inf-assalto",
];

describe("prontidão da força", () => {
  it("reconhece uma composição equilibrada e lista as funções cobertas", () => {
    const report = analyzeForce(balanced, "Cidade", "");
    expect(report.score).toBeGreaterThanOrEqual(85);
    expect(report.grade).toBe("Elite");
    expect(report.missing).toHaveLength(0);
    expect(report.strengths).toContain("antitanque");
    expect(report.strengths).toContain("captura");
    expect(report.tip).toContain("Cidade");
  });

  it("aponta buracos quando o baralho é só fuzileiro", () => {
    const report = analyzeForce(["inf-fuzileiros", "inf-fuzileiros"], "Campo aberto");
    expect(report.score).toBeLessThan(50);
    expect(report.grade).toBe("Crítica");
    expect(report.missing).toContain("sem antitanque");
    expect(report.missing).toContain("sem artilharia");
  });

  it("sugere oito cartas únicas e cobre antitanque e artilharia", () => {
    const owned = [
      "inf-fuzileiros",
      "inf-assalto",
      "inf-antitanque",
      "inf-engenheiro",
      "art-canhao",
      "bld-vbld",
      "def-aa",
      "rec-drone",
      "inf-sniper",
      "sup-gas",
    ];
    const suggested = suggestForce(owned, "Cidade", "Blindados");
    expect(suggested).toHaveLength(8);
    expect(new Set(suggested).size).toBe(8);
    expect(suggested).toContain("inf-antitanque");
    expect(suggested).toContain("art-canhao");
    expect(suggested.every((id) => owned.includes(id))).toBe(true);
  });

  it("prioriza reconhecimento na travessia de rio", () => {
    const suggested = suggestForce(balanced, "Travessia de rio", "Defesa territorial");
    expect(suggested.slice(0, 3)).toContain("rec-drone");
  });
});
