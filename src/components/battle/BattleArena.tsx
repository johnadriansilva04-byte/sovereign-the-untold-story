import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type WheelEvent as ReactWheelEvent,
} from "react";

import { cn } from "@/lib/utils";
import { militaryById } from "@/game/battle/catalog";
import {
  addProduction,
  assignEscort,
  factoryLabel,
  factoryTypeForCard,
  issueOrder,
  originFor,
  setBridgeMission,
  setProduction,
  setProductionRepeat,
} from "@/game/battle/engine";
import { formatForce, territoryForce, unitForce } from "@/game/battle/force";
import { polygonPath, voronoiRegions, type Polygon } from "@/game/battle/regions";

import {
  cameraFor,
  cameraMatrix2d,
  cameraScale,
  projectPoint,
  standMatrix,
  stageToWorld,
  uprightText,
  FIELD_H,
  FIELD_MARGIN_X,
  FIELD_MARGIN_Y,
  FIELD_W,
  HOME_POINT,
  HUD_TOP_INSET,
  WORLD_H,
  WORLD_W,
  type Camera,
  type CameraFocus,
  type CameraView,
} from "@/game/battle/world";
import type {
  BattleState,
  BattleUnit,
  BridgeSite,
  ChancellorWeaponId,
  ControlPoint,
  DeployTarget,
  EffectZone,
  Obstacle,
  Order,
  Projectile,
  Rect,
  Side,
  Structure,
  Territory,
  VisualEffect,
  WaterBand,
} from "@/game/battle/types";

type CameraMode = "macro" | "micro";
const MACRO_ZOOM = 1;
// APROXIMAR: enquadramento TÁTICO do campo inteiro, não um recorte pequeno. O zoom
// ainda deixa a maior parte do teatro visível, mas já troca a leitura estratégica pela
// leitura de terreno/unidades. O jogador pode arrastar e aproximar mais.
const TACTICAL_ZOOM = 1.6;
// ENTRAR NUM MÓDULO: a coluna do setor inteira cabe na tela. O recorte do palco
// esconde os outros módulos; o zoom 1 mostra a altura completa do teatro.
const SECTOR_ZOOM = 1;
const MIN_ZOOM = 1;
const MAX_ZOOM = 3.8;

/** Cinco módulos do teatro, distribuídos em colunas. O rótulo fica no topo do mapa;
 *  ao tocar, a câmera desce para o centro daquele bloco. */
const MODULE_GROUPS: {
  label: string;
  name: string;
  x: number;
  y: number;
  focusX: number;
  focusY: number;
}[] = [
  { label: "M1", name: "Oeste", x: 21, y: 12, focusX: 31, focusY: 60 },
  { label: "M2", name: "Noroeste", x: 63, y: 12, focusX: 73, focusY: 95 },
  { label: "M3", name: "Centro", x: 105, y: 12, focusX: 105, focusY: 95 },
  { label: "M4", name: "Leste", x: 147, y: 12, focusX: 147, focusY: 95 },
  { label: "M5", name: "Sudeste", x: 189, y: 12, focusX: 179, focusY: 150 },
];

/** Recorte do setor: a coluna inteira + a cabeceira da ponte de saída. O setor M5
 *  não tem saída a leste, então inclui a ponte de entrada a oeste. */
function sectorBounds(index: number) {
  const width = WORLD_W / MODULE_GROUPS.length;
  const x0 = index * width;
  const x1 = x0 + width;
  // M1 entra pela borda oeste; M2–M4 começam logo depois do rio anterior (sem
  // mostrar a ponte de trás) e terminam com a ponte de saída inteira; M5 entra
  // pela ponte oeste, já que não tem saída a leste.
  const west =
    index === 0
      ? 0
      : index === MODULE_GROUPS.length - 1
        ? Math.max(0, x0 - 10)
        : Math.min(WORLD_W, x0 + 4.5);
  const east = index === MODULE_GROUPS.length - 1 ? WORLD_W : Math.min(WORLD_W, x1 + 10);
  return { west, east, x0, x1 };
}
/** Terço inimigo do teatro: no início ele é névoa de guerra. Só é revelado quando
 *  uma força aliada cruza a linha ou toma um território do outro lado. */
const ENEMY_ZONE_X = (WORLD_W * 2) / 3;

interface Props {
  state: BattleState;
  /** Lado que o jogador controla (padrão azul). No PvP o convidado controla o vermelho. */
  localSide?: Side | undefined;
  selectedUnitId: string | null;
  onSelectUnit: (id: string | null) => void;
  onMoveSelected: (unitId: string, x: number, y: number, target?: DeployTarget) => void;
  /** Move a TROPA inteira (grupo) selecionada — o jogador clica em qualquer unidade do
   *  grupo e o esquadrão todo recebe a ordem, sem separar em avulsos. */
  onMoveGroup: (groupId: string, x: number, y: number, target?: DeployTarget) => void;
  /** Há uma operação de envio em curso (cartas selecionadas): o toque escolhe
   *  a base de origem ou o destino, em vez de selecionar/mover unidades. */
  operationActive: boolean;
  /** Número da base de lançamento por id (1..6, ordem de conquista). */
  baseLabels: Record<string, number>;
  /** Base de origem já escolhida (destacada no mapa). */
  originId: string | null;
  /** Destino escolhido para a operação (linha de ataque). */
  destination: { x: number; y: number } | null;
  onPickOrigin: (structureId: string) => void;
  onPickDestination: (x: number, y: number, target?: DeployTarget) => void;
  /** Cancela a operação de cartas quando o jogador clica numa unidade aliada. */
  onCancelOperation?: () => void;
  /** Arrastar uma carta do dock e soltar no mapa envia uma unidade para o ponto. */
  onDropCard?: (cardId: string, x: number, y: number, target?: DeployTarget) => void;
  /** Granada do chanceler armada: o próximo toque no mapa é o alvo. */
  grenadeMode?: boolean;
  /** Alcance da granada, em unidades de mundo (desenha o anel de mira). */
  grenadeRange?: number;
  onGrenadeTarget?: (x: number, y: number) => void;
  /** Vetor de controle direto do chanceler (joystick/teclado). */
  onDriveHero?: (dx: number, dy: number) => void;
  /** Avisa a tela quando a câmera entra/sai do micro (mesmo mapa 2D, mais próximo). */
  onCameraModeChange?: (mode: "macro" | "micro") => void;
  /** Altura real do HUD sobreposto (px). A câmera reserva essa faixa no topo; sem isso
   *  o campo começava 116 px abaixo mesmo com a barra recolhida, sobrando faixa morta. */
  hudTopInset?: number;
}

// Cores de EQUIPE na cor CHEIA: usadas nas zonas do terreno, no anel de seleção e na
// insígnia de lado — onde a leitura à distância importa. O CORPO das peças usa a versão
// dessaturada (`unitBodyColor`), que não brilha como neon no meio do teatro.
const ALLY = "var(--ally)";
const ENEMY = "var(--enemy)";

// Folga do chão além do campo: com a mesa inclinada, as beiradas entram na tela e o chão
// precisa cobrir até o canto, senão aparece o fundo do teatro por baixo.
const GROUND_PAD = 240;
// Folga da ARTE além do campo: pequena de propósito. A foto (2048 px) precisa manter
// densidade de textura próxima do macro; esticá-la pela folga grande borrava o close.
const IMAGE_PAD = 22;

// Chão PINTADO: mapas top-down do Battle Drones (Apache-2.0) por baixo do terreno
// vetorial. A geometria de jogo (regiões, rotas, obstáculos) continua mandando; a arte
// só troca a superfície. `false` volta ao piso vetorial puro.
const PAINTED_GROUND = true;

interface GroundArt {
  src: string;
  /** Tinta que aproxima o mapa da paleta do terreno (cidade = asfalto frio etc.). */
  tint: string;
  tintOpacity: number;
  /** Véu escuro para as camadas de jogo lerem por cima da foto. */
  veil: number;
  /** Filtro CSS opcional para aproximar o mapa do clima do terreno. */
  filter?: string;
}

const GROUND_ART: Record<string, GroundArt> = {
  Cidade: {
    src: "/arenas/proving-grounds.webp?v=2",
    tint: "oklch(0.5 0.01 250)",
    tintOpacity: 0.08,
    veil: 0,
    filter: "saturate(1.05) brightness(1.22)",
  },
  Floresta: {
    src: "/arenas/riverlands.webp?v=2",
    tint: "oklch(0.38 0.06 145)",
    tintOpacity: 0.1,
    veil: 0,
  },
  "Campo aberto": {
    src: "/arenas/proving-grounds.webp?v=2",
    tint: "oklch(0.5 0.04 95)",
    tintOpacity: 0.05,
    veil: 0,
  },
  Montanha: {
    src: "/arenas/frostbite.webp?v=2",
    tint: "oklch(0.6 0.02 240)",
    tintOpacity: 0.06,
    veil: 0,
  },
  "Travessia de rio": {
    src: "/arenas/riverlands.webp?v=2",
    tint: "oklch(0.4 0.05 220)",
    tintOpacity: 0.1,
    veil: 0,
  },
  "Região fortificada": {
    src: "/arenas/ashlands.webp?v=2",
    tint: "oklch(0.36 0.02 70)",
    tintOpacity: 0.12,
    veil: 0,
    filter: "saturate(0.9) brightness(1.18)",
  },
};

const sideColor = (s: Side): string => (s === "blue" ? ALLY : ENEMY);

// Cor de UNIFORME das peças (corpo, casco, torre). Mesmo matiz do time, mas
// dessaturada: em unidades pequenas a cor de time cheia brilhava como neon sobre o
// terreno. A insígnia/anel de seleção seguem usando `sideColor` (cor cheia), então o
// lado continua óbvio de longe.
const UNIT_ALLY = "var(--ally-unit)";
const UNIT_ENEMY = "var(--enemy-unit)";
const unitBodyColor = (s: Side): string => (s === "blue" ? UNIT_ALLY : UNIT_ENEMY);

// Cor da insígnia de patente por nível: prata → ouro → laranja → vermelho de elite.
// Dá leitura instantânea de "esta tropa é veterana" no meio do combate.
function LEVEL_TONE(level: number): string {
  if (level >= 12) return "oklch(0.72 0.22 25)";
  if (level >= 9) return "oklch(0.8 0.18 60)";
  if (level >= 6) return "oklch(0.86 0.14 90)";
  if (level >= 3) return "oklch(0.86 0.06 220)";
  return "oklch(0.8 0.02 220)";
}

// Terreno por tipo de missão: cada fase tem um chão próprio (mata, urbano, montanha,
// rio, fortificado), em tons NATURAIS de terra — nada de brilho neon azul. As cores
// são terrosas (verde-oliva, marrom, areia, pedra) para o campo ler como território.
interface GroundPalette {
  base: string;
  accent: string;
  patch: string;
  path: string;
  detail: string;
  detailLight: string;
}
const GROUND_BY_TERRAIN: Record<string, GroundPalette> = {
  Cidade: {
    base: "oklch(0.3 0.006 245)",
    accent: "oklch(0.35 0.007 245)",
    patch: "oklch(0.25 0.006 245)",
    path: "oklch(0.44 0.008 80)",
    detail: "oklch(0.33 0.008 245)",
    detailLight: "oklch(0.41 0.009 245)",
  },
  Floresta: {
    base: "oklch(0.3 0.045 140)",
    accent: "oklch(0.35 0.055 138)",
    patch: "oklch(0.25 0.05 150)",
    path: "oklch(0.42 0.04 95)",
    detail: "oklch(0.36 0.06 138)",
    detailLight: "oklch(0.43 0.07 135)",
  },
  "Campo aberto": {
    base: "oklch(0.42 0.05 92)",
    accent: "oklch(0.47 0.055 90)",
    patch: "oklch(0.37 0.045 88)",
    path: "oklch(0.55 0.05 88)",
    detail: "oklch(0.4 0.05 100)",
    detailLight: "oklch(0.48 0.055 98)",
  },
  Montanha: {
    base: "oklch(0.4 0.018 70)",
    accent: "oklch(0.45 0.022 68)",
    patch: "oklch(0.34 0.014 66)",
    path: "oklch(0.52 0.02 72)",
    detail: "oklch(0.38 0.02 72)",
    detailLight: "oklch(0.46 0.02 74)",
  },
  "Travessia de rio": {
    base: "oklch(0.32 0.04 140)",
    accent: "oklch(0.37 0.05 138)",
    patch: "oklch(0.26 0.04 200)",
    path: "oklch(0.46 0.04 95)",
    detail: "oklch(0.37 0.055 140)",
    detailLight: "oklch(0.44 0.065 138)",
  },
  "Região fortificada": {
    base: "oklch(0.36 0.03 78)",
    accent: "oklch(0.41 0.035 76)",
    patch: "oklch(0.3 0.025 74)",
    path: "oklch(0.48 0.03 80)",
    detail: "oklch(0.35 0.035 78)",
    detailLight: "oklch(0.43 0.04 80)",
  },
};
const DEFAULT_GROUND: GroundPalette = {
  base: "oklch(0.34 0.04 140)",
  accent: "oklch(0.39 0.05 138)",
  patch: "oklch(0.29 0.04 145)",
  path: "oklch(0.46 0.04 95)",
  detail: "oklch(0.38 0.055 140)",
  detailLight: "oklch(0.45 0.065 138)",
};

// Detalhes de terreno espalhados pelo campo (tufos de grama, pedras, arbustos):
// dão identidade ao solo sem "grade" e sem brilho. Posições determinísticas para o
// mapa não "tremer" a cada quadro. O conjunto de tipos muda por terreno.
type TerrainDetail = {
  kind: "tuft" | "rock" | "bush" | "block" | "rubble";
  x: number;
  y: number;
  s: number;
  rot?: number;
  lit?: boolean;
};

// RUAS: avenidas ortogonais entre os quarteirões. Sem elas os prédios flutuavam
// soltos sobre o terreno; com elas o mapa lê como malha urbana vista de cima.
const CITY_COLS = 7;
const CITY_ROWS = 5;

function CityStreets({ ground }: { ground: GroundPalette }) {
  const cw = WORLD_W / CITY_COLS;
  const ch = WORLD_H / CITY_ROWS;
  const vertical = Array.from({ length: CITY_COLS - 1 }, (_, i) => (i + 1) * cw);
  const horizontal = Array.from({ length: CITY_ROWS - 1 }, (_, i) => (i + 1) * ch);
  return (
    <g pointerEvents="none">
      {vertical.map((x) => (
        <g key={`sv${x}`}>
          <line
            x1={x}
            y1={-GROUND_PAD}
            x2={x}
            y2={WORLD_H + GROUND_PAD}
            stroke="oklch(1 0 0 / 0.05)"
            strokeWidth="4.6"
          />
          <line
            x1={x}
            y1={-GROUND_PAD}
            x2={x}
            y2={WORLD_H + GROUND_PAD}
            stroke={ground.patch}
            strokeWidth="4.2"
          />
          <line
            x1={x}
            y1={-GROUND_PAD}
            x2={x}
            y2={WORLD_H + GROUND_PAD}
            stroke="oklch(0.66 0.02 80 / 0.3)"
            strokeWidth="0.16"
            strokeDasharray="1.6 2.6"
          />
        </g>
      ))}
      {horizontal.map((y) => (
        <g key={`sh${y}`}>
          <line
            x1={-GROUND_PAD}
            y1={y}
            x2={WORLD_W + GROUND_PAD}
            y2={y}
            stroke="oklch(1 0 0 / 0.05)"
            strokeWidth="4.6"
          />
          <line
            x1={-GROUND_PAD}
            y1={y}
            x2={WORLD_W + GROUND_PAD}
            y2={y}
            stroke={ground.patch}
            strokeWidth="4.2"
          />
          <line
            x1={-GROUND_PAD}
            y1={y}
            x2={WORLD_W + GROUND_PAD}
            y2={y}
            stroke="oklch(0.66 0.02 80 / 0.3)"
            strokeWidth="0.16"
            strokeDasharray="1.6 2.6"
          />
        </g>
      ))}
    </g>
  );
}

// QUARTEIRÕES: em cidade o chão é construído, não mato. A malha é de QUARTEIRÕES
// (2 a 4 prédios agrupados, mesma quadra, mesma rotação) separados por ruas — sem isso
// o campo virava uma grade de caixas iguais. Algumas quadras são praça ou escombro.
function cityBlocks(): TerrainDetail[] {
  const out: TerrainDetail[] = [];
  const rand = (n: number) => {
    const h = Math.sin(n * 12.9898) * 43758.5453;
    return h - Math.floor(h);
  };
  const cols = CITY_COLS;
  const rows = CITY_ROWS;
  const cw = WORLD_W / cols;
  const ch = WORLD_H / rows;
  for (let gy = 0; gy < rows; gy++) {
    for (let gx = 0; gx < cols; gx++) {
      const n = gy * cols + gx;
      if (rand(n + 3) < 0.1) continue; // praça / terreno vazio
      const cx = (gx + 0.5) * cw + (rand(n + 9) - 0.5) * cw * 0.1;
      const cy = (gy + 0.5) * ch + (rand(n + 19) - 0.5) * ch * 0.1;
      const rot = (rand(n + 11) - 0.5) * 5;
      const count = 2 + Math.floor(rand(n + 5) * 3);
      for (let i = 0; i < count; i++) {
        const a = (i / count) * Math.PI * 2 + rand(n + i * 13) * 0.9;
        const r = Math.min(cw, ch) * 0.2;
        const x = cx + Math.cos(a) * r * (0.5 + rand(n + i * 7) * 0.9);
        const y = cy + Math.sin(a) * r * (0.5 + rand(n + i * 17) * 0.9);
        if (x < 4 || x > WORLD_W - 4 || y < 4 || y > WORLD_H - 4) continue;
        out.push({
          kind: rand(n + i * 23) > 0.88 ? "rubble" : "block",
          x,
          y,
          s: 0.55 + rand(n + i * 29) * 0.55,
          rot,
          lit: rand(n + i * 31) > 0.62,
        });
      }
    }
  }
  return out;
}

function terrainDetails(terrain: string): TerrainDetail[] {
  if (terrain === "Cidade") return cityBlocks();
  const out: TerrainDetail[] = [];
  const jitter = (n: number) => {
    const h = Math.sin(n * 78.233) * 43758.5453;
    return h - Math.floor(h);
  };
  const kinds: TerrainDetail["kind"][] =
    terrain === "Floresta"
      ? ["bush", "bush", "tuft"]
      : terrain === "Montanha"
        ? ["rock", "rock", "tuft"]
        : terrain === "Cidade"
          ? ["rock", "tuft"]
          : ["tuft", "tuft", "rock"];
  // Grade irregular que cobre todo o campo (não é grade visual: o deslocamento
  // pseudoaleatório quebra o alinhamento). Escala junto com as dimensões do mundo.
  const cols = 6;
  const rows = 4;
  for (let gy = 0; gy < rows; gy++) {
    for (let gx = 0; gx < cols; gx++) {
      const n = gy * cols + gx;
      const x = (WORLD_W / cols) * (gx + 0.5) + (jitter(n) - 0.5) * (WORLD_W / cols) * 0.6;
      const y = (WORLD_H / rows) * (gy + 0.5) + (jitter(n + 100) - 0.5) * (WORLD_H / rows) * 0.6;
      if (x < 2 || x > WORLD_W - 2 || y < 2 || y > WORLD_H - 2) continue;
      out.push({ kind: kinds[n % kinds.length]!, x, y, s: 0.6 + jitter(n + 7) * 0.7 });
    }
  }
  return out;
}
// RELEVO: manchas de sombra/realce no solo que fingem elevação (luz vinda de noroeste).
// São determinísticas e vivem ANTES das unidades: o chão ganha volume sem competir com
// a leitura tática. Em cidade o terreno é plano, então não há relevo.
type Relief = { x: number; y: number; rx: number; ry: number; rot: number; strength: number };

function terrainRelief(terrain: string): Relief[] {
  if (terrain === "Cidade") return [];
  const strength = terrain === "Montanha" ? 1 : terrain === "Floresta" ? 0.7 : 0.45;
  const cols = terrain === "Montanha" ? 5 : 4;
  const rows = terrain === "Montanha" ? 4 : 3;
  const jitter = (n: number) => {
    const h = Math.sin(n * 127.1) * 43758.5453;
    return h - Math.floor(h);
  };
  const out: Relief[] = [];
  for (let gy = 0; gy < rows; gy++) {
    for (let gx = 0; gx < cols; gx++) {
      const n = gy * cols + gx;
      out.push({
        x:
          FIELD_MARGIN_X +
          (FIELD_W / cols) * (gx + 0.5) +
          (jitter(n) - 0.5) * (FIELD_W / cols) * 0.5,
        y:
          FIELD_MARGIN_Y +
          (FIELD_H / rows) * (gy + 0.5) +
          (jitter(n + 40) - 0.5) * (FIELD_H / rows) * 0.5,
        rx: 10 + jitter(n + 9) * 14,
        ry: 5 + jitter(n + 13) * 7,
        rot: jitter(n + 21) * 40 - 20,
        strength: strength * (0.6 + jitter(n + 33) * 0.5),
      });
    }
  }
  return out;
}

// RIO: um curso contínuo, não uma fita reta. Os segmentos de colisão do motor são
// encadeados num único traçado, com curvas arredondadas, largura variável, margem de
// areia, juncos, pedras e veios de correnteza. As pontes são desenhadas por cima,
// como estrutura física (tabuleiro, guarda-corpo, treliça, cabeceiras e acessos).
type CoursePoint = { x: number; y: number };

function buildCoursePoints(bands: WaterBand[]): CoursePoint[] {
  const remaining = [...bands];
  const first = remaining.shift();
  if (!first) return [];
  const pts: CoursePoint[] = [
    { x: first.from[0], y: first.from[1] },
    { x: first.to[0], y: first.to[1] },
  ];
  while (remaining.length) {
    const last = pts[pts.length - 1]!;
    const idx = remaining.findIndex((b) => {
      const atFrom = Math.abs(b.from[0] - last.x) < 0.02 && Math.abs(b.from[1] - last.y) < 0.02;
      const atTo = Math.abs(b.to[0] - last.x) < 0.02 && Math.abs(b.to[1] - last.y) < 0.02;
      return atFrom || atTo;
    });
    if (idx < 0) break;
    const band = remaining.splice(idx, 1)[0]!;
    const atFrom = Math.abs(band.from[0] - last.x) < 0.02 && Math.abs(band.from[1] - last.y) < 0.02;
    pts.push(atFrom ? { x: band.to[0], y: band.to[1] } : { x: band.from[0], y: band.from[1] });
  }
  return pts;
}

function roundedCourse(points: CoursePoint[], radius = 7, steps = 7): CoursePoint[] {
  if (points.length < 2) return points;
  const out: CoursePoint[] = [points[0]!];
  for (let i = 1; i < points.length - 1; i += 1) {
    const prev = points[i - 1]!;
    const p = points[i]!;
    const next = points[i + 1]!;
    const inLen = Math.hypot(p.x - prev.x, p.y - prev.y) || 1;
    const outLen = Math.hypot(next.x - p.x, next.y - p.y) || 1;
    const r = Math.min(radius, inLen * 0.45, outLen * 0.45);
    const a = { x: p.x - ((p.x - prev.x) / inLen) * r, y: p.y - ((p.y - prev.y) / inLen) * r };
    const b = { x: p.x + ((next.x - p.x) / outLen) * r, y: p.y + ((next.y - p.y) / outLen) * r };
    out.push(a);
    for (let k = 1; k <= steps; k += 1) {
      const t = k / (steps + 1);
      const mt = 1 - t;
      out.push({
        x: mt * mt * a.x + 2 * mt * t * p.x + t * t * b.x,
        y: mt * mt * a.y + 2 * mt * t * p.y + t * t * b.y,
      });
    }
    out.push(b);
  }
  out.push(points[points.length - 1]!);
  return out;
}

function sampleCourse(points: CoursePoint[], spacing = 1.5): CoursePoint[] {
  if (points.length < 2) return points;
  const out: CoursePoint[] = [points[0]!];
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const n = Math.max(1, Math.round(len / spacing));
    for (let k = 1; k <= n; k += 1) {
      const t = k / n;
      out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    }
  }
  return out;
}

function courseNormals(points: CoursePoint[]): CoursePoint[] {
  return points.map((p, i) => {
    const a = points[Math.max(0, i - 1)]!;
    const b = points[Math.min(points.length - 1, i + 1)]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    return { x: -dy / len, y: dx / len };
  });
}

function courseRibbon(
  points: CoursePoint[],
  normals: CoursePoint[],
  halfAt: (i: number, p: CoursePoint) => number,
): string {
  const left: string[] = [];
  const right: string[] = [];
  for (let i = 0; i < points.length; i += 1) {
    const p = points[i]!;
    const n = normals[i]!;
    const half = Math.max(0.2, halfAt(i, p));
    left.push(`${(p.x + n.x * half).toFixed(2)},${(p.y + n.y * half).toFixed(2)}`);
    right.push(`${(p.x - n.x * half).toFixed(2)},${(p.y - n.y * half).toFixed(2)}`);
  }
  return `M ${left.join(" L ")} L ${right.reverse().join(" L ")} Z`;
}

function BridgeGlyph({
  bridge,
  vertical,
  index,
}: {
  bridge: Rect;
  vertical: boolean;
  index: number;
}) {
  const { x, y, w, h } = bridge;
  const cx = x + w / 2;
  const cy = y + h / 2;
  const planks = 8;
  const truss = 7;
  return (
    <g>
      {/* Acesso de terra nas duas cabeceiras: a ponte não nasce do nada. */}
      {vertical ? (
        <>
          <rect x={x - 4.5} y={cy - 2.2} width={w + 9} height={4.4} fill="oklch(0.44 0.035 78)" opacity="0.72" />
          <line x1={x - 4.5} y1={cy} x2={x + w + 4.5} y2={cy} stroke="oklch(0.72 0.04 82 / 0.38)" strokeWidth="0.28" strokeDasharray="1.1 1.1" />
        </>
      ) : (
        <>
          <rect x={cx - 2.2} y={y - 4.5} width={4.4} height={h + 9} fill="oklch(0.44 0.035 78)" opacity="0.72" />
          <line x1={cx} y1={y - 4.5} x2={cx} y2={y + h + 4.5} stroke="oklch(0.72 0.04 82 / 0.38)" strokeWidth="0.28" strokeDasharray="1.1 1.1" />
        </>
      )}
      {/* Cabeceiras de pedra. */}
      {vertical ? (
        <>
          <rect x={x - 1.1} y={y - 0.8} width={2.4} height={h + 1.6} fill="oklch(0.4 0.02 80)" stroke="oklch(0.16 0.01 70)" strokeWidth="0.35" />
          <rect x={x + w - 1.3} y={y - 0.8} width={2.4} height={h + 1.6} fill="oklch(0.4 0.02 80)" stroke="oklch(0.16 0.01 70)" strokeWidth="0.35" />
        </>
      ) : (
        <>
          <rect x={x - 0.8} y={y - 1.1} width={w + 1.6} height={2.4} fill="oklch(0.4 0.02 80)" stroke="oklch(0.16 0.01 70)" strokeWidth="0.35" />
          <rect x={x - 0.8} y={y + h - 1.3} width={w + 1.6} height={2.4} fill="oklch(0.4 0.02 80)" stroke="oklch(0.16 0.01 70)" strokeWidth="0.35" />
        </>
      )}
      {/* Sombra do tabuleiro sobre a água. */}
      <rect x={x + 0.7} y={y + 0.9} width={w} height={h} fill="oklch(0 0 0 / 0.28)" />
      {/* Tabuleiro de madeira. */}
      <rect x={x} y={y} width={w} height={h} fill="oklch(0.38 0.045 62)" stroke="oklch(0.14 0.01 70)" strokeWidth="0.5" />
      <rect x={x + 0.35} y={y + 0.35} width={w - 0.7} height={h - 0.7} fill="none" stroke="oklch(0.72 0.05 72 / 0.4)" strokeWidth="0.22" />
      {/* Tábuas. */}
      {Array.from({ length: planks }).map((_, p) => {
        const t = (p + 1) / (planks + 1);
        return vertical ? (
          <line key={`plank${index}-${p}`} x1={x + w * t} y1={y + 0.55} x2={x + w * t} y2={y + h - 0.55} stroke="oklch(0.48 0.045 66)" strokeWidth="0.34" />
        ) : (
          <line key={`plank${index}-${p}`} x1={x + 0.55} y1={y + h * t} x2={x + w - 0.55} y2={y + h * t} stroke="oklch(0.48 0.045 66)" strokeWidth="0.34" />
        );
      })}
      {/* Guarda-corpo + treliça militar. */}
      {vertical ? (
        <>
          <line x1={x} y1={y + 0.7} x2={x + w} y2={y + 0.7} stroke="oklch(0.14 0.01 70)" strokeWidth="0.55" />
          <line x1={x} y1={y + h - 0.7} x2={x + w} y2={y + h - 0.7} stroke="oklch(0.14 0.01 70)" strokeWidth="0.55" />
          {Array.from({ length: truss }).map((_, t) => {
            const x0 = x + (w * t) / truss;
            const x1 = x + (w * (t + 0.5)) / truss;
            const x2 = x + (w * (t + 1)) / truss;
            return (
              <path key={`truss${index}-${t}`} d={`M${x0.toFixed(2)},${(y + 1).toFixed(2)} L${x1.toFixed(2)},${(y + h - 1).toFixed(2)} L${x2.toFixed(2)},${(y + 1).toFixed(2)}`} fill="none" stroke="oklch(0.3 0.035 66 / 0.8)" strokeWidth="0.2" />
            );
          })}
        </>
      ) : (
        <>
          <line x1={x + 0.7} y1={y} x2={x + 0.7} y2={y + h} stroke="oklch(0.14 0.01 70)" strokeWidth="0.55" />
          <line x1={x + w - 0.7} y1={y} x2={x + w - 0.7} y2={y + h} stroke="oklch(0.14 0.01 70)" strokeWidth="0.55" />
          {Array.from({ length: truss }).map((_, t) => {
            const y0 = y + (h * t) / truss;
            const y1 = y + (h * (t + 0.5)) / truss;
            const y2 = y + (h * (t + 1)) / truss;
            return (
              <path key={`truss${index}-${t}`} d={`M${(x + 1).toFixed(2)},${y0.toFixed(2)} L${(x + w - 1).toFixed(2)},${y1.toFixed(2)} L${(x + 1).toFixed(2)},${y2.toFixed(2)}`} fill="none" stroke="oklch(0.3 0.035 66 / 0.8)" strokeWidth="0.2" />
            );
          })}
        </>
      )}
      {/* Eixo de travessia: setas nas duas cabeceiras, para ler entrada/saída. */}
      {vertical ? (
        <>
          <line x1={x - 5.5} y1={cy} x2={x + w + 5.5} y2={cy} stroke="oklch(0.9 0.12 88 / 0.5)" strokeWidth="0.26" strokeDasharray="1.1 1.1" />
          <path d={`M${x - 5.5},${cy} l1.4,-1.1 v2.2 z`} fill="oklch(0.9 0.12 88 / 0.8)" />
          <path d={`M${x + w + 5.5},${cy} l-1.4,-1.1 v2.2 z`} fill="oklch(0.9 0.12 88 / 0.8)" />
        </>
      ) : (
        <>
          <line x1={cx} y1={y - 5.5} x2={cx} y2={y + h + 5.5} stroke="oklch(0.9 0.12 88 / 0.5)" strokeWidth="0.26" strokeDasharray="1.1 1.1" />
          <path d={`M${cx},${y - 5.5} l-1.1,1.4 h2.2 z`} fill="oklch(0.9 0.12 88 / 0.8)" />
          <path d={`M${cx},${y + h + 5.5} l-1.1,-1.4 h2.2 z`} fill="oklch(0.9 0.12 88 / 0.8)" />
        </>
      )}
      {/* Placa curta: identifica a travessia sem depender só de texto solto. */}
      {w >= 7 && (
        <g>
          <rect x={cx - 3.4} y={y - 2.35} width={6.8} height={1.9} fill="oklch(0.12 0.01 70 / 0.82)" stroke="oklch(0.72 0.06 78 / 0.5)" strokeWidth="0.16" />
          <text x={cx} y={y - 1.02} textAnchor="middle" fontSize="1.25" fill="oklch(0.88 0.05 82)" fontFamily="monospace" letterSpacing="0.08">PONTE</text>
        </g>
      )}
    </g>
  );
}

function RiverCourse({ bands }: { bands: WaterBand[] }) {
  const raw = buildCoursePoints(bands);
  if (raw.length < 2) return null;
  const points = sampleCourse(roundedCourse(raw), 1.6);
  const normals = courseNormals(points);
  const width = Math.max(...bands.map((b) => b.width));
  const phase = raw[0]!.x * 0.07 + raw[0]!.y * 0.05;
  const widthAt = (i: number) => width * (0.88 + 0.12 * Math.sin(i * 0.17 + phase));
  // Meandro curto: desloca o eixo visual, mantendo-o dentro da faixa de colisão.
  const center = points.map((p, i) => {
    const n = normals[i]!;
    const s = i * 1.6;
    const off = Math.sin(s * 0.11 + phase) * 0.55 + Math.sin(s * 0.29 + phase * 1.7) * 0.28;
    return { x: p.x + n.x * off, y: p.y + n.y * off };
  });
  const centerNormals = courseNormals(center);
  const ribbon = (extra: number) =>
    courseRibbon(center, centerNormals, (i) => Math.max(0.3, widthAt(i) / 2 + extra));
  const centerPath = center.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(" ");
  const bridges = bands.flatMap((band) => {
    const vertical = Math.abs(band.to[1] - band.from[1]) >= Math.abs(band.to[0] - band.from[0]);
    return band.bridges.map((bridge, i) => ({ bridge, vertical, key: `${band.id}-b${i}` }));
  });
  const step = Math.max(3, Math.floor(points.length / 26));
  const rippleIdx = Array.from({ length: Math.floor(points.length / step) }, (_, i) => i * step + 2).filter((i) => i < points.length - 1);
  const reedIdx = Array.from({ length: Math.floor(points.length / (step * 0.8)) }, (_, i) => i * Math.floor(step * 0.8) + 1).filter((i) => i < points.length - 1);
  return (
    <g pointerEvents="none">
      {/* Vegetação ripária: mancha verde-escura mais larga, quebra a borda artificial. */}
      <g filter="url(#roadRough)">
        <path d={ribbon(width * 0.95)} fill="oklch(0.28 0.04 120)" opacity="0.3" />
        <path d={ribbon(2.8)} fill="oklch(0.52 0.04 82)" opacity="0.42" />
      </g>
      {/* Lâmina d'água: borda escura, corpo médio e veio claro. */}
      <path d={ribbon(0)} fill="oklch(0.2 0.055 228)" opacity="0.96" />
      <path d={ribbon(-width * 0.2)} fill="oklch(0.29 0.065 220)" opacity="0.9" />
      <path d={ribbon(-width * 0.38)} fill="oklch(0.38 0.06 212)" opacity="0.62" />
      <path d={centerPath} fill="none" stroke="oklch(0.64 0.05 205 / 0.2)" strokeWidth="0.18" strokeLinecap="round" />
      {/* Veios e espumas: traços perpendiculares e linhas de fluxo. */}
      {rippleIdx.map((i) => {
        const p = center[i]!;
        const n = centerNormals[i]!;
        const half = widthAt(i) * 0.32;
        return (
          <line
            key={`ripple${i}`}
            x1={p.x + n.x * half}
            y1={p.y + n.y * half}
            x2={p.x - n.x * half}
            y2={p.y - n.y * half}
            stroke="oklch(0.74 0.04 205 / 0.22)"
            strokeWidth="0.16"
            strokeLinecap="round"
          />
        );
      })}
      {rippleIdx.filter((_, i) => i % 3 === 0).map((i) => {
        const p = center[i]!;
        const n = centerNormals[i]!;
        const half = widthAt(i) * 0.18;
        return (
          <line
            key={`flow${i}`}
            x1={p.x + n.x * half - n.y * 1.2}
            y1={p.y + n.y * half + n.x * 1.2}
            x2={p.x + n.x * half + n.y * 1.2}
            y2={p.y + n.y * half - n.x * 1.2}
            stroke="oklch(0.78 0.03 200 / 0.28)"
            strokeWidth="0.14"
            strokeLinecap="round"
          />
        );
      })}
      {/* Juncos alternados nas margens. */}
      {reedIdx.map((i, k) => {
        const p = center[i]!;
        const n = centerNormals[i]!;
        const side = k % 2 ? 1 : -1;
        const half = widthAt(i) / 2 + 0.45;
        const bx = p.x + n.x * half * side;
        const by = p.y + n.y * half * side;
        return (
          <g key={`reed${i}`}>
            <line x1={bx} y1={by} x2={bx + n.x * 0.75 * side + n.y * 0.18} y2={by + n.y * 0.75 * side - n.x * 0.18} stroke="oklch(0.36 0.07 118 / 0.6)" strokeWidth="0.14" strokeLinecap="round" />
            <line x1={bx + n.x * 0.12} y1={by + n.y * 0.12} x2={bx + n.x * 0.55 * side - n.y * 0.22} y2={by + n.y * 0.55 * side + n.x * 0.22} stroke="oklch(0.42 0.06 110 / 0.5)" strokeWidth="0.12" strokeLinecap="round" />
          </g>
        );
      })}
      {/* Bancos de areia e pedras: quebram a repetição do canal. */}
      {rippleIdx.filter((_, i) => i % 5 === 0).map((i) => {
        const p = center[i]!;
        const n = centerNormals[i]!;
        const side = i % 10 === 0 ? 1 : -1;
        const half = widthAt(i) * 0.24;
        return (
          <ellipse
            key={`bar${i}`}
            cx={p.x + n.x * half * side}
            cy={p.y + n.y * half * side}
            rx={1.1}
            ry={0.5}
            fill="oklch(0.64 0.05 82 / 0.38)"
          />
        );
      })}
      {bridges.map(({ bridge, vertical, key }) => (
        <BridgeGlyph key={key} bridge={bridge} vertical={vertical} index={key.length} />
      ))}
    </g>
  );
}

function RiverCourseGlyph({ bands }: { bands: WaterBand[] }) {
  const groups = new Map<string, WaterBand[]>();
  for (const band of bands) {
    const key = band.course ?? band.id;
    const list = groups.get(key) ?? [];
    list.push(band);
    groups.set(key, list);
  }
  return (
    <>
      {[...groups.entries()].map(([key, group]) => (
        <RiverCourse key={key} bands={group} />
      ))}
    </>
  );
}

// CANTEIRO DE PONTE: a travessia ainda não existe — a água bloqueia tudo. O
// contorno tracejado + cruz de medição marcam o vão; o arco de progresso enche
// conforme o engenheiro ergue a obra. É o "baú" que o jogador procura na margem.
function BridgeSiteGlyph({ site }: { site: BridgeSite }) {
  const x = site.x - site.w / 2;
  const y = site.y - site.h / 2;
  const pct = Math.max(0, Math.min(1, site.progress / 100));
  const r = Math.max(site.w, site.h) * 0.42;
  const circ = 2 * Math.PI * r;
  return (
    <g>
      <rect
        x={x}
        y={y}
        width={site.w}
        height={site.h}
        fill="oklch(0.3 0.03 80 / 0.35)"
        stroke="oklch(0.78 0.1 85)"
        strokeWidth="0.5"
        strokeDasharray="2.4 1.8"
      />
      {/* marca de medição: a futura linha do tabuleiro */}
      <line
        x1={site.x - site.w * 0.32}
        y1={site.y}
        x2={site.x + site.w * 0.32}
        y2={site.y}
        stroke="oklch(0.78 0.1 85 / 0.8)"
        strokeWidth="0.4"
        strokeDasharray="1.4 1.4"
      />
      {site.builderId || pct > 0 ? (
        <circle
          cx={site.x}
          cy={site.y - Math.max(site.h, site.w) * 0.28}
          r={r}
          fill="none"
          stroke="oklch(0.78 0.1 85 / 0.9)"
          strokeWidth="1"
          strokeDasharray={`${circ * pct} ${circ}`}
          transform={`rotate(-90 ${site.x} ${site.y - Math.max(site.h, site.w) * 0.28})`}
        />
      ) : (
        <text
          x={site.x}
          y={site.y + 1.2}
          textAnchor="middle"
          fontSize="3.4"
          fontFamily="monospace"
          letterSpacing="0.6"
          fill="oklch(0.82 0.1 85 / 0.85)"
        >
          PONTE
        </text>
      )}
    </g>
  );
}

function RiverGlyph({ terrain }: { terrain: string }) {
  if (terrain !== "Travessia de rio") return null;
  const y0 = WORLD_H * 0.68;
  const y1 = WORLD_H * 0.9;
  const y2 = WORLD_H * 0.58;
  const d = `M ${-FIELD_MARGIN_X} ${y0} C ${WORLD_W * 0.3} ${y0 - 14}, ${WORLD_W * 0.55} ${y2 + 12}, ${WORLD_W} ${y2}`;
  return (
    <g pointerEvents="none" fill="none" strokeLinecap="round">
      <path d={d} stroke="oklch(0.62 0.05 88)" strokeWidth="13" opacity="0.5" />
      <path d={d} stroke="oklch(0.34 0.06 228)" strokeWidth="10" />
      <path d={d} stroke="oklch(0.46 0.08 220)" strokeWidth="7.5" />
      <path
        d={d}
        stroke="oklch(0.68 0.09 205)"
        strokeWidth="0.7"
        strokeDasharray="4 5"
        opacity="0.55"
      />
      <path
        d={`M ${-FIELD_MARGIN_X} ${y1} C ${WORLD_W * 0.4} ${y1 + 8}, ${WORLD_W * 0.7} ${y1 - 10}, ${WORLD_W} ${y1 - 4}`}
        stroke="oklch(0.42 0.05 90)"
        strokeWidth="0.5"
        strokeDasharray="2 3"
        opacity="0.45"
      />
    </g>
  );
}

function TerrainDetailGlyph({
  detail: d,
  ground,
}: {
  detail: TerrainDetail;
  ground: GroundPalette;
}) {
  if (d.kind === "block") {
    const w = 5.4;
    const dep = 3.4;
    const hgt = 1.1;
    return (
      <g transform={`translate(${d.x} ${d.y}) rotate(${d.rot ?? 0}) scale(${d.s})`}>
        <ellipse
          cx="0.9"
          cy={dep / 2 + 0.9}
          rx={w * 0.62}
          ry={dep * 0.42}
          fill="oklch(0 0 0 / 0.26)"
        />
        {/* parede voltada para a luz (noroeste) */}
        <path
          d={`M ${-w / 2} ${dep / 2 - hgt} L ${w / 2} ${dep / 2 - hgt} L ${w / 2} ${dep / 2} L ${-w / 2} ${dep / 2} Z`}
          fill={ground.detail}
        />
        {/* telhado */}
        <path
          d={`M ${-w / 2} ${-dep / 2 - hgt} L ${w / 2} ${-dep / 2 - hgt} L ${w / 2} ${dep / 2 - hgt} L ${-w / 2} ${dep / 2 - hgt} Z`}
          fill={ground.detailLight}
          stroke="oklch(0 0 0 / 0.35)"
          strokeWidth="0.1"
        />
        {/* cumeeira e caixa d'água dão volume ao telhado */}
        <line
          x1={-w / 2 + 0.5}
          y1={-hgt}
          x2={w / 2 - 0.5}
          y2={-hgt}
          stroke="oklch(1 0 0 / 0.07)"
          strokeWidth="0.12"
        />
        <rect
          x={-w / 2 + 1.1}
          y={-dep / 2 - hgt + 0.5}
          width="1"
          height="0.9"
          fill="oklch(0 0 0 / 0.28)"
        />
        {d.lit && (
          <rect
            x={w / 2 - 1.5}
            y={-hgt + 0.35}
            width="0.9"
            height="0.6"
            fill="oklch(0.82 0.13 82 / 0.5)"
          />
        )}
      </g>
    );
  }
  if (d.kind === "rubble") {
    return (
      <g transform={`translate(${d.x} ${d.y}) rotate(${d.rot ?? 0}) scale(${d.s})`}>
        <ellipse cx="0" cy="0.3" rx="2.6" ry="1.5" fill="oklch(0 0 0 / 0.22)" />
        <path
          d="M-2.4 0.4 L-1.1 -0.9 L0.2 -0.3 L1.4 -1.1 L2.5 0.5 Z"
          fill={ground.patch}
          stroke="oklch(1 0 0 / 0.06)"
          strokeWidth="0.1"
        />
        <circle cx="-0.6" cy="1" r="0.35" fill={ground.detailLight} opacity="0.7" />
        <circle cx="1.2" cy="0.9" r="0.26" fill={ground.detailLight} opacity="0.55" />
      </g>
    );
  }
  if (d.kind === "rock") {
    return (
      <g transform={`translate(${d.x} ${d.y}) scale(${d.s})`}>
        <ellipse cx="0" cy="0.3" rx="1.1" ry="0.7" fill="oklch(0 0 0 / 0.18)" />
        <path
          d="M-1 0.2 L-0.4 -0.8 L0.5 -0.7 L1 0.2 Z"
          fill={ground.patch}
          stroke="oklch(1 0 0 / 0.08)"
          strokeWidth="0.1"
        />
      </g>
    );
  }
  if (d.kind === "bush") {
    return (
      <g transform={`translate(${d.x} ${d.y}) scale(${d.s})`}>
        <ellipse cx="0" cy="0.4" rx="1.2" ry="0.5" fill="oklch(0 0 0 / 0.2)" />
        <circle cx="-0.5" cy="-0.1" r="0.75" fill={ground.detail} />
        <circle cx="0.5" cy="0" r="0.7" fill={ground.detail} />
        <circle cx="0" cy="-0.5" r="0.7" fill={ground.detailLight} />
      </g>
    );
  }
  // tuft: tufo de grama
  return (
    <g
      transform={`translate(${d.x} ${d.y}) scale(${d.s})`}
      stroke={ground.detail}
      strokeWidth="0.16"
      strokeLinecap="round"
    >
      <line x1="0" y1="0.3" x2="-0.5" y2="-0.7" />
      <line x1="0" y1="0.3" x2="0" y2="-0.9" />
      <line x1="0" y1="0.3" x2="0.5" y2="-0.7" />
    </g>
  );
}

/** MINIMAPA: visão geral sempre visível, com o recorte da câmera quando ela aproxima.
 *  Clicar num ponto leva a câmera para lá (o mapa grande continua atrás). */
function BattleMinimap({
  state,
  focus,
  hiddenSide,
  onFocus,
  cam,
  stageW,
  stageH,
}: {
  state: BattleState;
  focus: CameraFocus | null;
  hiddenSide?: Side | null;
  onFocus: (x: number, y: number) => void;
  cam?: Camera;
  stageW?: number;
  stageH?: number;
}) {
  const W = 168;
  const H = Math.round((W * WORLD_H) / WORLD_W);
  const sx = (x: number) => (x / WORLD_W) * W;
  const sy = (y: number) => (y / WORLD_H) * H;
  const units = [...state.blue.units, ...state.red.units].filter(
    (u) => u.alive && (!hiddenSide || u.side !== hiddenSide || u.x < ENEMY_ZONE_X),
  );
  const hero = units.find((u) => u.hero);
  const zoom = focus?.zoom ?? 1;
  const vw = (WORLD_W / zoom) * (W / WORLD_W);
  const vh = (WORLD_H / zoom) * (H / WORLD_H);
  const vx = sx(focus?.x ?? WORLD_W / 2) - vw / 2;
  const vy = sy(focus?.y ?? WORLD_H / 2) - vh / 2;
  // O recorte da câmera no minimapa é um POLÍGONO, não um retângulo: em retrato o
  // campo gira 90° e o viewport real fica inclinado no mapa norte-acima. Antes o
  // retângulo fixo mentia a área visível e reforçava a leitura de "linha vertical".
  const viewport =
    cam && stageW && stageH
      ? (
          [
            [0, 0],
            [stageW, 0],
            [stageW, stageH],
            [0, stageH],
          ] as Array<[number, number]>
        ).map(([px, py]) => {
          const w = stageToWorld(cam, px, py);
          return `${sx(w.x).toFixed(1)},${sy(w.y).toFixed(1)}`;
        })
      : null;
  const handleClick = (e: ReactPointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    onFocus(
      ((e.clientX - rect.left) / rect.width) * WORLD_W,
      ((e.clientY - rect.top) / rect.height) * WORLD_H,
    );
  };
  return (
    <svg
      data-testid="battle-minimap"
      aria-label="Minimapa do teatro"
      viewBox={`0 0 ${W} ${H}`}
      className="block h-auto w-full cursor-crosshair border border-border/80 bg-background/90 shadow-lg"
      onPointerDown={handleClick}
    >
      <defs>
        <clipPath id="minimap-clip">
          <rect width={W} height={H} rx="2" />
        </clipPath>
      </defs>
      <rect width={W} height={H} fill="oklch(0.1 0.01 80)" />
      {/* RIO: o mesmo curso do mapa grande, para o minimapa não mentir a geografia. */}
      {(state.config.arena.water ?? []).map((w) => (
        <line
          key={`mini-${w.id}`}
          x1={sx(w.from[0])}
          y1={sy(w.from[1])}
          x2={sx(w.to[0])}
          y2={sy(w.to[1])}
          stroke="oklch(0.46 0.075 222)"
          strokeWidth={Math.max(1, (w.width / WORLD_W) * W)}
          strokeLinecap="round"
        />
      ))}
      {(state.config.arena.water ?? []).flatMap((w) =>
        w.bridges.map((b, i) => (
          <rect
            key={`mini-${w.id}-b${i}`}
            x={sx(b.x)}
            y={sy(b.y)}
            width={Math.max(1.2, (b.w / WORLD_W) * W)}
            height={Math.max(1.2, (b.h / WORLD_H) * H)}
            fill="oklch(0.68 0.09 78)"
          />
        )),
      )}
      {/* ESTRADAS: a malha viária do módulo aparece no minimapa — é por ela que
          a tropa marcha, então o jogador lê o avanço como quem lê um mapa. */}
      {(state.config.arena.roads ?? []).map((road) => (
        <polyline
          key={road.id}
          points={road.points.map((p) => `${sx(p[0]).toFixed(1)},${sy(p[1]).toFixed(1)}`).join(" ")}
          fill="none"
          stroke="oklch(0.6 0.05 85 / 0.4)"
          strokeWidth="0.8"
        />
      ))}
      {state.territories.map((t) => (
        <circle
          key={t.id}
          cx={sx(t.x)}
          cy={sy(t.y)}
          r={Math.max(2.2, t.radius * (W / WORLD_W) * 0.9)}
          fill={t.owner === "neutro" ? "oklch(0.55 0.02 85)" : sideColor(t.owner)}
          fillOpacity={t.strategic ? 0.95 : 0.45}
          stroke={t.strategic ? "var(--primary)" : "none"}
          strokeWidth={t.strategic ? 1.1 : 0}
        />
      ))}
      {state.structures.map((s) =>
        s.alive && (!hiddenSide || s.side !== hiddenSide || s.x < ENEMY_ZONE_X) ? (
          <rect
            key={s.id}
            x={sx(s.x) - 1.6}
            y={sy(s.y) - 1.6}
            width={3.2}
            height={3.2}
            fill={sideColor(s.side)}
          />
        ) : null,
      )}
      {units.map((u) => (
        <circle
          key={u.id}
          cx={sx(u.x)}
          cy={sy(u.y)}
          r={u.hero ? 2.4 : 1.1}
          fill={sideColor(u.side)}
          fillOpacity={u.hero ? 1 : 0.75}
        />
      ))}
      {hero && (
        <circle
          cx={sx(hero.x)}
          cy={sy(hero.y)}
          r={4.2}
          fill="none"
          stroke="var(--primary)"
          strokeWidth={1.2}
        />
      )}
      {hiddenSide && (
        <rect
          x={hiddenSide === "red" ? sx(ENEMY_ZONE_X) : 0}
          y={0}
          width={W / 3}
          height={H}
          fill="oklch(0.02 0.01 80 / 0.82)"
          stroke="oklch(1 0 0 / 0.12)"
          strokeWidth="0.6"
        />
      )}
      {viewport ? (
        <polygon
          points={viewport.join(" ")}
          fill="var(--primary)"
          fillOpacity="0.08"
          stroke="var(--primary)"
          strokeWidth={1.2}
          clipPath="url(#minimap-clip)"
        />
      ) : (
        zoom > 1 && (
          <rect
            x={vx}
            y={vy}
            width={vw}
            height={vh}
            fill="none"
            stroke="var(--primary)"
            strokeWidth={1.2}
          />
        )
      )}
    </svg>
  );
}

export function BattleArena({
  state,
  localSide = "blue",
  selectedUnitId,
  onSelectUnit,
  onMoveSelected,
  onMoveGroup,
  operationActive,
  baseLabels,
  originId,
  destination,
  onPickOrigin,
  onPickDestination,
  onCancelOperation,
  onDropCard,
  grenadeMode = false,
  grenadeRange = 18,
  onGrenadeTarget,
  onDriveHero,
  onCameraModeChange,
  hudTopInset = HUD_TOP_INSET,
}: Props) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  // Lado local e adversário: a arena era fixa no azul. Parametrizar aqui deixa o
  // convidado do PvP (vermelho) jogar com a mesma interface, sem duplicar componentes.
  const ally: Side = localSide;
  const foe: Side = localSide === "blue" ? "red" : "blue";
  const allyUnits = state[ally].units;
  const foeUnits = state[foe].units;
  // CÂMERA DE COMANDO: uma linguagem só, 2D. MACRO já abre aproximado no setor do
  // chanceler (o mapa inteiro não cabe nem ajuda a comandar); MICRO desce mais no
  // mesmo mapa. O jogador arrasta para os lados e usa a roda/pinça para aproximar.
  const [cameraMode, setCameraMode] = useState<CameraMode>("macro");
  // Quando o jogador entra num módulo ou arrasta/pinça, a câmera para de seguir o
  // chanceler automaticamente — ele está explorando outro bloco.
  const [freeLook, setFreeLook] = useState(false);
  // SETOR ABERTO: a vista individual é um recorte do MESMO mundo, não um mapa novo.
  // `null` = mapa macro/close do chanceler; 0..4 = M1..M5 em tela cheia.
  const [sectorIndex, setSectorIndex] = useState<number | null>(null);
  const [moduleIntro, setModuleIntro] = useState<{ label: string; name: string } | null>(null);
  const heroUnit = allyUnits.find((u) => u.alive && u.hero);
  const [cameraFocus, setCameraFocus] = useState<CameraFocus | null>(() => {
    const h = state[ally].units.find((u) => u.alive && u.hero);
    return h ? { x: h.x, y: h.y, zoom: MACRO_ZOOM } : null;
  });
  // CÂMERA ANIMADA: trocar de modo/setor com um corte seco fazia o campo "pular" e
  // o jogador perdia a referência de onde estava. O foco de desenho persegue o alvo
  // em ~360 ms; pan/zoom e o acompanhamento do chanceler continuam instantâneos.
  const [displayFocus, setDisplayFocus] = useState<CameraFocus | null>(cameraFocus);
  const displayFocusRef = useRef<CameraFocus | null>(cameraFocus);
  const cameraTweenRef = useRef<number | null>(null);
  const cameraModeRef = useRef(cameraMode);
  const cameraSectorRef = useRef(sectorIndex);
  useEffect(() => {
    const jumped = cameraModeRef.current !== cameraMode || cameraSectorRef.current !== sectorIndex;
    cameraModeRef.current = cameraMode;
    cameraSectorRef.current = sectorIndex;
    if (jumped) return;
    if (cameraTweenRef.current !== null) return;
    displayFocusRef.current = cameraFocus;
    setDisplayFocus(cameraFocus);
  }, [cameraFocus, cameraMode, sectorIndex]);
  useEffect(() => {
    const from = displayFocusRef.current;
    const to = cameraFocus;
    if (!from || !to) {
      displayFocusRef.current = to;
      setDisplayFocus(to);
      return;
    }
    const fromZoom = from.zoom ?? 1;
    const toZoom = to.zoom ?? 1;
    if (
      Math.abs(from.x - to.x) < 0.01 &&
      Math.abs(from.y - to.y) < 0.01 &&
      Math.abs(fromZoom - toZoom) < 0.01
    )
      return;
    const start = typeof performance !== "undefined" ? performance.now() : Date.now();
    const reduceMotion =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const duration = reduceMotion ? 0 : 360;
    const step = (now: number) => {
      const t = Math.min(1, Math.max(0, (now - start) / duration));
      const e = 1 - Math.pow(1 - t, 3);
      const next = {
        x: from.x + (to.x - from.x) * e,
        y: from.y + (to.y - from.y) * e,
        zoom: fromZoom + (toZoom - fromZoom) * e,
      };
      displayFocusRef.current = next;
      setDisplayFocus(next);
      if (t < 1) cameraTweenRef.current = requestAnimationFrame(step);
      else {
        cameraTweenRef.current = null;
        displayFocusRef.current = to;
        setDisplayFocus(to);
      }
    };
    if (cameraTweenRef.current !== null) cancelAnimationFrame(cameraTweenRef.current);
    cameraTweenRef.current = requestAnimationFrame(step);
    return () => {
      if (cameraTweenRef.current !== null) {
        cancelAnimationFrame(cameraTweenRef.current);
        cameraTweenRef.current = null;
      }
    };
    // O alvo é lido no instante da troca de modo/setor; pan e zoom não reanimam.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cameraMode, sectorIndex]);
  // ARRASTAR O MAPA: um toque sem deslocamento continua sendo ordem/seleção; a partir
  // de alguns pixels o gesto vira PAN da câmera. É o que permite explorar o teatro
  // aproximado sem voltar ao mapa inteiro.
  const panRef = useRef<{
    id: number;
    x: number;
    y: number;
    fx: number;
    fy: number;
    zoom: number;
    scale: number;
    moved: boolean;
  } | null>(null);
  const [panning, setPanning] = useState(false);
  // PINÇA (dois dedos): a distância entre os toques vira zoom; o centro do gesto
  // permanece no mesmo ponto do mapa. Um dedo continua sendo pan.
  const pointersRef = useRef(new Map<number, { x: number; y: number }>());
  const pinchRef = useRef<{ dist: number; zoom: number; fx: number; fy: number } | null>(null);
  const pinchedRef = useRef(false);
  useEffect(() => {
    if (cameraMode !== "micro" || freeLook) return;
    let raf = 0;
    let last = 0;
    const tick = (now: number) => {
      if (now - last > 120) {
        last = now;
        const hero = state[ally].units.find((u) => u.alive && u.hero);
        if (hero)
          setCameraFocus((f) => ({ x: hero.x, y: hero.y, zoom: f?.zoom ?? TACTICAL_ZOOM }));
        else {
          setCameraFocus(null);
          setCameraMode("macro");
          onCameraModeChange?.("macro");
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [cameraMode, freeLook, state, ally, onCameraModeChange]);
  // CONTROLE DOS MÓDULOS: cada coluna pertence a quem tiver mais territórios nela.
  // O próximo módulo só abre quando o anterior está inteiramente aliado.
  const moduleControl = (index: number): "aliado" | "inimigo" | "contestado" => {
    const width = WORLD_W / MODULE_GROUPS.length;
    const x0 = index * width;
    const x1 = x0 + width;
    const ts = state.territories.filter((t) => t.x >= x0 && t.x < x1);
    const blue = ts.filter((t) => t.owner === "blue").length;
    const red = ts.filter((t) => t.owner === "red").length;
    const structures = state.structures.filter(
      (s) => s.alive && s.x >= x0 && s.x < x1 && s.kind === "base-principal",
    );
    if (structures.some((s) => s.side === "blue")) return "aliado";
    if (structures.some((s) => s.side === "red")) return "inimigo";
    return blue > red ? "aliado" : red > blue ? "inimigo" : "contestado";
  };
  const focusModule = (index: number) => {
    const bounds = sectorBounds(index);
    onCancelOperation?.();
    onSelectUnit(null);
    setFreeLook(true);
    setSectorIndex(index);
    setCameraMode("micro");
    setCameraFocus({ x: (bounds.west + bounds.east) / 2, y: WORLD_H / 2, zoom: SECTOR_ZOOM });
    onCameraModeChange?.("micro");
    // Sem cartão de módulo sobre o terreno: o recorte e a ponte já dizem onde o
    // jogador está. O nome do setor fica no painel de câmera, fora do terreno.
    setModuleIntro(null);
  };
  // PROGRESSÃO GEOGRÁFICA: quando o chanceler cruza uma ponte e muda de coluna, a
  // câmera abre o setor seguinte. Não é um botão de "próxima região": a troca só
  // acontece depois de uma travessia real pelo tabuleiro.
  const heroSector = heroUnit
    ? Math.max(0, Math.min(MODULE_GROUPS.length - 1, Math.floor(heroUnit.x / (WORLD_W / MODULE_GROUPS.length))))
    : null;
  const lastHeroSector = useRef<number | null>(null);
  const pendingSector = useRef<number | null>(null);
  useEffect(() => {
    if (sectorIndex === null || heroSector === null) return;
    const onBridge = (state.config.arena.water ?? []).some((band) =>
      band.bridges.some(
        (b) =>
          heroUnit !== undefined &&
          heroUnit.x >= b.x &&
          heroUnit.x <= b.x + b.w &&
          heroUnit.y >= b.y &&
          heroUnit.y <= b.y + b.h,
      ),
    );
    const previous = lastHeroSector.current;
    lastHeroSector.current = heroSector;
    // Mudou de coluna pisando no tabuleiro: a travessia está em curso. A vista
    // continua na origem até a tropa sair da ponte e firmar pé no setor novo.
    if (previous !== null && previous !== heroSector) {
      pendingSector.current = onBridge ? heroSector : null;
      return;
    }
    if (pendingSector.current !== null && !onBridge) {
      const target = pendingSector.current;
      pendingSector.current = null;
      focusModule(target);
    }
    // `focusModule` é recriado a cada render; incluí-lo reiniciaria o efeito a
    // cada tick de combate. As dependências abaixo cobrem a posição e o setor.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [heroSector, sectorIndex, heroUnit?.x, heroUnit?.y]);
  useEffect(() => {
    if (!moduleIntro) return;
    const timer = window.setTimeout(() => setModuleIntro(null), 2600);
    return () => window.clearTimeout(timer);
  }, [moduleIntro]);

  const chooseCameraMode = (mode: CameraMode) => {
    setSectorIndex(null);
    if (mode === "micro") {
      const hero = state[ally].units.find((u) => u.alive && u.hero);
      if (!hero) return;
      onCancelOperation?.();
      onSelectUnit(null);
      setFreeLook(false);
      setCameraFocus({ x: hero.x, y: hero.y, zoom: TACTICAL_ZOOM });
    } else {
      // Macro não volta ao mapa inteiro: recentra no chanceler, já aproximado.
      const hero = state[ally].units.find((u) => u.alive && u.hero);
      setCameraFocus((f) => ({
        x: hero?.x ?? f?.x ?? WORLD_W / 2,
        y: hero?.y ?? f?.y ?? WORLD_H / 2,
        zoom: MACRO_ZOOM,
      }));
    }
    setCameraMode(mode);
    onCameraModeChange?.(mode);
  };
  // ATALHOS DE SETOR: com um módulo aberto, ←/→ troca de módulo e Esc volta ao
  // comando do chanceler. Não captura teclas enquanto o jogador digita.
  useEffect(() => {
    if (sectorIndex === null) return;
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        focusModule(Math.max(0, sectorIndex - 1));
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        focusModule(Math.min(MODULE_GROUPS.length - 1, sectorIndex + 1));
      } else if (event.key === "Escape") {
        event.preventDefault();
        chooseCameraMode("macro");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // As funções leem o estado atual; o efeito é rearmado quando o setor muda.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sectorIndex]);
  useEffect(() => {
    if (!grenadeMode) return;
    // Mirar granada no micro é atirar no escuro: armar abre o MACRO na hora.
    if (cameraMode === "micro") {
      setCameraMode("macro");
      setCameraFocus((f) => ({ ...(f ?? { x: WORLD_W / 2, y: WORLD_H / 2 }), zoom: MACRO_ZOOM }));
      onCameraModeChange?.("macro");
    }
  }, [grenadeMode, cameraMode, onCameraModeChange]);

  // Tamanho de layout do palco: alimenta a câmera (encaixe uniforme + giro em retrato).
  const [stageSize, setStageSize] = useState<{ w: number; h: number } | null>(null);
  // TROPA SELECIONADA (grupo). O jogador clica numa unidade e toda a tropa do MESMO
  // lançamento (o mesmo grupo) fica selecionada: um clique no mapa move o esquadrão
  // inteiro, sem precisar repetir a ordem unidade a unidade. Selecionar uma unidade de
  // outro lançamento troca a tropa ativa (Tropa A, depois Tropa B, ...).
  const [selectedGroup, setSelectedGroup] = useState<string | null>(null);
  // SEGUNDO CLIQUE NO MEMBRO: a seleção desce da TROPA para o INDIVÍDUO. O menu de
  // mandatos passa a mandar só naquela peça; "Ver tropa" devolve o comando ao bloco.
  const [individualMode, setIndividualMode] = useState(false);
  useEffect(() => {
    if (!selectedUnitId) {
      setSelectedGroup(null);
      setIndividualMode(false);
      return;
    }
    const u = [...state.blue.units, ...state.red.units].find((x) => x.id === selectedUnitId);
    setSelectedGroup(u?.groupId ?? null);
  }, [selectedUnitId, state.blue.units, state.red.units]);
  useEffect(() => {
    const el = stageRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const measure = () => setStageSize({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // Sem medida (SSR/jsdom) cai num palco padrão 16:9 — o mesmo encaixe do navegador.
  const stageW = stageSize?.w ?? 960;
  const stageH = stageSize?.h ?? 540;
  // MICRO e MACRO são o MESMO mapa 2D; só mudam o zoom e o centro. A vista de MESA
  // (mesa inclinada) faz a projeção casar com a tela — o campo cobre o palco de
  // fora a fora, sem as faixas vazias da vista aérea, e as peças ganham profundidade.
  const arenaView: CameraView = "table";
  const cam: Camera = cameraFor(
    stageW,
    stageH,
    arenaView,
    displayFocus ?? cameraFocus ?? undefined,
    sectorIndex === null,
    hudTopInset,
  );
  // RECORTE DO SETOR: a vista individual é o mesmo mundo, limitado à coluna do
  // módulo + cabeceira da ponte. Fora do recorte fica o fundo do palco, nunca os
  // outros setores. O polígono é calculado na mesma projeção da câmera.
  const sectorClip = sectorIndex === null ? null : sectorBounds(sectorIndex);
  // Fundo do modo setor: o MESMO terreno do setor, ampliado, desfocado e escurecido,
  // preenche as laterais. Não mostra outros módulos nem deixa faixas pretas vazias.
  const coverFocus = displayFocus ?? cameraFocus;
  const camCover =
    sectorIndex !== null && coverFocus
      ? cameraFor(stageW, stageH, arenaView, { ...coverFocus, zoom: 3.2 }, false, hudTopInset)
      : null;
  const sectorClipPoints = sectorClip
    ? [
        projectPoint(cam, sectorClip.west, 0),
        projectPoint(cam, sectorClip.east, 0),
        projectPoint(cam, sectorClip.east, WORLD_H),
        projectPoint(cam, sectorClip.west, WORLD_H),
      ]
        .map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`)
        .join(" ")
    : null;
  // ESCALA DE LEITURA DAS PEÇAS: o mesmo soldado precisa ser reconhecível no mapa
  // aberto e no close. Nos zooms baixos (principalmente no celular em pé, onde o mundo
  // encolhe para caber) o glifo ganha um reforço de até 55%; no close o reforço cai a 1
  // e o tamanho volta a ser puramente geográfico. Não altera raio, alcance nem dano.
  const unitViewScale = Math.max(
    1,
    Math.min(1.55, 13 / Math.max(1, cameraScale(cam))),
  );
  const arena = state.config.arena;
  const ground = GROUND_BY_TERRAIN[arena.terrain] ?? DEFAULT_GROUND;
  // REGIÕES TERRITORIAIS: cada ponto de expansão vira uma ÁREA COMPLETA (polígono de
  // Voronoi do marcador), então o campo fica particionado e conquistar pinta a região
  // inteira — não um "ponto" solto. O recorte usa a beirada do campo (área de manobra).
  const regionPolys = useMemo<Polygon[]>(
    () =>
      voronoiRegions(
        state.territories.map((t) => ({ x: t.x, y: t.y })),
        { x: FIELD_MARGIN_X, y: FIELD_MARGIN_Y, w: FIELD_W, h: FIELD_H },
      ),
    // A geometria só depende da ARENA (marcadores fixos), não do estado de posse.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [arena.id],
  );
  // Pré-visualização do posicionamento: segue o cursor, mostra validade e a rota da força.
  const [ghost, setGhost] = useState<{ x: number; y: number } | null>(null);

  // O teatro é desenhado em coordenadas do mundo e a câmera é aplicada como uma
  // MATRIZ do SVG (escala uniforme, sem deformar; leve diagonal + inclinação em qualquer tela).
  // O toque→mundo desfaz exatamente essa matriz — sem `getScreenCTM`, que erra sob 3D.
  const stageRect = () => stageRef.current?.getBoundingClientRect() ?? null;

  const toArenaCoords = (clientX: number, clientY: number): { x: number; y: number } | null => {
    const rect = stageRect();
    if (!rect || rect.width === 0 || rect.height === 0) return null;
    // A medida real do palco pode diferir da última observada; usa a atual para a câmera.
    const live = cameraFor(
      rect.width,
      rect.height,
      arenaView,
      cameraFocus ?? undefined,
      sectorIndex === null,
      hudTopInset,
    );
    return stageToWorld(live, clientX - rect.left, clientY - rect.top);
  };

  const handlePointerDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (e.button !== undefined && e.button !== 0 && e.pointerType === "mouse") return;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const f = cameraFocus ?? { x: WORLD_W / 2, y: WORLD_H / 2, zoom: 1 };
    if (pointersRef.current.size === 2) {
      const [a, b] = [...pointersRef.current.values()] as [
        { x: number; y: number },
        { x: number; y: number },
      ];
      pinchRef.current = {
        dist: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
        zoom: f.zoom ?? 1,
        fx: f.x,
        fy: f.y,
      };
      panRef.current = null;
      pinchedRef.current = true;
      e.currentTarget.setPointerCapture?.(e.pointerId);
      return;
    }
    panRef.current = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      fx: f.x,
      fy: f.y,
      zoom: f.zoom ?? 1,
      scale: Math.hypot(cam.a, cam.b) || 1,
      moved: false,
    };
    e.currentTarget.setPointerCapture?.(e.pointerId);
    // Navegadores antigos/sintéticos podem não informar `pointerType`: nesse caso o
    // toque é tratado como clique imediato (o arrasto real sempre traz "mouse"/"touch").
    if (!e.pointerType) {
      panRef.current = null;
      handlePointer(e);
    }
  };

  const handlePointerMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (pointersRef.current.has(e.pointerId)) {
      pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }
    const pinch = pinchRef.current;
    if (pinch && pointersRef.current.size >= 2) {
      const [a, b] = [...pointersRef.current.values()] as [
        { x: number; y: number },
        { x: number; y: number },
      ];
      const dist = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
      setPanning(true);
      setFreeLook(true);
      setCameraFocus({
        x: pinch.fx,
        y: pinch.fy,
        zoom: Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, pinch.zoom * (dist / pinch.dist))),
      });
      return;
    }
    const p = panRef.current;
    if (!p || p.id !== e.pointerId) return;
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    if (!p.moved && Math.hypot(dx, dy) < 7) return;
    p.moved = true;
    setPanning(true);
    setFreeLook(true);
    setCameraFocus({
      x: p.fx - dx / p.scale,
      y: p.fy - dy / p.scale,
      zoom: p.zoom,
    });
  };

  const handlePointerUp = (e: ReactPointerEvent<SVGSVGElement>) => {
    const wasPinching = pinchedRef.current;
    pointersRef.current.delete(e.pointerId);
    if (pointersRef.current.size < 2) pinchRef.current = null;
    const p = panRef.current;
    panRef.current = null;
    setPanning(false);
    if (wasPinching) {
      if (pointersRef.current.size === 0) pinchedRef.current = false;
      return;
    }
    if (!p || p.id !== e.pointerId) return;
    if (p.moved) return;
    handlePointer(e);
  };

  const handleWheel = (e: ReactWheelEvent<SVGSVGElement>) => {
    e.preventDefault();
    const f = cameraFocus ?? { x: WORLD_W / 2, y: WORLD_H / 2, zoom: 1 };
    const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
    const oldZoom = f.zoom ?? 1;
    const nextZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, oldZoom * factor));
    // A roda é intervenção do jogador: para de seguir o chanceler (senão o efeito de
    // follow repunha o zoom a cada 120 ms e a aproximação "voltava sozinha").
    setFreeLook(true);
    // Ancoragem no cursor: o ponto do mundo sob o ponteiro continua sob o ponteiro.
    const anchor = toArenaCoords(e.clientX, e.clientY);
    if (anchor && nextZoom !== oldZoom) {
      const k = oldZoom / nextZoom;
      setCameraFocus({
        x: anchor.x + (f.x - anchor.x) * k,
        y: anchor.y + (f.y - anchor.y) * k,
        zoom: nextZoom,
      });
    } else {
      setCameraFocus({ x: f.x, y: f.y, zoom: nextZoom });
    }
  };

  const handlePointer = (e: ReactPointerEvent<SVGSVGElement>) => {
    const coords = toArenaCoords(e.clientX, e.clientY);
    if (!coords) return;
    // GRANADA ARMADA: o toque é o alvo. Vem antes de qualquer seleção para o jogador
    // não mover a tropa sem querer enquanto mira.
    if (grenadeMode && onGrenadeTarget) {
      onGrenadeTarget(coords.x, coords.y);
      return;
    }
    // OPERAÇÃO DE ENVIO em curso: enquanto não há origem, o toque numa base aliada a
    // define; depois disso todo toque no mapa é o DESTINO da tropa. Trocar de origem é
    // pelo painel numerado (ou teclas 1-6), não por um toque acidental no mapa.
    if (operationActive) {
      // Clicar numa unidade ALIADA cancela a operação e a seleciona: o envio por toque
      // no mapa é rápido demais para também servir de inspeção — sem isto, qualquer
      // clique perto de um soldado disparava a tropa sem o jogador querer.
      const allyId = pickAllyUnit(coords.x, coords.y);
      if (allyId) {
        onCancelOperation?.();
        onSelectUnit(allyId === selectedUnitId ? null : allyId);
        return;
      }
      if (!originId) {
        const base = pickLaunchBase(coords.x, coords.y);
        if (base) {
          onPickOrigin(base.id);
          return;
        }
      }
      onPickDestination(coords.x, coords.y, pickTarget(coords.x, coords.y));
      return;
    }
    // Sem operação: o clique sobre um inimigo manda a TROPA selecionada atacá-lo.
    const enemyId = pickEnemyUnit(coords.x, coords.y);
    if (selectedUnitId && enemyId) {
      const enemy = units.find((u) => u.id === enemyId);
      if (enemy) issueMove(coords.x, coords.y, { unitId: enemyId });
      return;
    }
    // Clique sobre uma unidade ALIADA: seleciona-a (ou desmarca se já estava).
    const hitId = pickAllyUnit(coords.x, coords.y);
    if (hitId) {
      if (hitId === selectedUnitId) {
        onSelectUnit(null);
        setIndividualMode(false);
        return;
      }
      // Segundo clique num MEMBRO da tropa já selecionada desce ao indivíduo.
      const hit = allyUnits.find((u) => u.id === hitId);
      if (selectedUnitId && selectedGroup && hit?.groupId === selectedGroup) {
        setIndividualMode(true);
      } else {
        setIndividualMode(false);
      }
      onSelectUnit(hitId);
      return;
    }
    // Com uma tropa selecionada, o clique no restante do teatro é uma ORDEM de
    // movimento: o ESQUADRÃO inteiro marcha até o ponto (ou até o alvo clicado).
    if (selectedUnitId) {
      issueMove(coords.x, coords.y, pickTarget(coords.x, coords.y));
      return;
    }
    onSelectUnit(null);
  };

  // A ordem vai para a TROPA (grupo) quando ela tem mais de uma unidade; só cai para a
  // unidade avulsa quando a seleção é de um combatente solto. Assim "Tropa A" e "Tropa
  // B" (lançamentos diferentes) se movem como blocos independentes.
  const issueMove = (x: number, y: number, target?: DeployTarget) => {
    if (!selectedUnitId) return;
    const groupSize = selectedGroup
      ? state.blue.units.filter((u) => u.alive && u.groupId === selectedGroup).length
      : 0;
    if (selectedGroup && groupSize > 1 && !individualMode) {
      onMoveGroup(selectedGroup, x, y, target);
    } else {
      onMoveSelected(selectedUnitId, x, y, target);
    }
  };

  // Base de lançamento aliada sob o toque (base principal ou base avançada operacional).
  const pickLaunchBase = (ax: number, ay: number): Structure | null => {
    let best: { s: Structure; d: number } | null = null;
    for (const s of state.structures) {
      if (!s.alive || s.side !== ally) continue;
      const launchable =
        s.kind === "base-principal" || (s.kind === "base-avancada" && !s.underConstruction);
      if (!launchable) continue;
      const d = Math.hypot(ax - s.x, ay - s.y);
      if (d <= s.radius + 3 && (!best || d < best.d)) best = { s, d };
    }
    return best?.s ?? null;
  };

  // Unidade aliada mais próxima do ponto, dentro de uma tolerância em pixels.
  const pickAllyUnit = (ax: number, ay: number): string | null => {
    return pickUnit(ax, ay, visibleAllyUnits);
  };

  const pickEnemyUnit = (ax: number, ay: number): string | null => {
    return pickUnit(ax, ay, visibleFoeUnits);
  };

  const pickUnit = (ax: number, ay: number, list: BattleUnit[]): string | null => {
    // Tolerância em PIXELS convertida para unidades de mundo (px por unidade).
    let unitsPerPixel = 1;
    const rect = stageRect();
    if (rect && rect.width > 0 && rect.height > 0) {
      unitsPerPixel =
        1 /
        cameraScale(
          cameraFor(
            rect.width,
            rect.height,
            arenaView,
            cameraFocus ?? undefined,
            sectorIndex === null,
            hudTopInset,
          ),
        );
    }
    const tolerance = Math.max(14 * unitsPerPixel, 3.2);
    let best: { id: string; d: number } | null = null;
    for (const u of list) {
      if (!u.alive) continue;
      const d = Math.hypot(ax - u.x, ay - u.y);
      if (d <= Math.max(tolerance, u.radius + 1.6) && (!best || d < best.d)) best = { id: u.id, d };
    }
    return best?.id ?? null;
  };

  // Alvo explícito sob o ponto clicado: inimigo > estrutura > território. É o que
  // transforma "clique no chão" em "clique no objetivo" — o motor recebe o alvo e a
  // força marcha direto para cima dele.
  const pickTarget = (ax: number, ay: number): DeployTarget | undefined => {
    // Soltar sobre o PRÓPRIO chanceler: destaca a tropa para escoltá-lo.
    const allyId = pickAllyUnit(ax, ay);
    if (allyId && allyUnits.find((u) => u.id === allyId)?.hero) return { escortId: allyId };
    const enemyId = pickEnemyUnit(ax, ay);
    if (enemyId) return { unitId: enemyId };
    const struct = nearestStructure(ax, ay);
    if (struct) return { structureId: struct.id };
    const terr = nearestTerritory(ax, ay);
    if (terr) return { territoryId: terr.id };
    return undefined;
  };

  const nearestStructure = (ax: number, ay: number): Structure | null => {
    let best: { s: Structure; d: number } | null = null;
    for (const s of state.structures) {
      if (!s.alive || s.side === ally) continue;
      const d = Math.hypot(ax - s.x, ay - s.y);
      if (d <= s.radius + 2 && (!best || d < best.d)) best = { s, d };
    }
    return best?.s ?? null;
  };

  const nearestTerritory = (ax: number, ay: number): Territory | null => {
    let best: { t: Territory; d: number } | null = null;
    for (const t of state.territories) {
      if (t.owner === ally) continue;
      const d = Math.hypot(ax - t.x, ay - t.y);
      if (d <= t.radius + 1.5 && (!best || d < best.d)) best = { t, d };
    }
    return best?.t ?? null;
  };

  const handleMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (!operationActive) return;
    const coords = toArenaCoords(e.clientX, e.clientY);
    if (coords) setGhost({ x: coords.x, y: coords.y });
  };

  const clearGhost = () => setGhost(null);

  // As listas do motor são mutáveis (push em combate); copiar a cada render evita
  // congelar a leitura macro numa versão antiga do exército.
  const units = [...state.blue.units, ...state.red.units];
  const micro = cameraMode === "micro";
  // NÉVOA DE GUERRA: o terço inimigo começa fora do mapa tático. A base e as tropas
  // vermelhas só entram na leitura quando uma força azul cruza a linha ou toma um
  // território do outro lado. O motor continua simulando tudo.
  // MAPA ABERTO: o teatro inteiro fica visível desde o início. A névoa escura
  // escondia a base inimiga e dava a impressão de que as tropas nasciam do nada.
  const fog = false;
  // O MESMO conjunto de unidades nos dois modos. O recorte antigo por raio escondia
  // quase todo o pelotão no APROXIMAR e fazia o campo tático parecer vazio. Agora a
  // câmera é que recorta (o que estiver fora da tela simplesmente não aparece), e a
  // ordenação por Y dá profundidade: quem está mais ao sul é desenhado por cima.
  const visibleUnits = units
    .filter((u) => u.alive && !(fog && u.side === foe && u.x >= ENEMY_ZONE_X))
    .sort((a, b) => a.y - b.y || a.x - b.x);
  const visibleAllyUnits = visibleUnits.filter((u) => u.side === ally);
  const visibleFoeUnits = visibleUnits.filter((u) => u.side === foe);
  const selected = units.find((u) => u.id === selectedUnitId) ?? null;

  // MOVIMENTO SUAVE: o motor anda em passos de 100 ms (10 Hz), o que fazia a tropa
  // "teleportar" de quadrinho em quadrinho. Aqui o DESENHO persegue a posição real a
  // cada quadro com interpolação exponencial (independente da taxa de quadros), então a
  // marcha sai contínua. É só apresentação: o motor, o alcance e a colisão seguem na
  // posição verdadeira — o desenho é que corre atrás dela.
  const smoothRef = useRef<{
    t: number;
    pos: Map<string, { x: number; y: number; spd: number }>;
  }>({
    t: 0,
    pos: new Map(),
  });
  const smoothed = useMemo(() => {
    const now = typeof performance !== "undefined" ? performance.now() : Date.now();
    const prevT = smoothRef.current.t || now;
    const dt = Math.min(0.12, Math.max(0.001, (now - prevT) / 1000));
    const k = 1 - Math.exp(-dt * 18);
    const out = new Map<string, { x: number; y: number; spd: number }>();
    for (const u of units) {
      const prev = smoothRef.current.pos.get(u.id);
      const x = prev ? prev.x + (u.x - prev.x) * k : u.x;
      const y = prev ? prev.y + (u.y - prev.y) * k : u.y;
      // Distância que o desenho ainda precisa percorrer até o ponto real do motor:
      // é a leitura de "está andando" usada pelo passo da tropa e pela poeira.
      out.set(u.id, { x, y, spd: prev ? Math.hypot(u.x - x, u.y - y) / dt : 0 });
    }
    smoothRef.current = { t: now, pos: out };
    return out;
  }, [units]);

  // Rota da força até o destino da operação — calculada do MESMO motor que o envio
  // usa, para o preview nunca mentir (a tropa sai da base escolhida).
  const destPoint = destination ?? (originId ? null : ghost);
  const ghostOrigin = destPoint
    ? originId
      ? (state.structures.find((s) => s.id === originId) ?? null)
      : originFor(state, ally, destPoint.x, destPoint.y)
    : null;
  const ghostValid = Boolean(originId);

  // CAMADAS ESTÁTICAS: terreno, relevo, rio, detalhes, rotas, moldura, zonas e obstáculos
  // só mudam com a ARENA. Memorizadas, o React para de remontar centenas de nós a cada
  // quadro — era o maior custo de CPU por frame no teatro de operações.
  const groundArt = PAINTED_GROUND ? GROUND_ART[arena.terrain] : undefined;

  const groundLayer = useMemo(
    () => (
      <>
        {/* Terreno base — a cor cobre a folga da mesa; a ARTE cobre o MUNDO com
          densidade de textura constante. Antes a foto era esticada por mundo+480 e
          ficava borrada no close, com uma segunda cópia nítida no fundo da tela. */}
        <rect
          x={-GROUND_PAD}
          y={-GROUND_PAD}
          width={WORLD_W + GROUND_PAD * 2}
          height={WORLD_H + GROUND_PAD * 2}
          fill={ground.base}
        />
        {groundArt ? (
          <>
            <image
              href={groundArt.src}
              x={-IMAGE_PAD}
              y={-IMAGE_PAD}
              width={WORLD_W + IMAGE_PAD * 2}
              height={WORLD_H + IMAGE_PAD * 2}
              preserveAspectRatio="xMidYMid slice"
              style={groundArt.filter ? { filter: groundArt.filter } : undefined}
            />
            <rect
              x={-GROUND_PAD}
              y={-GROUND_PAD}
              width={WORLD_W + GROUND_PAD * 2}
              height={WORLD_H + GROUND_PAD * 2}
              fill={groundArt.tint}
              opacity={groundArt.tintOpacity}
            />
          </>
        ) : null}
        {/* Iluminação da mesa: quente a noroeste, sombra a sudeste. */}
        <rect
          x={-GROUND_PAD}
          y={-GROUND_PAD}
          width={WORLD_W + GROUND_PAD * 2}
          height={WORLD_H + GROUND_PAD * 2}
          fill="url(#fieldLight)"
          pointerEvents="none"
        />
        {/* PISO VETORIAL (só sem arte): o terreno pintado já traz grama, terra,
          pedras e irregularidades. Desenhar por cima patterns/ruas/quarteirões criava
          a "folha quadriculada" que não pertencia à paisagem. */}
        {!groundArt && (
          <>
            <rect
              x={FIELD_MARGIN_X}
              y={FIELD_MARGIN_Y}
              width={FIELD_W}
              height={FIELD_H}
              fill={ground.accent}
              opacity={0.5}
            />
            <rect x="0" y="0" width={WORLD_W} height={WORLD_H} fill="url(#groundPatches)" />
            <rect x="0" y="0" width={WORLD_W} height={WORLD_H} fill="url(#groundTex)" />
            <rect x="0" y="0" width={WORLD_W} height={WORLD_H} fill="url(#groundGrain)" />
            {arena.terrain === "Cidade" && <CityStreets ground={ground} />}
          </>
        )}

        {/* ESTRADAS: leito de terra com bordas irregulares (filtro de ruído), sem
          linha tracejada e em MULTIPLY, para a grama/pedra aparecer através da terra.
          Ficam ABAIXO do relevo e dos detalhes: pedra e vegetação pousam na estrada,
          em vez de a estrada flutuar por cima do cenário. */}
        <g fill="none" filter="url(#roadRough)" style={{ mixBlendMode: "multiply" }}>
          {(arena.roads ?? []).map((road) => {
            const d = road.points
              .map((p, i) => `${i === 0 ? "M" : "L"}${p[0].toFixed(1)},${p[1].toFixed(1)}`)
              .join(" ");
            return (
              <g key={road.id}>
                <path
                  d={d}
                  stroke="oklch(0.36 0.035 76)"
                  strokeWidth="4.1"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  opacity="0.24"
                />
                <path
                  d={d}
                  stroke="oklch(0.5 0.045 80)"
                  strokeWidth="2.75"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  opacity="0.5"
                />
                <path
                  d={d}
                  stroke="oklch(0.58 0.04 84)"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  opacity="0.22"
                />
              </g>
            );
          })}
        </g>

        {/* RELEVO do terreno (montanha/floresta/campo): sombra + realce deslocados
          na direção da luz, com curvas de nível nas elevações. */}
        <g pointerEvents="none" opacity={groundArt ? 0.35 : 1}>
          {terrainRelief(arena.terrain).map((r, i) => (
            <g key={`relief${i}`} transform={`translate(${r.x} ${r.y}) rotate(${r.rot})`}>
              <ellipse
                rx={r.rx}
                ry={r.ry}
                fill="oklch(0 0 0 / 0.14)"
                transform="translate(1.8 2.6)"
                opacity={r.strength * 0.55}
              />
              <ellipse
                rx={r.rx}
                ry={r.ry}
                fill="oklch(1 0 0 / 0.045)"
                transform="translate(-1.2 -1.6)"
                opacity={r.strength}
              />
              {arena.terrain === "Montanha" && (
                <ellipse
                  rx={r.rx * 0.6}
                  ry={r.ry * 0.6}
                  fill="none"
                  stroke="oklch(0 0 0 / 0.16)"
                  strokeWidth="0.28"
                />
              )}
            </g>
          ))}
        </g>

        {/* ÁGUA: o rio corta o teatro e só as pontes deixam passar. Desenhado por
            baixo das rotas/territórios, com os tabuleiros por cima da lâmina. */}
        <g opacity={groundArt ? 0.9 : 1}>
          {arena.water?.length ? (
            <RiverCourseGlyph bands={arena.water} />
          ) : (
            <RiverGlyph terrain={arena.terrain} />
          )}
        </g>

        {/* CANTEIROS DE PONTE: cada travessia do rio é uma obra. O contorno
            tracejado marca onde a ponte vai nascer; o arco enche enquanto o
            engenheiro trabalha. Sem isto o rio parece um bloqueio sem saída. */}
        <g pointerEvents="none">
          {state.bridges
            ?.filter((b) => !b.built)
            .map((site) => (
              <BridgeSiteGlyph key={site.id} site={site} />
            ))}
        </g>

        {/* Detalhes de solo: só no piso vetorial. A arte pintada já tem grama,
          pedras e arbustos; os quarteirões escuros eram os retângulos flutuantes
          que não pertenciam à paisagem. */}
        {!groundArt && (
          <g>
            {terrainDetails(arena.terrain).map((d, i) => (
              <TerrainDetailGlyph key={`td${i}`} detail={d} ground={ground} />
            ))}
          </g>
        )}

        {/* Obstáculos */}
        {arena.obstacles.map((o) => (
          <ObstacleGlyph key={o.id} o={o} />
        ))}
      </>
    ),
    // A geometria depende apenas da arena montada.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [arena],
  );

  // REGIÕES: a geometria é fixa e só o DONO muda. Memorizar evita redesenhar dezenas de
  // polígonos a cada quadro; a chave é a assinatura de posse.
  const territoryForces = state.territories.map((t) =>
    t.owner === "neutro" ? 0 : territoryForce(state, t.id, t.owner),
  );
  const territoryKey = state.territories
    .map(
      (t, i) =>
        `${t.owner}:${Math.round(t.progress.blue)}:${Math.round(t.progress.red)}:${territoryForces[i]}`,
    )
    .join("|");
  const regionLayer = useMemo(
    () =>
      state.territories.map((t, i) => (
        <TerritoryGlyph
          key={t.id}
          territory={t}
          region={regionPolys[i] ?? []}
          cam={cam}
          force={territoryForces[i] ?? 0}
          showLabels={!micro}
          showRegion={!micro}
          showStreets={!micro}
        />
      )),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [territoryKey, regionPolys, cam, micro],
  );

  // MENU DE MANDATOS: aparece junto da tropa clicada, não numa barra fixa. A seleção
  // manda no PELOTÃO ou, no modo indivíduo, só na peça clicada.
  const selectedUnit = selectedUnitId
    ? (allyUnits.find((u) => u.id === selectedUnitId) ?? null)
    : null;
  // PRÉVIA DA ORDEM: mostra para onde a tropa selecionada foi mandada. Quando o
  // motor já travou uma ponte, a linha passa pelo vão e o tabuleiro acende — o
  // jogador entende o desvio em vez de achar que a tropa vai atravessar a água.
  const selectedGoal =
    selectedUnit && selectedUnit.goalX != null && selectedUnit.goalY != null
      ? { x: selectedUnit.goalX, y: selectedUnit.goalY }
      : null;
  const selectedBridge = (() => {
    const lock = selectedUnit?.bridgeLock;
    if (!lock) return null;
    const [bandId, rawIndex] = lock.split(":");
    const band = arena.water?.find((w) => w.id === bandId);
    const bridge = band?.bridges[Number(rawIndex)];
    return band && bridge ? { ...bridge, band } : null;
  })();
  const selectedRoute =
    selectedUnit && selectedGoal
      ? [
          { x: selectedUnit.x, y: selectedUnit.y },
          ...(selectedBridge
            ? [{ x: selectedBridge.x + selectedBridge.w / 2, y: selectedBridge.y + selectedBridge.h / 2 }]
            : []),
          selectedGoal,
        ]
      : null;
  const selectedGoalVisible =
    selectedUnit && selectedGoal
      ? Math.hypot(selectedGoal.x - selectedUnit.x, selectedGoal.y - selectedUnit.y) > 1.2
      : false;
  const selectedTroopSize = selectedGroup
    ? allyUnits.filter((u) => u.alive && u.groupId === selectedGroup).length
    : 0;
  const selectedForce = selectedUnit
    ? selectedGroup && selectedTroopSize > 1 && !individualMode
      ? allyUnits
          .filter((u) => u.alive && u.groupId === selectedGroup)
          .reduce((sum, u) => sum + unitForce(u), 0)
      : unitForce(selectedUnit)
    : 0;
  const nearbyEnemyTerritory = selectedUnit
    ? (state.territories
        .filter((t) => t.owner !== ally)
        .map((t) => ({
          territory: t,
          distance: Math.hypot(selectedUnit.x - t.x, selectedUnit.y - t.y),
        }))
        .sort((a, b) => a.distance - b.distance)[0] ?? null)
    : null;
  const nearbyDefense = nearbyEnemyTerritory
    ? territoryForce(
        state,
        nearbyEnemyTerritory.territory.id,
        nearbyEnemyTerritory.territory.owner === "neutro"
          ? undefined
          : nearbyEnemyTerritory.territory.owner,
      )
    : 0;
  const mandateSel: { groupId?: string; unitId?: string } =
    individualMode || !selectedGroup || selectedTroopSize <= 1
      ? selectedUnit
        ? { unitId: selectedUnit.id }
        : {}
      : { groupId: selectedGroup };
  const mandateOrder = (order: Order) => {
    if (!selectedUnit) return;
    if (mandateSel.groupId) {
      issueOrder(state, ally, order, undefined, undefined, { groupId: mandateSel.groupId });
    } else {
      issueOrder(state, ally, order, selectedUnit.id);
    }
  };
  const mandateEscort = () => {
    if (!selectedUnit || !heroUnit) return;
    assignEscort(state, ally, heroUnit.id, mandateSel);
  };
  const nearestOwnedTerritory = selectedUnit
    ? state.territories
        .filter((t) => t.owner === ally)
        .sort(
          (a, b) =>
            Math.hypot(a.x - selectedUnit.x, a.y - selectedUnit.y) -
            Math.hypot(b.x - selectedUnit.x, b.y - selectedUnit.y),
        )[0]
    : undefined;
  const mandateProduce = (cardId: string) => {
    if (!selectedUnit) return;
    const territoryId = selectedUnit.prodTerritoryId ?? nearestOwnedTerritory?.id;
    if (!territoryId) return;
    addProduction(state, ally, mandateSel, cardId, territoryId);
  };
  const toggleProductionRepeat = () => {
    if (!selectedUnit) return;
    setProductionRepeat(state, ally, mandateSel, !selectedUnit.prodRepeat);
  };
  const bridgeSite = selectedUnit
    ? state.bridges
        ?.filter((b) => !b.built)
        .sort(
          (a, b) =>
            Math.hypot(a.x - selectedUnit.x, a.y - selectedUnit.y) -
            Math.hypot(b.x - selectedUnit.x, b.y - selectedUnit.y),
        )[0]
    : undefined;
  const mandateBridge = () => {
    if (!selectedUnit || !bridgeSite) return;
    setBridgeMission(state, ally, mandateSel, bridgeSite.id);
  };
  const menuPoint = selectedUnit ? projectPoint(cam, selectedUnit.x, selectedUnit.y) : null;
  const producerOptions = selectedUnit?.builder && selectedUnit.producer?.length
    ? selectedUnit.producer
        .filter((p) => militaryById(p.cardId))
        .filter(
          (p) =>
            !selectedUnit.factoryType ||
            factoryTypeForCard(p.cardId) === selectedUnit.factoryType,
        )
        .slice(0, 8)
    : [];
  const factoryTitle = selectedUnit?.factoryType
    ? factoryLabel(selectedUnit.factoryType)
    : "Escolha a fábrica";
  const prodCard = selectedUnit?.prodCardId ? militaryById(selectedUnit.prodCardId) : null;
  const prodEntry = selectedUnit?.producer?.find((p) => p.cardId === selectedUnit.prodCardId);
  const prodPct = prodEntry
    ? Math.min(1, (selectedUnit?.prodProgress ?? 0) / Math.max(1, prodEntry.buildTime))
    : 0;
  const prodQueue = selectedUnit?.prodQueue ?? [];
  const menuStyle = menuPoint
    ? {
        left: Math.min(Math.max(menuPoint.x + 14, 8), Math.max(8, stageW - 208)),
        top: Math.min(
          Math.max(menuPoint.y + 12, HUD_TOP_INSET + 8),
          Math.max(HUD_TOP_INSET + 8, stageH - 286),
        ),
      }
    : undefined;

  return (
    <div className="relative h-full w-full overflow-hidden">
      {/* Fundo do "teatro de operações": apenas a moldura escura da mesa. A arte do
          terreno NÃO é repetida aqui — repeti-la criava duas escalas da mesma paisagem
          e a emenda aparecia como um retângulo flutuando sobre o mapa. */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            "radial-gradient(circle at 50% 42%, oklch(0.19 0.012 82) 0%, oklch(0.09 0.008 80) 68%, oklch(0.05 0.006 80) 100%)",
        }}
      />
      {micro && heroUnit && sectorIndex === null && (
        <div className="pointer-events-none absolute left-3 top-32 z-30 rounded-r-sm border-l border-primary/60 bg-background/55 px-2 py-1 backdrop-blur-[2px]">
          <p className="font-mono text-[8px] uppercase tracking-[0.26em] text-primary">
            Visão tática · 2D
          </p>
          <p className="font-display text-lg leading-tight text-foreground">{arena.terrain}</p>
          <p className="font-mono text-[9px] uppercase tracking-wider text-muted-foreground">
            Campo de batalha em detalhe
          </p>
        </div>
      )}
      {micro && !heroUnit && sectorIndex === null && (
        <>
          {/* MICRO: recorte do mesmo mapa 2D no setor do chanceler. */}
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 z-20 border border-primary/15"
          />
          <div className="pointer-events-none absolute left-3 top-32 z-30 border-l border-primary/60 pl-2">
            <p className="font-mono text-[8px] uppercase tracking-[0.26em] text-primary">
              Micro · Setor do chanceler · 2D
            </p>
            <p className="font-display text-lg leading-tight text-foreground">Setor em disputa</p>
            <p className="font-mono text-[9px] uppercase tracking-wider text-muted-foreground">
              Sem chanceler em campo
            </p>
          </div>
        </>
      )}
      <div
        ref={stageRef}
        data-testid="battle-stage"
        data-camera-x={cameraFocus?.x ?? WORLD_W / 2}
        data-camera-y={cameraFocus?.y ?? WORLD_H / 2}
        data-camera-zoom={cameraFocus?.zoom ?? 1}
        className="relative flex h-full w-full items-center justify-center overflow-hidden"
      >
        {sectorIndex !== null && camCover && (
          <>
            <div
              aria-hidden
              className="pointer-events-none absolute inset-0 z-0 overflow-hidden"
              style={{ filter: "blur(9px) saturate(0.72) brightness(0.4)" }}
            >
              <svg
                viewBox={`0 0 ${stageW} ${stageH}`}
                preserveAspectRatio="xMidYMid slice"
                className="h-full w-full"
              >
                <g transform={cameraMatrix2d(camCover)}>{groundLayer}</g>
              </svg>
            </div>
            <div
              aria-hidden
              className="pointer-events-none absolute inset-0 z-0"
              style={{
                background:
                  "radial-gradient(circle at 50% 48%, transparent 28%, rgba(3,5,4,0.38) 62%, rgba(3,5,4,0.78) 100%)",
              }}
            />
          </>
        )}
        {/* A câmera é uma MATRIZ do SVG (escala uniforme + giro em retrato), aplicada ao
            grupo da cena. O `viewBox` é o palco em pixels de layout, então o encaixe é 1:1
            e nada é esticado. O toque usa o inverso da mesma matriz. */}
        <svg
          ref={svgRef}
          viewBox={`0 0 ${stageW} ${stageH}`}
          preserveAspectRatio="xMidYMid slice"
          shapeRendering="geometricPrecision"
          className={cn(
            "relative z-[1] h-full w-full touch-none select-none",
            panning
              ? "cursor-grabbing"
              : operationActive || grenadeMode
                ? "cursor-crosshair"
                : "cursor-grab",
          )}
          style={{
            // A câmera vive no GRUPO da cena (matriz 2D do SVG), não neste elemento.
            // Transformar o <svg> em CSS rasterizava o mapa em 210 px e esticava a
            // textura — era o terreno borrado e o "retângulo flutuante" do close.
            overflow: "visible",
          }}
          onPointerDown={handlePointerDown}
          onPointerMove={(e) => {
            handlePointerMove(e);
            handleMove(e);
          }}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onWheel={handleWheel}
          onPointerLeave={clearGhost}
          onDragOver={(e) => {
            if (!onDropCard) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = "copy";
          }}
          onDrop={(e) => {
            if (!onDropCard) return;
            e.preventDefault();
            const cardId = e.dataTransfer.getData("text/card-id");
            const coords = toArenaCoords(e.clientX, e.clientY);
            if (cardId && coords) {
              onDropCard(cardId, coords.x, coords.y, pickTarget(coords.x, coords.y));
            }
          }}
        >
          <defs>
            {sectorClipPoints && (
              <clipPath id="sector-clip" clipPathUnits="userSpaceOnUse">
                <polygon points={sectorClipPoints} />
              </clipPath>
            )}
            {/* Metades de influência: um TINTO radial nos cantos das bases (aliada a
                noroeste, inimiga a sudeste) em vez de uma faixa chapada que dividia o
                mapa ao meio. O centro do teatro fica neutro — como terreno disputado. */}
            <radialGradient
              id="allyZone"
              gradientUnits="userSpaceOnUse"
              cx={HOME_POINT.blue.x}
              cy={HOME_POINT.blue.y}
              r={WORLD_W * 0.62}
            >
              <stop offset="0%" stopColor={ALLY} stopOpacity="0.26" />
              <stop offset="55%" stopColor={ALLY} stopOpacity="0.08" />
              <stop offset="100%" stopColor={ALLY} stopOpacity="0" />
            </radialGradient>
            <radialGradient
              id="enemyZone"
              gradientUnits="userSpaceOnUse"
              cx={HOME_POINT.red.x}
              cy={HOME_POINT.red.y}
              r={WORLD_W * 0.62}
            >
              <stop offset="0%" stopColor={ENEMY} stopOpacity="0.26" />
              <stop offset="55%" stopColor={ENEMY} stopOpacity="0.08" />
              <stop offset="100%" stopColor={ENEMY} stopOpacity="0" />
            </radialGradient>
            {/* LUZ DA MESA: brilho quente de noroeste e sombra para sudeste — o campo
                passa a ter uma fonte de luz coerente com o relevo e as peças. */}
            <linearGradient id="fieldLight" x1="0" y1="0" x2="0.85" y2="1">
              <stop offset="0%" stopColor="oklch(0.98 0.04 95)" stopOpacity="0.06" />
              <stop offset="40%" stopColor="oklch(1 0 0)" stopOpacity="0" />
              <stop offset="100%" stopColor="oklch(0 0 0)" stopOpacity="0.06" />
            </linearGradient>
            {/* Vinheta do teatro: escurece as beiradas e concentra o olho no centro. */}
            <radialGradient
              id="fieldVignette"
              gradientUnits="userSpaceOnUse"
              cx={WORLD_W / 2}
              cy={WORLD_H / 2}
              r={WORLD_W * 0.6}
            >
              <stop offset="58%" stopColor="oklch(0 0 0)" stopOpacity="0" />
              <stop offset="100%" stopColor="oklch(0 0 0)" stopOpacity="0.38" />
            </radialGradient>
            <linearGradient id="groundDepth" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="oklch(0 0 0)" stopOpacity="0.14" />
              <stop offset="45%" stopColor="oklch(0 0 0)" stopOpacity="0" />
              <stop offset="100%" stopColor="oklch(0 0 0)" stopOpacity="0.14" />
            </linearGradient>
            <linearGradient id="fieldAtmosphere" x1="0" y1="0" x2="0.12" y2="1">
              <stop offset="0%" stopColor="oklch(0.72 0.03 225)" stopOpacity="0.11" />
              <stop offset="34%" stopColor="oklch(1 0 0)" stopOpacity="0" />
              <stop offset="70%" stopColor="oklch(0 0 0)" stopOpacity="0" />
              <stop offset="100%" stopColor="oklch(0.72 0.06 78)" stopOpacity="0.07" />
            </linearGradient>
            {/* Textura de solo: tufos de grama e grãos de terra, sem brilho. */}
            <pattern id="groundTex" width="4" height="4" patternUnits="userSpaceOnUse">
              <rect width="4" height="4" fill="none" />
              <circle cx="0.9" cy="1" r="0.16" fill="oklch(1 0 0 / 0.075)" />
              <circle cx="2.6" cy="2.4" r="0.14" fill="oklch(0 0 0 / 0.14)" />
              <circle cx="3.4" cy="0.7" r="0.12" fill="oklch(1 0 0 / 0.05)" />
              <circle cx="1.6" cy="3.3" r="0.13" fill="oklch(0 0 0 / 0.11)" />
              <rect x="0.2" y="2.7" width="0.7" height="0.14" fill="oklch(1 0 0 / 0.045)" />
              <rect x="2.1" y="0.4" width="0.9" height="0.14" fill="oklch(0 0 0 / 0.07)" />
            </pattern>
            {/* Grão fino: tira o ar de "cor chapada" e deixa o piso nítido de perto. */}
            <pattern id="groundGrain" width="1.6" height="1.6" patternUnits="userSpaceOnUse">
              <circle cx="0.4" cy="0.5" r="0.11" fill="oklch(1 0 0 / 0.06)" />
              <circle cx="1.1" cy="1.15" r="0.1" fill="oklch(0 0 0 / 0.09)" />
            </pattern>
            {/* Manchas irregulares de terreno: variam o chão sem "grade" artificial. */}
            <pattern id="groundPatches" width="24" height="24" patternUnits="userSpaceOnUse">
              <ellipse cx="6" cy="7" rx="4.5" ry="3" fill="oklch(0 0 0 / 0.05)" />
              <ellipse cx="17" cy="16" rx="5" ry="3.4" fill="oklch(0 0 0 / 0.04)" />
              <ellipse cx="12" cy="21" rx="3.6" ry="2.4" fill="oklch(1 0 0 / 0.03)" />
            </pattern>
            <pattern
              id="fogHatch"
              width="6"
              height="6"
              patternUnits="userSpaceOnUse"
              patternTransform="rotate(35)"
            >
              <line x1="0" y1="0" x2="0" y2="6" stroke="oklch(1 0 0 / 0.09)" strokeWidth="0.7" />
            </pattern>
            {/* ESTRADA DE TERRA: o ruído desloca a borda do traçado em frações de
                unidade, quebrando a linha vetorial limpa. A estrada passa a ter
                contorno irregular, como terra batida sobre a grama. */}
            <filter
              id="roadRough"
              x="-8%"
              y="-8%"
              width="116%"
              height="116%"
              colorInterpolationFilters="sRGB"
            >
              <feTurbulence
                type="fractalNoise"
                baseFrequency="0.13"
                numOctaves="3"
                seed="9"
                result="roadNoise"
              />
              <feDisplacementMap
                in="SourceGraphic"
                in2="roadNoise"
                scale="0.55"
                xChannelSelector="R"
                yChannelSelector="G"
              />
              <feGaussianBlur stdDeviation="0.06" />
            </filter>
          </defs>

          {/* O campo inteiro é desenhado em coordenadas do mundo. A câmera (afim +
            inclinação achatada em Y) vai NESTE grupo, em espaço de mundo. A cena toda —
            terreno, territórios, estruturas, unidades, projéteis e efeitos — vive aqui. */}
          <g clipPath={sectorClipPoints ? "url(#sector-clip)" : undefined}>
          <g transform={cameraMatrix2d(cam)}>
            {/* ESPESSURA DA MESA: uma laje escura deslocada para baixo dá ao campo o
                volume de uma mesa de guerra física, em vez de um retângulo flutuando. */}
            <rect
              x={-GROUND_PAD + 3}
              y={-GROUND_PAD + 10}
              width={WORLD_W + GROUND_PAD * 2}
              height={WORLD_H + GROUND_PAD * 2}
              fill="oklch(0.06 0.008 80)"
              opacity="0.9"
            />
            {groundLayer}

            {/* CAMADAS DE MAPA (só no MACRO): moldura, divisória das metades e zonas
                de desdobramento são leitura estratégica, não topografia. No APROXIMAR
                elas saem do terreno — a visão tática mostra o campo, não a folha do
                mapa por cima dele. */}
            {!micro && (
              <g pointerEvents="none" data-testid="map-frame">
                <rect
                  x="0.9"
                  y="0.9"
                  width={WORLD_W - 1.8}
                  height={WORLD_H - 1.8}
                  fill="none"
                  stroke="oklch(0.66 0.05 82 / 0.24)"
                  strokeWidth="0.6"
                />
                <rect
                  x="2"
                  y="2"
                  width={WORLD_W - 4}
                  height={WORLD_H - 4}
                  fill="none"
                  stroke="oklch(0 0 0 / 0.3)"
                  strokeWidth="0.3"
                />
                <line
                  x1={WORLD_W}
                  y1="0"
                  x2="0"
                  y2={WORLD_H}
                  stroke="oklch(0 0 0 / 0.14)"
                  strokeWidth="0.3"
                  strokeDasharray="2 2"
                />
                <line
                  x1={WORLD_W - 0.4}
                  y1="0"
                  x2={-0.4}
                  y2={WORLD_H}
                  stroke="oklch(0.7 0.04 82 / 0.05)"
                  strokeWidth="0.2"
                  strokeDasharray="2 2"
                />
              </g>
            )}

            {/* Zonas de desdobramento: no macro são referência; no APROXIMAR só
                aparecem durante a operação de envio (aí têm função). */}
            {(!micro || operationActive) &&
              (["red", "blue"] as Side[]).map((s) => {
                const z = arena.deployZone[s];
                const active = operationActive && s === ally;
                return (
                  <rect
                    key={s}
                    x={z.x}
                    y={z.y}
                    width={z.w}
                    height={z.h}
                    fill={active ? sideColor(s) : "none"}
                    fillOpacity={active ? 0.12 : 0}
                    stroke={sideColor(s)}
                    strokeOpacity={active ? 0.75 : 0.3}
                    strokeDasharray="1.5 1.5"
                    strokeWidth={active ? 0.5 : 0.3}
                    pointerEvents="none"
                  />
                );
              })}

            {/* TRÊS SETORES: leitura ESTRATÉGICA do mapa. No APROXIMAR as faixas e
                as linhas divisórias saem — o terreno tem de ler como campo contínuo. */}
            {!micro && (
              <g pointerEvents="none" data-testid="sector-zones">
                <rect
                  x={0}
                  y={0}
                  width={WORLD_W / 3}
                  height={WORLD_H}
                  fill="var(--ally)"
                  opacity="0.045"
                />
                <rect
                  x={WORLD_W / 3}
                  y={0}
                  width={WORLD_W / 3}
                  height={WORLD_H}
                  fill="oklch(0.62 0.02 85)"
                  opacity="0.03"
                />
                <line
                  x1={WORLD_W / 3}
                  y1={0}
                  x2={WORLD_W / 3}
                  y2={WORLD_H}
                  stroke="oklch(1 0 0 / 0.16)"
                  strokeWidth="0.35"
                  strokeDasharray="2 1.6"
                />
                <line
                  x1={(WORLD_W * 2) / 3}
                  y1={0}
                  x2={(WORLD_W * 2) / 3}
                  y2={WORLD_H}
                  stroke="oklch(1 0 0 / 0.2)"
                  strokeWidth="0.45"
                  strokeDasharray="2 1.2"
                />
                {[
                  { x: WORLD_W / 6, label: "SEU SETOR" },
                  { x: WORLD_W / 2, label: "CORREDOR NEUTRO" },
                  { x: (WORLD_W * 5) / 6, label: "SETOR INIMIGO" },
                ].map((z) => (
                  <text
                    key={z.label}
                    transform={uprightText(cam, z.x, 5.5)}
                    textAnchor="middle"
                    fill="oklch(0.92 0.01 90 / 0.55)"
                    fontFamily="var(--font-mono)"
                    fontSize="3.2"
                    letterSpacing="0.4"
                  >
                    {z.label}
                  </text>
                ))}
              </g>
            )}

            {/* REGIÕES TERRITORIAIS: o campo inteiro particionado em áreas completas
                (um polígono por ponto de expansão). Conquistar pinta a área toda. */}
            {regionLayer}

            {/* Pontos de controle. Quando o ponto nasce junto de uma BASE NEUTRA (norte
                e sul), o nome do setor some: a base já nomeia a área e os dois rótulos
                se sobrepunham. */}
            {arena.controlPoints.map((p) => (
              <ControlPointGlyph
                key={p.id}
                point={p}
                cam={cam}
                hideLabel={
                  micro ||
                  state.territories.some((t) => t.base && Math.hypot(t.x - p.x, t.y - p.y) < 10)
                }
              />
            ))}

            {/* Estruturas */}
            {state.structures
              .filter((s) => !(fog && s.side === foe && s.x >= ENEMY_ZONE_X))
              .map((s) => (
                <StructureGlyph key={s.id} structure={s} cam={cam} showStatus={!micro} />
              ))}

            {/* Zonas de efeito (fumaça, gás, reconhecimento) */}
            {state.zones.map((z) => (
              <ZoneGlyph key={z.id} zone={z} cam={cam} />
            ))}

            {/* MARCAS DE GUERRA: crateras e queimados ficam NO CHÃO, embaixo de tudo
                que se move — o campo lembra a batalha sem poluir a leitura das tropas. */}
            {state.effects
              .filter((e) => e.kind === "decal")
              .map((e) => (
                <EffectGlyph key={e.id} effect={e} cam={cam} />
              ))}

            {/* PRÉVIA DA ORDEM DA TROPA SELECIONADA: linha de intenção até o
                destino, com a ponte travada em destaque quando a rota desvia pelo
                rio. Fica abaixo das unidades para não esconder o combate. */}
            {selectedRoute && selectedGoal && (
              <g pointerEvents="none" data-testid="selected-route">
                {selectedBridge && (
                  <rect
                    x={selectedBridge.x - 0.8}
                    y={selectedBridge.y - 0.8}
                    width={selectedBridge.w + 1.6}
                    height={selectedBridge.h + 1.6}
                    fill="var(--primary)"
                    fillOpacity={0.09}
                    stroke="var(--primary)"
                    strokeWidth={0.5}
                    strokeDasharray="1.1 0.8"
                    opacity={0.9}
                  />
                )}
                <polyline
                  points={selectedRoute.map((p) => `${p.x},${p.y}`).join(" ")}
                  fill="none"
                  stroke="var(--primary)"
                  strokeWidth={0.32}
                  strokeDasharray="1.7 1.3"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  opacity={0.62}
                />
                {selectedGoalVisible && (
                  <g transform={`translate(${selectedGoal.x} ${selectedGoal.y})`}>
                    <circle r={2.1} fill="none" stroke="var(--primary)" strokeWidth={0.32} opacity={0.75} />
                    <circle r={0.55} fill="var(--primary)" opacity={0.9} />
                    <line x1={0} y1={-1.7} x2={0} y2={-5.1} stroke="var(--primary)" strokeWidth={0.3} opacity={0.8} />
                    <path d="M0,-5.1 L2.5,-4.3 L0,-3.5 Z" fill="var(--primary)" opacity={0.85} />
                    <text
                      y={-6.2}
                      transform={uprightText(cam, 0, -6.2)}
                      textAnchor="middle"
                      fill="var(--primary)"
                      fontFamily="var(--font-mono)"
                      fontSize="1.9"
                      letterSpacing="0.22"
                      opacity={0.78}
                    >
                      DESTINO
                    </text>
                  </g>
                )}
              </g>
            )}

            {/* Unidades */}
            {visibleUnits.map((u) => {
              const dim = u.side === foe && !u.seen[ally] && u.revealed <= 0;
              const inTroop =
                u.side === ally && selectedGroup !== null && u.groupId === selectedGroup;
              const p = smoothed.get(u.id);
              // O glifo recebe a posição SUAVIZADA (cópia rasa) para desenhar a marcha
              // contínua; o resto dos atributos continua vindo da unidade real do motor.
              const drawn = p ? { ...u, x: p.x, y: p.y } : u;
              return (
                <UnitGlyph
                  key={u.id}
                  unit={drawn}
                  selected={u.id === selectedUnitId || inTroop}
                  dim={dim}
                  allySide={ally}
                  cam={cam}
                  viewScale={unitViewScale}
                  motion={p?.spd ?? 0}
                  clock={state.t}
                />
              );
            })}

            {/* Projéteis */}
            {state.projectiles.map((p) => (
              <ProjectileGlyph key={p.id} projectile={p} />
            ))}

            {/* Efeitos visuais (transitórios; os decalques já foram desenhados no chão) */}
            {state.effects
              .filter((e) => e.kind !== "decal")
              .map((e) => (
                <EffectGlyph key={e.id} effect={e} cam={cam} />
              ))}

            {/* LEITURA MACRO: força e composição de cada setor. Só no TEATRO — no
                close-up esses números quebrariam a lente do chanceler. */}
            {!micro &&
              state.territories.map((t) => (
                <TerritoryMacroBadge key={`macro-${t.id}`} territory={t} state={state} cam={cam} />
              ))}

            {/* PORTÕES DOS MÓDULOS: marcas CURTAS no topo/base e um losango no centro.
                A linha vertical contínua que existia aqui corria exatamente sobre o rio
                e lia como borda de painel (a "linha azul gigante"); a marca curta mantém
                a divisão tática sem desenhar uma cerca no meio do terreno. */}
            {!micro &&
              [1, 2, 3, 4].map((i) => {
                const x = (WORLD_W / MODULE_GROUPS.length) * i;
                const before = moduleControl(i - 1);
                const after = moduleControl(i);
                const tone =
                  before === "inimigo" || after === "inimigo"
                    ? "var(--destructive)"
                    : before === "aliado" && after === "aliado"
                      ? "var(--ally)"
                      : "var(--primary)";
                return (
                  <g key={`gate-${i}`} pointerEvents="none">
                    <line
                      x1={x}
                      y1={2}
                      x2={x}
                      y2={8}
                      stroke={tone}
                      strokeWidth={0.28}
                      opacity={0.7}
                    />
                    <line
                      x1={x}
                      y1={WORLD_H - 8}
                      x2={x}
                      y2={WORLD_H - 2}
                      stroke={tone}
                      strokeWidth={0.28}
                      opacity={0.7}
                    />
                    <polygon
                      points={`${x},${WORLD_H / 2 - 1.6} ${x + 1.4},${WORLD_H / 2} ${x},${
                        WORLD_H / 2 + 1.6
                      } ${x - 1.4},${WORLD_H / 2}`}
                      fill={tone}
                      opacity={0.75}
                    />
                  </g>
                );
              })}

            {/* NÉVOA DE GUERRA: cobre o terço inimigo até o reconhecimento. A base
                adversária não aparece no macro inicial — o jogador vê só o campo que
                pode dominar e construir. */}
            {fog && (
              <g pointerEvents="none" data-testid="enemy-fog">
                <rect
                  x={ENEMY_ZONE_X}
                  y={0}
                  width={WORLD_W - ENEMY_ZONE_X}
                  height={WORLD_H}
                  fill="oklch(0.035 0.01 80 / 0.6)"
                />
                <rect
                  x={ENEMY_ZONE_X}
                  y={0}
                  width={WORLD_W - ENEMY_ZONE_X}
                  height={WORLD_H}
                  fill="url(#fogHatch)"
                />
              </g>
            )}

            {/* MIRA DA GRANADA: anel de alcance do chanceler + marcação do centro. */}
            {grenadeMode && heroUnit && (
              <g pointerEvents="none" data-testid="grenade-range">
                <circle
                  cx={heroUnit.x}
                  cy={heroUnit.y}
                  r={grenadeRange}
                  fill="var(--primary)"
                  fillOpacity={0.05}
                  stroke="var(--primary)"
                  strokeWidth="0.35"
                  strokeDasharray="1.6 1.4"
                  opacity={0.8}
                />
                <circle
                  cx={heroUnit.x}
                  cy={heroUnit.y}
                  r={grenadeRange - 0.4}
                  fill="none"
                  stroke="var(--primary)"
                  strokeWidth="0.12"
                  opacity={0.35}
                />
              </g>
            )}

            {/* Alcance da unidade selecionada */}
            {selected && (
              <circle
                cx={selected.x}
                cy={selected.y}
                r={selected.range}
                fill="none"
                stroke="var(--primary)"
                strokeWidth="0.3"
                strokeDasharray="2 2"
                opacity={0.6}
              />
            )}

            {/* Pré-visualização da OPERAÇÃO: rota da base escolhida até o destino.
                Só aparece com a base definida — antes disso o toque escolhe a origem. */}
            {originId && destination && (
              <g pointerEvents="none" data-testid="deploy-ghost" data-valid={ghostValid}>
                {ghostOrigin && (
                  <>
                    <line
                      x1={ghostOrigin.x}
                      y1={ghostOrigin.y}
                      x2={destination.x}
                      y2={destination.y}
                      stroke={ALLY}
                      strokeWidth="0.4"
                      strokeDasharray="2 1.5"
                      opacity={0.85}
                    />
                    <circle
                      cx={ghostOrigin.x}
                      cy={ghostOrigin.y}
                      r="2.6"
                      fill="none"
                      stroke={ALLY}
                      strokeWidth="0.5"
                      opacity={0.9}
                    />
                    <circle cx={ghostOrigin.x} cy={ghostOrigin.y} r="1" fill={ALLY} opacity={0.9} />
                  </>
                )}
                <circle
                  cx={destination.x}
                  cy={destination.y}
                  r="3.2"
                  fill="none"
                  stroke={ghostValid ? "var(--ally)" : "var(--destructive)"}
                  strokeWidth="0.5"
                  strokeDasharray={ghostValid ? undefined : "1.2 1"}
                />
                <circle
                  cx={destination.x}
                  cy={destination.y}
                  r="1"
                  fill={ghostValid ? "var(--ally)" : "var(--destructive)"}
                  opacity={0.9}
                />
              </g>
            )}
          </g>
          </g>
        </svg>
        {sectorClipPoints && (
          <svg
            aria-hidden
            className="pointer-events-none absolute inset-0 z-10 h-full w-full"
            viewBox={`0 0 ${stageW} ${stageH}`}
            preserveAspectRatio="xMidYMid slice"
          >
            <polygon
              points={sectorClipPoints}
              fill="none"
              stroke="oklch(0.78 0.1 85 / 0.45)"
              strokeWidth="1.4"
            />
            <polygon
              points={sectorClipPoints}
              fill="none"
              stroke="oklch(0.05 0.01 80 / 0.65)"
              strokeWidth="4"
              strokeDasharray="1 3"
            />
          </svg>
        )}

        {fog && sectorIndex === null &&
          (() => {
            const p = projectPoint(cam, ENEMY_ZONE_X + (WORLD_W - ENEMY_ZONE_X) / 2, WORLD_H / 2);
            return (
              <div
                className="pointer-events-none absolute z-10 w-max -translate-x-1/2 -translate-y-1/2 text-center"
                style={{ left: p.x, top: p.y }}
              >
                <div className="whitespace-nowrap font-mono text-[10px] tracking-[0.24em] text-foreground/80">
                  SETOR INIMIGO
                </div>
                <div className="whitespace-nowrap font-mono text-[8px] tracking-[0.16em] text-muted-foreground/70">
                  NÃO MAPEADO
                </div>
                <div className="whitespace-nowrap font-mono text-[8px] tracking-[0.16em] text-muted-foreground/70">
                  AVANCE PARA REVELAR
                </div>
              </div>
            );
          })()}

        {/* MAPA ESTRATÉGICO: no zoom aberto, os cinco módulos ficam visíveis e
            clicáveis. Entrar num módulo desce a câmera para o bloco do chanceler. */}
        {!micro && (
          <>
            <div className="pointer-events-none absolute inset-x-0 top-12 z-20 flex justify-center">
              <div className="border border-primary/35 bg-background/80 px-3 py-1 text-center backdrop-blur-sm">
                <p className="font-mono text-[9px] font-bold uppercase tracking-[0.24em] text-primary">
                  Mapa estratégico · 5 módulos
                </p>
                <p className="font-mono text-[8px] uppercase tracking-[0.16em] text-muted-foreground">
                  toque num módulo para entrar no bloco
                </p>
              </div>
            </div>
            {MODULE_GROUPS.map((group, index) => {
              const p = projectPoint(cam, group.x, group.y);
              const status = moduleControl(index);
              const tone =
                status === "aliado"
                  ? "border-allied/70 text-allied"
                  : status === "inimigo"
                    ? "border-destructive/70 text-destructive"
                    : "border-primary/60 text-primary";
              return (
                <button
                  key={group.label}
                  type="button"
                  data-testid={`module-${group.label.toLowerCase()}`}
                  data-status={status}
                  onClick={() => focusModule(index)}
                  title={`Entrar no ${group.name}`}
                  className={`absolute z-20 flex -translate-x-1/2 -translate-y-1/2 flex-col items-center gap-0.5 border bg-background/85 px-2 py-1 shadow-lg backdrop-blur-sm transition hover:bg-primary/15 ${tone}`}
                  style={{ left: p.x, top: p.y }}
                >
                  <span className="font-display text-sm font-black leading-none">
                    {group.label}
                  </span>
                  <span className="font-mono text-[8px] uppercase tracking-[0.14em]">
                    {group.name}
                  </span>
                  <span className="font-mono text-[7px] uppercase tracking-[0.18em] opacity-80">
                    {status}
                  </span>
                </button>
              );
            })}
          </>
        )}
            {moduleIntro && (
              <div
                data-testid="module-intro"
                className="pointer-events-none absolute inset-0 z-40 flex flex-col items-center justify-center overflow-hidden"
              >
                <div className="absolute inset-0 bg-[radial-gradient(circle_at_center,transparent_10%,rgba(6,8,6,0.72)_78%)]" />
                <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-primary/70 to-transparent" />
                <div className="absolute inset-x-0 bottom-0 h-px bg-gradient-to-r from-transparent via-primary/70 to-transparent" />
                <div className="relative flex flex-col items-center gap-1">
                  <span className="font-mono text-[10px] uppercase tracking-[0.5em] text-primary/80">
                    entrando no módulo
                  </span>
                  <span className="animate-intro-title font-display text-6xl font-black tracking-[0.18em] text-primary drop-shadow-[0_0_24px_rgba(212,175,55,0.45)]">
                    {moduleIntro.label}
                  </span>
                  <span className="animate-intro-sub font-mono text-xs uppercase tracking-[0.42em] text-foreground/80">
                    {moduleIntro.name}
                  </span>
                </div>
              </div>
            )}
      </div>

      {/* CÂMERA: MACRO e MICRO são o mesmo mapa 2D; o minimapa é o atalho de navegação. */}
      <div className="pointer-events-none absolute right-2 top-32 z-30 flex w-44 flex-col items-end gap-1">
        {sectorIndex !== null && (
          <div
            data-testid="sector-chip"
            className="w-full border border-primary/45 bg-background/85 px-1.5 py-1 text-center shadow-lg backdrop-blur-sm"
          >
            <span className="font-mono text-[9px] font-bold uppercase tracking-[0.18em] text-primary">
              {MODULE_GROUPS[sectorIndex]!.label} · {MODULE_GROUPS[sectorIndex]!.name}
            </span>
            <span className="block font-mono text-[6px] uppercase tracking-[0.12em] text-muted-foreground">
              setor em tela cheia · ponte à vista
            </span>
          </div>
        )}
        {sectorIndex !== null && (
          <div className="pointer-events-auto grid w-full grid-cols-2 overflow-hidden border border-primary/35 bg-background/85 shadow-lg backdrop-blur-sm">
            <button
              type="button"
              onClick={() => focusModule(sectorIndex - 1)}
              disabled={sectorIndex === 0}
              aria-label="Setor anterior"
              title={sectorIndex > 0 ? `Ir para ${MODULE_GROUPS[sectorIndex - 1]!.label}` : "Primeiro setor"}
              className="flex items-center justify-center gap-1 px-1.5 py-1 font-mono text-[8px] font-bold uppercase tracking-[0.16em] text-muted-foreground transition hover:bg-primary/10 hover:text-primary disabled:cursor-not-allowed disabled:opacity-30"
            >
              <span aria-hidden>‹</span>
              {sectorIndex > 0 ? MODULE_GROUPS[sectorIndex - 1]!.label : "—"}
            </button>
            <button
              type="button"
              onClick={() => focusModule(sectorIndex + 1)}
              disabled={sectorIndex === MODULE_GROUPS.length - 1}
              aria-label="Próximo setor"
              title={
                sectorIndex < MODULE_GROUPS.length - 1
                  ? `Ir para ${MODULE_GROUPS[sectorIndex + 1]!.label}`
                  : "Último setor"
              }
              className="flex items-center justify-center gap-1 border-l border-border/70 px-1.5 py-1 font-mono text-[8px] font-bold uppercase tracking-[0.16em] text-muted-foreground transition hover:bg-primary/10 hover:text-primary disabled:cursor-not-allowed disabled:opacity-30"
            >
              {sectorIndex < MODULE_GROUPS.length - 1 ? MODULE_GROUPS[sectorIndex + 1]!.label : "—"}
              <span aria-hidden>›</span>
            </button>
          </div>
        )}
        <div className="pointer-events-auto grid w-full grid-cols-2 overflow-hidden border border-border/80 bg-background/90 shadow-lg backdrop-blur-sm">
          <button
            type="button"
            onClick={() => chooseCameraMode("micro")}
            disabled={!heroUnit}
            aria-pressed={cameraMode === "micro"}
            data-testid="camera-micro"
            title={heroUnit ? "Aproximar o mapa no chanceler" : "Chanceler não está em campo"}
            className={cn(
              "flex flex-col items-center gap-0.5 px-1.5 py-1.5 font-mono uppercase tracking-[0.14em] transition disabled:cursor-not-allowed disabled:opacity-35",
              cameraMode === "micro"
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:bg-primary/10 hover:text-primary",
            )}
          >
            <span className="text-[10px] font-bold">Aproximar</span>
            <span className="text-[6px] leading-tight tracking-[0.08em] opacity-75">
              Visão tática 2D
            </span>
          </button>
          <button
            type="button"
            onClick={() => chooseCameraMode("macro")}
            aria-pressed={cameraMode === "macro"}
            data-testid="camera-macro"
            title="Voltar ao setor do chanceler (mapa 2D aproximado)"
            className={cn(
              "flex flex-col items-center gap-0.5 border-l border-border/70 px-1.5 py-1.5 font-mono uppercase tracking-[0.14em] transition",
              cameraMode === "macro"
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:bg-primary/10 hover:text-primary",
            )}
          >
            <span className="text-[10px] font-bold">Macro</span>
            <span className="text-[6px] leading-tight tracking-[0.08em] opacity-75">
              Distribuição militar
            </span>
          </button>
        </div>
        <div className="pointer-events-auto hidden w-40 border border-border/70 bg-background/80 p-0.5 backdrop-blur-sm sm:block">
          <BattleMinimap
            state={state}
            focus={displayFocus ?? cameraFocus}
            hiddenSide={fog ? foe : null}
            cam={cam}
            stageW={stageW}
            stageH={stageH}
            onFocus={(x, y) => {
              chooseCameraMode("macro");
              setCameraFocus({ x, y, zoom: 1.8 });
            }}
          />
        </div>
      </div>

      {/* MENU DE MANDATOS CONTEXTUAL: fica junto da tropa selecionada, não numa barra
          permanente. O jogador dá o mandato e o motor executa a missão pré-estabelecida. */}
      {selectedUnit && menuStyle && (
        <div
          data-testid="troop-mandates"
          className="absolute z-40 w-48 border border-border bg-background/95 p-1.5 shadow-xl backdrop-blur-sm"
          style={menuStyle}
        >
          <div className="mb-1 flex items-center justify-between gap-2 border-b border-border/60 pb-1">
            <span className="truncate font-mono text-[10px] uppercase tracking-wider text-primary">
              {selectedUnit.groupLabel ?? selectedUnit.name}
              {individualMode
                ? " · indivíduo"
                : selectedTroopSize > 1
                  ? ` · ${selectedTroopSize}`
                  : ""}
            </span>
            <button
              type="button"
              onClick={() => onSelectUnit(null)}
              title="Fechar mandatos"
              className="px-1 font-mono text-[11px] text-muted-foreground hover:text-primary"
            >
              ×
            </button>
          </div>
          <p className="mb-1 flex items-center justify-between gap-2 font-mono text-[8px] uppercase tracking-wider text-muted-foreground">
            <span>
              Força <span className="text-primary">{formatForce(selectedForce)}</span>
            </span>
            {nearbyEnemyTerritory && nearbyEnemyTerritory.distance <= 32 && (
              <span
                className={cn(selectedForce >= nearbyDefense ? "text-fact" : "text-destructive")}
              >
                território {formatForce(nearbyDefense)}
              </span>
            )}
          </p>
          <div className="grid grid-cols-2 gap-1">
            {(
              [
                ["avancar", "Avançar", "▲"],
                ["defender", "Defender", "◆"],
                ["recuar", "Recuar", "▼"],
                ["manter", "Manter", "■"],
              ] as const
            ).map(([order, label, icon]) => (
              <button
                key={order}
                type="button"
                onClick={() => mandateOrder(order)}
                className="flex items-center gap-1 border border-border px-1.5 py-1 font-mono text-[9px] uppercase tracking-wider text-muted-foreground transition hover:border-primary hover:text-primary"
              >
                <span aria-hidden>{icon}</span>
                {label}
              </button>
            ))}
            {heroUnit && selectedUnit.id !== heroUnit.id && (
              <button
                type="button"
                onClick={mandateEscort}
                className="col-span-2 border border-border px-1.5 py-1 font-mono text-[9px] uppercase tracking-wider text-muted-foreground transition hover:border-primary hover:text-primary"
              >
                Escoltar chanceler
              </button>
            )}
            {selectedUnit.builder && bridgeSite && (
              <button
                type="button"
                onClick={mandateBridge}
                className="col-span-2 border border-border px-1.5 py-1 font-mono text-[9px] uppercase tracking-wider text-muted-foreground transition hover:border-primary hover:text-primary"
              >
                Construir ponte
              </button>
            )}
            {selectedGroup && selectedTroopSize > 1 && (
              <button
                type="button"
                onClick={() => setIndividualMode((v) => !v)}
                className="col-span-2 border border-dashed border-border px-1.5 py-1 font-mono text-[9px] uppercase tracking-wider text-muted-foreground transition hover:border-primary hover:text-primary"
              >
                {individualMode ? "Comandar a tropa" : "Comandar só este"}
              </button>
            )}
          </div>
          {producerOptions.length > 0 && (
            <div className="mt-1 border-t border-border/60 pt-1">
              <div className="mb-0.5 flex items-center justify-between font-mono text-[8px] uppercase tracking-wider text-muted-foreground">
                <span>{factoryTitle}</span>
                <span className="text-primary/80">
                  {selectedUnit.factoryType ? "operando" : "1 por engenheiro"}
                </span>
              </div>
              <div className="flex flex-wrap gap-1">
                {producerOptions.map((p, index) => {
                  const card = militaryById(p.cardId);
                  return (
                    <button
                      key={p.cardId}
                      type="button"
                      onClick={() => mandateProduce(p.cardId)}
                      title={`Adicionar ${card?.name ?? p.cardId} à fila · ${p.buildTime}s`}
                      className="border border-border px-1 py-0.5 font-mono text-[8px] uppercase tracking-wider text-muted-foreground transition hover:border-primary hover:text-primary"
                    >
                      <span className="mr-0.5 text-primary/80">N{index + 1}</span>
                      {card?.short ?? p.cardId}
                    </button>
                  );
                })}
              </div>
              {(prodCard || prodQueue.length > 0) && (
                <div className="mt-1 border-t border-primary/25 pt-1" data-testid="factory-line">
                  <div className="flex items-center justify-between gap-1">
                    <span className="truncate font-mono text-[8px] uppercase tracking-wider text-primary">
                      {selectedUnit.factoryType ? factoryLabel(selectedUnit.factoryType) : "Fábrica"} ·{" "}
                      {selectedUnit.prodRepeat ? "ciclo" : "uma vez"}
                    </span>
                    <button
                      type="button"
                      onClick={toggleProductionRepeat}
                      className={`border px-1 py-0.5 font-mono text-[7px] uppercase tracking-wider transition ${
                        selectedUnit.prodRepeat
                          ? "border-primary text-primary"
                          : "border-border text-muted-foreground hover:border-primary hover:text-primary"
                      }`}
                    >
                      {selectedUnit.prodRepeat ? "Repetindo" : "Repetir"}
                    </button>
                  </div>
                  {prodCard && (
                    <div className="mt-0.5">
                      <div className="flex items-center justify-between font-mono text-[8px] uppercase tracking-wider text-foreground/80">
                        <span className="truncate">{prodCard.short}</span>
                        <span>{Math.round(prodPct * 100)}%</span>
                      </div>
                      <div className="mt-0.5 h-1 w-full overflow-hidden bg-border/60">
                        <div
                          className="h-full bg-primary transition-[width] duration-200"
                          style={{ width: `${Math.round(prodPct * 100)}%` }}
                        />
                      </div>
                    </div>
                  )}
                  {prodQueue.length > 0 && (
                    <div className="mt-0.5 truncate font-mono text-[7px] uppercase tracking-wider text-muted-foreground">
                      Fila: {prodQueue.slice(0, 4).map((id) => militaryById(id)?.short ?? id).join(" · ")}
                      {prodQueue.length > 4 ? ` +${prodQueue.length - 4}` : ""}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Bases de lançamento numeradas (teclas 1-6): só durante uma operação, para o
          jogador saber onde tocar ou qual número apertar. A numeração é estável na
          partida (ordem de conquista). */}
      {operationActive && (
        <div className="pointer-events-none absolute inset-0">
          <svg
            className="h-full w-full"
            viewBox={`0 0 ${stageW} ${stageH}`}
            preserveAspectRatio="xMidYMid meet"
          >
            {!micro && (
              <g transform={cameraMatrix2d(cam)}>
                {state.structures
                  .filter(
                    (s) =>
                      s.alive &&
                      s.side === ally &&
                      (s.kind === "base-principal" ||
                        (s.kind === "base-avancada" && !s.underConstruction)),
                  )
                  .map((s) => {
                    const n = baseLabels[s.id];
                    const chosen = s.id === originId;
                    return (
                      <g key={s.id}>
                        <circle
                          cx={s.x}
                          cy={s.y}
                          r={s.radius + (chosen ? 1.4 : 0.8)}
                          fill="none"
                          stroke={chosen ? "var(--primary)" : ALLY}
                          strokeWidth={chosen ? 0.7 : 0.45}
                          opacity={chosen ? 1 : 0.8}
                        />
                        <circle
                          cx={s.x}
                          cy={s.y - s.radius - 2}
                          r="2.1"
                          fill={chosen ? "var(--primary)" : "oklch(0.14 0.01 120 / 0.9)"}
                          stroke={chosen ? "var(--primary)" : ALLY}
                          strokeWidth="0.35"
                        />
                        <text
                          x={s.x}
                          y={s.y - s.radius - 2}
                          textAnchor="middle"
                          dominantBaseline="central"
                          fontSize="3"
                          fontFamily="var(--font-mono)"
                          fontWeight="700"
                          fill={chosen ? "var(--primary-foreground)" : ALLY}
                          transform={uprightText(cam, s.x, s.y - s.radius - 2)}
                        >
                          {n ?? "?"}
                        </text>
                      </g>
                    );
                  })}
              </g>
            )}
          </svg>
        </div>
      )}

      {operationActive && (
        <div className="pointer-events-none absolute left-2 top-2 border border-primary bg-background/90 px-2 py-1 font-mono text-[10px] uppercase tracking-wider text-primary">
          {!originId ? "Escolha a base de origem (1-6)" : "Toque no mapa: a tropa marcha"}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Zonas de efeito (fumaça, gás lacrimogêneo, reconhecimento)
// ---------------------------------------------------------------------------

function ZoneGlyph({
  zone: z,
  cam,
}: {
  zone: EffectZone;
  cam?: Pick<Camera, "rotateDeg" | "tiltDeg">;
}) {
  if (z.kind === "minas") {
    const color = sideColor(z.side);
    const mines = [0, 1, 2, 3, 4, 5, 6];
    return (
      <g data-testid="zone-minas">
        <circle
          cx={z.x}
          cy={z.y}
          r={z.radius}
          fill="oklch(0.22 0.02 70 / 0.55)"
          stroke={color}
          strokeWidth="0.3"
          strokeDasharray="1.2 1"
        />
        {mines.map((i) => {
          const a = (i / mines.length) * Math.PI * 2;
          const r = z.radius * (i % 2 === 0 ? 0.55 : 0.32);
          return (
            <g key={i}>
              <circle
                cx={z.x + Math.cos(a) * r}
                cy={z.y + Math.sin(a) * r}
                r="0.55"
                fill="oklch(0.18 0.02 60)"
                stroke={color}
                strokeWidth="0.12"
              />
              <line
                x1={z.x + Math.cos(a) * r - 0.35}
                y1={z.y + Math.sin(a) * r}
                x2={z.x + Math.cos(a) * r + 0.35}
                y2={z.y + Math.sin(a) * r}
                stroke={color}
                strokeWidth="0.1"
              />
            </g>
          );
        })}
        <text
          x={z.x}
          y={z.y - z.radius - 0.6}
          textAnchor="middle"
          fontSize="1.9"
          fontFamily="var(--font-mono)"
          fill={color}
          fontWeight={700}
          transform={uprightText(cam, z.x, z.y - z.radius - 0.6)}
        >
          MINAS
        </text>
      </g>
    );
  }
  if (z.kind === "gas") {
    return (
      <g>
        {/* Aviso de área perigosa: contorno tracejado pulsante */}
        <circle
          cx={z.x}
          cy={z.y}
          r={z.radius}
          fill="oklch(0.72 0.19 130 / 0.28)"
          stroke="oklch(0.85 0.22 120)"
          strokeWidth="0.4"
          strokeDasharray="1.4 1"
        >
          <animate
            attributeName="stroke-opacity"
            values="0.5;1;0.5"
            dur="1.1s"
            repeatCount="indefinite"
          />
        </circle>
        {/* Nuvem verde-tóxica densa, com partículas em movimento */}
        <circle cx={z.x} cy={z.y} r={z.radius * 0.9} fill="oklch(0.66 0.2 128 / 0.5)" />
        <circle cx={z.x} cy={z.y} r={z.radius * 0.6} fill="oklch(0.78 0.2 118 / 0.55)">
          <animate
            attributeName="r"
            values={`${z.radius * 0.5};${z.radius * 0.72};${z.radius * 0.5}`}
            dur="1.6s"
            repeatCount="indefinite"
          />
        </circle>
        {[0, 1, 2, 3, 4, 5].map((i) => {
          const a = (i / 6) * Math.PI * 2;
          return (
            <circle
              key={i}
              cx={z.x + Math.cos(a) * z.radius * 0.45}
              cy={z.y + Math.sin(a) * z.radius * 0.45}
              r="0.9"
              fill="oklch(0.88 0.2 112)"
              opacity="0.75"
            >
              <animate
                attributeName="opacity"
                values="0.2;0.9;0.2"
                dur={`${1 + (i % 3) * 0.4}s`}
                repeatCount="indefinite"
              />
            </circle>
          );
        })}
        <text
          x={z.x}
          y={z.y - z.radius - 0.6}
          textAnchor="middle"
          fontSize="2"
          fontFamily="var(--font-mono)"
          fill="oklch(0.9 0.2 115)"
          fontWeight={700}
          transform={uprightText(cam, z.x, z.y - z.radius - 0.6)}
        >
          GÁS
        </text>
      </g>
    );
  }
  const isSmoke = z.kind === "fumaca";
  return (
    <circle
      cx={z.x}
      cy={z.y}
      r={z.radius}
      fill={isSmoke ? "oklch(0.92 0 0 / 0.3)" : sideColor(z.side)}
      opacity={isSmoke ? 0.5 : 0.12}
      stroke={isSmoke ? "oklch(0.95 0 0 / 0.4)" : sideColor(z.side)}
      strokeWidth="0.25"
      strokeDasharray="1.2 1.2"
    />
  );
}

// ---------------------------------------------------------------------------
// Estruturas: base principal, torres e bases avançadas
// ---------------------------------------------------------------------------

// Prisão: instalação cercada que mantém um chanceler cativo. A cerca e a marca do
// cativo deixam claro quem está preso e que destruir a estrutura liberta o refém.
function PrisonGlyph({ s, color }: { s: Structure; color: string }) {
  const captive = s.captiveSide ?? s.side;
  const captiveColor = sideColor(captive);
  const R = s.radius;
  const x = s.x;
  const y = s.y;
  const wood = "oklch(0.46 0.05 70)";
  const woodDark = "oklch(0.3 0.04 70)";
  // Curral de refém: pátio cercado por paliçada, com torres de vigia nos cantos.
  return (
    <g>
      <circle cx={x} cy={y} r={R * 1.06} fill="oklch(0.24 0.03 75)" opacity="0.92" />
      <circle
        cx={x}
        cy={y}
        r={R * 1.06}
        fill="none"
        stroke={color}
        strokeWidth="0.3"
        opacity="0.6"
      />
      {Array.from({ length: 16 }).map((_, i) => {
        const a0 = (i * 2 * Math.PI) / 16;
        const a1 = ((i + 1) * 2 * Math.PI) / 16;
        const x0 = x + Math.cos(a0) * R;
        const y0 = y + Math.sin(a0) * R;
        const x1 = x + Math.cos(a1) * R;
        const y1 = y + Math.sin(a1) * R;
        return (
          <g key={i}>
            <line x1={x0} y1={y0} x2={x1} y2={y1} stroke={woodDark} strokeWidth="0.55" />
            <line
              x1={x0}
              y1={y0 - 0.5}
              x2={x1}
              y2={y1 - 0.5}
              stroke={wood}
              strokeWidth="0.18"
              opacity="0.85"
            />
          </g>
        );
      })}
      {/* torres de vigia nos cantos */}
      {(
        [
          [-1, -1],
          [1, -1],
          [-1, 1],
          [1, 1],
        ] as [number, number][]
      ).map(([dx, dy], i) => {
        const tx = x + dx * R * 0.72;
        const ty = y + dy * R * 0.72;
        return (
          <g key={`t${i}`} transform={`translate(${tx} ${ty})`}>
            <rect
              x="-0.8"
              y="-0.6"
              width="1.6"
              height="1.7"
              fill={woodDark}
              stroke={wood}
              strokeWidth="0.14"
            />
            <polygon
              points="-1,-0.6 0,-2.3 1,-0.6"
              fill={color}
              opacity="0.8"
              stroke={woodDark}
              strokeWidth="0.12"
            />
          </g>
        );
      })}
      {/* cativo */}
      <circle cx={x} cy={y} r={R * 0.3} fill={captiveColor} />
      <circle cx={x} cy={y} r={R * 0.48} fill="none" stroke={captiveColor} strokeWidth="0.22">
        <animate attributeName="opacity" values="0.3;0.9;0.3" dur="1.4s" repeatCount="indefinite" />
      </circle>
    </g>
  );
}

/** NINHO DE METRALHADORA: sacos de areia em ferradura, tripé e cano — uma posição
 *  fixa que fecha o corredor enquanto houver guarnição por perto. */
function NinhoGlyph({ s, color }: { s: Structure; color: string }) {
  const R = s.radius;
  const x = s.x;
  const y = s.y;
  return (
    <g data-testid="structure-ninho">
      <ellipse
        cx={x}
        cy={y + R * 0.25}
        rx={R * 1.5}
        ry={R * 0.9}
        fill="oklch(0.16 0.01 70 / 0.45)"
      />
      {[-1, 0, 1].map((row) => (
        <g key={row}>
          <path
            d={`M ${x - R * 1.25} ${y + row * R * 0.32} Q ${x} ${y - R * 0.9 + row * R * 0.32} ${x + R * 1.25} ${y + row * R * 0.32}`}
            fill="none"
            stroke={row === 1 ? "oklch(0.48 0.06 75)" : "oklch(0.58 0.07 78)"}
            strokeWidth={R * 0.34}
            strokeLinecap="round"
          />
          <path
            d={`M ${x - R * 1.25} ${y + row * R * 0.32} Q ${x} ${y - R * 0.9 + row * R * 0.32} ${x + R * 1.25} ${y + row * R * 0.32}`}
            fill="none"
            stroke="oklch(0.32 0.04 70 / 0.55)"
            strokeWidth={R * 0.08}
            strokeDasharray="0.3 0.35"
          />
        </g>
      ))}
      <line
        x1={x}
        y1={y + R * 0.1}
        x2={x}
        y2={y - R * 0.55}
        stroke="oklch(0.2 0.02 60)"
        strokeWidth={R * 0.12}
      />
      <line
        x1={x - R * 0.35}
        y1={y + R * 0.35}
        x2={x + R * 0.35}
        y2={y + R * 0.35}
        stroke="oklch(0.2 0.02 60)"
        strokeWidth={R * 0.1}
      />
      <line
        x1={x}
        y1={y - R * 0.45}
        x2={x + R * 1.15}
        y2={y - R * 0.65}
        stroke={color}
        strokeWidth={R * 0.18}
        strokeLinecap="round"
      />
      <circle
        cx={x}
        cy={y - R * 0.5}
        r={R * 0.2}
        fill="oklch(0.25 0.02 60)"
        stroke={color}
        strokeWidth={R * 0.06}
      />
      {s.recoil > 0.3 && (
        <circle
          cx={x + R * 1.2}
          cy={y - R * 0.67}
          r={R * 0.35}
          fill="oklch(0.95 0.18 85)"
          opacity={s.recoil * 0.8}
        />
      )}
    </g>
  );
}

function StructureGlyph({
  structure: s,
  cam,
  showStatus = true,
}: {
  structure: Structure;
  cam?: Pick<Camera, "rotateDeg" | "tiltDeg">;
  showStatus?: boolean;
}) {
  const color = sideColor(s.side);
  const hpPct = Math.max(0, s.hp / s.maxHp);
  const damaged = hpPct < 0.5;
  const critical = hpPct < 0.2;
  return (
    <g data-structure={s.kind} data-structure-side={s.side}>
      {s.underConstruction && (
        <circle
          cx={s.x}
          cy={s.y}
          r={s.radius + 1.5}
          fill="none"
          stroke={color}
          strokeWidth="0.4"
          strokeDasharray="1 1"
        />
      )}
      {/* CONTATO: sombra curta no chão ancora a torre mesmo quando o corpo é desenhado
          em pé. Sem ela a miniatura parecia flutuar sobre a mesa inclinada. */}
      {s.kind !== "base-principal" && s.kind !== "ninho" && (
        <ellipse
          cx={s.x + s.radius * 0.16}
          cy={s.y + s.radius * 0.5}
          rx={s.radius * 1.05}
          ry={s.radius * 0.38}
          fill="oklch(0 0 0 / 0.34)"
        />
      )}
      {/* Torres, prisões e ninhos são MINIATURAS em pé: sem desfazer o achatamento da
          câmera, liam como adesivos deitados no mapa. A base principal fica no chão —
          o pátio e o muro são uma instalação horizontal, não um painel vertical. */}
      {s.kind === "base-principal" ? (
        <BasePrincipalGlyph s={s} color={color} />
      ) : (
        <g transform={`translate(${s.x} ${s.y}) ${standMatrix(cam, 0)} translate(${-s.x} ${-s.y})`}>
          {s.kind === "prisao" ? (
            <PrisonGlyph s={s} color={color} />
          ) : s.kind === "ninho" ? (
            <NinhoGlyph s={s} color={color} />
          ) : (
            <TowerGlyph s={s} color={color} />
          )}
        </g>
      )}
      {/* dano progressivo */}
      {damaged && <circle cx={s.x} cy={s.y} r={s.radius * 0.6} fill="oklch(0.4 0 0 / 0.4)" />}
      {critical && (
        <circle cx={s.x} cy={s.y} r={s.radius * 0.5} fill="var(--enemy)" opacity={0.5}>
          <animate
            attributeName="opacity"
            values="0.3;0.7;0.3"
            dur="0.8s"
            repeatCount="indefinite"
          />
        </circle>
      )}
      {/* barra de vida */}
      {showStatus && (
        <>
          <rect
            x={s.x - s.radius}
            y={s.y - s.radius - 2.2}
            width={s.radius * 2}
            height="1.1"
            fill="oklch(0 0 0 / 0.6)"
          />
          <rect
            x={s.x - s.radius}
            y={s.y - s.radius - 2.2}
            width={s.radius * 2 * hpPct}
            height="1.1"
            fill={hpPct > 0.4 ? "var(--fact)" : "var(--enemy)"}
          />
        </>
      )}
      {showStatus && s.underConstruction && (
        <text
          x={s.x}
          y={s.y - s.radius - 3}
          textAnchor="middle"
          fontSize="2"
          fontFamily="var(--font-mono)"
          fill="var(--doc)"
          transform={uprightText(cam, s.x, s.y - s.radius - 3)}
        >
          {Math.round(s.buildProgress)}%
        </text>
      )}
    </g>
  );
}

function BasePrincipalGlyph({ s, color }: { s: Structure; color: string }) {
  const R = s.radius;
  const x = s.x;
  const y = s.y;
  const hpFrac = Math.max(0, Math.min(1, s.hp / s.maxHp));
  // Paleta militar moderna: concreto, aço, asfalto. A cor da facção só marca as luzes,
  // o telhado dos hangares e a bandeira — o resto é neutro para não virar "neon".
  const concrete = "oklch(0.42 0.012 250)";
  const concreteDark = "oklch(0.3 0.012 250)";
  const steel = "oklch(0.55 0.01 250)";
  const asphalt = "oklch(0.24 0.008 250)";
  // Instalação militar: perímetro murado (rompe com o dano), centro de comando,
  // hangares, radar rotativo, mastro de comunicações e heliponto. Cada elemento
  // some conforme a vida cai — o cerco come a instalação por partes.
  const posts = (i: number): [number, number] => {
    const a = (i * 2 * Math.PI) / 20;
    return [x + Math.cos(a) * R * 0.96, y + Math.sin(a) * R * 0.96];
  };
  // Hangares/silos ao redor do pátio.
  const hangars: [number, number, number, number][] = [
    [-0.46, -0.3, 0.5, 1],
    [-0.44, 0.34, -0.7, 0.9],
    [0.06, -0.56, 0.2, 0.82],
    [0.5, -0.24, -0.4, 0.92],
    [0.4, 0.44, 0.8, 0.88],
  ];
  return (
    <g>
      {/* pátio pavimentado */}
      <circle cx={x} cy={y} r={R} fill={asphalt} opacity="0.95" />
      <circle cx={x} cy={y} r={R} fill={color} opacity="0.06" />
      <circle cx={x} cy={y} r={R} fill="none" stroke={color} strokeWidth="0.2" opacity="0.35" />
      {/* MARCAÇÕES do pátio (faixas de heliponto) */}
      <circle
        cx={x}
        cy={y}
        r={R * 0.62}
        fill="none"
        stroke="oklch(1 0 0 / 0.12)"
        strokeWidth="0.18"
        strokeDasharray="1.4 1.2"
      />
      {/* MURO PERIMETRAL de concreto (rompe com o dano) */}
      {Array.from({ length: 20 }).map((_, i) => {
        if (hpFrac <= i / 20) return null;
        const [x0, y0] = posts(i);
        const [x1, y1] = posts(i + 1);
        return (
          <g key={i}>
            <line x1={x0} y1={y0} x2={x1} y2={y1} stroke={concreteDark} strokeWidth="0.55" />
            <line
              x1={x0}
              y1={y0 - 0.45}
              x2={x1}
              y2={y1 - 0.45}
              stroke={concrete}
              strokeWidth="0.2"
              opacity="0.85"
            />
          </g>
        );
      })}
      {/* hangares/silos: galpões de concreto com teto metálico da cor da facção */}
      {hangars.map(([hx, hy, rot, sc], i) => {
        const px = x + hx * R;
        const py = y + hy * R;
        const w = 3.6 * sc;
        const h = 2.7 * sc;
        return (
          <g key={`h${i}`} transform={`translate(${px} ${py}) rotate(${(rot * 180) / Math.PI})`}>
            <rect
              x={-w / 2}
              y={-h / 2}
              width={w}
              height={h}
              fill={concrete}
              stroke={concreteDark}
              strokeWidth="0.16"
            />
            {/* telhado metálico (cor da facção) */}
            <rect
              x={-w / 2 - 0.3}
              y={-h / 2 - 0.4}
              width={w + 0.6}
              height="0.9"
              fill={color}
              opacity="0.85"
              stroke={concreteDark}
              strokeWidth="0.1"
            />
            {/* porta de veículo */}
            <rect x="-0.6" y={h / 2 - 0.9} width="1.2" height="0.9" fill={concreteDark} />
          </g>
        );
      })}
      {/* CENTRO DE COMANDO (bunker central) */}
      <g transform={`translate(${x} ${y})`}>
        <rect
          x="-2.9"
          y="-2.2"
          width="5.8"
          height="4.4"
          rx="0.3"
          fill={concrete}
          stroke={concreteDark}
          strokeWidth="0.2"
        />
        {/* teto rebaixado + clarabóia */}
        <rect
          x="-2.2"
          y="-1.5"
          width="4.4"
          height="3"
          rx="0.2"
          fill={concreteDark}
          stroke={steel}
          strokeWidth="0.12"
        />
        <circle cx="0" cy="0" r="0.7" fill={color} opacity="0.75">
          <animate attributeName="opacity" values="0.4;0.9;0.4" dur="2s" repeatCount="indefinite" />
        </circle>
        {/* mastro de comunicações */}
        <line x1="0" y1="-2.2" x2="0" y2="-5.4" stroke={steel} strokeWidth="0.18" />
        <line x1="-1" y1="-3.4" x2="1" y2="-3.4" stroke={steel} strokeWidth="0.12" />
        <circle cx="0" cy="-5.4" r="0.28" fill={color}>
          <animate attributeName="opacity" values="0.2;1;0.2" dur="1.4s" repeatCount="indefinite" />
        </circle>
        {/* bandeira da facção */}
        <polygon points="0,-5.4 2.2,-4.8 0,-4.2" fill={color} />
      </g>
      {/* torres de radar + defesa nos cantos */}
      {(
        [
          [-0.74, -0.74],
          [0.74, -0.74],
          [-0.74, 0.74],
          [0.74, 0.74],
        ] as [number, number][]
      ).map(([dx, dy], i) => {
        const tx = x + dx * R * 0.62;
        const ty = y + dy * R * 0.62;
        return (
          <g key={`w${i}`} transform={`translate(${tx} ${ty})`}>
            {/* base de concreto */}
            <rect
              x="-0.9"
              y="-0.7"
              width="1.8"
              height="1.6"
              fill={concreteDark}
              stroke={steel}
              strokeWidth="0.14"
            />
            {/* prato de radar rotativo */}
            <line x1="0" y1="-0.7" x2="0" y2="-2.4" stroke={steel} strokeWidth="0.14" />
            <path
              d="M-1.3 -2.4 Q0 -3.3 1.3 -2.4 Q0 -1.9 -1.3 -2.4 Z"
              fill={steel}
              opacity="0.9"
              stroke={concreteDark}
              strokeWidth="0.1"
            >
              <animateTransform
                attributeName="transform"
                type="rotate"
                from="0 0 -2.4"
                to="360 0 -2.4"
                dur="4s"
                repeatCount="indefinite"
              />
            </path>
          </g>
        );
      })}
      {/* farol de sinalização no pátio */}
      <circle cx={x - R * 0.5} cy={y - R * 0.42} r="0.3" fill={color}>
        <animate attributeName="opacity" values="0.2;1;0.2" dur="1.6s" repeatCount="indefinite" />
      </circle>
    </g>
  );
}

function TowerGlyph({ s, color }: { s: Structure; color: string }) {
  const R = s.radius;
  const x = s.x;
  const y = s.y;
  const rx = x + Math.cos(s.aim) * (R * 0.9 - s.recoil * 0.6);
  const ry = y + Math.sin(s.aim) * (R * 0.9 - s.recoil * 0.6);
  const concrete = "oklch(0.44 0.012 250)";
  const concreteDark = "oklch(0.28 0.012 250)";
  const steel = "oklch(0.58 0.01 250)";
  return (
    <g>
      {/* pátio pavimentado da torre de defesa */}
      <circle cx={x} cy={y} r={R} fill="oklch(0.24 0.008 250)" opacity="0.9" />
      <circle cx={x} cy={y} r={R} fill={color} opacity="0.1" />
      {/* sacos de areia / barreiras nos cantos (defesa de campanha) */}
      {(
        [
          [-1, -1],
          [1, -1],
          [-1, 1],
          [1, 1],
        ] as [number, number][]
      ).map(([dx, dy], i) => (
        <circle
          key={i}
          cx={x + dx * R * 0.7}
          cy={y + dy * R * 0.7}
          r="0.6"
          fill={concrete}
          opacity="0.6"
        />
      ))}
      {/* base de concreto da torre */}
      <rect
        x={x - R * 0.5}
        y={y - R * 0.5}
        width={R}
        height={R}
        rx="0.3"
        fill={concreteDark}
        stroke={steel}
        strokeWidth="0.22"
      />
      <rect
        x={x - R * 0.32}
        y={y - R * 0.32}
        width={R * 0.64}
        height={R * 0.64}
        fill="oklch(0.32 0.012 250)"
        stroke={steel}
        strokeWidth="0.14"
      />
      {/* torreta blindada com teto metálico da cor da facção */}
      <polygon
        points={`${x - R * 0.62},${y - R * 0.5} ${x},${y - R * 1.05} ${x + R * 0.62},${y - R * 0.5}`}
        fill={color}
        opacity="0.85"
        stroke={concreteDark}
        strokeWidth="0.14"
      />
      {/* canhão apontando para o alvo, com recuo */}
      <line x1={x} y1={y} x2={rx} y2={ry} stroke={steel} strokeWidth="0.5" strokeLinecap="round" />
      <circle cx={rx} cy={ry} r="0.45" fill={color} />
    </g>
  );
}

// ---------------------------------------------------------------------------
// Territórios de expansão
// ---------------------------------------------------------------------------

// Instalação militar neutra no meio do mapa: um bunker/complexo pequeno desenhado
// sobre o marcador. Muda de cor quando o território é tomado (neutral → facção).
function NeutralBaseArt({
  x,
  y,
  r,
  color,
  owned,
}: {
  x: number;
  y: number;
  r: number;
  color: string;
  owned: boolean;
}) {
  const s = r / 6; // escala relativa ao raio do marcador
  return (
    <g transform={`translate(${x} ${y})`}>
      {/* plataforma */}
      <rect
        x={-4.6 * s}
        y={-3.4 * s}
        width={9.2 * s}
        height={6.8 * s}
        fill="oklch(0.22 0.01 250)"
        stroke={color}
        strokeOpacity={owned ? 0.9 : 0.7}
        strokeWidth={0.35 * s}
      />
      {/* bunker central */}
      <rect
        x={-2.6 * s}
        y={-1.9 * s}
        width={5.2 * s}
        height={3.8 * s}
        fill="oklch(0.3 0.012 250)"
        stroke="oklch(1 0 0 / 0.25)"
        strokeWidth={0.22 * s}
      />
      {/* torre de radar / antena */}
      <line x1={0} y1={-1.9 * s} x2={0} y2={-4.2 * s} stroke={color} strokeWidth={0.3 * s} />
      <circle cx={0} cy={-4.6 * s} r={0.7 * s} fill={color} opacity={0.9}>
        {!owned && (
          <animate attributeName="opacity" values="0.5;1;0.5" dur="1.6s" repeatCount="indefinite" />
        )}
      </circle>
      {/* cantos fortificados */}
      {(
        [
          [-4.6, -3.4],
          [4.6, -3.4],
          [-4.6, 3.4],
          [4.6, 3.4],
        ] as const
      ).map(([cx, cy], i) => (
        <circle
          key={i}
          cx={cx * s}
          cy={cy * s}
          r={0.75 * s}
          fill={color}
          opacity={owned ? 0.9 : 0.6}
        />
      ))}
    </g>
  );
}

// OBSTÁCULOS com arte própria. Antes eram círculos chapados que pareciam buracos no
// terreno; agora leem como construção, mata, elevação ou barricada — e a sombra
// deslocada os assenta no chão, na mesma direção de luz das unidades.
function ObstacleGlyph({ o }: { o: Obstacle }) {
  const r = o.radius;
  if (o.kind === "construcao") {
    const w = r * 1.55;
    const h = r * 1.35;
    return (
      <g>
        <rect
          x={o.x - w / 2 + 0.9}
          y={o.y - h / 2 + 1.4}
          width={w}
          height={h}
          rx="0.3"
          fill="oklch(0 0 0 / 0.4)"
        />
        <rect
          x={o.x - w / 2}
          y={o.y - h / 2}
          width={w}
          height={h}
          rx="0.3"
          fill="oklch(0.33 0.012 95)"
          stroke="oklch(0 0 0 / 0.55)"
          strokeWidth="0.22"
        />
        {/* telhado com uma água iluminada e outra em sombra */}
        <path
          d={`M ${o.x - w / 2 + 0.4} ${o.y - h / 2 + 0.4} H ${o.x + w / 2 - 0.4} V ${o.y} H ${o.x - w / 2 + 0.4} Z`}
          fill="oklch(0.45 0.018 92)"
        />
        <path
          d={`M ${o.x - w / 2 + 0.4} ${o.y} H ${o.x + w / 2 - 0.4} V ${o.y + h / 2 - 0.4} H ${o.x - w / 2 + 0.4} Z`}
          fill="oklch(0.38 0.014 92)"
        />
        {/* claraboia / caixa d'água e antena */}
        <rect
          x={o.x - w * 0.18}
          y={o.y - h * 0.3}
          width={w * 0.36}
          height={h * 0.26}
          fill="oklch(0.28 0.01 90)"
          opacity="0.85"
        />
        <circle
          cx={o.x + w * 0.26}
          cy={o.y + h * 0.22}
          r={Math.max(0.28, r * 0.09)}
          fill="oklch(0.58 0.02 90)"
        />
        {/* entulho junto à parede */}
        <ellipse
          cx={o.x - w * 0.36}
          cy={o.y + h * 0.46}
          rx={r * 0.16}
          ry={r * 0.1}
          fill="oklch(0.5 0.02 88)"
        />
        <ellipse
          cx={o.x + w * 0.4}
          cy={o.y + h * 0.4}
          rx={r * 0.12}
          ry={r * 0.08}
          fill="oklch(0.45 0.02 88)"
        />
      </g>
    );
  }
  if (o.kind === "vegetacao") {
    const trees = Array.from({ length: 7 }).map((_, i) => {
      const a = (i / 7) * Math.PI * 2 + 0.5;
      const d = i === 0 ? 0 : r * 0.46;
      return {
        x: o.x + Math.cos(a) * d,
        y: o.y + Math.sin(a) * d * 0.8,
        s: 0.28 + ((i * 7) % 5) * 0.045,
      };
    });
    return (
      <g>
        <ellipse
          cx={o.x}
          cy={o.y + r * 0.2}
          rx={r * 0.92}
          ry={r * 0.72}
          fill="oklch(0 0 0 / 0.22)"
        />
        {trees.map((t, i) => (
          <g key={`tree${i}`}>
            <circle cx={t.x + 0.2} cy={t.y + 0.25} r={r * t.s} fill="oklch(0 0 0 / 0.3)" />
            <circle
              cx={t.x}
              cy={t.y}
              r={r * t.s}
              fill="oklch(0.33 0.055 145)"
              stroke="oklch(0 0 0 / 0.35)"
              strokeWidth="0.08"
            />
            <circle
              cx={t.x - r * t.s * 0.28}
              cy={t.y - r * t.s * 0.3}
              r={r * t.s * 0.45}
              fill="oklch(0.44 0.07 142)"
              opacity="0.8"
            />
          </g>
        ))}
      </g>
    );
  }
  if (o.kind === "elevacao") {
    return (
      <g>
        <ellipse cx={o.x + 0.8} cy={o.y + 1.1} rx={r} ry={r * 0.76} fill="oklch(0 0 0 / 0.28)" />
        <ellipse cx={o.x} cy={o.y} rx={r} ry={r * 0.76} fill="oklch(0.4 0.03 100)" />
        <ellipse
          cx={o.x - r * 0.14}
          cy={o.y - r * 0.14}
          rx={r * 0.68}
          ry={r * 0.48}
          fill="oklch(0.47 0.035 100)"
        />
        <ellipse
          cx={o.x}
          cy={o.y}
          rx={r * 0.42}
          ry={r * 0.28}
          fill="none"
          stroke="oklch(0 0 0 / 0.2)"
          strokeWidth="0.22"
        />
      </g>
    );
  }
  if (o.kind === "barricada") {
    const color = sideColor(o.side ?? "blue");
    return (
      <g>
        {Array.from({ length: 5 }).map((_, i) => {
          const dx = (i - 2) * r * 0.4;
          const dy = (i % 2 === 0 ? 1 : -1) * r * 0.1;
          return (
            <g key={`bag${i}`}>
              <ellipse
                cx={o.x + dx + 0.15}
                cy={o.y + dy + 0.3}
                rx={r * 0.24}
                ry={r * 0.15}
                fill="oklch(0 0 0 / 0.35)"
              />
              <ellipse
                cx={o.x + dx}
                cy={o.y + dy}
                rx={r * 0.24}
                ry={r * 0.15}
                fill="oklch(0.52 0.032 85)"
                stroke="oklch(0 0 0 / 0.4)"
                strokeWidth="0.07"
              />
            </g>
          );
        })}
        <line
          x1={o.x - r * 0.95}
          y1={o.y - r * 0.02}
          x2={o.x + r * 0.95}
          y2={o.y - r * 0.02}
          stroke={color}
          strokeWidth="0.12"
          opacity="0.6"
        />
      </g>
    );
  }
  // rio / vau: lâmina d'água com margem de areia
  return (
    <g>
      <ellipse cx={o.x} cy={o.y} rx={r} ry={r * 0.8} fill="oklch(0.62 0.05 88)" opacity="0.45" />
      <ellipse cx={o.x} cy={o.y} rx={r * 0.9} ry={r * 0.7} fill="oklch(0.36 0.06 228)" />
      <ellipse
        cx={o.x - r * 0.18}
        cy={o.y - r * 0.14}
        rx={r * 0.55}
        ry={r * 0.34}
        fill="oklch(0.5 0.08 218)"
        opacity="0.7"
      />
    </g>
  );
}

// TORRE DE BANDEIRA: erguida quando o território é dominado. A torre é do dono (cor do
// lado) e sobe com uma animação curta de hastear; se o território trocar de mãos, a
// bandeira é substituída pela do novo dono. Fica no marcador para o jogador ler de longe
// quem controla a área.
function TerritoryFlagTower({
  x,
  y,
  color,
  scale,
  id,
  force,
  showForce = true,
}: {
  x: number;
  y: number;
  color: string;
  scale: number;
  id: string;
  force: number;
  showForce?: boolean;
}) {
  const wood = "oklch(0.42 0.055 62)";
  const woodDark = "oklch(0.28 0.04 58)";
  return (
    <g transform={`translate(${x} ${y}) scale(${scale})`} data-testid={`territory-flag-${id}`}>
      {/* Sombra no chão */}
      <ellipse cx={0.35} cy={0.55} rx={1.7} ry={0.7} fill="oklch(0 0 0 / 0.34)" />
      {/* Hasteamento: a torre cresce do chão quando o território muda de dono. */}
      <g>
        <animateTransform
          attributeName="transform"
          type="scale"
          values="0.15;1.08;1"
          keyTimes="0;0.7;1"
          dur="0.55s"
          fill="freeze"
        />
        {/* Pernas em A */}
        <line x1={-1.15} y1={-0.2} x2={-0.62} y2={0.2} stroke={woodDark} strokeWidth={0.22} />
        <line x1={1.15} y1={-0.2} x2={0.62} y2={0.2} stroke={woodDark} strokeWidth={0.22} />
        <line x1={-1.15} y1={-0.2} x2={-0.62} y2={0.2} stroke={wood} strokeWidth={0.1} />
        <line x1={1.15} y1={-0.2} x2={0.62} y2={0.2} stroke={wood} strokeWidth={0.1} />
        {/* Travessas */}
        <line x1={-0.92} y1={-0.05} x2={0.92} y2={-0.05} stroke={woodDark} strokeWidth={0.12} />
        <line x1={-0.78} y1={0.12} x2={0.78} y2={0.12} stroke={woodDark} strokeWidth={0.12} />
        {/* Plataforma */}
        <polygon points="-1.45,-1.25 1.45,-1.25 1.05,-0.55 -1.05,-0.55" fill={wood} />
        <polygon
          points="-1.45,-1.25 1.45,-1.25 1.05,-0.55 -1.05,-0.55"
          fill="none"
          stroke={woodDark}
          strokeWidth={0.1}
        />
        {/* Guarda-corpo */}
        {[-1.15, -0.4, 0.4, 1.15].map((px) => (
          <line
            key={px}
            x1={px}
            y1={-1.25}
            x2={px}
            y2={-1.85}
            stroke={woodDark}
            strokeWidth={0.1}
          />
        ))}
        <line x1={-1.25} y1={-1.85} x2={1.25} y2={-1.85} stroke={wood} strokeWidth={0.13} />
        {/* Mastro */}
        <line x1={0} y1={-1.7} x2={0} y2={-4.9} stroke="oklch(0.78 0.015 90)" strokeWidth={0.14} />
        <circle cx={0} cy={-4.98} r={0.16} fill="oklch(0.82 0.02 90)" />
        {/* Bandeira do dono, tremulando */}
        <g>
          <animateTransform
            attributeName="transform"
            type="rotate"
            values="-2.5 0 -4.75;2.5 0 -4.75;-2.5 0 -4.75"
            dur="1.9s"
            repeatCount="indefinite"
          />
          <path
            d="M 0 -4.75 L 2.35 -4.3 L 2.05 -3.75 L 2.35 -3.2 L 0 -2.85 Z"
            fill={color}
            stroke="oklch(0 0 0 / 0.45)"
            strokeWidth={0.1}
          />
          <path d="M 0 -4.75 L 1.15 -4.5 L 1.0 -3.8 L 0 -3.6 Z" fill="oklch(1 0 0 / 0.22)" />
        </g>
        {/* NÚMERO DA BANDEIRA: a força somada das tropas estacionadas no território. */}
        {showForce && (
          <g transform="translate(0 -6.15)" data-testid={`territory-force-${id}`}>
            <rect
              x={-1.85}
              y={-0.95}
              width={3.7}
              height={1.9}
              rx={0.2}
              fill="oklch(0.1 0.01 80 / 0.92)"
              stroke={color}
              strokeWidth={0.14}
            />
            <text
              x={0}
              y={0.38}
              textAnchor="middle"
              fontSize={1.35}
              fontFamily="var(--font-mono)"
              fontWeight={700}
              fill={color}
            >
              {formatForce(force)}
            </text>
          </g>
        )}
      </g>
    </g>
  );
}

/** ARRUAMENTO: duas ruas cruzadas e quarteirões discretos dentro da cidade dominada —
 *  o suficiente para ler "assentamento" sem competir com as tropas. */
function TerritoryStreets({ t, color }: { t: Territory; color: string }) {
  const r = t.radius * 0.68;
  return (
    <g opacity={0.26} stroke={color} strokeWidth="0.18" strokeLinecap="round">
      <line x1={t.x - r} y1={t.y - r * 0.3} x2={t.x + r} y2={t.y - r * 0.3} />
      <line x1={t.x - r} y1={t.y + r * 0.34} x2={t.x + r} y2={t.y + r * 0.34} />
      <line x1={t.x - r * 0.22} y1={t.y - r} x2={t.x - r * 0.22} y2={t.y + r} />
      <line x1={t.x + r * 0.28} y1={t.y - r} x2={t.x + r * 0.28} y2={t.y + r} />
    </g>
  );
}

/** CERCA DO CONTORNO: cada território dominado vira uma cidade murada. A cerca é
 *  segmentada e os trechos somem conforme o inimigo avança na captura — a brecha é a
 *  leitura visual de que a região está sendo tomada. */
function TerritoryFence({ t, color, breach }: { t: Territory; color: string; breach: number }) {
  const segments = 18;
  const r = t.radius * 0.96;
  return (
    <g data-testid={`territory-fence-${t.id}`} opacity={0.9}>
      {Array.from({ length: segments }, (_, i) => {
        if (breach / 100 > i / segments) return null;
        const a0 = (i / segments) * Math.PI * 2;
        const a1 = ((i + 1) / segments) * Math.PI * 2 - 0.055;
        const x0 = t.x + Math.cos(a0) * r;
        const y0 = t.y + Math.sin(a0) * r;
        const x1 = t.x + Math.cos(a1) * r;
        const y1 = t.y + Math.sin(a1) * r;
        return (
          <g key={`fence${i}`}>
            <line
              x1={x0}
              y1={y0}
              x2={x1}
              y2={y1}
              stroke={color}
              strokeWidth="0.32"
              strokeLinecap="round"
            />
            <circle cx={x0} cy={y0} r="0.2" fill={color} opacity={0.9} />
          </g>
        );
      })}
    </g>
  );
}

/** LEITURA MACRO: etiqueta de força e composição por setor. Mostra só os lados com
 *  tropas dentro do raio (ou o dono, mesmo vazio) para o TEATRO não virar uma parede
 *  de números repetidos. A composição usa a abreviação da carta (FUZ, AT, VBTP...). */
function TerritoryMacroBadge({
  territory: t,
  state,
  cam,
}: {
  territory: Territory;
  state: BattleState;
  cam?: Pick<Camera, "rotateDeg" | "tiltDeg">;
}) {
  const rows = (["blue", "red"] as Side[])
    .map((side) => {
      const units = state[side].units.filter(
        (u) => u.alive && Math.hypot(u.x - t.x, u.y - t.y) <= t.radius + u.radius,
      );
      const force = units.reduce((sum, u) => sum + unitForce(u), 0);
      const counts = new Map<string, number>();
      for (const u of units) {
        const short = militaryById(u.cardId)?.short ?? u.name;
        counts.set(short, (counts.get(short) ?? 0) + 1);
      }
      const chips = [...counts.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 4)
        .map(([short, n]) => `${n} ${short}`)
        .join(" · ");
      return { side, units, force, chips };
    })
    .filter((r) => r.units.length > 0 || (t.owner !== "neutro" && t.owner === r.side));
  if (!rows.length) return null;

  const lines = rows.map((r) => ({
    side: r.side,
    text: `${r.side === "blue" ? "AZUL" : "VERM"} ${formatForce(r.force)}${r.chips ? ` · ${r.chips}` : " · SEM GUARNIÇÃO"}`,
  }));
  const width = Math.min(
    44,
    Math.max(16, Math.max(...lines.map((l) => l.text.length)) * 0.8 + 2.6),
  );
  const x = Math.max(
    FIELD_MARGIN_X + width / 2 + 1,
    Math.min(WORLD_W - FIELD_MARGIN_X - width / 2 - 1, t.x),
  );
  const y = Math.min(WORLD_H - FIELD_MARGIN_Y - 2.5, t.y + t.radius * 1.8);
  const height = lines.length * 2.05 + 0.9;
  return (
    <g
      data-testid={`territory-macro-${t.id}`}
      pointerEvents="none"
      transform={`translate(${x} ${y})`}
    >
      {/* `uprightText` compensa o giro/inclinação em torno de (0,0) porque o grupo já
          foi transladado para o ponto do setor. */}
      <g transform={uprightText(cam, 0, 0)}>
        <rect
          x={-width / 2}
          y={-1.1}
          width={width}
          height={height}
          rx="0.45"
          fill="oklch(0.07 0.008 80 / 0.94)"
          stroke="oklch(0.7 0.02 85 / 0.5)"
          strokeWidth="0.14"
        />
        {lines.map((line, i) => (
          <g key={line.side}>
            <rect
              x={-width / 2 + 0.35}
              y={-0.45 + i * 2.05}
              width="0.45"
              height="1.55"
              rx="0.18"
              fill={sideColor(line.side)}
            />
            <text
              x={-width / 2 + 1.1}
              y={0.65 + i * 2.05}
              fontSize="1.35"
              fontFamily="var(--font-mono)"
              fontWeight={700}
              fill={sideColor(line.side)}
              letterSpacing="0.01em"
              stroke="oklch(0 0 0 / 0.65)"
              strokeWidth="0.22"
              paintOrder="stroke"
            >
              {line.text}
            </text>
          </g>
        ))}
      </g>
    </g>
  );
}

function TerritoryGlyph({
  territory: t,
  region,
  cam,
  force,
  showLabels = true,
  showRegion = true,
  showStreets = true,
}: {
  territory: Territory;
  region: Polygon;
  cam?: Pick<Camera, "rotateDeg" | "tiltDeg">;
  force: number;
  showLabels?: boolean;
  /** No APROXIMAR o polígono de Voronoi sai: pintar áreas translúcidas sobre a foto
   *  era a "folha" que não pertencia ao terreno. O marcador de captura permanece. */
  showRegion?: boolean;
  /** Arruamento desenhado a régua: só no mapa estratégico, nunca sobre o terreno. */
  showStreets?: boolean;
}) {
  const owned = t.owner !== "neutro";
  const color = owned ? sideColor(t.owner as Side) : "oklch(0.74 0.025 85)";
  const contested = t.progress.blue > 0 && t.progress.red > 0;
  const progress = Math.max(t.progress.blue, t.progress.red) / 100;
  const ringColor = t.progress.blue >= t.progress.red ? ALLY : ENEMY;
  const claim = owned ? color : "oklch(0.7 0.02 85 / 0.34)";
  const breach = owned ? t.progress[t.owner === "blue" ? "red" : "blue"] : 0;
  const path = polygonPath(region);
  return (
    <g>
      {/* REGIÃO: a ÁREA INTEIRA do território (polígono de Voronoi). A cor de posse
          cobre o polígono — conquistar pinta a região, não um ponto solto. A borda
          clara é a "linha de mapa" que separa um território do vizinho. */}
      {showRegion && path && (
        <>
          <path
            d={path}
            fill={owned ? color : "oklch(0.2 0.01 90)"}
            fillOpacity={owned ? 0.07 : 0.035}
            stroke="oklch(0.09 0.01 80 / 0.32)"
            strokeWidth="0.22"
            strokeLinejoin="round"
          />
          {owned && (
            <path
              d={path}
              fill="none"
              stroke={color}
              strokeOpacity="0.32"
              strokeWidth="0.3"
              strokeLinejoin="round"
            />
          )}
        </>
      )}
      {/* Base neutra: instalação militar já erguida no meio do mapa. Além do
          marcador de captura, desenha a estrutura (quem a toma assume a posição). */}
      {t.base && <NeutralBaseArt x={t.x} y={t.y} r={t.radius} color={color} owned={owned} />}
      {/* MARCADOR DE CAPTURA no centro da região: um PÁTIO de suprimentos (anel
          tracejado + centro discreto), não um holofote branco. O ponto de controle
          hasteia bandeira; o território apenas delimita a área a dominar. */}
      <circle
        cx={t.x}
        cy={t.y}
        r={t.radius * 0.62}
        fill={owned ? color : "oklch(0.2 0.01 90)"}
        fillOpacity={owned ? 0.14 : 0.09}
        stroke={claim}
        strokeWidth={owned ? 0.35 : 0.28}
        strokeDasharray={owned ? undefined : "1.2 1"}
      >
        {!owned && (
          <animate
            attributeName="stroke-opacity"
            values="0.3;0.6;0.3"
            dur="2.2s"
            repeatCount="indefinite"
          />
        )}
      </circle>
      {/* marcas de captura (quatro cantos) — leitura de "área a tomar" */}
      {[0, 90, 180, 270].map((deg) => (
        <line
          key={`tick${deg}`}
          x1={t.x + Math.cos((deg * Math.PI) / 180) * t.radius * 0.45}
          y1={t.y + Math.sin((deg * Math.PI) / 180) * t.radius * 0.45}
          x2={t.x + Math.cos((deg * Math.PI) / 180) * t.radius * 0.66}
          y2={t.y + Math.sin((deg * Math.PI) / 180) * t.radius * 0.66}
          stroke={claim}
          strokeWidth="0.25"
          opacity={owned ? 0.7 : 0.4}
        />
      ))}
      {/* núcleo: ponto de referência do marcador */}
      <circle
        cx={t.x}
        cy={t.y}
        r={t.radius * 0.16}
        fill={owned ? color : "oklch(0.68 0.02 85)"}
        opacity={owned ? 0.9 : 0.62}
        data-testid={`territory-${t.id}`}
        data-world-x={t.x}
        data-world-y={t.y}
      />
      {/* CIDADE: arruamento interno + cerca no contorno. A cerca abre brechas conforme a
          captura inimiga avança. */}
      {owned && showStreets && <TerritoryStreets t={t} color={color} />}
      {owned && <TerritoryFence t={t} color={color} breach={breach} />}
      {/* VILAREJO: oficina especializada do território. Casas baixas + etiqueta da
          peça que ele fabrica e barra de obra. Um vilarejo de blindados vale mais que
          um de fuzileiros — e o inimigo vê isso no mapa. */}
      {t.village &&
        (() => {
          const card = militaryById(t.village.cardId);
          const vx = t.x - t.radius * 0.92;
          const vy = t.y + t.radius * 0.12;
          const barW = t.radius * 1.7;
          const pct = Math.max(0, Math.min(1, t.village.progress / 100));
          return (
            <g>
              <title>
                {t.village.label}: produz {card.name} em {Math.round(t.village.buildTime)}s
              </title>
              <g transform={`translate(${vx} ${vy})`}>
                {[0, 1, 2].map((i) => {
                  const hx = (i - 1) * 1.85;
                  const hy = i === 1 ? -1.05 : 0;
                  return (
                    <g key={i} opacity={owned ? 0.98 : 0.62}>
                      <rect
                        x={hx - 0.68}
                        y={hy - 0.62}
                        width="1.36"
                        height="1.24"
                        fill={owned ? color : "oklch(0.55 0.02 85)"}
                        stroke="oklch(0 0 0 / 0.6)"
                        strokeWidth="0.16"
                      />
                      <path
                        d={`M ${hx - 0.88} ${hy - 0.62} L ${hx} ${hy - 1.25} L ${hx + 0.88} ${hy - 0.62} Z`}
                        fill={owned ? "oklch(0.55 0.06 55)" : "oklch(0.42 0.02 80)"}
                        stroke="oklch(0 0 0 / 0.6)"
                        strokeWidth="0.14"
                      />
                      {i === 1 && (
                        <rect
                          x={hx + 0.42}
                          y={hy - 1.7}
                          width="0.26"
                          height="0.62"
                          fill="oklch(0.3 0.02 60)"
                          stroke="oklch(0 0 0 / 0.55)"
                          strokeWidth="0.1"
                        />
                      )}
                    </g>
                  );
                })}
              </g>
              {owned && (
                <g opacity="0.75">
                  {[0, 1, 2].map((i) => (
                    <circle
                      key={`smoke${i}`}
                      cx={vx + 0.42}
                      cy={vy - 2.15 - i * 0.55}
                      r={0.22 + i * 0.08}
                      fill="oklch(0.86 0.01 85)"
                      opacity={0.4 - i * 0.1}
                    >
                      <animate
                        attributeName="cy"
                        values={`${vy - 2.05 - i * 0.55};${vy - 3.1 - i * 0.55}`}
                        dur="3.6s"
                        begin={`${i * 0.7}s`}
                        repeatCount="indefinite"
                      />
                      <animate
                        attributeName="opacity"
                        values="0.38;0"
                        dur="3.6s"
                        begin={`${i * 0.7}s`}
                        repeatCount="indefinite"
                      />
                    </circle>
                  ))}
                </g>
              )}
              {showLabels && (
                <text
                  x={t.x}
                  y={t.y + t.radius * 0.98}
                  textAnchor="middle"
                  fontSize="1.15"
                  fontFamily="var(--font-mono)"
                  fill={owned ? color : "oklch(0.86 0.02 85)"}
                  opacity={0.95}
                  fontWeight={700}
                  letterSpacing="0.05em"
                  stroke="oklch(0 0 0 / 0.7)"
                  strokeWidth="0.38"
                  paintOrder="stroke"
                  strokeLinejoin="round"
                  transform={uprightText(cam, t.x, t.y + t.radius * 0.98)}
                >
                  VILAREJO · {card.short}
                </text>
              )}
              {showLabels && owned && (
                <>
                  <rect
                    x={t.x - barW / 2}
                    y={t.y + t.radius * 1.12}
                    width={barW}
                    height="0.55"
                    fill="oklch(0 0 0 / 0.55)"
                    stroke="oklch(0 0 0 / 0.35)"
                    strokeWidth="0.08"
                  />
                  <rect
                    x={t.x - barW / 2}
                    y={t.y + t.radius * 1.12}
                    width={barW * pct}
                    height="0.55"
                    fill={color}
                  />
                </>
              )}
            </g>
          );
        })()}
      {/* TORRE + BANDEIRA do dono: dominar o território ergue a torre. O `key` pelo
          lado remonta o glifo quando o território troca de mãos, repetindo o hasteamento. */}
      {owned && (
        <TerritoryFlagTower
          key={`flag-${t.owner}`}
          id={t.id}
          x={t.x + t.radius * 0.4}
          y={t.y + t.radius * 0.18}
          color={color}
          scale={Math.max(0.8, Math.min(1.3, t.radius / 7))}
          force={force}
          showForce={showLabels}
        />
      )}
      {/* anel de progresso de captura */}
      {!owned && progress > 0 && (
        <circle
          cx={t.x}
          cy={t.y}
          r={t.radius * 0.82}
          fill="none"
          stroke={ringColor}
          strokeWidth="1"
          strokeLinecap="round"
          strokeDasharray={`${2 * Math.PI * t.radius * 0.82 * progress} ${2 * Math.PI * t.radius * 0.82}`}
          transform={`rotate(-90 ${t.x} ${t.y})`}
        />
      )}
      {showLabels && contested && (
        <text
          x={t.x}
          y={t.y - t.radius - 0.9}
          textAnchor="middle"
          fontSize="1.9"
          fontFamily="var(--font-mono)"
          fill="var(--enemy)"
          fontWeight={700}
          stroke="oklch(0 0 0 / 0.7)"
          strokeWidth="0.45"
          paintOrder="stroke"
          strokeLinejoin="round"
          transform={uprightText(cam, t.x, t.y - t.radius - 0.9)}
        >
          DISPUTA
        </text>
      )}
      {/* NOME do território: ACIMA do marcador central (o nome do ponto de controle
          fica ABAIXO do dele, então os dois nunca se sobrepõem), preso dentro da área
          de manobra e com halo escuro para ler sobre qualquer terreno. */}
      {showLabels &&
        (() => {
          const half = Math.min(t.name.length * 0.58, 17);
          // O nome fica preso ao MARCADOR (não ao centroide do polígono): perto da borda
          // a célula de Voronoi é grande e o centroide cai longe, jogando o texto em cima
          // da base vizinha. Deslocamento fixo acima do marcador limpa a arte da base.
          const lx = Math.max(
            FIELD_MARGIN_X + half + 1,
            Math.min(WORLD_W - FIELD_MARGIN_X - half - 1, t.x),
          );
          const ly = Math.max(FIELD_MARGIN_Y + 2, t.y - Math.max(t.radius * 2.6, 14));
          return (
            <text
              x={lx}
              y={ly}
              textAnchor="middle"
              fontSize="2.4"
              letterSpacing="0.07em"
              fontFamily="var(--font-mono)"
              fill={owned ? color : "oklch(1 0 0)"}
              opacity={owned ? 0.92 : 0.62}
              fontWeight={600}
              stroke="oklch(0 0 0 / 0.72)"
              strokeWidth="0.5"
              paintOrder="stroke"
              strokeLinejoin="round"
              transform={uprightText(cam, lx, ly)}
            >
              {t.name.toUpperCase()}
            </text>
          );
        })()}
      {showLabels && !owned && (t.progress.blue > 0 || t.progress.red > 0) && (
        <>
          <rect
            x={t.x - t.radius}
            y={t.y + t.radius + 0.7}
            width={t.radius * 2}
            height="1"
            fill="oklch(0 0 0 / 0.55)"
          />
          <rect
            x={t.x - t.radius}
            y={t.y + t.radius + 0.7}
            width={t.radius * 2 * (t.progress.blue / 100)}
            height="1"
            fill={ALLY}
          />
          <rect
            x={t.x + t.radius - t.radius * 2 * (t.progress.red / 100)}
            y={t.y + t.radius + 0.7}
            width={t.radius * 2 * (t.progress.red / 100)}
            height="1"
            fill={ENEMY}
          />
        </>
      )}
    </g>
  );
}

// ---------------------------------------------------------------------------
// Pontos de controle
// ---------------------------------------------------------------------------

function ControlPointGlyph({
  point,
  cam,
  hideLabel = false,
}: {
  point: ControlPoint;
  cam?: Pick<Camera, "rotateDeg" | "tiltDeg">;
  hideLabel?: boolean;
}) {
  const color = point.owner === "neutro" ? "oklch(0.78 0.03 85)" : sideColor(point.owner);
  const bluePct = point.progress.blue;
  const redPct = point.progress.red;
  const progress = Math.max(bluePct, redPct) / 100;
  const ringColor = bluePct >= redPct ? ALLY : ENEMY;
  const contested = bluePct > 0 && redPct > 0;
  const r = point.radius * 0.7;
  const neutral = point.owner === "neutro";
  // Rótulo AO LADO do posto (não embaixo): abaixo ficava na mesma faixa dos nomes
  // de território vizinhos. À direita do mastro ele tem corredor livre.
  const labelX = point.x + r * 1.2;
  const labelY = point.y + r * 0.45;
  return (
    <g>
      {/* ÁREA DE DOMÍNIO: anel tracejado que delimita o raio de captura. */}
      <circle
        cx={point.x}
        cy={point.y}
        r={point.radius}
        fill={color}
        fillOpacity={neutral ? 0.04 : 0.07}
        stroke={color}
        strokeOpacity={neutral ? 0.3 : 0.6}
        strokeWidth="0.3"
        strokeDasharray="1.2 1.4"
      />
      {/* POSTO: pátio de terra batida cercado de sacos de areia. */}
      <ellipse
        cx={point.x + 0.35}
        cy={point.y + r * 0.55}
        rx={r * 0.95}
        ry={r * 0.55}
        fill="oklch(0 0 0 / 0.32)"
      />
      <circle
        cx={point.x}
        cy={point.y}
        r={r * 0.72}
        fill="oklch(0.27 0.012 88)"
        stroke="oklch(0 0 0 / 0.55)"
        strokeWidth="0.2"
      />
      {Array.from({ length: 10 }).map((_, i) => {
        const a = (i / 10) * Math.PI * 2;
        const cx = point.x + Math.cos(a) * r * 0.66;
        const cy = point.y + Math.sin(a) * r * 0.66;
        return (
          <ellipse
            key={`bag${i}`}
            cx={cx}
            cy={cy}
            rx={r * 0.2}
            ry={r * 0.12}
            fill="oklch(0.5 0.032 85)"
            stroke="oklch(0 0 0 / 0.35)"
            strokeWidth="0.07"
            transform={`rotate(${(a * 180) / Math.PI} ${cx} ${cy})`}
          />
        );
      })}
      {/* MASTRO + BANDEIRA: quem domina o posto hasteia a própria cor. */}
      <line
        x1={point.x}
        y1={point.y}
        x2={point.x}
        y2={point.y - r * 1.6}
        stroke="oklch(0.76 0.012 90)"
        strokeWidth="0.2"
      />
      <path
        d={`M ${point.x} ${point.y - r * 1.6} l ${r * 1.25} ${r * 0.4} l ${-r * 1.25} ${r * 0.4} Z`}
        fill={color}
        stroke="oklch(0 0 0 / 0.45)"
        strokeWidth="0.12"
      />
      {progress > 0 && (
        <circle
          cx={point.x}
          cy={point.y}
          r={r}
          fill="none"
          stroke={ringColor}
          strokeWidth="1.1"
          strokeLinecap="round"
          strokeDasharray={`${2 * Math.PI * r * progress} ${2 * Math.PI * r}`}
          transform={`rotate(-90 ${point.x} ${point.y})`}
        />
      )}
      {/* Rótulo do setor AO LADO do posto (o nome do território fica acima do marcador
          dele), com halo para não sumir no terreno. */}
      {!hideLabel && (
        <text
          x={labelX}
          y={labelY}
          textAnchor="start"
          fontSize="2.4"
          letterSpacing="0.06em"
          fontFamily="var(--font-mono)"
          fill={neutral ? "oklch(0.9 0.01 90)" : color}
          fontWeight={700}
          stroke="oklch(0 0 0 / 0.72)"
          strokeWidth="0.45"
          paintOrder="stroke"
          strokeLinejoin="round"
          transform={uprightText(cam, labelX, labelY)}
        >
          {point.sector.toUpperCase()}
        </text>
      )}
      {contested && (
        <text
          x={hideLabel ? point.x : labelX}
          y={labelY + 2.2}
          textAnchor={hideLabel ? "middle" : "start"}
          fontSize="2.1"
          letterSpacing="0.08em"
          fontFamily="var(--font-mono)"
          fill="var(--enemy)"
          fontWeight={700}
          stroke="oklch(0 0 0 / 0.72)"
          strokeWidth="0.45"
          paintOrder="stroke"
          transform={uprightText(cam, hideLabel ? point.x : labelX, labelY + 2.2)}
        >
          DISPUTA
        </text>
      )}
      {/* O nome completo do ponto fica no tooltip: o setor já localiza no campo. */}
      <title>{point.name}</title>
    </g>
  );
}

// ---------------------------------------------------------------------------
// Unidades — silhuetas distintas por modelo
// ---------------------------------------------------------------------------

function UnitGlyph({
  unit,
  selected,
  dim = false,
  allySide = "blue",
  cam,
  viewScale = 1,
  motion = 0,
  clock = 0,
}: {
  unit: BattleUnit;
  selected: boolean;
  dim?: boolean;
  allySide?: Side;
  cam?: Pick<Camera, "rotateDeg" | "tiltDeg">;
  /** Reforço de leitura em zooms baixos (não altera a simulação). */
  viewScale?: number;
  /** Deslocamento pendente do desenho (unidades de mundo por segundo). */
  motion?: number;
  /** Relógio da batalha, em segundos — fase das animações. */
  clock?: number;
}) {
  const airborne = unit.domain === "aereo";
  const y = airborne ? unit.y - 2.4 : unit.y;
  // Escala visual por modelo: os soldados e veículos apareciam minúsculos no teatro.
  // A escala NÃO altera a simulação (raio, alcance, dano) — só o desenho — para o
  // jogador enxergar a diferença entre fuzileiro, tanque e drone à primeira vista.
  const scale = (MODEL_SCALE[unit.model] ?? 1) * viewScale;
  const r = unit.radius * scale;
  // ORIENTAÇÃO: blindado e artilharia rebocada andam de frente para onde vão — o casco
  // segue o rumo e só a torre gira para o alvo (sem isso o tanque atravessava o mapa
  // "de lado", torto, o que lia como erro de desenho). A infantaria mantém a diagonal
  // isométrica fixa, que é como um soldado em campo é lido.
  // Ângulos em graus de TELA: o mundo gira com a câmera, então o rumo do casco vira
  // (rumo − giro da câmera) e a torre fica relativa ao casco (mira − rumo).
  const camRot = cam?.rotateDeg ?? 0;
  const hull = HULL_MODELS.has(unit.model);
  const headingDeg =
    hull && unit.heading !== undefined
      ? (unit.heading * 180) / Math.PI - camRot
      : UNIT_DIAGONAL_SCREEN_DEG;
  const turretDeg = TURRET_MODELS.has(unit.model)
    ? (unit.aim * 180) / Math.PI - (hull ? headingDeg + camRot : camRot + UNIT_DIAGONAL_SCREEN_DEG)
    : 0;
  // Chão marcado pela guerra: os veículos de esteira deixam rastro e os feridos
  // sangram no solo. Tudo é decal determinístico (deriva do id da unidade), então não
  // treme a cada quadro e não polui a leitura do campo.
  const tracked = TRACKED_MODELS.has(unit.model);
  // ANDAMENTO: o quanto o desenho ainda tem de deslocamento pendente. Vira passo de
  // marcha (infantaria) ou tremor de esteira (blindado) e poeira levantada atrás —
  // sem isso a tropa "deslizava" pelo mapa como peça de tabuleiro.
  const walking = Math.min(1, motion / 4.5);
  const phase = ((unit.id.charCodeAt(0) || 65) % 11) + unit.id.length * 3;
  const step = walking > 0.03 ? Math.sin(clock * 9 + phase) : 0;
  const lift = walking > 0.03 ? -Math.abs(step) * (tracked ? 0.04 : 0.1) * walking : 0;
  const wounded = unit.hp < unit.maxHp * 0.7;
  const bleed = unit.hp < unit.maxHp * 0.5 || unit.hitFlash > 0;
  return (
    <g
      pointerEvents="none"
      opacity={dim ? 0.55 : 1}
      data-unit={unit.id}
      data-model={unit.model}
      data-side={unit.side}
      data-x={unit.x.toFixed(2)}
      data-y={unit.y.toFixed(2)}
      data-hero={unit.hero ? "true" : undefined}
      data-unmanned={unit.unmanned ? "true" : undefined}
    >
      {/* BLINDADO VAZIO: anel tracejado e etiqueta. O veículo não anda nem atira até
          um fuzileiro do mesmo bloco chegar e assumir a tripulação. */}
      {unit.unmanned && (
        <g>
          <circle
            cx={unit.x}
            cy={unit.y}
            r={r + 1.4}
            fill="none"
            stroke="var(--primary)"
            strokeWidth="0.32"
            strokeDasharray="0.9 0.7"
            opacity={0.9}
          />
          <text
            x={unit.x}
            y={unit.y - r - 1.8}
            textAnchor="middle"
            fontSize="1.5"
            fill="var(--primary)"
            opacity={0.95}
          >
            SEM TRIPULAÇÃO
          </text>
        </g>
      )}
      {/* RASTRO DE ESTEIRA: par de linhas atrás do veículo, na direção contrária à mira.
          Só nos blindados/artilharia rebocados — infantaria não deixa rastro. */}
      {tracked && (
        <g transform={`translate(${unit.x} ${unit.y}) rotate(${(unit.aim * 180) / Math.PI})`}>
          {[-0.55, 0.55].map((off) => (
            <line
              key={off}
              x1={-r * 1.1}
              y1={off * r * 0.7}
              x2={-r * 3.2}
              y2={off * r * 0.7}
              stroke="oklch(0.12 0.01 80 / 0.5)"
              strokeWidth="0.28"
              strokeDasharray="0.9 0.7"
              strokeLinecap="round"
            />
          ))}
        </g>
      )}
      {/* SANGUE no chão: soldado ferido perde sangue onde está. Determinístico. */}
      {(wounded || bleed) && (
        <g fill="oklch(0.3 0.12 26 / 0.5)">
          {bloodSpots(unit.id).map((s, i) => (
            <ellipse
              key={i}
              cx={unit.x + s.dx * r}
              cy={unit.y + s.dy * r}
              rx={s.rx * r}
              ry={s.ry * r}
              transform={`rotate(${s.rot} ${unit.x + s.dx * r} ${unit.y + s.dy * r})`}
            />
          ))}
        </g>
      )}
      {/* SOMBRA NO CHÃO: toda peça projeta sombra deslocada para sudeste (a mesma
          direção da luz da mesa). Sem isso as unidades "flutuavam" sobre o terreno. */}
      {!airborne && (
        <ellipse
          cx={unit.x + r * 0.22}
          cy={unit.y + r * 0.5}
          rx={r * 1.0}
          ry={r * 0.46}
          fill="oklch(0 0 0 / 0.34)"
        />
      )}
      {airborne && (
        <ellipse
          cx={unit.x}
          cy={unit.y + 1.6}
          rx={r * 0.9}
          ry={r * 0.4}
          fill="oklch(0 0 0 / 0.35)"
        />
      )}
      {/* Campo limpo: nada de halo permanente. A unidade é lida pela silhueta do
          modelo. Um aro fino marca a seleção; a barra de vida aparece só ao levar
          dano (hitFlash) ou quando selecionada — nunca como ruído fixo. */}
      {selected && (
        <circle
          cx={unit.x}
          cy={y}
          r={r + 0.8}
          fill="none"
          stroke="var(--primary)"
          strokeWidth="0.45"
          opacity={0.95}
        />
      )}
      {/* Insígnia de veterania: só nas tropas PRÓPRIAS. No adversário o aro virava
          ruído em volta de cada inimigo e poluía a leitura do campo — a patente do
          inimigo é informação do relatório, não do teatro. */}
      {unit.level > 1 && unit.side === allySide && (
        <circle
          cx={unit.x}
          cy={y}
          r={r + 1.3}
          fill="none"
          stroke={LEVEL_TONE(unit.level)}
          strokeWidth={0.3 + Math.min(0.5, unit.level * 0.04)}
          opacity={0.85}
        />
      )}
      {/* POEIRA: levantada atrás da peça enquanto ela anda (esteira ou bota). */}
      {walking > 0.06 && !airborne && (
        <g
          transform={`translate(${unit.x} ${y}) ${standMatrix(cam, headingDeg)}`}
          opacity={Math.min(0.4, 0.1 + walking * 0.3)}
        >
          {[0, 1, 2].map((i) => {
            const ph = (clock * 1.5 + i / 3 + phase / 10) % 1;
            return (
              <ellipse
                key={i}
                cx={-r * (0.85 + ph * 1.9)}
                cy={Math.sin(i * 2.1 + phase) * r * 0.22}
                rx={r * (0.28 + ph * 0.34)}
                ry={r * (0.16 + ph * 0.2)}
                fill="oklch(0.84 0.02 85 / 0.32)"
              />
            );
          })}
        </g>
      )}
      {unit.hero && (
        <g>
          <circle
            cx={unit.x}
            cy={y}
            r={r * 3.2}
            fill="none"
            stroke="var(--fact)"
            strokeWidth="0.28"
            strokeDasharray="1.4 1.2"
            opacity="0.55"
          >
            <animate
              attributeName="r"
              values={`${r * 2.8};${r * 3.5};${r * 2.8}`}
              dur="2.4s"
              repeatCount="indefinite"
            />
            <animate
              attributeName="opacity"
              values="0.28;0.65;0.28"
              dur="2.4s"
              repeatCount="indefinite"
            />
          </circle>
        </g>
      )}
      <g
        transform={`translate(${unit.x} ${y + lift}) ${standMatrix(cam, headingDeg)} scale(${scale})`}
      >
        {unitModel(unit.model, unitBodyColor(unit.side), selected, turretDeg, unit.heroWeaponId)}
      </g>
      {unit.smoke > 0 && (
        <circle
          cx={unit.x}
          cy={y}
          r={r * 1.1}
          fill="none"
          stroke="oklch(1 0 0 / 0.5)"
          strokeWidth="0.25"
          strokeDasharray="1 1"
        />
      )}
      {unit.jammed > 0 && (
        <circle cx={unit.x} cy={y} r={r * 1.2} fill="none" stroke="var(--ai)" strokeWidth="0.25" />
      )}
      {/* SUPRESSÃO: fogo próximo calou a unidade — três traços de "deitada" sobre a
          cabeça, na cor de alerta. Some quando o estouro acaba. */}
      {(unit.suppressed ?? 0) > 0 && (
        <g stroke="oklch(0.85 0.12 60)" strokeWidth="0.32" strokeLinecap="round" opacity="0.9">
          {[-0.5, 0, 0.5].map((off) => (
            <line
              key={off}
              x1={unit.x - r * 0.5 + off * r * 0.5}
              y1={y - r - 2.6}
              x2={unit.x + r * 0.5 + off * r * 0.5}
              y2={y - r - 2.6}
            />
          ))}
        </g>
      )}
      {/* RETIRADA: a moral quebrou — seta de fuga apontando para a própria retaguarda,
          tremulando enquanto a unidade corre. */}
      {(unit.routed ?? 0) > 0 && (
        <g opacity="0.95">
          <path
            d={`M ${unit.x} ${y - r - 3.4} l ${r * 0.55} ${r * 0.5} l ${-r * 1.1} 0 z`}
            fill="var(--enemy)"
            transform={`rotate(${((unit.heading ?? unit.aim) * 180) / Math.PI - camRot + 90} ${unit.x} ${y - r - 3})`}
          />
        </g>
      )}
      {/* ESPÓLIO: a unidade porta uma carta que ainda não temos. Marcada com um alvo
          tracejado, sinaliza ao jogador que abatê-la rende a carta. */}
      {unit.bounty && !unit.surrendered && (
        <circle
          cx={unit.x}
          cy={y}
          r={r + 1.9}
          fill="none"
          stroke="var(--fact)"
          strokeWidth="0.3"
          strokeDasharray="1.2 1.2"
          opacity={0.9}
        />
      )}
      {/* RENDIDO: prisioneiro fora de combate. Uma bandeira branca marca o soldado que
          baixou as armas. */}
      {unit.surrendered && (
        <g>
          <circle
            cx={unit.x}
            cy={y}
            r={r + 1.6}
            fill="none"
            stroke="oklch(1 0 0 / 0.85)"
            strokeWidth="0.3"
            opacity={0.9}
          />
          <line
            x1={unit.x + r}
            y1={y - r}
            x2={unit.x + r}
            y2={y - r - 2.4}
            stroke="oklch(1 0 0 / 0.9)"
            strokeWidth="0.3"
          />
          <rect x={unit.x + r} y={y - r - 2.4} width="1.8" height="1.1" fill="oklch(1 0 0 / 0.9)" />
        </g>
      )}
      {(selected || unit.hitFlash > 0 || unit.hp < unit.maxHp * 0.85) && (
        <>
          <rect
            x={unit.x - r}
            y={y - r - 1.8}
            width={r * 2}
            height="0.9"
            fill="oklch(0 0 0 / 0.5)"
          />
          <rect
            x={unit.x - r}
            y={y - r - 1.8}
            width={r * 2 * Math.max(0, unit.hp / unit.maxHp)}
            height="0.9"
            fill={unit.hp / unit.maxHp > 0.4 ? "var(--fact)" : "var(--enemy)"}
          />
        </>
      )}
      {selected && (
        <g>
          <circle
            cx={unit.x - unit.short.length * 0.62 - 1.4}
            cy={y + r * 0.5 + 1.2}
            r="1.5"
            fill="oklch(0.12 0.008 90 / 0.85)"
            stroke={LEVEL_TONE(unit.level)}
            strokeWidth="0.25"
          />
          <text
            x={unit.x - unit.short.length * 0.62 - 1.4}
            y={y + r * 0.5 + 1.95}
            textAnchor="middle"
            fontSize="2"
            fontFamily="var(--font-mono)"
            fill={LEVEL_TONE(unit.level)}
            fontWeight={700}
            transform={uprightText(
              cam,
              unit.x - unit.short.length * 0.62 - 1.4,
              y + r * 0.5 + 1.95,
            )}
          >
            {unit.level}
          </text>
        </g>
      )}
    </g>
  );
}

// Escala de desenho por modelo. Infantaria sobe mais (era o caso mais crítico);
// veículos e aeronaves sobem o suficiente para não competir com o terreno.
const MODEL_SCALE: Record<BattleUnit["model"], number> = {
  "soldado-fuzil": 2.7,
  "soldado-assalto": 2.65,
  "soldado-antitanque": 2.65,
  sniper: 2.7,
  morteiro: 2.15,
  engenheiro: 2.7,
  canhao: 1.95,
  "artilharia-pesada": 1.9,
  lmf: 1.65,
  "lancador-missil": 1.7,
  tanque: 2.35,
  vbld: 2.2,
  "caca-tanques": 2.35,
  comboio: 2.1,
  "carro-prisao": 2.05,
  "drone-recon": 1.8,
  "drone-combate": 1.8,
  aa: 1.7,
  fortificacao: 1.55,
  posto: 1.65,
  paraquedista: 2.3,
  chanceler: 3.0,
};

// ORIENTAÇÃO DIAGONAL: toda unidade entra em campo já inclinada e assim permanece —
// na marcha, no combate, no recuo. É a apresentação padrão do teatro (leitura
// isométrica), não um efeito de seleção: nada de a unidade "virar" quando é tocada.
// O ângulo é definido no ESPAÇO DE TELA; o giro local desfaz a rotação da câmera para a
// diagonal sair igual em qualquer aparelho.
const UNIT_DIAGONAL_SCREEN_DEG = -45;

// Elos das esteiras: posições fixas ao longo do casco do blindado.
const TRACK_LINKS = [-2.1, -1.3, -0.5, 0.3, 1.1, 1.9];

// Modelos com CASCO: veículo/peça rebocada que se desloca de frente e por isso gira com
// o próprio rumo em vez de manter a diagonal fixa da infantaria.
const HULL_MODELS = new Set<BattleUnit["model"]>([
  "tanque",
  "vbld",
  "caca-tanques",
  "canhao",
  "artilharia-pesada",
  "lmf",
  "lancador-missil",
  "comboio",
  "carro-prisao",
  "aa",
]);

// Modelos com TORRE/cano orientável: o casco fica na diagonal fixa e só a peça superior
// gira para o alvo (giro local = mira − base). São as peças de tiro direto que precisam
// "apontar" — infantaria já mira pelo próprio corpo; morteiro é arco fixo.
const TURRET_MODELS = new Set<BattleUnit["model"]>([
  "canhao",
  "artilharia-pesada",
  "tanque",
  "caca-tanques",
  "aa",
]);

// Veículos de ESTEIRA (ou rebocados por trator): deixam rastro duplo no solo. A
// infantaria e os drones não deixam — o rastro é assinatura de blindado, não decoração.
const TRACKED_MODELS = new Set<BattleUnit["model"]>([
  "tanque",
  "vbld",
  "caca-tanques",
  "canhao",
  "artilharia-pesada",
  "lmf",
  "lancador-missil",
  "comboio",
  "carro-prisao",
  "aa",
]);

// Manchas de sangue no solo de uma unidade ferida. Determinísticas (hash do id) para o
// decal não tremer a cada quadro; levemente espalhadas em volta do corpo.
function bloodSpots(id: string): { dx: number; dy: number; rx: number; ry: number; rot: number }[] {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const rnd = () => {
    h ^= h << 13;
    h ^= h >>> 17;
    h ^= h << 5;
    return ((h >>> 0) % 1000) / 1000;
  };
  return Array.from({ length: 3 }, () => ({
    dx: (rnd() - 0.5) * 2.4,
    dy: (rnd() - 0.5) * 2.4,
    rx: 0.3 + rnd() * 0.35,
    ry: 0.22 + rnd() * 0.28,
    rot: rnd() * 180,
  }));
}

// Desenha o modelo da unidade centrado na origem, com o "nariz" apontando para +x.
function unitModel(
  model: BattleUnit["model"],
  color: string,
  selected: boolean,
  turretDeg = 0,
  heroWeaponId?: ChancellorWeaponId,
): ReactNode {
  const outline = selected ? "var(--primary)" : "oklch(0 0 0 / 0.5)";
  const sw = selected ? 0.5 : 0.28;
  const body = (children: ReactNode) => (
    <g stroke={outline} strokeWidth={sw}>
      {children}
    </g>
  );
  // Peça superior (torre + cano) que gira para o alvo dentro do corpo diagonal.
  const turret = (children: ReactNode) => (
    <g transform={`rotate(${turretDeg.toFixed(2)})`} stroke={outline} strokeWidth={sw}>
      {children}
    </g>
  );
  // Tons neutros para armas/cano e detalhes — evita o visual "neon" das cores de equipe.
  const dark = "oklch(0.17 0.008 90)";
  const steel = "oklch(0.32 0.008 90)";
  // Esteira: tom próprio (nem preto do contorno, nem cor de equipe) para o blindado
  // manter leitura de "veículo" mesmo a distância.
  const track = "oklch(0.24 0.01 90)";
  // Corpo humano visto de cima (nariz para +x). A ordem de pintura é a de um boneco
  // articulado de verdade: pernas e mochila atrás, torso por cima, braços indo até a
  // arma, mãos fechadas no fuzil e o capacete por último (a cabeça cobre os ombros).
  // O contorno escuro separa a figura do chão e o realce a noroeste dá o volume.
  const skin = "oklch(0.64 0.075 62)";
  const strap = "oklch(0.2 0.012 80)";
  const soldier = (weapon: ReactNode, opts: { bulky?: boolean; helmet?: string } = {}) => {
    const torsoHalf = opts.bulky ? 0.56 : 0.46; // meia-largura dos ombros
    const waistHalf = opts.bulky ? 0.4 : 0.32;
    const helmet = opts.helmet ?? color;
    return body(
      <>
        {/* PERNAS: coxas e canelas em duas cápsulas, com bota escura na ponta. */}
        <g fill={color} stroke="none">
          <rect x="-0.72" y={-torsoHalf + 0.02} width="0.78" height="0.3" rx="0.15" />
          <rect x="-0.72" y={torsoHalf - 0.32} width="0.78" height="0.3" rx="0.15" />
        </g>
        <g fill={dark} stroke="none">
          <rect x="-0.4" y={-torsoHalf + 0.04} width="0.24" height="0.26" rx="0.08" />
          <rect x="-0.4" y={torsoHalf - 0.3} width="0.24" height="0.26" rx="0.08" />
        </g>
        {/* MOCHILA: volume atrás do tronco, tom próprio para não virar "sombra". */}
        <rect
          x="-0.86"
          y={-torsoHalf + 0.12}
          width="0.42"
          height={torsoHalf * 2 - 0.24}
          rx="0.14"
          fill={strap}
        />
        {/* TORSO: ombros largos afinando para a cintura (não é uma caixa). */}
        <path
          d={`M -0.34 ${-torsoHalf} L 0.2 ${-torsoHalf - 0.04} Q 0.44 ${-waistHalf} 0.42 0 Q 0.44 ${waistHalf} 0.2 ${torsoHalf + 0.04} L -0.34 ${torsoHalf} Q -0.44 0 -0.34 ${-torsoHalf} Z`}
          fill={color}
        />
        {/* CINTO e talabarte: duas linhas escuras que dão leitura de equipamento. */}
        <line
          x1="-0.06"
          y1={-torsoHalf + 0.04}
          x2="-0.06"
          y2={torsoHalf - 0.04}
          stroke={strap}
          strokeWidth="0.1"
          strokeLinecap="round"
        />
        <line
          x1="-0.3"
          y1="-0.02"
          x2="0.34"
          y2="-0.3"
          stroke={strap}
          strokeWidth="0.07"
          strokeLinecap="round"
        />
        {/* OMBREIRAS: cápsulas nos cantos do tronco. */}
        <circle cx="0.16" cy={-torsoHalf + 0.02} r={opts.bulky ? 0.2 : 0.17} fill={color} />
        <circle cx="0.16" cy={torsoHalf - 0.02} r={opts.bulky ? 0.2 : 0.17} fill={color} />
        {/* BRAÇOS: do ombro até o ponto de empunhadura. */}
        <g stroke={color} strokeWidth={opts.bulky ? 0.26 : 0.22} strokeLinecap="round" fill="none">
          <line x1="0.18" y1={-torsoHalf + 0.04} x2="0.6" y2="-0.1" />
          <line x1="0.18" y1={torsoHalf - 0.04} x2="0.46" y2="0.14" />
        </g>
        {weapon}
        {/* MÃOS: punho na arma — é o detalhe que faz a figura "segurar" alguma coisa. */}
        <g fill={skin} stroke={dark} strokeWidth="0.06">
          <circle cx="0.62" cy="-0.09" r="0.11" />
          <circle cx="0.48" cy="0.13" r="0.1" />
        </g>
        {/* CAPACETE: cabeça de ~1/3 do ombro (cabeça grande lia como boneco), com aro,
            coroa mais escura que o uniforme e pala na frente. */}
        <circle
          cx="0.1"
          cy="0"
          r={opts.bulky ? 0.38 : 0.32}
          fill={helmet}
          stroke={dark}
          strokeWidth="0.09"
        />
        <circle
          cx="0.1"
          cy="0"
          r={opts.bulky ? 0.38 : 0.32}
          fill="oklch(0 0 0 / 0.22)"
          stroke="none"
        />
        <circle
          cx="0.1"
          cy="0"
          r={opts.bulky ? 0.28 : 0.23}
          fill="none"
          stroke="oklch(0 0 0 / 0.3)"
          strokeWidth="0.07"
        />
        <path
          d={`M ${0.1 + (opts.bulky ? 0.38 : 0.32)} -0.14 A ${opts.bulky ? 0.38 : 0.32} ${opts.bulky ? 0.38 : 0.32} 0 0 1 ${0.1 + (opts.bulky ? 0.38 : 0.32)} 0.14`}
          fill={dark}
          stroke="none"
          opacity={0.9}
        />
        {/* LUZ noroeste no casco e sombra na nuca: volume sem trocar a cor da tropa. */}
        <circle
          cx="0.03"
          cy="-0.1"
          r={opts.bulky ? 0.13 : 0.11}
          fill="oklch(1 0 0 / 0.22)"
          stroke="none"
        />
        <path
          d={`M 0.1 ${opts.bulky ? 0.38 : 0.32} A ${opts.bulky ? 0.38 : 0.32} ${opts.bulky ? 0.38 : 0.32} 0 0 1 ${0.1 + (opts.bulky ? 0.38 : 0.32)} 0`}
          fill="none"
          stroke="oklch(0 0 0 / 0.34)"
          strokeWidth="0.09"
        />
      </>,
    );
  };
  switch (model) {
    case "soldado-fuzil":
      return soldier(
        <>
          <rect x="0.5" y="-0.15" width="1.85" height="0.3" rx="0.07" fill={dark} />
          <rect x="1.5" y="0.05" width="0.32" height="0.34" rx="0.06" fill={dark} />
        </>,
      );
    case "soldado-assalto":
      return soldier(
        <>
          <rect x="-0.95" y="-0.42" width="0.42" height="0.84" rx="0.14" fill={steel} />
          <rect x="0.5" y="-0.17" width="1.5" height="0.34" rx="0.07" fill={dark} />
          <rect x="0.86" y="0.14" width="0.3" height="0.5" rx="0.06" fill={dark} />
        </>,
        { bulky: true },
      );
    case "soldado-antitanque":
      return soldier(
        <>
          <rect x="0.1" y="-0.82" width="2.15" height="0.5" rx="0.2" fill={steel} />
          <circle cx="2.32" cy="-0.57" r="0.24" fill={dark} />
          <line x1="0.35" y1="-0.57" x2="0.9" y2="-0.2" stroke={dark} strokeWidth="0.16" />
        </>,
        { helmet: steel },
      );
    case "engenheiro":
      return soldier(
        <>
          <rect x="-0.95" y="-0.36" width="0.62" height="0.72" rx="0.12" fill="var(--doc)" />
          <line x1="-0.95" y1="0" x2="-0.33" y2="0" stroke={dark} strokeWidth="0.12" />
          <rect x="0.42" y="-0.13" width="0.7" height="0.26" rx="0.06" fill={dark} />
        </>,
        { helmet: "var(--doc)" },
      );
    case "paraquedista":
      return soldier(
        <>
          <rect
            x="-1.15"
            y="-0.6"
            width="0.66"
            height="1.2"
            rx="0.22"
            fill={color}
            opacity={0.85}
          />
          <line x1="-0.5" y1="-0.4" x2="0.1" y2="-0.3" stroke={dark} strokeWidth="0.1" />
          <line x1="-0.5" y1="0.4" x2="0.1" y2="0.3" stroke={dark} strokeWidth="0.1" />
          <rect x="0.5" y="-0.15" width="1.5" height="0.3" rx="0.07" fill={dark} />
        </>,
        { helmet: "var(--fact)" },
      );
    case "canhao":
      return body(
        <>
          <rect x="-1.9" y="-1.05" width="2.6" height="2.1" rx="0.28" fill={steel} />
          <rect x="-1.7" y="-0.7" width="2.2" height="1.4" rx="0.18" fill={color} />
          <circle cx="-1.45" cy="-1.15" r="0.55" fill={dark} stroke={steel} strokeWidth="0.14" />
          <circle cx="-1.45" cy="1.15" r="0.55" fill={dark} stroke={steel} strokeWidth="0.14" />
          {turret(
            <>
              <rect x="0.6" y="-0.28" width="3" height="0.56" rx="0.1" fill={dark} />
              <rect x="3.5" y="-0.42" width="0.4" height="0.84" rx="0.08" fill={steel} />
            </>,
          )}
        </>,
      );
    case "artilharia-pesada":
      return body(
        <>
          <rect x="-2.3" y="-1.35" width="3.4" height="2.7" rx="0.32" fill={steel} />
          <rect x="-2" y="-0.9" width="2.8" height="1.8" rx="0.2" fill={color} />
          <circle cx="-1.8" cy="-1.5" r="0.62" fill={dark} stroke={steel} strokeWidth="0.14" />
          <circle cx="-1.8" cy="1.5" r="0.62" fill={dark} stroke={steel} strokeWidth="0.14" />
          {turret(
            <>
              <circle cx="0.1" cy="0" r="0.75" fill={steel} />
              <rect x="0.8" y="-0.34" width="4" height="0.68" rx="0.12" fill={dark} />
              <rect x="4.6" y="-0.52" width="0.5" height="1.04" rx="0.1" fill={steel} />
            </>,
          )}
        </>,
      );
    case "lmf":
      return body(
        <>
          <rect x="-2" y="-1.15" width="3" height="2.3" rx="0.28" fill={steel} />
          <rect x="-1.8" y="-0.8" width="2.6" height="1.6" rx="0.18" fill={color} />
          <circle cx="-1.6" cy="-1.25" r="0.5" fill={dark} stroke={steel} strokeWidth="0.12" />
          <circle cx="-1.6" cy="1.25" r="0.5" fill={dark} stroke={steel} strokeWidth="0.12" />
          <rect
            x="0.6"
            y="-1.05"
            width="2.1"
            height="2.1"
            rx="0.14"
            fill={dark}
            stroke={steel}
            strokeWidth="0.16"
          />
          {[-0.62, -0.22, 0.22, 0.62].map((yy) => (
            <circle key={yy} cx="0.95" cy={yy} r="0.2" fill={steel} />
          ))}
        </>,
      );
    case "lancador-missil":
      return body(
        <>
          <rect x="-2.5" y="-1.1" width="3.3" height="2.2" rx="0.28" fill={steel} />
          <rect x="-2.3" y="-0.75" width="2.9" height="1.5" rx="0.18" fill={color} />
          <circle cx="-2.1" cy="-1.2" r="0.52" fill={dark} stroke={steel} strokeWidth="0.12" />
          <circle cx="-2.1" cy="1.2" r="0.52" fill={dark} stroke={steel} strokeWidth="0.12" />
          <rect
            x="0.5"
            y="-0.9"
            width="3.3"
            height="1.8"
            rx="0.42"
            fill={dark}
            stroke={steel}
            strokeWidth="0.16"
          />
          <line x1="0.9" y1="0" x2="3.6" y2="0" stroke={steel} strokeWidth="0.16" />
        </>,
      );
    case "tanque":
      return body(
        <>
          {/* esteiras com elos: sem eles o blindado lia como uma "caixa" marrom */}
          <rect
            x="-2.55"
            y="-1.85"
            width="4.95"
            height="0.7"
            rx="0.14"
            fill={track}
            stroke="none"
          />
          <rect x="-2.55" y="1.15" width="4.95" height="0.7" rx="0.14" fill={track} stroke="none" />
          {TRACK_LINKS.map((x) => (
            <g key={x} fill={steel} stroke="none" opacity={0.7}>
              <rect x={x} y="-1.72" width="0.34" height="0.44" rx="0.06" />
              <rect x={x} y="1.28" width="0.34" height="0.44" rx="0.06" />
            </g>
          ))}
          {/* casco chanfrado + chapa superior clara (volume, não silhueta chapada) */}
          <path d="M-2.45 -1.15 L2.05 -1.15 L2.9 0 L2.05 1.15 L-2.45 1.15 Z" fill={color} />
          <path
            d="M-1.95 -0.75 L1.45 -0.75 L1.95 0 L1.45 0.75 L-1.95 0.75 Z"
            fill={steel}
            opacity={0.22}
            stroke="none"
          />
          {/* torre + canhão (gira para o alvo) */}
          {turret(
            <>
              <circle cx="-0.15" cy="0" r="1.15" fill={steel} />
              <circle cx="-0.15" cy="0" r="0.78" fill={color} />
              <circle cx="-0.4" cy="-0.34" r="0.26" fill="oklch(1 0 0 / 0.16)" stroke="none" />
              <rect x="0.85" y="-0.29" width="3.35" height="0.58" rx="0.12" fill={steel} />
              <rect x="4.0" y="-0.44" width="0.62" height="0.88" rx="0.1" fill={dark} />
            </>,
          )}
        </>,
      );
    case "vbld":
      return body(
        <>
          <rect x="-2.35" y="-1.6" width="4.5" height="0.6" rx="0.12" fill={track} stroke="none" />
          <rect x="-2.35" y="1" width="4.5" height="0.6" rx="0.12" fill={track} stroke="none" />
          <path d="M-2.15 -1.2 L1.55 -1.2 L2.55 0 L1.55 1.2 L-2.15 1.2 Z" fill={color} />
          <path
            d="M-1.75 -0.75 L1.15 -0.75 L1.75 0 L1.15 0.75 L-1.75 0.75 Z"
            fill={steel}
            opacity={0.2}
            stroke="none"
          />
          {/* torre pequena: anel claro por fora, interior escuro (leitura de "torre") */}
          <circle cx="-0.3" cy="0" r="0.8" fill={steel} />
          <circle cx="-0.3" cy="0" r="0.4" fill={dark} />
          <circle cx="-0.5" cy="-0.22" r="0.16" fill="oklch(1 0 0 / 0.18)" stroke="none" />
          {/* o cano precisa SOBRESSair do casco: dentro dele o veículo lia como "caixa" */}
          <rect x="0.35" y="-0.18" width="3.1" height="0.36" rx="0.09" fill={steel} />
          <rect x="3.3" y="-0.28" width="0.34" height="0.56" rx="0.07" fill={dark} />
        </>,
      );
    // COMBOIO DE CARGA: caminhão de transporte com contêiner, NÃO combate nem anda.
    // Silhueta própria (cabine + caçamba + contêiner) para não ser confundido com um
    // blindado parado no meio do mapa.
    case "comboio":
      return body(
        <>
          <rect x="-2.6" y="-1.5" width="5.2" height="0.6" rx="0.1" fill={dark} />
          <rect x="-2.6" y="0.9" width="5.2" height="0.6" rx="0.1" fill={dark} />
          <rect x="-2.4" y="-1.35" width="3.6" height="2.7" rx="0.2" fill={color} />
          <rect x="1.3" y="-1.2" width="1.5" height="2.4" rx="0.28" fill={steel} />
          <rect x="1.45" y="-1.0" width="0.5" height="2" rx="0.12" fill={dark} opacity={0.6} />
          <rect x="-2.1" y="-1.0" width="3" height="2" rx="0.12" fill={steel} opacity={0.55} />
          <rect x="-2.1" y="-0.16" width="3" height="0.32" fill={dark} opacity={0.5} />
        </>,
      );
    case "carro-prisao":
      return body(
        <>
          <rect x="-3.1" y="-1.6" width="6.2" height="0.62" rx="0.1" fill={dark} />
          <rect x="-3.1" y="0.98" width="6.2" height="0.62" rx="0.1" fill={dark} />
          <rect x="-2.9" y="-1.45" width="4.6" height="2.9" rx="0.24" fill={color} />
          <rect x="1.5" y="-1.35" width="1.7" height="2.7" rx="0.3" fill={steel} />
          <rect x="1.7" y="-1.1" width="0.5" height="2.2" rx="0.12" fill={dark} opacity={0.6} />
          <rect x="-2.5" y="-0.95" width="3.4" height="1.9" rx="0.12" fill={steel} opacity={0.5} />
          <rect x="-2.5" y="-0.14" width="3.4" height="0.28" fill={dark} opacity={0.55} />
          {[-2.2, -0.7, 0.8].map((yy) => (
            <rect
              key={yy}
              x="-2.7"
              y={yy}
              width="4.2"
              height="0.5"
              rx="0.08"
              fill={steel}
              opacity={0.28}
            />
          ))}
        </>,
      );
    case "drone-recon":
      return body(
        <>
          <line x1="-1.7" y1="-1.05" x2="1.7" y2="1.05" stroke={steel} strokeWidth="0.34" />
          <line x1="-1.7" y1="1.05" x2="1.7" y2="-1.05" stroke={steel} strokeWidth="0.34" />
          <rect x="-1.05" y="-0.5" width="2.1" height="1" rx="0.34" fill={steel} />
          <ellipse rx="0.72" ry="0.42" fill={color} />
          {[-1.5, 1.5].map((xx) =>
            [-1, 1].map((yy) => (
              <circle key={`${xx}-${yy}`} cx={xx} cy={yy} r="0.34" fill={steel} opacity={0.85}>
                <animate
                  attributeName="opacity"
                  values="0.35;0.85;0.35"
                  dur="0.3s"
                  repeatCount="indefinite"
                />
              </circle>
            )),
          )}
          <circle cx="0.15" cy="0" r="0.3" fill="var(--ai)" />
        </>,
      );
    case "drone-combate":
      return body(
        <>
          <line x1="-1.9" y1="-1.25" x2="1.9" y2="1.25" stroke={steel} strokeWidth="0.34" />
          <line x1="-1.9" y1="1.25" x2="1.9" y2="-1.25" stroke={steel} strokeWidth="0.34" />
          <rect x="-1.25" y="-0.65" width="2.5" height="1.3" rx="0.4" fill={steel} />
          <ellipse rx="0.9" ry="0.55" fill={color} />
          <rect x="0.9" y="-0.2" width="1.7" height="0.4" rx="0.08" fill={dark} />
          <circle cx="-0.2" cy="0" r="0.34" fill="var(--enemy)" />
        </>,
      );
    case "aa":
      return body(
        <>
          <rect x="-1.5" y="-1.05" width="2.2" height="2.1" rx="0.28" fill={steel} />
          <rect x="-1.3" y="-0.7" width="1.8" height="1.4" rx="0.16" fill={color} />
          {turret(
            <>
              <line x1="0.5" y1="-0.42" x2="2.8" y2="-0.72" stroke={dark} strokeWidth="0.34" />
              <line x1="0.5" y1="0.42" x2="2.8" y2="0.72" stroke={dark} strokeWidth="0.34" />
            </>,
          )}
        </>,
      );
    case "fortificacao":
      return body(
        <>
          <rect x="-2.1" y="-1.7" width="4.2" height="3.4" rx="0.24" fill={steel} />
          <rect x="-1.5" y="-1.1" width="3" height="2.2" rx="0.18" fill={color} />
          <rect x="-0.5" y="-0.5" width="1" height="1" rx="0.14" fill={dark} />
          <rect x="0.4" y="-0.16" width="2.4" height="0.32" rx="0.08" fill={dark} />
        </>,
      );
    case "posto":
      return body(
        <>
          <rect x="-1.5" y="-1.5" width="3" height="3" rx="0.24" fill={steel} />
          <rect x="-1" y="-1" width="2" height="2" rx="0.16" fill={color} />
          <circle cx="0" cy="0" r="0.5" fill="var(--fact)" />
        </>,
      );
    case "sniper":
      return body(
        <>
          <circle cx="-0.5" cy="0" r="0.6" fill={steel} />
          <rect x="-0.5" y="-0.55" width="1.4" height="1.1" rx="0.3" fill={color} />
          {/* fuzil longo com luneta */}
          <rect x="0.6" y="-0.16" width="3.2" height="0.32" rx="0.06" fill={dark} />
          <rect x="1.2" y="-0.6" width="0.9" height="0.34" rx="0.08" fill={steel} />
          <circle cx="2.4" cy="0" r="0.18" fill="var(--fact)" />
        </>,
      );
    case "morteiro":
      return body(
        <>
          {/* base + bipé + tubo elevado */}
          <ellipse rx="1.4" ry="0.9" fill={steel} />
          <line x1="-1" y1="0.8" x2="-0.2" y2="-0.6" stroke={dark} strokeWidth="0.24" />
          <line x1="1" y1="0.8" x2="0.2" y2="-0.6" stroke={dark} strokeWidth="0.24" />
          <rect x="-0.32" y="-2" width="0.64" height="2.4" rx="0.16" fill={color} />
          <circle cx="0" cy="-2" r="0.3" fill={dark} />
        </>,
      );
    case "caca-tanques":
      return body(
        <>
          {/* esteiras */}
          <rect x="-2" y="-1.5" width="4" height="0.6" rx="0.2" fill={dark} />
          <rect x="-2" y="0.9" width="4" height="0.6" rx="0.2" fill={dark} />
          {/* casco baixo e longo */}
          <rect x="-1.9" y="-1" width="3.8" height="2" rx="0.28" fill={steel} />
          <rect x="-1.5" y="-0.7" width="3" height="1.4" rx="0.18" fill={color} />
          {/* torre baixa com canhão muito longo (gira para o alvo) */}
          {turret(
            <>
              <rect x="-0.7" y="-0.6" width="1.7" height="1.2" rx="0.2" fill={steel} />
              <rect x="0.9" y="-0.18" width="3.1" height="0.36" rx="0.08" fill={dark} />
              <rect x="3.9" y="-0.26" width="0.5" height="0.52" rx="0.08" fill={steel} />
            </>,
          )}
        </>,
      );
    case "chanceler":
      // O CHANCELER é o personagem decisivo: silhueta humana legível (ombreiras
      // largas, quepe com aba para frente, faixa dourada de chefe de Estado) e dois
      // ajudantes da comitiva atrás. Lido de cima como uma figura, não como uma peça.
      return body(
        <>
          <ellipse cx="0" cy="0.12" rx="1.2" ry="0.98" fill="oklch(0 0 0 / 0.32)" stroke="none" />
          {/* comitiva: dois ajudantes atrás do chanceler */}
          <circle cx="-0.98" cy="-0.6" r="0.3" fill={color} stroke={dark} strokeWidth="0.1" />
          <circle cx="-0.98" cy="0.6" r="0.3" fill={color} stroke={dark} strokeWidth="0.1" />
          {/* ombreiras / casaco de gala */}
          <path
            d="M -0.52 -0.64 Q 0.16 -0.82 0.78 -0.44 L 0.86 0.44 Q 0.16 0.82 -0.52 0.64 Z"
            fill={color}
            stroke={dark}
            strokeWidth="0.12"
          />
          {/* faixa dourada de chefe de Estado, do ombro ao peito */}
          <path
            d="M 0.16 -0.62 L 0.52 -0.42 L 0.52 0.42 L 0.16 0.62 Z"
            fill="var(--primary)"
            opacity="0.85"
            stroke="none"
          />
          {/* dragonas */}
          <rect
            x="-0.52"
            y="-0.74"
            width="0.44"
            height="0.2"
            rx="0.09"
            fill="var(--primary)"
            stroke="none"
          />
          <rect
            x="-0.52"
            y="0.54"
            width="0.44"
            height="0.2"
            rx="0.09"
            fill="var(--primary)"
            stroke="none"
          />
          {/* cabeça + quepe (a aba aponta para o sentido de marcha) */}
          <circle
            cx="0.36"
            cy="0"
            r="0.4"
            fill="oklch(0.72 0.06 70)"
            stroke={dark}
            strokeWidth="0.12"
          />
          <path
            d="M 0.0 -0.37 Q 0.38 -0.54 0.72 -0.32 L 0.78 0 Q 0.38 -0.2 0.0 0 Z"
            fill={dark}
            stroke="none"
          />
          <rect x="0.7" y="-0.15" width="0.28" height="0.3" rx="0.08" fill={dark} stroke="none" />
          {/* arma atual: o comprimento e a mira contam a troca de arsenal no mapa */}
          {heroWeaponId === "precisao" ? (
            <>
              <rect
                x="0.55"
                y="-0.68"
                width="1.62"
                height="0.13"
                rx="0.05"
                fill={dark}
                stroke="none"
              />
              <rect x="0.86" y="-0.82" width="0.38" height="0.14" rx="0.04" fill={dark} />
            </>
          ) : heroWeaponId === "escopeta" ? (
            <rect
              x="0.55"
              y="-0.73"
              width="1.02"
              height="0.28"
              rx="0.07"
              fill={dark}
              stroke="none"
            />
          ) : (
            <rect
              x="0.55"
              y="-0.66"
              width="1.2"
              height="0.18"
              rx="0.06"
              fill={dark}
              stroke="none"
            />
          )}
          {/* anel de comando pulsante: o personagem é o centro da batalha */}
          <circle
            cx="0.18"
            cy="0"
            r="0.98"
            fill="none"
            stroke="var(--primary)"
            strokeWidth="0.07"
            strokeDasharray="0.5 0.7"
            opacity="0.5"
          >
            <animate
              attributeName="opacity"
              values="0.22;0.6;0.22"
              dur="2.4s"
              repeatCount="indefinite"
            />
          </circle>
        </>,
      );
    default:
      return body(<circle r="1.4" fill={color} />);
  }
}

// ---------------------------------------------------------------------------
// Projéteis
// ---------------------------------------------------------------------------

function ProjectileGlyph({ projectile: p }: { projectile: Projectile }) {
  const color = sideColor(p.side);
  // Rastro proporcional ao movimento: um traço curto atrás do projétil dá a leitura de
  // velocidade e direção (mísseis/foguetes deixam coluna de fumaça).
  const speed = Math.hypot(p.vx, p.vy) || 1;
  const ux = p.vx / speed;
  const uy = p.vy / speed;
  const tail = (len: number) => ({
    x1: p.x,
    y1: p.y,
    x2: p.x - ux * len,
    y2: p.y - uy * len,
  });
  if (p.kind === "missile") {
    const ang = (Math.atan2(p.vy, p.vx) * 180) / Math.PI;
    return (
      <g>
        <line {...tail(6)} stroke="oklch(0.7 0 0 / 0.4)" strokeWidth="0.9" strokeLinecap="round" />
        <line {...tail(3.2)} stroke="oklch(0.85 0.15 60)" strokeWidth="0.4" opacity={0.7} />
        <g transform={`translate(${p.x} ${p.y}) rotate(${ang})`}>
          <rect x="-0.9" y="-0.35" width="1.8" height="0.7" fill={color} rx="0.2" />
          <line x1="-1.6" y1="0" x2="-0.9" y2="0" stroke="var(--doc)" strokeWidth="0.5" />
        </g>
      </g>
    );
  }
  if (p.kind === "rocket") {
    return (
      <g>
        <line
          {...tail(4.5)}
          stroke="oklch(0.75 0 0 / 0.35)"
          strokeWidth="0.7"
          strokeLinecap="round"
        />
        <circle cx={p.x} cy={p.y} r="1.2" fill="var(--doc)" opacity={0.3} />
        <circle cx={p.x} cy={p.y} r="0.5" fill={color} />
      </g>
    );
  }
  // Projétil de canhão/morteiro: rastro fino quente.
  return (
    <g>
      <line
        {...tail(2.6)}
        stroke="oklch(0.9 0.12 70 / 0.5)"
        strokeWidth="0.3"
        strokeLinecap="round"
      />
      <circle cx={p.x} cy={p.y} r="0.45" fill={color} />
    </g>
  );
}

// ---------------------------------------------------------------------------
// Efeitos visuais
// ---------------------------------------------------------------------------

function EffectGlyph({
  effect: e,
  cam,
}: {
  effect: VisualEffect;
  cam?: Pick<Camera, "rotateDeg" | "tiltDeg">;
}) {
  const life = Math.max(0, e.remaining / e.ttl);
  switch (e.kind) {
    case "tracer": {
      // Traçante de fuzil/automática: linha fina e rápida, com um clarão na saída e um
      // risco quente ao longo do trajeto. "life" cai rápido (ttl curto), então o risco
      // some no mesmo instante do disparo — leitura de bala, não de raio permanente.
      return (
        <g>
          <line
            x1={e.x}
            y1={e.y}
            x2={e.x2 ?? e.x}
            y2={e.y2 ?? e.y}
            stroke={e.side === "red" ? "oklch(0.82 0.2 32)" : "oklch(0.95 0.14 80)"}
            strokeWidth={0.16 + life * 0.16}
            strokeLinecap="round"
            opacity={life * 0.9}
          />
          <circle
            cx={e.x}
            cy={e.y}
            r={0.5 * life + 0.2}
            fill={e.side === "red" ? "oklch(0.9 0.18 35)" : "oklch(0.98 0.16 85)"}
            opacity={life}
          />
        </g>
      );
    }
    case "muzzle": {
      // Clarão na boca do cano: estrela quente que apaga rápido.
      return (
        <g>
          <circle
            cx={e.x}
            cy={e.y}
            r={1.1 * life + 0.35}
            fill={e.side === "red" ? "oklch(0.88 0.18 38)" : "oklch(0.95 0.16 80)"}
            opacity={life * 0.95}
          />
          <circle
            cx={e.x}
            cy={e.y}
            r={0.55 * life + 0.2}
            fill="oklch(1 0 0)"
            opacity={life * 0.85}
          />
        </g>
      );
    }
    case "explosion": {
      // Explosão em três camadas: clarão branco-quente que se abre, bola de fogo laranja
      // e anel de choque cinza que expande e desaparece. O raio é o RAIO REAL do efeito
      // (herdado do splash da arma), então uma granada de morte é pequena e um obus é
      // enorme — a leitura casa com o dano aplicado pelo motor.
      const grow = 1.35 - life * 0.55;
      return (
        <g>
          <circle
            cx={e.x}
            cy={e.y}
            r={e.radius * (grow + 0.5)}
            fill="oklch(0.6 0.02 90)"
            opacity={life * 0.18}
          />
          <circle
            cx={e.x}
            cy={e.y}
            r={e.radius * grow}
            fill="oklch(0.7 0.19 45)"
            opacity={life * 0.7}
          />
          <circle
            cx={e.x}
            cy={e.y}
            r={e.radius * grow * 0.62}
            fill="oklch(0.85 0.18 75)"
            opacity={life * 0.8}
          />
          <circle
            cx={e.x}
            cy={e.y}
            r={e.radius * grow * 0.3}
            fill="oklch(0.98 0.05 90)"
            opacity={life * 0.95}
          />
        </g>
      );
    }
    case "fire":
      return (
        <circle cx={e.x} cy={e.y} r={e.radius * 0.7} fill="var(--enemy)" opacity={life * 0.4}>
          <animate
            attributeName="r"
            values={`${e.radius * 0.5};${e.radius * 0.9};${e.radius * 0.5}`}
            dur="0.7s"
            repeatCount="indefinite"
          />
        </circle>
      );
    case "gas":
      return (
        <g>
          <circle
            cx={e.x}
            cy={e.y}
            r={e.radius * (1.1 - life * 0.4)}
            fill="oklch(0.72 0.2 125)"
            opacity={life * 0.55}
          />
          <circle
            cx={e.x}
            cy={e.y}
            r={e.radius * (0.7 - life * 0.3)}
            fill="oklch(0.85 0.22 115)"
            opacity={life * 0.6}
          />
        </g>
      );
    case "spark":
      // Faíscas metálicas: punhado de pontos que se abrem e caem.
      return (
        <g opacity={life * 0.9}>
          {[0, 1, 2, 3, 4, 5].map((i) => {
            const a = (i / 6) * Math.PI * 2;
            const d = e.radius * (1 - life) * 1.4;
            return (
              <circle
                key={i}
                cx={e.x + Math.cos(a) * d}
                cy={e.y + Math.sin(a) * d}
                r={0.22}
                fill="oklch(0.95 0.16 80)"
              />
            );
          })}
        </g>
      );
    case "build":
      return (
        <circle
          cx={e.x}
          cy={e.y}
          r={e.radius * 0.8}
          fill="none"
          stroke="var(--doc)"
          strokeWidth="0.25"
          opacity={life * 0.8}
          strokeDasharray="0.8 0.8"
        />
      );
    case "smoke": {
      // Coluna de fumaça/poeira: três bolhas cinzentas sobem e se abrem enquanto
      // desvanecem. Serve tanto para o tiro de fuzil quanto para o obus.
      const grow = 1 + (1 - life) * 0.9;
      return (
        <g opacity={life * 0.6}>
          {[0, 1, 2].map((i) => {
            const a = (i / 3) * Math.PI * 2 + 0.6;
            const d = e.radius * 0.42 * (1 - life);
            return (
              <circle
                key={`sm${i}`}
                cx={e.x + Math.cos(a) * d}
                cy={e.y + Math.sin(a) * d - (1 - life) * e.radius * 0.5}
                r={e.radius * (0.35 + i * 0.12) * grow}
                fill={i === 1 ? "oklch(0.72 0.01 80)" : "oklch(0.58 0.012 75)"}
              />
            );
          })}
        </g>
      );
    }
    case "decal": {
      // MARCA DE GUERRA: cratera/queimido persistente. Irregular e escura, some
      // devagar nos últimos segundos de vida — o campo lembra a batalha.
      const fadeIn = Math.min(1, (e.ttl - e.remaining) / 0.4 + 0.4);
      const fadeOut = Math.min(1, e.remaining / 8);
      const op = Math.min(fadeIn, fadeOut);
      return (
        <g opacity={op}>
          {/* borda queimada/levantada */}
          <ellipse
            cx={e.x}
            cy={e.y}
            rx={e.radius * 1.15}
            ry={e.radius * 0.8}
            fill="oklch(0.1 0.01 60 / 0.55)"
          />
          {/* centro carbonizado */}
          <ellipse
            cx={e.x - e.radius * 0.08}
            cy={e.y - e.radius * 0.05}
            rx={e.radius * 0.72}
            ry={e.radius * 0.5}
            fill="oklch(0.05 0.005 50 / 0.7)"
          />
          {/* fuligem irregular */}
          <ellipse
            cx={e.x + e.radius * 0.3}
            cy={e.y + e.radius * 0.28}
            rx={e.radius * 0.4}
            ry={e.radius * 0.26}
            fill="oklch(0.16 0.015 55 / 0.4)"
          />
        </g>
      );
    }
    case "text": {
      // TEXTO TÁTICO: sobe do alvo e desvanece. Fica "em pé" na tela (uprightText)
      // para não ser esmagado pela inclinação da câmera.
      const rise = (1 - life) * 3.2;
      const tx = e.x;
      const ty = e.y - rise;
      return (
        <text
          x={tx}
          y={ty}
          textAnchor="middle"
          fontSize="2.15"
          letterSpacing="0.04em"
          fontFamily="var(--font-mono)"
          fontWeight={800}
          fill={e.side === "red" ? "var(--enemy)" : "var(--fact)"}
          stroke="oklch(0 0 0 / 0.78)"
          strokeWidth="0.5"
          paintOrder="stroke"
          strokeLinejoin="round"
          opacity={Math.min(1, life * 1.6)}
          transform={uprightText(cam, tx, ty)}
        >
          {e.text ?? ""}
        </text>
      );
    }
    case "impact":
    default:
      // Impacto no solo/metal: clarão pequeno com levantamento de poeira.
      return (
        <g>
          <circle
            cx={e.x}
            cy={e.y}
            r={e.radius * life * 1.2 + 0.3}
            fill="oklch(0.75 0.1 70)"
            opacity={life * 0.6}
          />
          <circle
            cx={e.x}
            cy={e.y}
            r={e.radius * life + 0.25}
            fill="oklch(0.98 0.06 85)"
            opacity={life * 0.85}
          />
        </g>
      );
  }
}
