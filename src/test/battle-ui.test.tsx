import { render, screen, fireEvent, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { BattleArena } from "@/components/battle/BattleArena";
import { BattlePrep } from "@/components/battle/BattlePrep";
import { BattleScreen } from "@/components/battle/BattleScreen";
import { commanders, startingDeck } from "@/game/battle/catalog";
import { createBattle, deploy } from "@/game/battle/engine";
import { buildBattleConfig, defaultNation, missionById } from "@/game/battle/missions";
import {
  cameraFor,
  orientationFor,
  projectPoint,
  screenToWorld,
  spreadX,
  deepenY,
  worldToScreen,
  FIELD_BOTTOM_PAD,
  HUD_TOP_INSET,
  WORLD_W,
  WORLD_H,
} from "@/game/battle/world";
import { ProfileProvider } from "@/game/progress/store";
import { createProfile } from "@/game/progress/profile";

// A batalha usa requestAnimationFrame; em jsdom ele existe, mas controlamos o tempo
// para o teste ser determinístico e não depender do relógio real.
describe("interface da batalha", () => {
  const openDeck = () => fireEvent.click(screen.getByRole("button", { name: /^Baralho/ }));
  const openCommands = () =>
    fireEvent.click(screen.getByRole("button", { name: /^Comando Global/ }));
  const openHud = () => fireEvent.click(screen.getByRole("button", { name: /^HUD$/ }));

  it("renderiza a preparação com missões, cartas, comandantes e doutrinas", () => {
    render(<BattlePrep profile={createProfile()} onStart={vi.fn()} />);
    expect(screen.getByText("Preparação para a batalha")).toBeInTheDocument();
    expect(screen.getByText("Baralho de composição militar")).toBeInTheDocument();
    expect(screen.getByText("Comandante")).toBeInTheDocument();
    expect(screen.getByText("Doutrina militar")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Iniciar operação/ })).toBeInTheDocument();
  });

  it("mobilização no celular: abas, baralho deslizável e ação sempre visível", () => {
    const original = window.matchMedia;
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      value: (query: string) => ({
        matches: query.includes("max-width: 1023px"),
        media: query,
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => {},
      }),
    });
    try {
      render(<BattlePrep profile={createProfile()} onStart={vi.fn()} />);
      expect(screen.getByTestId("mobile-mobilization")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /Tropas/ })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /Iniciar operação/ })).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: /Comando/ }));
      expect(screen.getByText("Comandante")).toBeInTheDocument();
      expect(screen.getByText("Doutrina militar")).toBeInTheDocument();
    } finally {
      Object.defineProperty(window, "matchMedia", { writable: true, value: original });
    }
  });

  it("campo limpo: baralho e comandos só aparecem quando o jogador abre", () => {
    render(
      <ProfileProvider>
        <BattleScreen />
      </ProfileProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: /Iniciar operação/ }));

    expect(screen.getByRole("button", { name: /^Baralho/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Comando Global/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Fuzileiros/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/Toque no mapa para enviar/)).not.toBeInTheDocument();

    openDeck();
    expect(screen.getByRole("button", { name: /Fuzileiros/ })).toBeInTheDocument();

    openCommands();
    expect(screen.getByTestId("command-mode-tropas")).toBeInTheDocument();
  });

  it("baralho vira vitrine de uma carta por vez e mostra o contrapeso real", () => {
    render(
      <ProfileProvider>
        <BattleScreen />
      </ProfileProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: /Iniciar operação/ }));
    openDeck();
    const carousel = screen.getByTestId("deck-carousel");
    expect(within(carousel).getByText("Fuzileiros")).toBeInTheDocument();
    expect(within(carousel).getByText(/vence reconhecimento/i)).toBeInTheDocument();
    expect(within(carousel).getByText(/teme blindado/i)).toBeInTheDocument();
    // Só a carta da vez está na vitrine: a próxima ainda não aparece.
    expect(within(carousel).queryByText("Infantaria de Assalto")).toBeNull();
    fireEvent.click(within(carousel).getByRole("button", { name: "Ver próxima carta" }));
    expect(within(carousel).getByText("Infantaria de Assalto")).toBeInTheDocument();
    expect(within(carousel).queryByText("Fuzileiros")).toBeNull();
    // O teatro continua no mesmo lugar: o painel flutua no canto, não empurra o campo.
    expect(screen.getByTestId("battle-stage")).toBeInTheDocument();
  });

  it("monta a partida viva sem erro e mostra HUD, cartas e comandante adversário", () => {
    render(
      <ProfileProvider>
        <BattleScreen />
      </ProfileProvider>,
    );
    // avança da preparação para a batalha
    fireEvent.click(screen.getByRole("button", { name: /Iniciar operação/ }));
    openHud();

    expect(screen.getByText("Efetivo")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Pausar" })).toBeInTheDocument();

    // as leituras táticas ficam no relatório, aberto sob demanda (sem rolagem na tela principal)
    fireEvent.click(screen.getByRole("button", { name: /Relatório/ }));
    expect(screen.getByText("Comandante adversário · IA")).toBeInTheDocument();
    expect(screen.getByText("Registro tático")).toBeInTheDocument();
  });

  it("seleciona uma carta e prepara a operação (origem automática na base 1)", () => {
    render(
      <ProfileProvider>
        <BattleScreen />
      </ProfileProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: /Iniciar operação/ }));
    openDeck();
    const card = screen.getByRole("button", { name: /Fuzileiros/ });
    fireEvent.click(card);
    openCommands();
    // 1 clique = +1 unidade; a origem já vem na base principal e o envio é automático
    // ao tocar no mapa (não há botão de confirmação).
    expect(screen.getByText(/Toque no mapa para enviar/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Enviar tropa/ })).not.toBeInTheDocument();
  });

  it("envia a tropa: carta → clique no mapa marcha na hora (sem botão)", () => {
    // jsdom não calcula layout; o stub do palco (contêiner em perspectiva) dá um
    // retângulo estável para o mapeamento de coordenadas.
    stubStageRect();

    render(
      <ProfileProvider>
        <BattleScreen />
      </ProfileProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: /Iniciar operação/ }));
    openDeck();

    const svg = document.querySelector("svg[viewBox]")!;
    fireEvent.click(screen.getByRole("button", { name: /Fuzileiros/ }));
    // destino no teatro: a força parte da base escolhida e avança até lá — já enviada
    fireEvent(svg, new MouseEvent("pointerdown", { clientX: 100, clientY: 230, bubbles: true }));

    // a operação é limpa após o envio automático
    expect(screen.queryByText(/Toque no mapa para enviar/)).not.toBeInTheDocument();
    // o registro tático confirma o desdobramento (fica no relatório, aberto sob demanda)
    openHud();
    fireEvent.click(screen.getByRole("button", { name: /Relatório/ }));
    expect(screen.getByText(/Brasil envia Fuzileiros/)).toBeInTheDocument();
  });

  // jsdom não calcula layout; fixamos um retângulo estável para o mapeamento de coordenadas.
  // O mapeamento lê o PALCO (o contêiner em perspectiva). Patchamos a prototype para
  // valer mesmo antes do render e devolver o stub só para o palco.
  const stubStageRect = () => {
    const proto = HTMLElement.prototype as unknown as {
      getBoundingClientRect: () => DOMRect;
    };
    const orig = proto.getBoundingClientRect;
    proto.getBoundingClientRect = function (this: HTMLElement) {
      if (this.getAttribute?.("data-testid") === "battle-stage") {
        return {
          left: 0,
          top: 0,
          width: 960,
          height: 540,
          right: 960,
          bottom: 540,
          x: 0,
          y: 0,
          toJSON: () => ({}),
        } as DOMRect;
      }
      return orig.call(this);
    };
  };

  // A câmera do teatro é uma perspectiva de cima (rotateX). Para clicar num ponto
  // do MUNDO nos testes, projetamos esse ponto no pixel de tela correspondente
  // usando a mesma matemática do componente (palco stub 1000×460).
  const worldToClient = (wx: number, wy: number) => {
    const stage = document.querySelector('[data-testid="battle-stage"]');
    const fx = Number(stage?.getAttribute("data-camera-x") ?? WORLD_W / 2);
    const fy = Number(stage?.getAttribute("data-camera-y") ?? WORLD_H / 2);
    const zoom = Number(stage?.getAttribute("data-camera-zoom") ?? 1);
    const cam = cameraFor(960, 540, "table", { x: fx, y: fy, zoom }, true);
    const s = projectPoint(cam, wx, wy);
    return { clientX: s.x, clientY: s.y };
  };

  it("clicar no mapa com a carta na mão já envia a força (sem botão de confirmação)", () => {
    stubStageRect();
    render(
      <ProfileProvider>
        <BattleScreen />
      </ProfileProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: /Iniciar operação/ }));
    openDeck();
    fireEvent.click(screen.getByRole("button", { name: /Fuzileiros/ }));

    const svg = document.querySelector("svg[viewBox]")!;
    // A origem já é a base principal (nº 1); o clique longe dela define o destino e
    // dispara o envio na mesma ação.
    fireEvent(
      svg,
      new MouseEvent("pointerdown", { ...worldToClient(40, WORLD_H / 2), bubbles: true }),
    );

    openHud();
    fireEvent.click(screen.getByRole("button", { name: /Relatório/ }));
    expect(screen.getByText(/Brasil envia Fuzileiros/)).toBeInTheDocument();
  });

  it("aceita destino em qualquer ponto do teatro (a força marcha até lá)", () => {
    stubStageRect();
    render(
      <ProfileProvider>
        <BattleScreen />
      </ProfileProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: /Iniciar operação/ }));
    openDeck();
    fireEvent.click(screen.getByRole("button", { name: /Fuzileiros/ }));

    const svg = document.querySelector("svg[viewBox]")!;
    // x = 90 → território inimigo: o motor aceita a ordem (a força parte da base e avança)
    fireEvent(
      svg,
      new MouseEvent("pointerdown", { ...worldToClient(90, WORLD_H / 2), bubbles: true }),
    );

    openHud();
    fireEvent.click(screen.getByRole("button", { name: /Relatório/ }));
    expect(screen.getByText(/Brasil envia Fuzileiros/)).toBeInTheDocument();
  });

  it("seleciona a unidade aliada tocando perto dela (alvo tolerante em teatro pequeno)", () => {
    stubStageRect();
    render(
      <ProfileProvider>
        <BattleScreen />
      </ProfileProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: /Iniciar operação/ }));
    openDeck();
    const svg = document.querySelector("svg[viewBox]")!;
    // envia uma unidade (nasce na base azul, no canto noroeste) — o clique no mapa já envia
    const fuz = screen.getByRole("button", { name: /Fuzileiros/ }) as HTMLButtonElement;
    fireEvent.click(fuz);
    fireEvent(
      svg,
      new MouseEvent("pointerdown", {
        ...worldToClient(spreadX(50), deepenY(40)),
        bubbles: true,
      }),
    );

    // toca perto da unidade recém-enviada (tolerância do teatro pequeno): antes o alvo era o
    // próprio glifo e o toque errava; agora o alvo é a unidade mais próxima em pixels.
    fireEvent(
      svg,
      new MouseEvent("pointerdown", { ...worldToClient(spreadX(12), deepenY(9)), bubbles: true }),
    );

    openCommands();
    expect(screen.getByTestId("selected-unit")).toBeInTheDocument();
    // e o teatro continua visível: a faixa NÃO é um painel sobreposto à arena
    expect(document.querySelector("svg[viewBox]")).toBeInTheDocument();
  });

  it("identifica o pelotão: selecionar uma tropa mostra o rótulo 'Tropa A' e o efetivo", () => {
    stubStageRect();
    render(
      <ProfileProvider>
        <BattleScreen />
      </ProfileProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: /Iniciar operação/ }));
    openDeck();

    const svg = document.querySelector("svg[viewBox]")!;
    // Fuzileiros é um PELOTÃO (vários soldados no mesmo grupo): o lançamento vira "Tropa A".
    const fuz = screen.getByRole("button", { name: /Fuzileiros/ }) as HTMLButtonElement;
    fireEvent.click(fuz);
    openCommands();
    fireEvent(
      svg,
      new MouseEvent("pointerdown", {
        ...worldToClient(spreadX(50), deepenY(40)),
        bubbles: true,
      }),
    );
    fireEvent(
      svg,
      new MouseEvent("pointerdown", { ...worldToClient(spreadX(12), deepenY(9)), bubbles: true }),
    );

    // A tropa é identificada pelo nome do pelotão (não só pela unidade avulsa): o jogador
    // vê que a ordem vale para o esquadrão inteiro.
    expect(screen.getAllByText(/Tropa A/).length).toBeGreaterThan(0);
  });

  it("não seleciona nada quando o toque fica longe de qualquer unidade", () => {
    stubStageRect();
    render(
      <ProfileProvider>
        <BattleScreen />
      </ProfileProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: /Iniciar operação/ }));

    const svg = document.querySelector("svg[viewBox]")!;
    // toque no canto oposto do teatro, sem operação nem unidade selecionada
    fireEvent(svg, new MouseEvent("pointerdown", { clientX: 950, clientY: 440, bubbles: true }));
    expect(screen.queryByTestId("selected-unit")).not.toBeInTheDocument();
  });

  it("teclado: Z soma uma unidade, 1 escolhe a base e ENTER envia a tropa", () => {
    stubStageRect();
    render(
      <ProfileProvider>
        <BattleScreen />
      </ProfileProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: /Iniciar operação/ }));

    const svg = document.querySelector("svg[viewBox]")!;
    // Z = primeira carta equipada (Fuzileiros); 1 = base principal
    fireEvent.keyDown(window, { key: "z" });
    fireEvent.keyDown(window, { key: "1" });
    openCommands();
    expect(screen.getByText(/Toque no mapa para enviar/)).toBeInTheDocument();

    // ENTER também confirma (envia para o destino já apontado) — mas aqui o clique
    // no mapa já dispara o envio, então ENTER serve de atalho redundante.
    fireEvent(
      svg,
      new MouseEvent("pointerdown", { ...worldToClient(20, WORLD_H / 2), bubbles: true }),
    );
    fireEvent.keyDown(window, { key: "Enter" });

    openHud();
    fireEvent.click(screen.getByRole("button", { name: /Relatório/ }));
    expect(screen.getByText(/Brasil envia Fuzileiros/)).toBeInTheDocument();
  });

  it("clicar num inimigo manda a unidade selecionada atacá-lo", () => {
    stubStageRect();
    render(
      <ProfileProvider>
        <BattleScreen />
      </ProfileProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: /Iniciar operação/ }));
    openDeck();
    const svg = document.querySelector("svg[viewBox]")!;

    // envia a força aliada (nasce na base azul, no canto noroeste) — clique no mapa já envia
    const fuz = screen.getByRole("button", { name: /Fuzileiros/ }) as HTMLButtonElement;
    fireEvent.click(fuz);
    fireEvent(
      svg,
      new MouseEvent("pointerdown", {
        ...worldToClient(spreadX(50), deepenY(40)),
        bubbles: true,
      }),
    );
    // seleciona a unidade recém-enviada (nasce na base azul, canto noroeste)
    fireEvent(
      svg,
      new MouseEvent("pointerdown", { ...worldToClient(spreadX(12), deepenY(9)), bubbles: true }),
    );
    openCommands();
    expect(screen.getByTestId("selected-unit")).toBeInTheDocument();

    // clique no teatro distante: o motor recebe a ordem de movimento/ataque
    fireEvent(
      svg,
      new MouseEvent("pointerdown", {
        ...worldToClient(spreadX(70), deepenY(40)),
        bubbles: true,
      }),
    );
    openHud();
    fireEvent.click(screen.getByRole("button", { name: /Relatório/ }));
    expect(screen.getByText(/reposiciona/i)).toBeInTheDocument();
  });

  it("desenha o inimigo com o modelo real (não um ponto cinza) e ampliado", () => {
    const config = buildBattleConfig({
      nation: defaultNation,
      mission: missionById("m-apagao"),
      deck: startingDeck,
      commander: commanders[0]!,
      doctrine: commanders[0]!.doctrine,
      seed: 3,
    });
    const state = createBattle(config);
    state.red.command = 999;
    state.red.deck.hand[0] = { cardId: "inf-fuzileiros", ready: true };
    deploy(state, "red", "inf-fuzileiros", 50, WORLD_H / 2, { x: 50, y: WORLD_H / 2 });
    const redUnit = state.red.units.find((u) => u.alive && u.cardId === "inf-fuzileiros");
    if (redUnit) {
      redUnit.x = 60;
      redUnit.y = WORLD_H / 2;
    }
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
    const svg = container.querySelector("svg")!;
    // O glifo do inimigo usa o modelo real e mantém escala de leitura no macro
    // (pequena de propósito: visão estratégica, não close de personagem).
    const scaled = [...svg.querySelectorAll("g[transform]")].some((g) =>
      /scale\((?:0\.[3-9]|[1-9])(?:\.[0-9]+)?\)/.test(g.getAttribute("transform") ?? ""),
    );
    expect(scaled).toBe(true);
    // E não é mais um ponto cinza: o inimigo é desenhado com o MODELO real da carta
    // (o glifo carrega data-model, identificando a unidade em campo).
    expect(svg.querySelector('[data-model="soldado-fuzil"]')).toBeTruthy();
    expect(svg.querySelector('[data-side="red"]')).toBeTruthy();
  });

  it("não desenha o aro de veterania em unidades inimigas (só nas próprias)", () => {
    const config = buildBattleConfig({
      nation: defaultNation,
      mission: missionById("m-apagao"),
      deck: startingDeck,
      commander: commanders[0]!,
      doctrine: commanders[0]!.doctrine,
      seed: 11,
    });
    const state = createBattle(config);
    // Uma unidade de cada lado com nível > 1 (a patente que desenhava o aro).
    // O vermelho só tem tropa depois de desdobrar: colocamos uma em campo.
    state.red.command = 999;
    state.red.deck.hand[0] = { cardId: "inf-fuzileiros", ready: true };
    deploy(state, "red", "inf-fuzileiros", 150, 46);
    const ally = state.blue.units.find((u) => u.alive)!;
    const enemy = state.red.units.find((u) => u.alive)!;
    ally.level = 5;
    enemy.level = 5;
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
    const svg = container.querySelector("svg")!;
    const ringOn = (side: string) => {
      const glyph = svg.querySelector(`[data-side="${side}"]`);
      if (!glyph) return false;
      return [...glyph.querySelectorAll("circle")].some(
        (c) => c.getAttribute("stroke-width") === "0.5",
      );
    };
    // Nível 5 → strokeWidth 0.3 + min(0.5, 5*0.04)=0.2 → 0.5. O aro só existe no azul.
    expect(ringOn("blue")).toBe(true);
    expect(ringOn("red")).toBe(false);
  });

  it("rótulo de território neutro usa branco SEM chroma (sem franja magenta)", () => {
    const config = buildBattleConfig({
      nation: defaultNation,
      mission: missionById("m-apagao"),
      deck: startingDeck,
      commander: commanders[0]!,
      doctrine: commanders[0]!.doctrine,
      seed: 13,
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
    const svg = container.querySelector("svg")!;
    // Um território neutro tem o nome desenhado em branco NEUTRO: `oklch(1 1 1)`
    // (chroma 1) era rosa saturado e produzia o artefato magenta no campo.
    const labels = [...svg.querySelectorAll("text")].filter((t) =>
      /^[A-ZÀ-Ú ]{3,}$/.test((t.textContent ?? "").trim()),
    );
    expect(labels.length).toBeGreaterThan(0);
    for (const l of labels) {
      expect(l.getAttribute("fill") ?? "").not.toMatch(/oklch\(1 1 1/);
    }
  });

  it("território dominado hasteia a torre de bandeira do dono", () => {
    const config = buildBattleConfig({
      nation: defaultNation,
      mission: missionById("m-apagao"),
      deck: startingDeck,
      commander: commanders[0]!,
      doctrine: commanders[0]!.doctrine,
      seed: 17,
    });
    const state = createBattle(config);
    const owned = state.territories[0]!;
    owned.owner = "blue";
    const neutral = state.territories.find((t) => t.owner === "neutro");
    expect(neutral).toBeDefined();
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
    const svg = container.querySelector("svg")!;
    // Território com dono ergue a torre; território neutro não.
    expect(svg.querySelector(`[data-testid="territory-flag-${owned.id}"]`)).toBeTruthy();
    expect(svg.querySelector(`[data-testid="territory-flag-${neutral!.id}"]`)).toBeNull();
    // A bandeira carrega o número da força somada das tropas do território.
    expect(svg.querySelector(`[data-testid="territory-force-${owned.id}"]`)).toBeTruthy();
  });

  it("território dominado desenha cerca e o minimapa foi removido da interface", () => {
    const config = buildBattleConfig({
      nation: defaultNation,
      mission: missionById("m-apagao"),
      deck: startingDeck,
      commander: commanders[0]!,
      doctrine: commanders[0]!.doctrine,
      seed: 19,
    });
    const state = createBattle(config);
    const owned = state.territories[0]!;
    owned.owner = "blue";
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
    const fence = container.querySelector(`[data-testid="territory-fence-${owned.id}"]`)!;
    expect(fence).toBeTruthy();
    expect(fence.querySelectorAll("line").length).toBe(18);
    // A captura inimiga abre brechas: com 100% de progresso a cerca some por inteiro.
    owned.progress.red = 100;
    const { container: breached } = render(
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
    const broken = breached.querySelector(`[data-testid="territory-fence-${owned.id}"]`)!;
    expect(broken.querySelectorAll("line").length).toBe(0);
    expect(screen.queryAllByTestId("battle-minimap").length).toBe(0);
  });

  it("menu contextual de mandatos comanda a tropa e produz no canteiro", () => {
    const config = buildBattleConfig({
      nation: defaultNation,
      mission: missionById("m-apagao"),
      deck: startingDeck,
      commander: commanders[0]!,
      doctrine: commanders[0]!.doctrine,
      seed: 23,
    });
    const state = createBattle(config);
    state.territories[0]!.owner = "blue";
    state.blue.command = 999;
    state.blue.deck.hand[0] = { cardId: "inf-engenheiro", ready: true };
    expect(deploy(state, "blue", "inf-engenheiro", 50, 20)).toBe(true);
    const eng = state.blue.units.find((u) => u.alive && u.cardId === "inf-engenheiro")!;
    // Um segundo membro no MESMO pelotão: o menu oferece descer ao indivíduo.
    state.blue.units.push({ ...eng, id: `${eng.id}-mate`, x: eng.x + 2 });
    render(
      <BattleArena
        state={state}
        selectedUnitId={eng.id}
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
    expect(screen.getByTestId("troop-mandates")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Escoltar chanceler/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Recuar/ }));
    expect(eng.order).toBe("recuar");
    fireEvent.click(screen.getByTitle(/Fuzileiros/));
    expect(eng.prodQueue).toContain("inf-fuzileiros");
    expect(eng.prodTerritoryId).toBe(state.territories[0]!.id);
    // O segundo clique no membro desce ao indivíduo; o botão devolve o comando à tropa.
    fireEvent.click(screen.getByRole("button", { name: /Comandar só este/ }));
    expect(screen.getByText(/indivíduo/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Comandar a tropa/ })).toBeInTheDocument();
  });

  it("desenha o teatro com câmera em perspectiva alinhada, sem mudar a lógica", () => {
    const config = buildBattleConfig({
      nation: defaultNation,
      mission: missionById("m-apagao"),
      deck: startingDeck,
      commander: commanders[0]!,
      doctrine: commanders[0]!.doctrine,
      seed: 5,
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
    const stage = container.querySelector('[data-testid="battle-stage"]') as HTMLElement;
    expect(stage).toBeTruthy();
    const svg = container.querySelector("svg")!;
    // A câmera vira uma matriz 2D no GRUPO da cena: a mesa é vista em diagonal (giro no
    // plano + inclinação achatada em Y). Não usamos `matrix3d`/`perspective()`/`rotateX`
    // no <svg>, que rasterizavam o mapa em baixa resolução e recortavam a cena num
    // retângulo flutuante.
    const style = svg.getAttribute("style") ?? "";
    const scene = svg.querySelector("g[transform]");
    const matrix = scene?.getAttribute("transform") ?? "";
    expect(matrix).toMatch(/^matrix\(/);
    expect(style).not.toMatch(/matrix3d\(/);
    expect(style).not.toMatch(/perspective\(/);
    expect(style).not.toMatch(/rotateX\(/);
    // a cena vive num grupo em espaço de mundo (a transformação foi para o grupo)
    expect(scene).toBeTruthy();
    // o mapeamento palco↔mundo é inverso exato (o toque cai onde o jogador aponta)
    for (const [wx, wy] of [
      [8, 23],
      [50, 10],
      [92, 40],
    ] as const) {
      const s = worldToScreen(wx, wy, 960, 540, "aerial");
      const back = screenToWorld(s.x, s.y, 960, 540, "aerial");
      expect(back.x).toBeCloseTo(wx, 6);
      expect(back.y).toBeCloseTo(wy, 6);
    }
  });

  // A câmera usa COVER: o campo cobre a área visível de fora a fora, mesmo que a
  // projeção transborde o palco na outra dimensão. É o que elimina as faixas cinzas em
  // qualquer proporção. A escala continua UNIFORME (nada esticado).
  it("a câmera cobre o palco sem deformar (cover) e reserva a faixa do HUD", () => {
    const sizes = [
      [1440, 699, "landscape"],
      [1280, 519, "landscape"],
      [390, 641, "portrait"],
      [390, 780, "portrait"],
      [844, 390, "landscape"],
      [1920, 900, "landscape"],
    ] as const;
    for (const [w, h, orient] of sizes) {
      expect(orientationFor(w, h)).toBe(orient);
      const cam = cameraFor(w, h);
      const corners = [
        [0, 0],
        [WORLD_W, 0],
        [0, WORLD_H],
        [WORLD_W, WORLD_H],
      ] as const;
      const pts = corners.map(([wx, wy]) => worldToScreen(wx, wy, w, h));
      const xs = pts.map((p) => p.x);
      const ys = pts.map((p) => p.y);
      const wpx = Math.max(...xs) - Math.min(...xs);
      const hpx = Math.max(...ys) - Math.min(...ys);
      const visTop = HUD_TOP_INSET;
      const visBottom = Math.max(visTop + 1, h - FIELD_BOTTOM_PAD);
      const visH = visBottom - visTop;
      // COVER: o mundo cobre a área visível; pode transbordar (corte) na outra dimensão.
      expect(Math.min(...xs)).toBeLessThanOrEqual(0.5);
      expect(Math.max(...xs)).toBeGreaterThanOrEqual(w - 0.5);
      expect(Math.min(...ys)).toBeLessThanOrEqual(visTop + 0.5);
      expect(Math.max(...ys)).toBeGreaterThanOrEqual(visBottom - 0.5);
      expect(wpx).toBeGreaterThanOrEqual(w * 0.99);
      expect(hpx).toBeGreaterThanOrEqual(visH * 0.99);
      // Escala uniforme: as colunas da matriz têm o mesmo comprimento (sem esticar).
      expect(Math.hypot(cam.a, cam.b)).toBeCloseTo(Math.hypot(cam.c, cam.d), 5);
      expect(cam.orientation).toBe(orient);
      // A mesa é sempre inclinada (perspectiva), em qualquer tela.
      expect(cam.tiltDeg).toBeGreaterThan(0);
      // Em paisagem o eixo de progressão é horizontal (projeta mais largo que alto);
      // em retrato ele gira 90° e a projeção fica mais alta que larga.
      if (orient === "landscape") expect(wpx).toBeGreaterThan(hpx);
      else expect(hpx).toBeGreaterThan(wpx);
    }
  });

  it("foco da câmera aproxima no ponto e recorta o mapa", () => {
    const w = 1000;
    const h = 600;
    const fx = WORLD_W / 2;
    const fy = WORLD_H / 2;
    const cam = cameraFor(w, h, "aerial", { x: fx, y: fy, zoom: 2 });
    const center = projectPoint(cam, fx, fy);
    // O ponto focado fica no centro da ÁREA VISÍVEL (abaixo do HUD).
    expect(center.x).toBeCloseTo(w / 2, 0);
    expect(center.y).toBeCloseTo(HUD_TOP_INSET + (h - FIELD_BOTTOM_PAD - HUD_TOP_INSET) / 2, 0);
    // Com zoom 2 os cantos saem do palco: a câmera recorta o teatro.
    const corners = [
      [0, 0],
      [WORLD_W, 0],
      [0, WORLD_H],
      [WORLD_W, WORLD_H],
    ] as const;
    const xs = corners.map(([x, y]) => projectPoint(cam, x, y).x);
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(w);
  });

  // A janela TÍPICA de desktop (16:9/2:1) é preenchida de fora a fora — sem faixa vazia nas
  // laterais. Regressão: com inclinação baixa demais a projeção ficava mais ESTREITA que a
  // janela e sobrava uma tira de chão morto à esquerda e à direita do teatro.
  it("o campo preenche a janela típica em largura E altura (sem faixa lateral)", () => {
    const sizes = [
      [1920, 953],
      [1600, 800],
      [1440, 699],
      [1200, 600],
      // telas LARGAS (razão ≥ 2.6): a inclinação adaptativa precisa continuar enchendo a
      // largura — antes sobrava faixa nas duas pontas.
      [1600, 520],
      [1366, 600],
    ] as const;
    for (const [w, h] of sizes) {
      const pts = (
        [
          [0, 0],
          [WORLD_W, 0],
          [0, WORLD_H],
          [WORLD_W, WORLD_H],
        ] as const
      ).map(([x, y]) => worldToScreen(x, y, w, h));
      const xs = pts.map((p) => p.x);
      const ys = pts.map((p) => p.y);
      const wpx = Math.max(...xs) - Math.min(...xs);
      const hpx = Math.max(...ys) - Math.min(...ys);
      const visH = Math.max(1, h - HUD_TOP_INSET - FIELD_BOTTOM_PAD);
      expect(wpx / w, `largura em ${w}×${h}`).toBeGreaterThan(0.9);
      expect(hpx / visH, `altura em ${w}×${h}`).toBeGreaterThan(0.9);
      // Sem faixa morta nas pontas: as sobras laterais são mínimas (bem abaixo de 5% cada).
      expect(Math.min(...xs), `sobra esquerda em ${w}×${h}`).toBeLessThan(w * 0.05);
      expect(w - Math.max(...xs), `sobra direita em ${w}×${h}`).toBeLessThan(w * 0.05);
    }
  });

  // No CELULAR em pé o campo gira 90°: a progressão (mundo +x) corre de BAIXO para
  // CIMA. A base aliada fica embaixo, a inimiga em cima, e o campo largo preenche a
  // tela alta sem as faixas laterais que o encaixe "deitado" deixava.
  it("em retrato o campo gira e a progressão corre de baixo para cima", () => {
    const w = 390;
    const h = 844;
    const azul = worldToScreen(spreadX(8), WORLD_H / 2, w, h);
    const verm = worldToScreen(spreadX(92), WORLD_H / 2, w, h);
    // Aliada EMBAIXO, inimiga EM CIMA (a progressão sobe na tela).
    expect(azul.y).toBeGreaterThan(verm.y);
    // Mesma coluna: as duas bases ficam no eixo vertical da tela.
    expect(Math.abs(azul.x - verm.x)).toBeLessThan(w * 0.02);
    // O campo gira: a projeção fica mais ALTA que larga (eixo de progressão vertical).
    const corners = [
      [0, 0],
      [WORLD_W, 0],
      [0, WORLD_H],
      [WORLD_W, WORLD_H],
    ] as const;
    const pts = corners.map(([wx, wy]) => worldToScreen(wx, wy, w, h));
    const xs = pts.map((p) => p.x);
    const ys = pts.map((p) => p.y);
    const wpx = Math.max(...xs) - Math.min(...xs);
    const hpx = Math.max(...ys) - Math.min(...ys);
    expect(hpx).toBeGreaterThan(wpx);
    // COVER: preenche a largura e a altura visível; pode cortar as pontas do eixo.
    expect(Math.min(...xs)).toBeLessThanOrEqual(0.5);
    expect(Math.max(...xs)).toBeGreaterThanOrEqual(w - 0.5);
    expect(Math.min(...ys)).toBeLessThanOrEqual(HUD_TOP_INSET + 0.5);
    expect(Math.max(...ys)).toBeGreaterThanOrEqual(h - FIELD_BOTTOM_PAD - 0.5);
  });
});

describe("defesas de terreno no teatro", () => {
  it("desenha o campo minado e o ninho de metralhadora", () => {
    const config = buildBattleConfig({
      nation: defaultNation,
      mission: missionById("m-apagao"),
      deck: startingDeck,
      commander: commanders[0]!,
      doctrine: commanders[0]!.doctrine,
      seed: 17,
    });
    const state = createBattle(config);
    state.zones.push({
      id: "z-minas",
      kind: "minas",
      side: "blue",
      x: 100,
      y: WORLD_H / 2,
      radius: 6,
      remaining: 30,
      magnitude: 55,
    });
    state.blue.command = 999;
    state.blue.deck.hand[0] = { cardId: "sup-ninho", ready: true };
    deploy(state, "blue", "sup-ninho", 112, WORLD_H / 2);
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
    expect(screen.getByTestId("zone-minas")).toBeInTheDocument();
    expect(screen.getByTestId("structure-ninho")).toBeInTheDocument();
  });
});
