import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { GameButton } from "@/components/game/shell";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { BattleArena } from "./BattleArena";
import { AiCommanderPanel, BattleLogPanel } from "./BattlePanels";
import { BattlePrep } from "./BattlePrep";
import { BattleJoystick } from "./BattleJoystick";
import { ChancellorPanel } from "./ChancellorPanel";
import { HeroCard } from "./HeroCard";
import { NationFlag } from "./NationFlag";
import { BattleResultScreen } from "./BattleResult";
import { BattleTopBar, ObjectiveStrip } from "./BattleTopBar";
import {
  CommandBar,
  CARD_KEYS,
  DeckCarousel,
  OperationBar,
  OrderBar,
  SelectedUnitStrip,
} from "./BattleHud";
import { launchBases } from "@/game/battle/engine";
import { sideForce, unitForce } from "@/game/battle/force";
import {
  buildBattleConfig,
  chapterMission,
  chapterNumberForMission,
  consequencesOf,
  enemyScalingForChapter,
  missionById,
  type MissionDef,
} from "@/game/battle/missions";
import { useBattle, type UseBattle } from "@/game/battle/useBattle";
import { useBattleAudio } from "@/game/battle/useBattleAudio";
import { isAudioMuted, primeAudio, setAudioMuted } from "@/game/battle/audio";
import type {
  BattleConfig,
  BattleResult,
  BattleState,
  ChancellorWeaponId,
  Commander,
  DeployTarget,
  Doctrine,
  Order,
  Side,
} from "@/game/battle/types";
import { modsFromAccessories, type Difficulty } from "@/game/progress/catalog";
import { activeAccessories, cardLevelsForDeck, type ProfileState } from "@/game/progress/profile";
import { useProfile } from "@/game/progress/store";
import { CHANCELLOR_WEAPONS, HERO_GRENADE, trackedChancellorSide } from "@/game/battle/chancellor";
import { chancellorLoadoutFor } from "@/game/progress/profile";

type Phase = "preparacao" | "batalha" | "resultado";

interface Setup {
  mission: MissionDef;
  deck: string[];
  commander: Commander;
  doctrine: Doctrine;
  difficulty: Difficulty;
}

const MIN_MATCH_SECONDS = 15 * 60;
const MAX_MATCH_SECONDS = 30 * 60;
const UNIT_SPEED_SCALE = 0.55;

/** Partidas curtas de missão viram 15–30 min; o ritmo de marcha é global e não
 *  depende do modo de câmera. */
export function normalizeBattleConfig(config: BattleConfig): BattleConfig {
  const raw = config.duration > 0 ? config.duration : MIN_MATCH_SECONDS;
  const scaled = raw < MIN_MATCH_SECONDS ? raw * 3 : raw;
  return {
    ...config,
    duration: Math.round(Math.max(MIN_MATCH_SECONDS, Math.min(MAX_MATCH_SECONDS, scaled))),
    unitSpeedScale: config.unitSpeedScale ?? UNIT_SPEED_SCALE,
    operationalGateSeconds: config.operationalGateSeconds ?? MIN_MATCH_SECONDS,
  };
}

/** Tela cheia automática: chamada no clique de "Iniciar operação" (gesto do usuário). */
function enterBattleFullscreen(): void {
  if (typeof document === "undefined") return;
  if (document.fullscreenElement) return;
  try {
    const result = document.documentElement.requestFullscreen?.();
    if (result) void result.catch(() => {});
  } catch {
    /* navegador bloqueou: o botão de tela cheia continua disponível */
  }
}

export interface BattleScreenProps {
  initialMissionId?: string | undefined;
  initialDifficulty?: Difficulty | undefined;
  /** Chamado quando a batalha termina (modo campanha). Devolve a recompensa concedida. */
  onComplete?: ((result: BattleResult, difficulty: Difficulty) => void) | undefined;
  /** Rótulo mostrado na tela de preparação ("Campanha", "Treino", "PvP"). */
  modeLabel?: string | undefined;
  /** Esconde o seletor de missão (modo PvP usa config própria). */
  hidePrep?: boolean | undefined;
  /** Configuração pronta (PvP). Quando presente, pula a preparação. */
  presetConfig?: BattleConfig | undefined;
  onExit?: (() => void) | undefined;
}

export function BattleScreen(props: BattleScreenProps) {
  const { profile, completeChapter } = useProfile();
  const [phase, setPhase] = useState<Phase>(props.presetConfig ? "batalha" : "preparacao");
  const [setup, setSetup] = useState<Setup | null>(null);
  const [awarded, setAwarded] = useState(false);
  // Cada nova tentativa ("Repetir operação") remonta a batalha viva com um novo id,
  // reiniciando estado/tempo. Sem isso o botão não fazia nada.
  const [runId, setRunId] = useState(0);

  // Em campanha/PvP a batalha pode abrir sem passar pela preparação; o primeiro
  // toque/tecla entra em tela cheia (o navegador exige um gesto).
  useEffect(() => {
    if (phase !== "batalha") return;
    enterBattleFullscreen();
    const onFirst = () => enterBattleFullscreen();
    window.addEventListener("pointerdown", onFirst, { once: true });
    return () => window.removeEventListener("pointerdown", onFirst);
  }, [phase]);

  const config: BattleConfig | null = useMemo(() => {
    if (props.presetConfig) return normalizeBattleConfig(props.presetConfig);
    if (!setup) return null;
    const mods = modsFromAccessories(activeAccessories(profile));
    const chapterNumber = chapterNumberForMission(setup.mission.id) ?? 1;
    const scale = enemyScalingForChapter(chapterNumber);
    return normalizeBattleConfig({
      ...buildBattleConfig({
      nation: profile.nation,
      mission: setup.mission,
      chapterNumber,
      deck: setup.deck,
      commander: setup.commander,
      doctrine: setup.doctrine,
      mods,
      cardLevels: cardLevelsForDeck(profile),
      // O chanceler do jogador (identidade + equipamento) vale também no treino.
      hero: chancellorLoadoutFor(profile),
      aiDifficulty: scale.aiDifficulty,
      seed: hashSeed(`${setup.mission.id}:${setup.deck.join(",")}:${chapterNumber}`),
      // Efetivo: os dois chanceleres entram com 500 soldados; cada envio gasta homens.
      troopRules: true,
      }),
      // Cada carta leva um engenheiro: a tropa constrói o canteiro e produz.
      engineerLeaders: true,
      // Encontro imediato: a IA parte do bloco 5 rumo ao centro desde o início.
      aiOpeningSeconds: 0,
      // Marcha entre blocos custa ~2 min; dentro do bloco a velocidade é tática.
      strategicMarchScale: 0.08,
    });
  }, [setup, props.presetConfig, profile]);

  // Dificuldade efetiva: no modo preparação vem do Setup; no modo campanha/PvP
  // (presetConfig) ela vive na própria config — antes `setup` era null e o
  // registro de conclusão nunca acontecia, travando o avanço da campanha.
  const effectiveDifficulty: Difficulty =
    setup?.difficulty ?? props.initialDifficulty ?? "veterano";

  const handleComplete = useCallback(
    (result: BattleResult) => {
      if (awarded) return;
      setAwarded(true);
      if (props.onComplete) props.onComplete(result, effectiveDifficulty);
      else
        completeChapter({
          chapterId: chapterIdFor(result.configId),
          result,
          difficulty: effectiveDifficulty,
        });
    },
    [awarded, props, effectiveDifficulty, completeChapter],
  );

  if (phase === "preparacao" || !config) {
    return (
      <div className="flex h-full min-h-0 flex-col gap-3">
        {props.modeLabel && (
          <p className="shrink-0 label-mono text-primary">Modo · {props.modeLabel}</p>
        )}
        <BattlePrep
          profile={profile}
          initialMissionId={props.initialMissionId}
          initialDifficulty={props.initialDifficulty}
          onExit={props.onExit}
          onStart={(s) => {
            enterBattleFullscreen();
            setSetup(s);
            setPhase("batalha");
          }}
        />
      </div>
    );
  }

  return (
    <LiveBattle
      key={`${config.id}-${config.seed}-${runId}`}
      config={config}
      llmCommander={effectiveDifficulty === "llm"}
      onComplete={handleComplete}
      onReplay={() => {
        setAwarded(false);
        setRunId((n) => n + 1);
        setPhase("batalha");
      }}
      onNewMission={
        props.presetConfig
          ? undefined
          : () => {
              setSetup(null);
              setPhase("preparacao");
            }
      }
      onExit={props.onExit}
    />
  );
}

interface LiveProps {
  config: BattleConfig;
  /** Lado controlado por este cliente. No PvP online: host=blue, convidado=red. */
  localSide?: Side | undefined;
  llmCommander?: boolean;
  onComplete: (result: BattleResult) => void;
  onReplay: () => void;
  onNewMission?: (() => void) | undefined;
  onExit?: (() => void) | undefined;
}

/** Fonte da batalha: de onde vêm estado e comandos. A mesma view serve para a batalha
 *  LOCAL (IA no mesmo aparelho) e para a batalha ONLINE (lockstep PvP em tempo real). */
export interface BattleSource {
  useBattle: () => UseBattle;
}

export interface BattleViewProps {
  config: BattleConfig;
  /** De onde vêm estado e comandos (local ou online). */
  source: BattleSource;
  /** Lado controlado por este cliente. No PvP online: host=blue, convidado=red. */
  localSide?: Side | undefined;
  onComplete: (result: BattleResult) => void;
  onReplay: () => void;
  onNewMission?: (() => void) | undefined;
  onExit?: (() => void) | undefined;
}

/** Batalha LOCAL: a IA roda no mesmo aparelho (campanha, treino, PvP assíncrono). */
export function LiveBattle({
  config,
  localSide = "blue",
  llmCommander,
  onComplete,
  onReplay,
  onNewMission,
  onExit,
}: LiveProps) {
  const source = useMemo<BattleSource>(
    () => ({ useBattle: () => useBattle(config, { llmCommander, localSide }) }),

    [config, llmCommander, localSide],
  );
  return (
    <BattleView
      config={config}
      source={source}
      localSide={localSide}
      onComplete={onComplete}
      onReplay={onReplay}
      onNewMission={onNewMission}
      onExit={onExit}
    />
  );
}

export function BattleView({
  config,
  source,
  localSide = "blue",
  onComplete,
  onReplay,
  onNewMission,
  onExit,
}: BattleViewProps) {
  const battle = source.useBattle();
  const { state, result } = battle;
  // O lado local manda na interface: comandante, base, mão de cartas e herói vêm do
  // lado do jogador; o "inimigo" é sempre o oposto.
  const me: Side = localSide;
  const enemy: Side = me === "blue" ? "red" : "blue";
  // Som de combate ligado aos eventos REAIS do motor (explosão/impacto/disparo).
  const [soundOn, setSoundOn] = useState(() => !isAudioMuted());
  // Tela cheia REAL (Fullscreen API): o botão expande o documento, para a arena tomar o
  // monitor inteiro. Se o navegador bloquear, o clique simplesmente não faz nada.
  const [fullscreen, setFullscreen] = useState(false);
  useEffect(() => {
    const onChange = () => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);
  const toggleFullscreen = useCallback(() => {
    if (typeof document === "undefined") return;
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen?.();
  }, []);
  // CÂMERA: uma única linguagem 2D. O mapa abre aproximado no setor do chanceler e
  // o jogador arrasta/usa a roda para explorar; não existe mais a mesa 3D.
  useBattleAudio(state, soundOn && !battle.paused);
  // Seleção da OPERAÇÃO: quantas unidades de cada carta (1 clique = +1). O envio é
  // em lote, de uma base escolhida para um destino clicado. Nada de mão rotativa.
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [originId, setOriginId] = useState<string | null>(null);
  const [destination, setDestination] = useState<{
    x: number;
    y: number;
    target?: DeployTarget;
  } | null>(null);
  const [selectedUnitId, setSelectedUnitId] = useState<string | null>(null);
  const [commandMode, setCommandMode] = useState<"tropas" | "chanceler">("tropas");
  const [grenadeMode, setGrenadeMode] = useState(false);
  const [showReport, setShowReport] = useState(false);
  const [confirmExit, setConfirmExit] = useState(false);
  // O campo começa limpo: o jogador abre o baralho ou os comandos quando precisa.
  const [dockPanel, setDockPanel] = useState<"deck" | "commands" | null>(null);
  const [hudOpen, setHudOpen] = useState(false);
  // MICRO = o mesmo mapa 2D aproximado no setor do chanceler. O HUD e o dock saem
  // de cena até o jogador voltar ao comando macro.
  const completedRef = useRef(false);

  useEffect(() => {
    completedRef.current = false;
  }, [config.id, config.seed]);

  useEffect(() => {
    if (result && !completedRef.current) {
      completedRef.current = true;
      onComplete(result);
    }
  }, [result, onComplete]);

  // Bases de lançamento aliadas (base principal + bases avançadas operacionais), na
  // ordem de conquista. A numeração 1-6 do HUD e das teclas segue esta lista.
  //
  // `state` é um objeto MUTÁVEL cuja referência nunca muda entre quadros: usar `state`
  // como dependência do useMemo congela a lista para sempre (as bases 2, 3… jamais
  // apareciam). A chave de memo é derivada do conteúdo que importa — quais bases de
  // lançamento existem e em que ordem — recalculada a cada render.
  const baseKey = state.structures
    .filter(
      (s) =>
        s.alive &&
        s.side === me &&
        (s.kind === "base-principal" || (s.kind === "base-avancada" && !s.underConstruction)),
    )
    .map((s) => s.id)
    .join(",");
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `state` é mutável; `baseKey` cobre o que muda.
  const bases = useMemo(() => launchBases(state, me), [baseKey]);
  const baseLabels = useMemo(() => {
    const labels: Record<string, number> = {};
    bases.forEach((b, i) => (labels[b.id] = i + 1));
    return labels;
  }, [bases]);

  const totalUnits = useMemo(() => Object.values(counts).reduce((a, n) => a + n, 0), [counts]);
  const troopMode = state[me].troopCap > 0;
  const spent = useMemo(
    () => Object.entries(counts).reduce((a, [id, n]) => a + battle.costOf(id) * n, 0),
    [counts, battle],
  );
  const menSpent = useMemo(
    () => Object.entries(counts).reduce((a, [id, n]) => a + battle.menOf(id) * n, 0),
    [counts, battle],
  );
  const operationActive = totalUnits > 0;

  const clearSelection = useCallback(() => {
    setCounts({});
    setDestination(null);
  }, []);

  const addCard = useCallback(
    (cardId: string) => {
      if (troopMode) {
        const men = battle.menOf(cardId);
        if (state[me].troops - menSpent < men) {
          toast.error("Efetivo insuficiente para esta carta.");
          return;
        }
      } else {
        const cost = battle.costOf(cardId);
        if (state[me].command - spent < cost) {
          toast.error("Sov insuficiente para esta carta.");
          return;
        }
      }
      // Primeira carta da operação: a origem padrão é a base principal (nº 1).
      setOriginId((o) => o ?? bases[0]?.id ?? null);
      setCounts((cur) => ({ ...cur, [cardId]: (cur[cardId] ?? 0) + 1 }));
    },
    [battle, state, me, spent, menSpent, troopMode, bases],
  );

  const removeCard = useCallback((cardId: string) => {
    setCounts((cur) => {
      const n = cur[cardId] ?? 0;
      if (n <= 1) {
        const { [cardId]: _drop, ...rest } = cur;
        return rest;
      }
      return { ...cur, [cardId]: n - 1 };
    });
  }, []);

  const handleSend = useCallback(
    (dest?: { x: number; y: number; target?: DeployTarget }) => {
      if (totalUnits === 0) return;
      const at = dest ?? destination;
      if (!at) {
        toast.error("Toque no mapa para definir o destino da tropa.");
        return;
      }
      const requests = Object.entries(counts)
        .filter(([, n]) => n > 0)
        .map(([cardId, count]) => ({ cardId, count }));
      const res = battle.sendBatch(requests, at.x, at.y, originId ?? undefined, at.target);
      if (!res.ok) {
        toast.error(res.error ?? "Envio recusado.");
        return;
      }
      clearSelection();
    },
    [battle, counts, destination, originId, totalUnits, clearSelection],
  );

  // ARRASTAR CARTA → MAPA: envia UMA unidade daquela carta para o ponto solto. É o atalho
  // direto para quem joga no PC; no celular o fluxo de toque (carta → mapa) continua.
  const handleDropCard = useCallback(
    (cardId: string, x: number, y: number, target?: DeployTarget) => {
      const origin = originId ?? bases[0]?.id;
      const res = battle.sendBatch([{ cardId, count: 1 }], x, y, origin, target);
      if (!res.ok) {
        toast.error(res.error ?? "Envio recusado.");
        return;
      }
      if (origin) setOriginId(origin);
    },
    [battle, bases, originId],
  );

  // CHANCELER em campo (aliado): habilita o CONTROLE DIRETO (setas no PC, analógico no
  // celular). Sem ele em campo, não há volante para dirigir.
  const localHero = state[me].units.find((u) => u.hero && u.alive) ?? null;
  useEffect(() => {
    if (!localHero && commandMode === "chanceler") {
      setCommandMode("tropas");
      setGrenadeMode(false);
    }
  }, [localHero, commandMode]);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const hudRef = useRef<HTMLDivElement | null>(null);
  const [hudTopInset, setHudTopInset] = useState(116);
  useEffect(() => {
    const el = hudRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const measure = () => setHudTopInset(Math.max(0, Math.round(el.getBoundingClientRect().height)));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [hudOpen]);
  // O vetor chega no espaço da TELA (o dedo empurra "para cima" na tela). Em retrato o
  // campo gira 90° (a progressão mundo +x corre de baixo para cima), então o vetor é
  // convertido para o espaço do mundo antes de chegar ao motor — senão "para cima" no
  // analógico moveria o chanceler para o lado.
  const drive = useCallback(
    (dx: number, dy: number) => {
      if (!localHero || commandMode !== "chanceler") return;
      const rect = stageRef.current?.getBoundingClientRect();
      const portrait = rect ? rect.height > rect.width : false;
      const worldDx = portrait ? -dy : dx;
      const worldDy = portrait ? dx : dy;
      battle.driveUnit(localHero.id, worldDx, worldDy);
    },
    [battle, localHero, commandMode],
  );

  // O modo chanceler dirige o herói direto, mesmo que o comando tático esteja em "tropas".
  const driveHero = useCallback(
    (dx: number, dy: number) => {
      if (!localHero) return;
      const rect = stageRef.current?.getBoundingClientRect();
      const portrait = rect ? rect.height > rect.width : false;
      battle.driveUnit(localHero.id, portrait ? -dy : dx, portrait ? dx : dy);
    },
    [battle, localHero],
  );

  const switchCommandMode = useCallback(
    (mode: "tropas" | "chanceler") => {
      if (mode === "chanceler" && !localHero) return;
      setCommandMode(mode);
      setGrenadeMode(false);
      if (mode === "chanceler") {
        clearSelection();
        setSelectedUnitId(null);
      } else if (localHero) {
        battle.driveUnit(localHero.id, 0, 0);
      }
    },
    [battle, clearSelection, localHero],
  );

  const handleHeroWeapon = useCallback(
    (weaponId: ChancellorWeaponId) => {
      if (!localHero) return;
      if (!battle.setHeroWeapon(localHero.id, weaponId)) {
        toast.error("Chanceler fora de campo.");
      }
    },
    [battle, localHero],
  );

  const cycleHeroWeapon = useCallback(
    (dir: 1 | -1) => {
      if (!localHero) return;
      const idx = CHANCELLOR_WEAPONS.findIndex((w) => w.id === localHero.heroWeaponId);
      const next =
        CHANCELLOR_WEAPONS[(idx + dir + CHANCELLOR_WEAPONS.length) % CHANCELLOR_WEAPONS.length]!;
      handleHeroWeapon(next.id);
    },
    [handleHeroWeapon, localHero],
  );

  const handleGrenadeTarget = useCallback(
    (x: number, y: number) => {
      if (!localHero) return;
      const res = battle.throwHeroGrenade(localHero.id, x, y);
      if (!res.ok) {
        toast.error(res.error ?? "Granada indisponível.");
        return;
      }
      setGrenadeMode(false);
    },
    [battle, localHero],
  );

  // Teclas direcionais seguradas viram um VETOR (permite diagonal). Ao soltar todas, o
  // vetor zera e o chanceler para. Recalculado a cada evento para refletir combinações.
  const heldKeys = useRef<Set<string>>(new Set());
  const applyKeys = useCallback(() => {
    const h = heldKeys.current;
    const dx = (h.has("ARROWRIGHT") ? 1 : 0) - (h.has("ARROWLEFT") ? 1 : 0);
    const dy = (h.has("ARROWDOWN") ? 1 : 0) - (h.has("ARROWUP") ? 1 : 0);
    drive(dx, dy);
  }, [drive]);

  // Atalhos de teclado (PC): Z X C V B N M somam uma unidade da carta; 1-6 escolhem a
  // base de origem; ENTER envia; ESC limpa; SETAS dirigem o chanceler; Q/E trocam a arma
  // e G arma a granada no modo Chanceler. Os handlers
  // vivem em refs para o listener não ser re-registrado a cada frame da batalha.
  const keyRef = useRef({
    addCard,
    handleSend,
    clearSelection,
    bases,
    deck: state[me].deck.hand,
    heldKeys,
    applyKeys,
    commandMode,
    grenadeMode,
    cycleHeroWeapon,
    toggleGrenade: () => setGrenadeMode((v) => !v),
  });
  keyRef.current = {
    addCard,
    handleSend,
    clearSelection,
    bases,
    deck: state[me].deck.hand,
    heldKeys,
    applyKeys,
    commandMode,
    grenadeMode,
    cycleHeroWeapon,
    toggleGrenade: () => setGrenadeMode((v) => !v),
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      const {
        addCard: add,
        handleSend: send,
        clearSelection: clear,
        bases: bs,
        deck,
      } = keyRef.current;
      const k = e.key.toUpperCase();
      const cardIdx = (CARD_KEYS as readonly string[]).indexOf(k);
      if (cardIdx >= 0) {
        const h = deck[cardIdx];
        if (h) {
          e.preventDefault();
          add(h.cardId);
        }
        return;
      }
      if (k >= "1" && k <= "6") {
        const b = bs[Number(k) - 1];
        if (b) {
          e.preventDefault();
          setOriginId(b.id);
        }
        return;
      }
      if (k === "ENTER") {
        e.preventDefault();
        send();
        return;
      }
      if (keyRef.current.commandMode === "chanceler" && (k === "Q" || k === "E")) {
        e.preventDefault();
        keyRef.current.cycleHeroWeapon(k === "E" ? 1 : -1);
        return;
      }
      if (keyRef.current.commandMode === "chanceler" && k === "G") {
        e.preventDefault();
        keyRef.current.toggleGrenade();
        return;
      }
      if (k === "ESCAPE") {
        if (keyRef.current.grenadeMode) {
          keyRef.current.toggleGrenade();
          return;
        }
        clear();
        setSelectedUnitId(null);
        return;
      }
      if (k.startsWith("ARROW")) {
        e.preventDefault();
        keyRef.current.heldKeys.current.add(k);
        keyRef.current.applyKeys();
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      const k = e.key.toUpperCase();
      if (k.startsWith("ARROW")) {
        keyRef.current.heldKeys.current.delete(k);
        keyRef.current.applyKeys();
      }
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, []);

  const handleMoveSelected = useCallback(
    (unitId: string, x: number, y: number, target?: DeployTarget) => {
      battle.moveSelected(unitId, x, y, target);
    },
    [battle],
  );

  const handleMoveGroup = useCallback(
    (groupId: string, x: number, y: number, target?: DeployTarget) => {
      battle.moveGroup(groupId, x, y, target);
    },
    [battle],
  );

  // Clicar/tocar no mapa com cartas na mão = DEFINIR DESTINO E ENVIAR NA HORA. Sem
  // etapa de confirmação: o clique no campo já manda a tropa marchar (era o "clico no
  // mapa e não acontece nada / tenho que clicar em Enviar tropa").
  const handlePickDestination = useCallback(
    (x: number, y: number, target?: DeployTarget) => {
      const dest = { x, y, ...(target ? { target } : {}) };
      setDestination(dest);
      handleSend(dest);
    },
    [handleSend],
  );

  // A ordem vai para o PELOTÃO: se a unidade selecionada pertence a uma tropa com 2+
  // sobreviventes, TODOS recebem a ordem (Avançar/Defender/Manter/Recuar) e seguem o
  // comando como bloco, até o fim da vida da tropa. Só cai para a unidade avulsa quando
  // a seleção é de um combatente isolado.
  const selectedGroupId = useMemo(() => {
    if (!selectedUnitId) return null;
    return state[me].units.find((u) => u.id === selectedUnitId)?.groupId ?? null;
  }, [selectedUnitId, state, me]);

  const selectedTroopSize = useMemo(
    () =>
      selectedGroupId
        ? state[me].units.filter((u) => u.alive && u.groupId === selectedGroupId).length
        : 0,
    [selectedGroupId, state, me],
  );

  const handleOrder = useCallback(
    (order: Order) => {
      if (!selectedUnitId) {
        battle.issueOrder(order);
        return;
      }
      if (selectedGroupId && selectedTroopSize > 1) battle.issueGroupOrder(order, selectedGroupId);
      else battle.issueOrder(order, selectedUnitId);
    },
    [battle, selectedUnitId, selectedGroupId, selectedTroopSize],
  );

  // Alvo de captura visível em campo: o chanceler adversário (ou a unidade que porta a
  // carta nova). É o objetivo decisivo — prendê-lo e conduzi-lo à base vence a guerra.
  const captureTargetUnit = state[enemy].units.find((u) => u.alive && u.captureTarget) ?? null;

  const handleCapture = useCallback(
    (targetUnitId: string) => {
      const sel: { groupId?: string; unitId?: string } = selectedUnitId
        ? selectedGroupId && selectedTroopSize > 1
          ? { groupId: selectedGroupId }
          : { unitId: selectedUnitId }
        : {};
      const ok = battle.capture(sel, targetUnitId);
      if (!ok) toast.error("Selecione uma tropa capaz de prender (assalto ou fuzileiros).");
    },
    [battle, selectedUnitId, selectedGroupId, selectedTroopSize],
  );

  // COMANDOS TÁTICOS: engenheiro ergue base no canteiro aliado mais próximo; blindados
  // avançam para o ponto de controle mais perto. São atalhos de mandato — o jogador
  // continua podendo clicar no mapa e dar a ordem manualmente.
  const selectedTroopUnits =
    selectedGroupId && selectedTroopSize > 1
      ? state[me].units.filter((u) => u.alive && u.groupId === selectedGroupId)
      : selectedUnitId
        ? state[me].units.filter((u) => u.alive && u.id === selectedUnitId)
        : [];
  const canBuildSelected = selectedTroopUnits.some((u) => u.builder);
  const hasSelectedTanks = selectedTroopUnits.some((u) => u.category === "blindado");
  const globalBuilders = state[me].units.filter((u) => u.alive && u.builder);
  const canGlobalBuild = globalBuilders.length > 0;

  const handleBuild = useCallback(() => {
    // Comando Global sem seleção: TODOS os engenheiros recebem a missão de erguer
    // no canteiro livre mais próximo. Com tropa selecionada, só ela se desloca.
    const builders = selectedTroopUnits.length
      ? selectedTroopUnits.filter((u) => u.builder)
      : state[me].units.filter((u) => u.alive && u.builder);
    if (!builders.length) {
      toast.error("Nenhum engenheiro em campo para construir.");
      return;
    }
    const sites = state.territories.filter(
      (t) =>
        t.owner === me &&
        !state.structures.some(
          (s) =>
            s.alive &&
            s.side === me &&
            s.kind !== "prisao" &&
            Math.hypot(s.x - t.x, s.y - t.y) <= t.radius + 10,
        ),
    );
    if (!sites.length) {
      toast.error("Nenhum canteiro aliado livre — conquiste um território primeiro.");
      return;
    }
    const nearestSite = (from: { x: number; y: number }) =>
      sites.reduce((best, t) =>
        Math.hypot(t.x - from.x, t.y - from.y) < Math.hypot(best.x - from.x, best.y - from.y)
          ? t
          : best,
      );
    if (selectedGroupId && selectedTroopSize > 1) {
      const site = nearestSite(builders[0]!);
      const ok = battle.moveGroup(selectedGroupId, site.x, site.y, { territoryId: site.id });
      if (ok) toast.success(`Tropa a caminho do canteiro ${site.name}.`);
      else toast.error("Não foi possível enviar a tropa.");
      return;
    }
    let moved = 0;
    for (const builder of builders) {
      const site = nearestSite(builder);
      if (battle.moveSelected(builder.id, site.x, site.y, { territoryId: site.id })) moved += 1;
    }
    if (moved > 0) toast.success(`${moved} engenheiro(s) a caminho dos canteiros.`);
    else toast.error("Não foi possível enviar os engenheiros.");
  }, [battle, me, selectedGroupId, selectedTroopSize, selectedTroopUnits, state]);

  const handlePostTanks = useCallback(() => {
    const tanks = selectedTroopUnits.filter((u) => u.category === "blindado");
    const points = state.config.arena.controlPoints ?? [];
    if (!tanks.length) return;
    if (!points.length) {
      toast.error("Este teatro não tem pontos de controle.");
      return;
    }
    let moved = 0;
    for (const tank of tanks) {
      const point = [...points].sort(
        (a, b) =>
          Math.hypot(a.x - tank.x, a.y - tank.y) - Math.hypot(b.x - tank.x, b.y - tank.y),
      )[0]!;
      if (battle.moveSelected(tank.id, point.x, point.y)) moved++;
    }
    if (moved > 0) toast.success(`${moved} blindado(s) a caminho do ponto de controle.`);
    else toast.error("Nenhum blindado pôde se mover.");
  }, [battle, selectedTroopUnits, state]);

  const selectedUnit = state[me].units.find((u) => u.id === selectedUnitId) ?? null;
  const selectedForce =
    selectedUnit && selectedGroupId && selectedTroopSize > 1
      ? state[me].units
          .filter((u) => u.alive && u.groupId === selectedGroupId)
          .reduce((sum, u) => sum + unitForce(u), 0)
      : selectedUnit
        ? unitForce(selectedUnit)
        : 0;

  if (result) {
    return (
      <BattleResultScreen
        result={result}
        consequence={consequencesOf(result, missionById(config.id))}
        onReplay={onReplay}
        onNewMission={onNewMission}
        onReturnToMap={onExit ?? onNewMission ?? onReplay}
      />
    );
  }

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* Diálogo de confirmação de saída */}
      <Dialog open={confirmExit} onOpenChange={setConfirmExit}>
        <DialogContent className="max-w-sm border-destructive/40 bg-background">
          <DialogHeader>
            <DialogTitle className="text-left font-display uppercase">
              Abandonar a operação?
            </DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            A partida em andamento será perdida e o progresso desta operação não será registrado.
          </p>
          <div className="mt-2 flex justify-end gap-2">
            <GameButton variant="ghost" onClick={() => setConfirmExit(false)}>
              Continuar lutando
            </GameButton>
            <GameButton onClick={onExit}>Abandonar</GameButton>
          </div>
        </DialogContent>
      </Dialog>

      {/* Teatro de operações: ocupa TODA a tela (tela cheia), sem rolagem. Só as cartas
          ficam por baixo, num dock enxuto. */}
      <div
        ref={stageRef}
        className="relative flex min-h-0 flex-1 overflow-hidden bg-[radial-gradient(ellipse_at_center,oklch(0.2_0.02_120),oklch(0.12_0.01_120))]"
      >
        <BattleArena
          state={state}
          localSide={me}
          selectedUnitId={selectedUnitId}
          onSelectUnit={setSelectedUnitId}
          onMoveSelected={handleMoveSelected}
          onMoveGroup={handleMoveGroup}
          operationActive={operationActive}
          baseLabels={baseLabels}
          originId={originId}
          destination={destination}
          onPickOrigin={setOriginId}
          onPickDestination={handlePickDestination}
          onCancelOperation={clearSelection}
          onDropCard={handleDropCard}
          grenadeMode={commandMode === "chanceler" && grenadeMode}
          grenadeRange={HERO_GRENADE.range}
          onGrenadeTarget={handleGrenadeTarget}
          onDriveHero={driveHero}
          hudTopInset={hudTopInset}
        />

        {/* VITRINE DO BARALHO: flutua no canto do campo, sem aumentar o dock nem
            empurrar o teatro. Uma carta por vez; toque na carta para passar. */}
        {dockPanel === "deck" && (
          <div className="pointer-events-none absolute bottom-2 right-2 z-40">
            <DeckCarousel
              side={state[me]}
              counts={counts}
              spent={spent}
              costOf={battle.costOf}
              cardMeta={battle.cardMeta}
              onAdd={addCard}
              onRemove={removeCard}
              onClose={() => setDockPanel(null)}
              troopMode={troopMode}
            />
          </div>
        )}

        {/* HUD MÍNIMO: o relógio e a base ficam numa faixa fina. O resto (recursos,
            linha de frente, relatório, velocidade) só abre no botão HUD. */}
        <div
          ref={hudRef}
          className={cn(
            "pointer-events-none absolute inset-x-0 top-0 z-20",
          )}
        >
          <div className="pointer-events-auto border-b border-border/60 bg-background/75 backdrop-blur-sm">
            <div className="flex items-stretch">
              {onExit && (
                <button
                  onClick={() => setConfirmExit(true)}
                  aria-label="Abandonar operação"
                  className="shrink-0 border-r border-border/60 px-3 font-mono text-[10px] uppercase tracking-wider text-muted-foreground transition hover:text-destructive"
                >
                  ✕ Sair
                </button>
              )}
              <div className="min-w-0 flex-1">
                <BattleTopBar state={state} localSide={me} />
              </div>
              <button
                type="button"
                onClick={toggleFullscreen}
                aria-label={fullscreen ? "Sair da tela cheia" : "Alternar tela cheia"}
                title={fullscreen ? "Sair da tela cheia" : "Alternar tela cheia"}
                className="shrink-0 border-l border-border/60 px-3 font-mono text-[11px] text-muted-foreground transition hover:text-primary"
              >
                {fullscreen ? "⤡" : "⛶"}
              </button>
              <button
                type="button"
                onClick={() => setHudOpen((v) => !v)}
                aria-expanded={hudOpen}
                className={cn(
                  "shrink-0 border-l border-border/60 px-3 font-mono text-[9px] uppercase tracking-[0.16em] transition",
                  hudOpen
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-primary",
                )}
              >
                {hudOpen ? "Fechar HUD" : "HUD"}
              </button>
            </div>
          </div>
          {hudOpen && (
            <div className="pointer-events-auto flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-border/40 bg-background/85 px-2 py-1 backdrop-blur-sm">
              <CommandBar side={state[me]} compact force={sideForce(state, me)} />
              <div className="hidden sm:block">
                <FrontLineScore state={state} localSide={me} />
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => setShowReport(true)}
                  className="border border-border px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider text-muted-foreground transition hover:border-primary hover:text-primary"
                >
                  Relatório
                </button>
                <GameButton
                  variant="ghost"
                  className="hidden sm:inline-flex"
                  aria-label={soundOn ? "Desligar som" : "Ligar som"}
                  onClick={() => {
                    const next = !soundOn;
                    setSoundOn(next);
                    setAudioMuted(!next);
                    if (next) primeAudio();
                  }}
                >
                  {soundOn ? "🔊" : "🔇"}
                </GameButton>
                <GameButton
                  variant="ghost"
                  aria-label={battle.paused ? "Retomar" : "Pausar"}
                  onClick={() => battle.setPaused(!battle.paused)}
                >
                  {battle.paused ? "▶" : "❚❚"}
                </GameButton>
                <div className="hidden border border-border sm:flex">
                  {[0.5, 0.75, 1, 2, 3].map((s) => (
                    <button
                      key={s}
                      onClick={() => battle.setSpeed(s)}
                      className={cn(
                        "px-1.5 py-0.5 font-mono text-[10px] uppercase",
                        battle.speed === s
                          ? "bg-primary text-primary-foreground"
                          : "text-muted-foreground hover:text-primary",
                      )}
                    >
                      {s}×
                    </button>
                  ))}
                </div>
                <GameButton
                  variant="ghost"
                  className="hidden sm:inline-flex"
                  aria-label={fullscreen ? "Sair da tela cheia" : "Tela cheia"}
                  onClick={toggleFullscreen}
                >
                  {fullscreen ? "⤡" : "⛶"}
                </GameButton>
              </div>
            </div>
          )}
        </div>

        {/* ANALÓGICO do chanceler: só aparece com o herói em campo. No PC as setas fazem
            o mesmo; no celular este disco é o volante. */}
        {dockPanel === "commands" &&
          commandMode === "chanceler" &&
          localHero &&
          !operationActive && (
            <div className="pointer-events-none absolute bottom-3 left-3 z-10">
              <div className="pointer-events-auto">
                <BattleJoystick onChange={drive} />
              </div>
            </div>
          )}

        {/* CARTÃO DO PERSONAGEM: retrato, nome, estado e vida do chanceler. Fica no
            canto oposto ao analógico para não competir com o controle direto. */}
        {hudOpen && (
          <div className="pointer-events-none absolute bottom-3 right-3 z-10 hidden sm:block">
            <HeroCard state={state} localSide={me} />
          </div>
        )}

        {/* Aviso de comandante LLM, sobreposto no topo do campo */}
        {hudOpen && battle.llmActive && (
          <p className="pointer-events-none absolute left-1/2 top-2 -translate-x-1/2 border border-ai/40 bg-background/80 px-2 py-0.5 font-mono text-[9px] uppercase tracking-[0.18em] text-ai">
            Comandante IA (LLM) ativo
          </p>
        )}

        {/* ALERTA CRÍTICO: o chanceler é a peça decisiva. Morto ou capturado, a guerra
            acaba — para os dois lados. A faixa fica vermelha e pulsando sobre o campo
            para o jogador não perder o momento que decide a partida. */}
        {hudOpen && <HeroAlert state={state} localSide={me} />}

        {/* Inspeção da unidade selecionada: agora é uma faixa no dock, abaixo do
            teatro — não sobrepõe o campo nem abre painel de texto sobre ele. */}

        {/* Relatório de batalha: log tático + leitura da IA, sob demanda */}
        <Dialog open={showReport} onOpenChange={setShowReport}>
          <DialogContent className="max-h-[80vh] max-w-lg overflow-hidden border-primary/40 bg-background">
            <DialogHeader>
              <DialogTitle className="text-left">
                <span className="label-mono text-primary">Relatório de batalha</span>
              </DialogTitle>
            </DialogHeader>
            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-1">
              <ObjectiveStrip state={state} />
              <AiCommanderPanel state={state} />
              <BattleLogPanel state={state} />
            </div>
          </DialogContent>
        </Dialog>

        {/* COMANDO GLOBAL: a "bolinha" de comando. Sem seleção, as ordens valem para
            todo o exército; com uma tropa escolhida, para aquela tropa. */}
        {dockPanel !== "commands" && (
          <button
            type="button"
            data-testid="global-command"
            onClick={() => setDockPanel("commands")}
            aria-expanded={false}
            aria-label="Comando Global"
            className="group absolute bottom-3 left-1/2 z-20 flex -translate-x-1/2 flex-col items-center gap-1"
          >
            <span className="relative flex h-12 w-12 items-center justify-center rounded-full border border-primary/60 bg-background/95 shadow-[0_0_22px_-4px_var(--primary)] backdrop-blur-sm transition group-hover:scale-105 group-hover:border-primary">
              <span
                aria-hidden
                className="absolute inset-1 rounded-full border border-primary/25 transition group-hover:border-primary/50"
              />
              <span className="font-display text-xl leading-none text-primary">◎</span>
            </span>
            <span className="font-mono text-[9px] font-bold uppercase tracking-[0.18em] text-primary">
              Comando Global
            </span>
          </button>
        )}

        {/* PAINEL DE COMANDO NO CENTRO: um único painel flutuante sobre o campo.
            O dock de baixo fica só com o baralho — nada de comandos duplicados. */}
        {dockPanel === "commands" && (
          <div className="pointer-events-none absolute inset-x-0 top-1/2 z-30 flex -translate-y-1/2 justify-center px-2">
            <div className="pointer-events-auto w-full max-w-3xl animate-rise border border-border bg-background/95 p-2 shadow-xl backdrop-blur-sm">
              <div className="mb-1 flex items-center justify-between gap-2">
                <div className="flex flex-col">
                  <span className="font-mono text-[9px] uppercase tracking-[0.2em] text-primary">
                    Comando Global
                  </span>
                  <span className="font-mono text-[8px] uppercase tracking-wider text-muted-foreground">
                    Sem seleção, a ordem vale para todo o exército
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setDockPanel(null)}
                  className="px-1 font-mono text-[11px] text-muted-foreground hover:text-primary"
                  aria-label="Fechar comandos"
                >
                  ×
                </button>
              </div>
              {dockPanel === "commands" && (
                <div className="flex flex-col gap-1.5 border-t border-border/60 pt-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                    <div
                      className="flex border border-border"
                      role="group"
                      aria-label="Modo de comando"
                    >
                      <button
                        type="button"
                        data-testid="command-mode-tropas"
                        aria-pressed={commandMode === "tropas"}
                        onClick={() => switchCommandMode("tropas")}
                        className={cn(
                          "px-2.5 py-1 font-mono text-[10px] font-bold uppercase tracking-wider transition",
                          commandMode === "tropas"
                            ? "bg-primary text-primary-foreground"
                            : "text-muted-foreground hover:text-primary",
                        )}
                      >
                        Tropas
                      </button>
                      <button
                        type="button"
                        data-testid="command-mode-chanceler"
                        aria-pressed={commandMode === "chanceler"}
                        disabled={!localHero}
                        onClick={() => switchCommandMode("chanceler")}
                        className={cn(
                          "border-l border-border px-2.5 py-1 font-mono text-[10px] font-bold uppercase tracking-wider transition disabled:cursor-not-allowed disabled:opacity-35",
                          commandMode === "chanceler"
                            ? "bg-primary text-primary-foreground"
                            : "text-muted-foreground hover:text-primary",
                        )}
                      >
                        Chanceler
                      </button>
                    </div>
                    <span className="font-mono text-[9px] uppercase tracking-wider text-muted-foreground">
                      {commandMode === "chanceler"
                        ? "Joystick · armas · granada"
                        : "Origem, destino e mandatos"}
                    </span>
                  </div>

                  {commandMode === "chanceler" && localHero ? (
                    <ChancellorPanel
                      hero={localHero}
                      onWeapon={handleHeroWeapon}
                      onGrenade={() => setGrenadeMode((v) => !v)}
                      grenadeArmed={grenadeMode}
                    />
                  ) : (
                    <>
                      <OperationBar
                        bases={bases}
                        baseLabels={baseLabels}
                        originId={originId}
                        onPickOrigin={setOriginId}
                        totalUnits={totalUnits}
                        spent={troopMode ? menSpent : spent}
                        command={troopMode ? state[me].troops : state[me].command}
                        onClear={clearSelection}
                        troopMode={troopMode}
                      />
                      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                        {/* O MESMO painel serve de Comando Global (sem seleção) e de
                            mandato da tropa escolhida. Sem seleção, as ordens valem
                            para todo o exército. */}
                        <OrderBar
                          onOrder={handleOrder}
                          hasSelection={Boolean(selectedUnit)}
                          selectionLabel={
                            selectedUnit
                              ? selectedGroupId && selectedTroopSize > 1
                                ? `${selectedUnit.groupLabel ?? "Tropa"} · ${selectedTroopSize}`
                                : selectedUnit.name
                              : "Todas as tropas"
                          }
                          activeOrder={selectedUnit?.order ?? null}
                          captureTarget={
                            selectedUnit && captureTargetUnit
                              ? { id: captureTargetUnit.id, name: "chanceler" }
                              : null
                          }
                          onCapture={handleCapture}
                          canBuild={selectedUnit ? canBuildSelected : canGlobalBuild}
                          onBuild={handleBuild}
                          hasTanks={hasSelectedTanks}
                          onPostTanks={handlePostTanks}
                        />
                        {selectedUnit && (
                          <SelectedUnitStrip
                            unit={selectedUnit}
                            groupLabel={selectedUnit.groupLabel ?? null}
                            troopSize={selectedTroopSize}
                            force={selectedForce}
                            onDeselect={() => setSelectedUnitId(null)}
                          />
                        )}
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Dock recolhido: o campo fica limpo. Baralho e Comando Global abrem só o
          painel pedido; HUD abre a leitura completa do topo. */}
      <div
        className={cn(
          "shrink-0 border-t border-border bg-background/95 px-2 pb-[env(safe-area-inset-bottom)] pt-1.5 backdrop-blur",
        )}
      >
        <div className="mx-auto flex w-full max-w-6xl flex-col gap-1.5">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setDockPanel((p) => (p === "deck" ? null : "deck"))}
              aria-expanded={dockPanel === "deck"}
              className={cn(
                "flex items-center gap-1.5 border px-3 py-1.5 font-mono text-[10px] font-bold uppercase tracking-wider transition",
                dockPanel === "deck"
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-border text-muted-foreground hover:border-primary hover:text-primary",
              )}
            >
              Baralho
              <span className="border border-current px-1 text-[9px]">
                {state[me].deck.hand.length}
              </span>
            </button>
            <span className="ml-auto min-w-0 truncate font-mono text-[8px] uppercase tracking-wider text-muted-foreground sm:text-[9px]">
              {selectedUnit
                ? `${selectedUnit.groupLabel ?? selectedUnit.name} · toque no mapa`
                : operationActive
                  ? "Escolha o destino"
                  : "Toque na tropa · mapa move"}
            </span>
          </div>

        </div>
      </div>
    </div>
  );
}

// Estado do objetivo central: onde está cada chanceler. Traduz o `heroes` do motor em
// uma leitura direta — PRESO / EM CAMPO / MORTO — com a vida do nosso quando exposto.
function HeroObjective({ state, localSide }: { state: BattleState; localSide: Side }) {
  // Cada batalha tem UM único chanceler. O HUD mostra esse personagem e diz de quem
  // ele é em relação ao lado local — no PvP o convidado joga de vermelho e vê o mesmo
  // chanceler do host, apenas como "inimigo".
  const side = trackedChancellorSide(state, localSide);
  const own = side === localSide;
  const h = state.heroes[side];
  const unit = (side === "blue" ? state.blue : state.red).units.find(
    (u) => u.id === h.unitId && u.alive,
  );
  const label = () => {
    if (h.state === "morto") return "morto";
    if (h.state === "preso") return "preso";
    if (h.state === "fugindo") return "fugindo";
    const pct = unit ? `${Math.round((unit.hp / unit.maxHp) * 100)}%` : "em campo";
    return h.state === "seguro" ? `${pct} seguro` : pct;
  };
  const tone = () => {
    if (h.state === "morto") return own ? "text-enemy" : "text-ally";
    if (h.state === "preso" || h.state === "fugindo") return "text-primary";
    return "text-foreground";
  };
  return (
    <span className="flex items-center gap-1 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
      <svg viewBox="0 0 12 12" className="h-2.5 w-2.5 shrink-0" aria-hidden>
        <circle cx="6" cy="3.4" r="2.2" fill="currentColor" />
        <path d="M1.6 11.4 Q2 6.9 6 6.9 Q10 6.9 10.4 11.4 Z" fill="currentColor" />
      </svg>
      {own ? "Seu chanceler" : "Chanceler inimigo"}
      <span className={cn("tabular-nums", tone())}>{label()}</span>
    </span>
  );
}

// Placar de frente: leitura instantânea de quem domina o campo, sem abrir o relatório.
function FrontLineScore({ state, localSide }: { state: BattleState; localSide: Side }) {
  const foe: Side = localSide === "blue" ? "red" : "blue";
  const terrMine = state.territories.filter((t) => t.owner === localSide).length;
  const terrFoe = state.territories.filter((t) => t.owner === foe).length;
  const advMine = state.structures.filter(
    (s) => s.side === localSide && s.kind === "base-avancada" && !s.underConstruction,
  ).length;
  const advFoe = state.structures.filter(
    (s) => s.side === foe && s.kind === "base-avancada" && !s.underConstruction,
  ).length;
  const foeState = state[foe];
  const troopMode = state.config.troopRules ?? false;
  // Bases neutras do centro: quantas ainda faltam conquistar e o total da partida.
  const neutralBases = state.territories.filter((t) => t.base);
  const neutralLeft = neutralBases.filter((t) => t.owner === "neutro").length;
  // O CHANCELER só existe nas missões com cenário de herói (`heroSetup`). Sem ele, a
  // linha de chanceler não pode aparecer — senão o HUD anuncia "em campo" para os dois
  // lados numa partida que não tem chanceler nenhum.
  const hasHeroes = (state.config.heroSetup?.length ?? 0) > 0;
  const cell = (v: number, other: number, tone: "ally" | "enemy") => (
    <span
      className={cn(
        "tabular-nums",
        v > other ? (tone === "ally" ? "text-ally" : "text-enemy") : "text-muted-foreground",
      )}
    >
      {v}
    </span>
  );
  return (
    <div className="hidden items-center gap-3 border border-border bg-card/50 px-2 py-1 sm:flex">
      <span className="flex items-center gap-1 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
        Território
        {cell(terrMine, terrFoe, "ally")}
        <span className="text-muted-foreground/60">×</span>
        {cell(terrFoe, terrMine, "enemy")}
      </span>
      <span className="h-3 w-px bg-border" />
      <span className="flex items-center gap-1 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
        Bases
        {cell(advMine, advFoe, "ally")}
        <span className="text-muted-foreground/60">×</span>
        {cell(advFoe, advMine, "enemy")}
      </span>
      {neutralBases.length > 0 && (
        <>
          <span className="h-3 w-px bg-border" />
          <span className="flex items-center gap-1 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
            Neutras a tomar
            <span
              className={cn("tabular-nums", neutralLeft === 0 ? "text-foreground" : "text-primary")}
            >
              {neutralLeft}
            </span>
            <span className="text-muted-foreground">/{neutralBases.length}</span>
          </span>
        </>
      )}
      {hasHeroes && (
        <>
          <span className="h-3 w-px bg-border" />
          <HeroObjective state={state} localSide={localSide} />
        </>
      )}
      <span className="h-3 w-px bg-border" />
      {/* Recurso do adversário: no teatro de soldados o que importa é o efetivo;
          no modo clássico, o Sov. A guerra de atrito é pública. */}
      <span className="flex items-center gap-1 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
        <NationFlag flag={foeState.flag} />
        {troopMode ? "Efetivo inimigo" : "Sov inimigo"}
        {!troopMode && (
          <span
            className={cn(
              "tabular-nums",
              foeState.command <= foeState.commandMax * 0.2 ? "text-enemy" : "text-foreground",
            )}
          >
            {Math.floor(foeState.command)}
          </span>
        )}
        {Number.isFinite(foeState.troops) && (
          <span
            className={cn(
              "tabular-nums",
              foeState.troops <= foeState.troopCap * 0.2 ? "text-enemy" : "text-foreground",
            )}
            title="Efetivo do adversário (soldados)"
          >
            {troopMode ? "" : "· "}
            {Math.floor(foeState.troops)}h
          </span>
        )}
      </span>
    </div>
  );
}

// ALERTA CRÍTICO do campo: anuncia a sorte do ÚNICO chanceler da batalha. No modo
// "defender" o risco é perder o nosso; no "capturar", é deixar escapar o adversário.
// A faixa é interativa (toque para recolher) e fica no topo do teatro, em vermelho.
function HeroAlert({ state, localSide }: { state: BattleState; localSide: Side }) {
  const [dismissed, setDismissed] = useState<string | null>(null);
  const alert = heroAlertFor(state, localSide);
  if (!alert || dismissed === alert.key) return null;
  return (
    <div className="pointer-events-none absolute inset-x-0 top-1.5 z-20 flex justify-center px-2">
      <button
        type="button"
        data-testid="hero-alert"
        onClick={() => setDismissed(alert.key)}
        className="pointer-events-auto flex max-w-md animate-pulse items-center gap-2 border border-destructive bg-destructive/15 px-3 py-1.5 text-left font-mono text-[10px] uppercase tracking-wider text-destructive backdrop-blur transition hover:bg-destructive/25"
      >
        <span aria-hidden className="text-sm leading-none">
          ☠
        </span>
        <span>{alert.text}</span>
        <span aria-hidden className="ml-1 text-[9px] opacity-70">
          ✕
        </span>
      </button>
    </div>
  );
}

function heroAlertFor(
  state: BattleState,
  localSide: Side = "blue",
): { key: string; text: string } | null {
  const side = trackedChancellorSide(state, localSide);
  const own = side === localSide;
  const h = state.heroes[side];
  const carFor = (captiveSide: "blue" | "red") =>
    (state.prisonCars ?? []).find(
      (c) =>
        c.captiveSide === captiveSide && c.captiveKind === "chanceler" && !c.captured && !c.lost,
    );
  if (h.state === "morto")
    return own
      ? { key: `${side}-morto`, text: "SEU CHANCELER MORREU — A GUERRA ESTÁ PERDIDA." }
      : { key: `${side}-morto`, text: "CHANCELER INIMIGO ELIMINADO — A GUERRA ESTÁ VENCIDA." };
  if (carFor(side))
    return own
      ? { key: `${side}-preso`, text: "SEU CHANCELER FOI CAPTURADO — SENDO LEVADO À BASE INIMIGA!" }
      : { key: `${side}-preso`, text: "CHANCELER INIMIGO CAPTURADO — CONDUZINDO-O À SUA BASE." };
  if (h.state === "preso")
    return own
      ? { key: `${side}-cativo`, text: "SEU CHANCELER ESTÁ CATIVO — RESGATE-O ANTES QUE O LEVEM." }
      : { key: `${side}-cativo`, text: "CHANCELER INIMIGO CATIVO — CONDUZA-O À SUA BASE." };
  return null;
}

function chapterIdFor(missionId: string): string {
  return missionToChapter[missionById(missionId).id] ?? "c1";
}
const missionToChapter: Record<string, string> = Object.fromEntries(
  Object.entries(chapterMission).map(([chapter, mission]) => [mission, chapter]),
);

function hashSeed(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

// Dica de mobilização: dois passos, um por vez, no estilo do HUD. Fica no rodapé do
// teatro para não competir com relógio, objetivos e cartas.
export type { ProfileState };
