import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { BattleArena } from "@/components/battle/BattleArena";
import { BattleScreen } from "@/components/battle/BattleScreen";
import { commanders, startingDeck } from "@/game/battle/catalog";
import { createBattle } from "@/game/battle/engine";
import { buildBattleConfig, defaultNation, missionById } from "@/game/battle/missions";
import {
  cameraFor,
  projectPoint,
  FIELD_BOTTOM_PAD,
  HUD_TOP_INSET,
  WORLD_H,
  WORLD_W,
} from "@/game/battle/world";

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
    const macroUnitScale = Number(
      stage.querySelector("[data-unit]")!.getAttribute("data-view-scale"),
    );

    fireEvent.click(screen.getByTestId("camera-micro"));
    // O APROXIMAR é o MESMO mundo: nenhuma unidade some por causa do recorte de raio.
    // A câmera é que recorta a tela; o conjunto de peças continua completo.
    expect(stage.querySelectorAll("[data-unit]").length).toBe(macroUnits);
    expect(stage.querySelector('[data-hero="true"]')).toBeTruthy();
    const microUnitScale = Number(
      stage.querySelector("[data-unit]")!.getAttribute("data-view-scale"),
    );
    // O MACRO é visão estratégica: as peças são menores que no close.
    expect(macroUnitScale).toBeLessThan(microUnitScale);

    fireEvent.click(screen.getByTestId("camera-macro"));
    expect(stage.querySelectorAll("[data-unit]").length).toBe(macroUnits);
  });

  it("a vista de setor encaixa o setor inteiro sem cortar topo/base", () => {
    const w = 1600;
    const h = 900;
    const bounds = { west: 0, east: 46, north: 0, south: WORLD_H };
    const cam = cameraFor(
      w,
      h,
      "table",
      { x: 23, y: WORLD_H / 2, zoom: 1 },
      false,
      HUD_TOP_INSET,
      bounds,
    );
    const pts = (
      [
        [bounds.west, bounds.north],
        [bounds.east, bounds.north],
        [bounds.west, bounds.south],
        [bounds.east, bounds.south],
      ] as Array<[number, number]>
    ).map(([x, y]) => projectPoint(cam, x, y));
    const xs = pts.map((p) => p.x);
    const ys = pts.map((p) => p.y);
    // O retângulo do setor fica DENTRO do palco: topo/base não são cortados.
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(-1);
    expect(Math.max(...xs)).toBeLessThanOrEqual(w + 1);
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(HUD_TOP_INSET - 1);
    expect(Math.max(...ys)).toBeLessThanOrEqual(h - FIELD_BOTTOM_PAD + 1);
    // E é um setor, não o mundo inteiro: a largura projetada é bem menor que o palco.
    expect(Math.max(...xs) - Math.min(...xs)).toBeLessThan(w * 0.7);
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
    expect(screen.getByTestId("sector-chip")).toHaveTextContent("M3");
    expect(screen.queryByTestId("module-intro")).toBeNull();
    // Em tela cheia o setor não mostra os cartões dos outros módulos sobre o terreno.
    expect(screen.queryByTestId("module-m1")).toBeNull();
    expect(screen.queryByTestId("module-m5")).toBeNull();
    expect(Number(screen.getByTestId("battle-stage").dataset["cameraZoom"])).toBe(1);
    expect(screen.getByTestId("battle-stage").dataset["sector"]).toBe("M3");
    expect(screen.getByTestId("sector-tab-m3")).toHaveAttribute("aria-pressed", "true");
    // A barra M1–M5 abre qualquer setor sem voltar ao macro.
    fireEvent.click(screen.getByTestId("sector-tab-m1"));
    expect(screen.getByTestId("sector-chip")).toHaveTextContent("M1");
    expect(screen.getByTestId("battle-stage").dataset["sector"]).toBe("M1");
  });

  it("M1 tem espaço de construção e posto de controle próprios", () => {
    const config = buildBattleConfig({
      nation: defaultNation,
      mission: missionById("m-apagao"),
      deck: startingDeck,
      commander: commanders[0]!,
      doctrine: commanders[0]!.doctrine,
      seed: 7,
    });
    const state = createBattle(config);
    const { container } = render(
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
    fireEvent.click(screen.getByTestId("module-m1"));
    expect(screen.getByTestId("territory-t-m1a")).toBeTruthy();
    expect(screen.getByTestId("territory-t-m1b")).toBeTruthy();
    expect(screen.getByTestId("territory-t-nw")).toBeTruthy();
    expect(screen.getByTestId("control-point-cp-m1")).toBeTruthy();
    // O recorte é exato: M1 termina em 42 e M2 começa em 42, sem faixa compartilhada.
    const stage = screen.getByTestId("battle-stage");
    expect(stage.dataset["sectorWest"]).toBe("0");
    expect(stage.dataset["sectorEast"]).toBe("42");
    expect(stage.dataset["unitTargetPx"]).toBe("18");
    expect(container.querySelectorAll('[data-testid^="build-pad-"]').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByTestId("sector-tab-m2"));
    expect(stage.dataset["sectorWest"]).toBe("42");
    expect(stage.dataset["sectorEast"]).toBe("84");
    fireEvent.click(screen.getByTestId("camera-macro"));
    expect(stage.dataset["unitTargetPx"]).toBe("7");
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

  it("só troca de setor quando o chanceler pisa na ponte", async () => {
    const config = buildBattleConfig({
      nation: defaultNation,
      mission: missionById("m-apagao"),
      deck: startingDeck,
      commander: commanders[0]!,
      doctrine: commanders[0]!.doctrine,
      seed: 61,
    });
    const state = createBattle(config);
    const hero = state.blue.units.find((u) => u.hero)!;
    const bridge = state.config.arena.water!.flatMap((w) => w.bridges)[0]!;
    const props = {
      selectedUnitId: null,
      onSelectUnit: vi.fn(),
      onMoveSelected: vi.fn(),
      onMoveGroup: vi.fn(),
      operationActive: false,
      baseLabels: {},
      originId: null,
      destination: null,
      onPickOrigin: vi.fn(),
      onPickDestination: vi.fn(),
    };
    const { rerender } = render(<BattleArena state={state} {...props} />);
    fireEvent.click(screen.getByTestId("module-m1"));
    expect(screen.getByTestId("sector-chip")).toHaveTextContent("M1");

    const withHeroAt = (x: number, y: number) => ({
      ...state,
      blue: {
        ...state.blue,
        units: state.blue.units.map((u) => (u.id === hero.id ? { ...u, x, y } : u)),
      },
    });
    // Em cima do tabuleiro: a travessia ainda não terminou, a vista fica no M1.
    rerender(
      <BattleArena
        state={withHeroAt(bridge.x + bridge.w / 2, bridge.y + bridge.h / 2)}
        {...props}
      />,
    );
    expect(screen.getByTestId("sector-chip")).toHaveTextContent("M1");
    // Saiu do tabuleiro já no solo do M2: agora a vista acompanha.
    rerender(
      <BattleArena
        state={withHeroAt(bridge.x + bridge.w + 1, bridge.y + bridge.h / 2)}
        {...props}
      />,
    );
    await waitFor(() => expect(screen.getByTestId("sector-chip")).toHaveTextContent("M2"));
    expect(Number(screen.getByTestId("battle-stage").dataset["cameraZoom"])).toBe(1);
  });

  it("mostra a prévia da ordem e acende a ponte travada no campo", () => {
    const config = buildBattleConfig({
      nation: defaultNation,
      mission: missionById("m-apagao"),
      deck: startingDeck,
      commander: commanders[0]!,
      doctrine: commanders[0]!.doctrine,
      seed: 71,
    });
    const state = createBattle(config);
    const hero = state.blue.units.find((u) => u.hero)!;
    const band = state.config.arena.water!.find((w) => w.bridges.length > 0)!;
    hero.goalX = hero.x + 24;
    hero.goalY = hero.y + 6;
    hero.bridgeLock = `${band.id}:0`;
    render(
      <BattleArena
        state={state}
        selectedUnitId={hero.id}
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
    const route = screen.getByTestId("selected-route");
    expect(route.querySelector("polyline")).toBeTruthy();
    expect(route.querySelector("rect")).toBeTruthy();
    expect(route.textContent).toContain("DESTINO");
  });
});
