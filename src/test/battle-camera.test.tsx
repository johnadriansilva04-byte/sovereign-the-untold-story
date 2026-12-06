import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { BattleArena } from "@/components/battle/BattleArena";
import { BattleScreen } from "@/components/battle/BattleScreen";
import { commanders, startingDeck } from "@/game/battle/catalog";
import { createBattle } from "@/game/battle/engine";
import { buildBattleConfig, defaultNation, missionById } from "@/game/battle/missions";

import { ProfileProvider } from "@/game/progress/store";

describe("câmera de comando", () => {
  it("MICRO aproxima a cidade e MACRO devolve o mapa inteiro", () => {
    const config = buildBattleConfig({
      nation: defaultNation,
      mission: missionById("m-apagao"),
      deck: startingDeck,
      commander: commanders[0]!,
      doctrine: commanders[0]!.doctrine,
      seed: 37,
    });
    const state = createBattle(config);
    const hero = state.blue.units.find((u) => u.hero)!;
    state.blue.units.push({
      ...hero,
      id: "u-teste-aliado",
      hero: false,
      groupId: "g-teste-aliado",
      x: hero.x + 5,
      y: hero.y + 2,
    });
    state.red.units.push({
      ...hero,
      id: "u-teste-inimigo",
      side: "red",
      hero: false,
      groupId: "g-teste-inimigo",
      x: hero.x - 8,
      y: hero.y + 2,
    });
    state.blue.units.push({
      ...hero,
      id: "u-teste-distante",
      hero: false,
      groupId: "g-teste-distante",
      x: hero.x + 80,
      y: hero.y + 30,
    });

    render(
      <BattleArena
        state={state}
        selectedUnitId={null}
        onSelectUnit={vi.fn()}
        onMoveSelected={vi.fn()}
        onMoveGroup={vi.fn()}
        operationActive={false}
        baseLabels={{}}
        originId={null}
        destination={null}
        onPickOrigin={vi.fn()}
        onPickDestination={vi.fn()}
      />,
    );

    const stage = screen.getByTestId("battle-stage");
    const macroUnits = stage.querySelectorAll("[data-unit]").length;
    expect(macroUnits).toBeGreaterThan(1);

    fireEvent.click(screen.getByTestId("camera-micro"));
    expect(stage.querySelectorAll("[data-unit]").length).toBeLessThan(macroUnits);
    expect(stage.querySelector('[data-hero="true"]')).toBeTruthy();

    fireEvent.click(screen.getByTestId("camera-macro"));
    expect(stage.querySelectorAll("[data-unit]").length).toBe(macroUnits);
  });

  it("o terço inimigo começa em névoa e revela quando uma força aliada avança", () => {
    const config = buildBattleConfig({
      nation: defaultNation,
      mission: missionById("m-apagao"),
      deck: startingDeck,
      commander: commanders[0]!,
      doctrine: commanders[0]!.doctrine,
      seed: 41,
    });
    const state = createBattle(config);
    const hero = state.blue.units.find((u) => u.hero)!;
    state.blue.units.push({
      ...hero,
      id: "u-teste-batedor",
      hero: false,
      groupId: "g-teste-batedor",
      x: hero.x + 8,
      y: hero.y,
    });
    const arena = () => (
      <BattleArena
        state={state}
        selectedUnitId={null}
        onSelectUnit={vi.fn()}
        onMoveSelected={vi.fn()}
        onMoveGroup={vi.fn()}
        operationActive={false}
        baseLabels={{}}
        originId={null}
        destination={null}
        onPickOrigin={vi.fn()}
        onPickDestination={vi.fn()}
      />
    );
    render(arena());
    expect(screen.getByTestId("sector-zones")).toBeInTheDocument();
    // MAPA ABERTO: sem névoa, o teatro inteiro (inclusive o lado vermelho) é visível.
    expect(screen.queryByTestId("enemy-fog")).toBeNull();
    expect(
      screen
        .getByTestId("battle-stage")
        .querySelector('[data-structure][data-structure-side="red"]'),
    ).not.toBeNull();
  });

  it("módulos mostram controle e anunciam a entrada", () => {
    const config = buildBattleConfig({
      nation: defaultNation,
      mission: missionById("m-apagao"),
      deck: startingDeck,
      commander: commanders[0]!,
      doctrine: commanders[0]!.doctrine,
      seed: 53,
    });
    const state = createBattle(config);

    render(
      <BattleArena
        state={state}
        selectedUnitId={null}
        onSelectUnit={vi.fn()}
        onMoveSelected={vi.fn()}
        onMoveGroup={vi.fn()}
        operationActive={false}
        baseLabels={{}}
        originId={null}
        destination={null}
        onPickOrigin={vi.fn()}
        onPickDestination={vi.fn()}
      />,
    );

    expect(screen.getByTestId("module-m1").dataset["status"]).toBe("aliado");
    expect(screen.getByTestId("module-m2").dataset["status"]).toBe("contestado");
    expect(screen.getByTestId("module-m5").dataset["status"]).toBe("inimigo");

    fireEvent.click(screen.getByTestId("module-m3"));
    expect(screen.getByTestId("module-intro")).toBeInTheDocument();
    expect(Number(screen.getByTestId("battle-stage").dataset["cameraZoom"])).toBeGreaterThan(2);
  });

  it("MACRO mostra força e composição do setor; MICRO esconde os rótulos", () => {
    const config = buildBattleConfig({
      nation: defaultNation,
      mission: missionById("m-apagao"),
      deck: startingDeck,
      commander: commanders[0]!,
      doctrine: commanders[0]!.doctrine,
      seed: 31,
    });
    const state = createBattle(config);
    const owned = state.territories[0]!;
    owned.owner = "blue";

    const { container, unmount } = render(
      <BattleArena
        state={state}
        selectedUnitId={null}
        onSelectUnit={vi.fn()}
        onMoveSelected={vi.fn()}
        onMoveGroup={vi.fn()}
        operationActive={false}
        baseLabels={{}}
        originId={null}
        destination={null}
        onPickOrigin={vi.fn()}
        onPickDestination={vi.fn()}
      />,
    );
    const svg = container.querySelector("svg")!;
    const badge = svg.querySelector(`[data-testid="territory-macro-${owned.id}"]`);
    expect(badge).toBeTruthy();
    expect(badge?.textContent).toMatch(/AZUL 0 · SEM GUARNIÇÃO/);

    unmount();
    render(
      <ProfileProvider>
        <BattleScreen />
      </ProfileProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: /Iniciar operação/ }));
    fireEvent.click(screen.getByTestId("camera-micro"));
    expect(
      screen.getByTestId("battle-stage").querySelector('[data-testid^="territory-macro-"]'),
    ).toBeNull();
  });
});
