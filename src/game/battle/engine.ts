// Motor determinístico da batalha tática de SOVEREIGN.
//
// Regras gerais:
//  * Energia regenera continuamente; unidades agem sozinhas conforme a ordem geral.
//  * Duas bases principais + DUAS torres defensivas por lado ficam fixas no campo.
//  * Pontos de controle e territórios são disputados por presença de unidades.
//  * Territórios conquistados permitem que engenheiros construam bases avançadas,
//    que passam a operar como novas posições defensivas e de lançamento.
//  * TODAS as armas geram projéteis REAIS com trajetória, colisão, explosão e dano.
//  * Vitória padrão: destruir a BASE PRINCIPAL adversária. Objetivos alternativos
//    (operacional/militar) só valem quando a própria missão os define.
//
// O motor não conhece React nem rede — é testável de forma isolada.

import {
  cardArmorFraction,
  cardById,
  cardLevelMultiplier,
  cardSpeedMultiplier,
  doctrines,
  militaryById,
  unitsPerDeploy,
} from "./catalog";
import { chancellorPersona, chancellorWeaponById, HERO_GRENADE } from "./chancellor";
import {
  activeSignature,
  counterMultiplier,
  MEN_PER_UNIT,
  tacticsFor,
  TROOP_POOL,
  type ActiveSignatureId,
} from "./troops";
import { HOME_AIM, HOME_POINT, WORLD_W, WORLD_X_MAX, WORLD_X_MIN, WORLD_Y_MAX, WORLD_Y_MIN } from "./world";
import type {
  Arena,
  BattleAction,
  BattleConfig,
  BattleLogEntry,
  BattleResult,
  BattleState,
  BattleUnit,
  BridgeSite,
  Card,
  ControlPoint,
  EffectZone,
  FactoryType,
  HeroStatus,
  Obstacle,
  Order,
  PendingOrder,
  PrisonCarState,
  Projectile,
  Side,
  SideConfig,
  SideState,
  Structure,
  StructureSpec,
  SupportCard,
  Territory,
  UnitCategory,
  WaterBand,
  VisualEffect,
  WeaponSpec,
} from "./types";

// Cartas EQUIPADAS do lado: fixas a partida inteira, na ordem do baralho escolhido
// pelo jogador. Nada de mão/fila/rotação — a carta usada continua disponível (o freio
// é o Sov finito), então as teclas/posições nunca mudam de dono no meio do combate.
const MAX_DECK = 8;
const MOBILIZACAO_SECONDS = 15;
const PRESSAO_SECONDS = 60;
const CAPTURE_RATE = 9; // progresso por segundo (0-100) de uma unidade padrão
const ENGAGE_RADIUS = 26; // raio em que unidades avançam para atacar
// DISTÂNCIA DE ENGAJAMENTO: a unidade para e atira quando o alvo entra neste percentual
// do próprio alcance, mantendo 20% de folga. Sem isto ela avançava até a BORDA do
// alcance (encostando no alvo) — tanques e canhões colavam um no outro e ficavam girando
// em vez de trocar fogo à distância. Com a folga, cada arma estaciona na sua posição de
// tiro natural e a separação nunca precisa empurrar contra o alvo.
const ENGAGE_STANDOFF = 0.8;
const SIGHT_BASE = 16;
const CONTACT_RANGE = 6; // abaixo disso, fumaça não oculta
const BUILD_RANGE = 8; // distância máxima do engenheiro ao território em obra
const BUILD_TIME = 10; // segundos para erguer uma base avançada
const HEAL_PER_PULSE = 14; // vida curada por pulso do Posto de Socorro
const FORT_COVER = 0.25; // cobertura concedida por fortificação a aliados próximos
const FORT_COVER_RADIUS = 10; // raio da cobertura concedida
// Recurso de guerra "Sov": FINITO. Cada lado começa com um montante e NÃO regenera
// passivamente — só volta a ter Sov conquistando território (base avançada operacional
// paga um lote periódico) ou destruindo o inimigo (abate paga o valor do alvo + 50%).
// Sem conquista, o lado quebra e perde: a guerra acaba quando o recurso acaba.
const SOV_START = 500; // Sov inicial e teto por lado: FINITO, NUNCA regenera sozinho
const SOV_PER_TERRITORY = 50; // cada território sob controle paga...
const SOV_TERRITORY_INTERVAL = 60; // ...50 Sov a cada 60 segundos (1 minuto)
const MIN_TERRITORY_GAP = 14; // distância mínima entre bases avançadas (evita obras empilhadas)
const GOAL_ARRIVAL = 2.5; // distância em que a força "chega" ao destino da ordem
// ANTI-TRAVAMENTO: se uma unidade em marcha fica praticamente imóvel por este tempo
// (presa em obstáculo, espremida na separação ou perseguindo um alvo que não alcança),
// o motor aciona um CONTORNO lateral persistente até ela voltar a progredir. Sem isto
// as tropas empacam no caminho e a partida parece congelada.
const STALL_SECONDS = 2.5; // tempo sem progredir antes de acionar o desvio
const STALL_BYPASS_SECONDS = 1.2; // duração do contorno lateral enquanto travada
const STALL_PROGRESS = 1.4; // distância (mundo) que a unidade precisa vencer da âncora
// Raio em volta da prisão em que a tropa aliada adere à escolta do chanceler resgatado.
const RESCUE_ESCORT_RADIUS = 16;
// Raio em que uma unidade inimiga conta como ameaça ao avaliar a rota de fuga do herói.
const HERO_THREAT_RADIUS = 18;
// ATRITO DE CAMPANHA: pressão leve sobre quem opera longe de uma base aliada. Marchar
// custa quase nada; ficar espalhado sem suprimento drena devagar. O desgaste NUNCA
// passa de 35% da vida — atravessar o campo não mata ninguém. É a mecânica que faz a
// EXPANSÃO territorial valer sem transformar deslocamento em sentença de morte.
// Regeneração do chanceler parado (% da vida máxima por segundo). Compensa o atrito
// em marcha e faz o herói se recuperar ao segurar posição — o desgaste não o mata.
const HERO_REGEN = 0.03;
const WEAR_IDLE = 0.0006; // fração da vida máxima perdida por segundo parado
const WEAR_MOVE = 0.0004; // fração por segundo em deslocamento (marchar quase não cansa)
const WEAR_FIELD = 40; // distância (mundo) em que o fator de suprimento dobra o atrito
const SUPPLY_RADIUS = 14; // dentro deste raio de uma base aliada não há desgaste
// O atrito é PRESSÃO, não sentença: nenhuma unidade perde mais de 35% da vida por
// desgaste. Atravessar o campo nunca mata — quem mata é o combate.
const MAX_WEAR_FRACTION = 0.35;
// Teto de EXÉRCITO por lado: quantas unidades vivas um lado pode manter em campo ao
// mesmo tempo. Sem isto a IA (e o jogador) empilha soldados sem limite — o campo vira
// uma multidão ilegível. Uma carta só é aceita se a unidade couber no teto.
export const MAX_UNITS_PER_SIDE = 33;
// Separação entre unidades: quantas vezes a soma dos raios elas mantêm de distância
// e quanto do excesso é corrigido por passo. O empurrão é TOTAL (1.0): com o
// relaxamento em passadas, cada par resolve a sobreposição no mesmo tick em vez de
// ficar "vazando" por vários quadros.
//
// FOLGA OBRIGATÓRIA: o fator é 1.3 — as unidades mantêm 30% da soma dos raios como
// espaço vazio entre elas. Com o fator perto de 1 (o antigo 1.05) a tropa ficava
// "colada": os corpos se tocavam, a distância entre centros ia a quase zero e o ângulo
// de mira (atan2 de um alvo praticamente sobreposto) oscilava — era o efeito de
// "girar amontoado". Com folga real, cada corpo tem espaço próprio e a mira estabiliza.
const SEPARATION_FACTOR = 1.3;
const SEPARATION_PUSH = 1.0;
// Lado da célula da grade espacial usada na separação. Precisa ser ≥ a MAIOR distância
// mínima possível entre dois corpos (raio máx. 3,6 × 2 × 1,3 ≈ 9,4), senão um par
// separado por duas células ainda poderia se sobrepor sem ser detectado.
const SEPARATION_CELL = 12;
// Giro máximo da mira por segundo (rad/s). A mira NÃO salta de um alvo para outro
// instantaneamente: ela roda até a direção desejada. Sem este limite, dois corpos muito
// próximos trocavam o ângulo a cada quadro e a unidade "girava" no lugar.
const AIM_TURN_RATE = 6.0;

// ---------------------------------------------------------------------------
// Precisão, supressão e moral
// ---------------------------------------------------------------------------
//
// PRECISÃO: toda arma erra. A dispersão é o desvio padrão do ponto de impacto em
// unidades de mundo, calibrado a 30 de distância e crescendo linearmente com o
// alcance. Fuzil e mísseil guiado erram pouco; canhão de campanha e morteiro erram
// bastante — acertos longos são raros e os erros caem perto do alvo (supressão).
const DISPERSION_BY_KIND: Partial<Record<WeaponSpec["kind"], number>> = {
  fuzil: 0.6,
  automatica: 1.0,
  drone: 0.9,
  atgm: 0.4,
  antiaereo: 0.6,
  missil: 0.35,
  canhao: 1.6,
  obus: 2.2,
  lmf: 2.2,
};
// Folga de acerto: o disparo conta como direto quando o ponto de impacto cai a
// esta distância da borda do alvo (além do próprio raio dele).
const HIT_SLACK = 0.9;
// SUPRESSÃO: explosões e impactos próximos calam a tropa. A unidade suprimida
// mantém o gatilho, mas atira ~90% mais devagar e com quase o dobro de dispersão.
const SUPPRESS_MAX = 1.8; // segundos de supressão no centro da explosão
const SUPPRESS_CD_MULT = 1.45;
const SUPPRESS_ACC_MULT = 1.5;
const SUPPRESS_NEAR = 2.0; // alcance extra além do raio da explosão que suprime
// RETIRADA (rout): unidade muito ferida, sob fogo e sem apoio próximo pode quebrar
// e fugir para a base aliada. Não é rendição — ela volta a lutar depois de fugir.
const ROUT_HP = 0.32; // fração de vida que habilita a checagem de moral
const ROUT_CHECK = 1.6; // segundos de hesitação sob estresse antes de decidir
const ROUT_SECONDS = 5; // duração da fuga
const ROUT_COOLDOWN = 9; // tempo sem re-checar depois de resistir
const ROUT_ISO_RADIUS = 14; // isolamento: aliados do grupo a esta distância
// ACELERAÇÃO: a unidade não atinge a velocidade de marcha num frame. O chanceler,
// por ser herói controlado, responde mais rápido que a tropa comum.
const ACCEL_RATE = 6.5; // unidades de velocidade por segundo ao acelerar
const ACCEL_HERO = 16;
const ACCEL_DECEL = 9; // frenagem mais firme que a arrancada
const BRAKE_DIST = 6; // distância do alvo em que a unidade começa a frear
// RITMO DE MARCHA: fator GLOBAL do mundo físico. Reduz todas as categorias sem
// apagar as diferenças entre infantaria, engenheiros, veículos e drones. É lido
// pelo motor, não pela câmera — trocar MACRO/APROXIMAR não muda a velocidade.
const WORLD_MOVE_SCALE = 0.7;
const MAX_EFFECTS = 300; // efeitos transitórios simultâneos
const MAX_DECALS = 150; // marcas de guerra simultâneas

export const other = (s: Side): Side => (s === "blue" ? "red" : "blue");

// ---------------------------------------------------------------------------
// Aleatoriedade determinística
// ---------------------------------------------------------------------------

function nextRng(state: BattleState): number {
  let t = (state.rng += 0x6d2b79f5);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

export function nextRandom(state: BattleState): number {
  return nextRng(state);
}

// ---------------------------------------------------------------------------
// Criação
// ---------------------------------------------------------------------------

function makeStructure(spec: StructureSpec): Structure {
  const buildTime = spec.buildTime ?? 0;
  const underConstruction = buildTime > 0;
  return {
    id: spec.id,
    kind: spec.kind,
    side: spec.side,
    name: spec.name,
    x: spec.x,
    y: spec.y,
    radius: spec.radius,
    hp: underConstruction ? Math.max(1, Math.round(spec.hp * 0.15)) : spec.hp,
    maxHp: spec.hp,
    dmg: spec.dmg,
    range: spec.range,
    cooldown: spec.cooldown,
    readyIn: 0,
    targets: spec.targets,
    alive: true,
    underConstruction,
    buildTime,
    buildProgress: underConstruction ? 0 : 100,
    aim: HOME_AIM[spec.side],
    recoil: 0,
    ...(spec.captiveSide ? { captiveSide: spec.captiveSide } : {}),
  };
}

export function createBattle(config: BattleConfig): BattleState {
  const blue = makeSide("blue", config.blue, config);
  const red = makeSide("red", config.red, config);
  // A arena de catálogo é um TEMPLATE ESTÁTICO compartilhado por referência. Clonar
  // aqui garante que cada partida tenha o próprio estado: sem isso, um ponto de
  // controle capturado ou uma barricada de uma batalha vazariam para as seguintes
  // (o mesmo objeto de arena é reutilizado em todas as partidas do mesmo terreno).
  const arena = cloneArena(config.arena);
  // PONTES CONSTRUÍVEIS: cada tabuleiro do template vira um canteiro que começa
  // INTRANSITÁVEL. O retângulo só volta para `water[].bridges` quando a obra
  // termina — até lá a água bloqueia qualquer cruzamento terrestre.
  const bridgeSites: BridgeSite[] = [];
  // MISSÕES OPERACIONAIS SÃO DE DEFESA: o objetivo é SEGURAR um ponto, não
  // manobrar entre módulos. Com os rios fechados, o invasor cruzava uma ponte
  // enquanto o defensor precisava de três — a janela de 45 s caía antes da
  // resposta chegar. Nessas missões as pontes já vêm transitáveis.
  const operationalMission = config.operationalTarget !== undefined;
  // CAMPANHA: os mapas de módulo já trazem as pontes prontas — a geografia tem que
  // ser atravessável desde o primeiro minuto. O canteiro de obra continua existindo
  // para as arenas de travessia (arena-rio) e para missões operacionais.
  const prebuiltBridges = arena.bridgesPrebuilt === true;
  arena.water?.forEach((w, bandIndex) => {
    if (operationalMission || prebuiltBridges) return;
    w.bridges.forEach((b, bridgeIndex) => {
      bridgeSites.push({
        id: `br${bandIndex}-${bridgeIndex}`,
        bandIndex,
        bridgeIndex,
        x: b.x + b.w / 2,
        y: b.y + b.h / 2,
        w: b.w,
        h: b.h,
        buildTime: 45,
        progress: 0,
        built: false,
      });
    });
    w.bridges = [];
  });
  const battleConfig: BattleConfig = { ...config, arena };
  const structures = arena.structures.map(makeStructure);
  if (arena.baseHp) {
    for (const s of structures) {
      if (s.kind !== "base-principal") continue;
      s.hp = arena.baseHp;
      s.maxHp = arena.baseHp;
    }
  }
  const state: BattleState = {
    config: battleConfig,
    t: 0,
    phase: "mobilizacao",
    running: true,
    blue,
    red,
    zones: [],
    structures,
    territories: arena.territories.map((t) => ({
      ...t,
      progress: { ...t.progress },
      ...(t.village ? { village: { ...t.village, progress: 0 } } : {}),
    })),
    ...(bridgeSites.length > 0 ? { bridges: bridgeSites } : {}),
    projectiles: [],
    effects: [],
    pendingOrders: [],
    log: [],
    outcome: null,
    reason: "",
    nextId: 1,
    fxSeq: 1,
    aiTimer: 0,
    tick: 0,
    rng: config.seed >>> 0,
    holds: {},
    heroes: { blue: { state: "livre" }, red: { state: "livre" } },
  };
  initHeroes(state);
  initPrize(state);
  return state;
}

// ---------------------------------------------------------------------------
// Carta nova do adversário (objetivo de captura)
// ---------------------------------------------------------------------------
//
// A CARTA NOVA da operação entra no BARALHO DO INIMIGO e é jogada pela IA como qualquer
// outra carta — nada de comboio decorativo parado no meio do campo. A unidade que a
// porta é o ALVO DE CAPTURA: o jogador envia uma tropa com a ordem "capturar" e, se
// conseguir prender e trazer o cativo de volta à base, a carta entra no arsenal.
const CAPTURE_CHARGE_SECONDS = 3; // tempo de carga da prisão sobre o alvo (perto)
const CAPTURE_GRAB_RANGE = 4; // distância em que a tropa de assalto encosta e prende
const PRISON_CAR_SPEED = 4.6;
const PRISON_CAR_HP = 900;
// Carta interna do PORTADOR da carta nova (comboio do adversário). Não é carta de baralho:
// o motor a instancia em initPrize e a unidade que a porta vira alvo de captura.
const PRIZE_CARRIER_CARD = "prize-carrier";

/** Unidade viva que porta a carta nova do adversário (alvo de captura), se houver. */
export function prizeCarrier(state: BattleState): BattleUnit | null {
  const id = state.prize?.unitId;
  if (!id) return null;
  const u = state.red.units.find((x) => x.id === id && x.alive);
  return u ?? null;
}

/** Carta nova ainda em jogo e capturável (nem capturada nem perdida). */
export function prizeAvailable(state: BattleState): boolean {
  const prize = state.prize;
  return Boolean(prize && !prize.captured && !prize.lost && prize.unitId);
}

// ---------------------------------------------------------------------------
// Prisão: carregar a carga e conduzir o cativo
// ---------------------------------------------------------------------------

// A unidade pode PRENDER? Infantaria de assalto e fuzileiros têm a capacidade; o resto
// abate à distância e não prende. É capacidade de tropa, não um botão decorativo.
function canCaptureUnit(u: BattleUnit): boolean {
  return u.canCapture === true;
}

// Inicia a carga sobre o alvo designado (unidade marcada como captureTarget). O alvo é
// o chanceler adversário ou a unidade que porta a carta nova.
export function startCapture(
  state: BattleState,
  side: Side,
  unitIds: string[],
  targetUnitId: string,
): boolean {
  const cfg = side === "blue" ? state.blue : state.red;
  const foe = other(side);
  const foeCfg = foe === "blue" ? state.blue : state.red;
  const target = foeCfg.units.find((u) => u.id === targetUnitId && u.alive);
  if (!target || !target.captureTarget) return false;
  let n = 0;
  for (const id of unitIds) {
    const u = cfg.units.find((x) => x.id === id && x.alive && !x.hero);
    if (!u) continue;
    u.order = "capturar";
    u.captureOrder = true;
    u.captureTargetId = targetUnitId;
    u.targetId = targetUnitId;
    u.captureCharge = 0;
    delete u.goalX;
    delete u.goalY;
    delete u.attackStructureId;
    delete u.attackTerritoryId;
    n += 1;
  }
  if (n > 0)
    pushLog(state, side, "ordem", `${cfg.countryName} envia ${n} unidade(s) para capturar o alvo.`);
  return n > 0;
}

// Progresso da carga sobre o alvo, por lado (para o HUD e a leitura da IA).
export function captureProgress(state: BattleState, side: Side): number {
  const cfg = side === "blue" ? state.blue : state.red;
  let best = 0;
  for (const u of cfg.units) {
    if (u.alive && u.captureOrder && (u.captureCharge ?? 0) > best) best = u.captureCharge ?? 0;
  }
  return best;
}

// Limpa as ordens de captura que perderam o alvo (morreu, foi capturado ou a carta
// acabou). Sem isso a tropa ficaria parada perseguindo algo inexistente.
function clearDeadCaptureOrders(state: BattleState): void {
  for (const side of ["blue", "red"] as Side[]) {
    const cfg = side === "blue" ? state.blue : state.red;
    const foe = other(side);
    const foeCfg = foe === "blue" ? state.blue : state.red;
    for (const u of cfg.units) {
      if (!u.alive || !u.captureOrder) continue;
      const t = foeCfg.units.find((x) => x.id === u.captureTargetId && x.alive);
      if (!t || !t.captureTarget) {
        u.captureOrder = false;
        delete u.captureTargetId;
        u.captureCharge = 0;
        if (u.order === "capturar") u.order = "avancar";
      }
    }
  }
}

// Conclui a captura: remove o alvo do campo e cria o CARRO-PRISÃO que conduz o cativo
// de volta à base de quem capturou. Se o alvo for o chanceler, o lado adversário fica
// sem comandante (derrota); se for a carta, ela só é garantida ao chegar à base.
function completeCapture(state: BattleState, side: Side, target: BattleUnit): void {
  const captorCfg = side === "blue" ? state.blue : state.red;
  const captiveSide = target.side;
  const kind: PrisonCarState["captiveKind"] = target.hero ? "chanceler" : "carta";
  const cardId = target.hero ? undefined : target.cardId;
  target.alive = false; // sai do campo: agora vai dentro do carro-prisão

  if (target.hero) {
    state.heroes[captiveSide] = { state: "preso", captured: true };
  } else if (cardId) {
    const p = state.prize;
    if (p && p.unitId === target.id) {
      delete p.unitId;
      p.captured = true;
    }
  }

  const home = state.structures.find(
    (s) => s.alive && s.side === side && s.kind === "base-principal",
  );
  const car: BattleUnit = {
    id: `car${state.nextId++}`,
    side,
    cardId: "carro-prisao",
    name: "Carro-Prisão",
    short: "PRIS",
    category: "blindado",
    model: "carro-prisao",
    weapon: { kind: "fuzil", projectileSpeed: 0, splash: 0, arc: false, homing: false, muzzle: 0 },
    builder: false,
    x: target.x,
    y: target.y,
    hp: PRISON_CAR_HP,
    maxHp: PRISON_CAR_HP,
    dmg: 0,
    speed: PRISON_CAR_SPEED,
    range: 0,
    cooldown: 1,
    readyIn: 0,
    radius: 2.6,
    targets: "terra",
    domain: "terra",
    order: "avancar",
    groupId: `car${state.nextId}`,
    aim: HOME_AIM[side],
    heading: HOME_AIM[side],
    recoil: 0,
    alive: true,
    engaged: false,
    smoke: 0,
    jammed: 0,
    revealed: 0,
    seen: { blue: false, red: false },
    heal: 0,
    level: 1,
    armor: 0,
    hitFlash: 0,
    wear: 0,
    prisonCar: true,
  };
  if (home) {
    car.goalX = home.x;
    car.goalY = home.y;
  }
  captorCfg.units.push(car);
  state.prisonCars = state.prisonCars ?? [];
  state.prisonCars.push({
    id: car.id,
    side,
    captiveSide,
    captiveKind: kind,
    ...(cardId ? { captiveCardId: cardId } : {}),
    captured: false,
    lost: false,
    x: car.x,
    y: car.y,
  });
  pushLog(
    state,
    side,
    "captura",
    kind === "chanceler"
      ? "Chanceler adversário capturado! Conduza o carro-prisão até a base."
      : `Carta ${cardId} capturada! Conduza o carro-prisão até a base.`,
  );
}

// Atualiza a carga das ordens de captura. Longe, a tropa atira (o combate normal cuida
// disso); perto, inicia a carga; completada a carga, prende o alvo.
function updateCaptureOrders(state: BattleState, dt: number): void {
  for (const side of ["blue", "red"] as Side[]) {
    const cfg = side === "blue" ? state.blue : state.red;
    const foe = other(side);
    const foeCfg = foe === "blue" ? state.blue : state.red;
    for (const u of cfg.units) {
      if (!u.alive || !u.captureOrder) continue;
      const target = foeCfg.units.find((x) => x.id === u.captureTargetId && x.alive);
      if (!target) continue;
      const d = dist(u.x, u.y, target.x, target.y);
      const canGrab = canCaptureUnit(u);
      const grabbing = canGrab && d <= u.radius + target.radius + CAPTURE_GRAB_RANGE;
      if (!grabbing) {
        // Longe (ou sem capacidade de prender): a carga não avança; a tropa atira.
        u.captureCharge = 0;
        continue;
      }
      // Encostou: carrega a prisão sobre o alvo.
      u.captureCharge = Math.min(100, (u.captureCharge ?? 0) + (100 / CAPTURE_CHARGE_SECONDS) * dt);
      if ((u.captureCharge ?? 0) >= 100) {
        completeCapture(state, side, target);
        for (const a of cfg.units) {
          if (a.captureTargetId === target.id) {
            a.captureOrder = false;
            delete a.captureTargetId;
            a.captureCharge = 0;
            if (a.order === "capturar") a.order = "avancar";
          }
        }
        break;
      }
    }
  }
}

// Move os carros-prisão rumo à base aliada. Ao chegar, confirma a captura (a carta é
// garantida; o chanceler já saiu de campo no momento da prisão).
function updatePrisonCars(state: BattleState, _dt: number): void {
  const cars = state.prisonCars;
  if (!cars || cars.length === 0) return;
  for (const rec of cars) {
    if (rec.captured || rec.lost) continue;
    const car = (rec.side === "blue" ? state.blue : state.red).units.find(
      (u) => u.id === rec.id && u.alive,
    );
    if (!car) {
      rec.lost = true;
      if (rec.captiveKind === "carta") {
        const p = state.prize;
        if (p && !p.extracted) p.lost = true;
        pushLog(
          state,
          "sistema",
          "evento",
          "Carro-prisão destruído: o cativo escapou com a carta.",
        );
      } else if (state.heroes[rec.captiveSide].state === "preso") {
        // O chanceler cativo escapa e volta a campo livre (a captura falhou).
        spawnChancellor(state, rec.captiveSide, rec.x, rec.y);
        pushLog(state, "sistema", "evento", "Carro-prisão destruído: o chanceler escapou!");
      }
      continue;
    }
    rec.x = car.x;
    rec.y = car.y;
    const home = state.structures.find(
      (s) => s.alive && s.side === rec.side && s.kind === "base-principal",
    );
    if (!home) continue;
    car.goalX = home.x;
    car.goalY = home.y;
    if (dist(car.x, car.y, home.x, home.y) <= home.radius + car.radius + 4) {
      rec.captured = true;
      car.alive = false; // entregue: o carro sai do campo com o cativo
      if (rec.captiveKind === "carta") {
        const p = state.prize;
        if (p) p.extracted = true;
        pushLog(
          state,
          rec.side,
          "captura",
          `Carta ${rec.captiveCardId} entregue na base: garantida.`,
        );
      } else {
        pushLog(
          state,
          rec.side,
          "captura",
          "Chanceler adversário entregue na base: cativeiro confirmado.",
        );
        // Conduzir o chefe de Estado adversário à própria base confirma o cativeiro. A
        // sorte da partida sai do MODO da batalha: no "capturar" isso é a vitória; no
        // "defender" é a derrota (perdemos o nosso chefe).
        resolveChancellorOutcome(state);
      }
    }
  }
}

// Carta nova abatida em campo (morreu por fogo, não por captura): perde-se a chance.
function updatePrize(state: BattleState): void {
  const p = state.prize;
  if (!p || p.captured || p.lost || !p.unitId) return;
  const carrier = state.red.units.find((u) => u.id === p.unitId && u.alive);
  if (!carrier) {
    p.lost = true;
    pushLog(
      state,
      "sistema",
      "evento",
      `A unidade com a carta ${p.cardId} foi abatida: carta perdida.`,
    );
  }
}
// ---------------------------------------------------------------------------
// Chanceleres e prisões
// ---------------------------------------------------------------------------
//
// O CHANCELER é o herói de cada lado: uma unidade única, controlada pelo jogador, que
// decide a guerra. Ele pode começar LIVRE em campo ou PRESO numa instalação inimiga —
// nesse caso só entra no jogo quando a prisão é destruída (resgate). Eliminar o
// chanceler adversário vence; perder o seu é a derrota.

export const HERO_CARD = "hero-chanceler";

/** true quando o lado ainda tem um chanceler em jogo ou vivo (livre/preso). */
export function sideHasChancellor(state: BattleState, side: Side): boolean {
  return state.heroes[side].state !== "morto";
}

function spawnChancellor(
  state: BattleState,
  side: Side,
  x: number,
  y: number,
  initial: HeroStatus["state"] = "livre",
): BattleUnit {
  const cfg = side === "blue" ? state.blue : state.red;
  const persona = chancellorPersona(cfg.countryId, cfg.countryName);
  // O NOSSO chanceler carrega a identidade criada na campanha e o bônus do equipamento;
  // o adversário usa a persona fixa do país. Os bônus entram nos atributos da unidade —
  // é o que faz "ganhar equipamento" valer em campo, e não só na ficha.
  const loadout = cfg.hero;
  const u = spawnUnit(state, side, HERO_CARD, x, y, {
    name: loadout?.name ?? persona.name,
    groupId: `hero-${side}`,
  });
  if (loadout?.mods) {
    const mods = loadout.mods;
    u.maxHp = Math.max(1, Math.round(u.maxHp + (mods.hp ?? 0)));
    u.hp = u.maxHp;
    u.dmg = Math.max(1, Math.round((u.dmg + (mods.dmg ?? 0)) * 10) / 10);
    u.speed = Math.max(0.5, Math.round((u.speed + (mods.speed ?? 0)) * 100) / 100);
    u.range = Math.max(1, Math.round((u.range + (mods.range ?? 0)) * 100) / 100);
    u.cooldown = Math.max(0.2, Math.round((u.cooldown + (mods.cooldown ?? 0)) * 100) / 100);
    if (mods.projectileSpeed && u.weapon.projectileSpeed) {
      u.weapon = {
        ...u.weapon,
        projectileSpeed: u.weapon.projectileSpeed + mods.projectileSpeed,
      };
    }
  }
  u.hero = true;
  u.heroWeaponId = "fuzil";
  u.heroGrenadeCd = 0;
  // O chanceler NÃO avança sozinho: fica onde está até receber ordem explícita.
  u.order = "manter";
  cfg.units.push(u);
  state.heroes[side] = { state: initial, unitId: u.id };
  equipChancellorWeapon(state, side, u.id, "fuzil");
  u.readyIn = 0;
  const armed = loadout?.weaponName ? ` com ${loadout.weaponName}` : "";
  pushLog(state, side, "evento", `${u.name} entrou em campo${armed}.`);
  return u;
}

// ARSENAL DO CHANCELER: troca a arma em campo. Os bônus de equipamento do loadout
// continuam valendo por cima do perfil — senão trocar de arma apagaria a progressão.
export function equipChancellorWeapon(
  state: BattleState,
  side: Side,
  unitId: string,
  weaponId: string,
): boolean {
  const cfg = side === "blue" ? state.blue : state.red;
  const u = cfg.units.find((x) => x.id === unitId && x.alive && x.hero);
  if (!u) return false;
  const profile = chancellorWeaponById(weaponId);
  const mods = cfg.hero?.mods;
  u.heroWeaponId = profile.id;
  u.dmg = Math.max(1, Math.round((profile.dmg + (mods?.dmg ?? 0)) * 10) / 10);
  u.range = Math.max(1, Math.round((profile.range + (mods?.range ?? 0)) * 100) / 100);
  u.cooldown = Math.max(0.2, Math.round((profile.cooldown + (mods?.cooldown ?? 0)) * 100) / 100);
  u.weapon = {
    ...profile.weapon,
    ...(mods?.projectileSpeed
      ? { projectileSpeed: profile.weapon.projectileSpeed + mods.projectileSpeed }
      : {}),
  };
  // Trocar de arma não é um clique grátis: o chanceler perde o instante de mira.
  u.readyIn = Math.max(u.readyIn, 0.35);
  return true;
}

// GRANADA DE MÃO: dano em área com alcance curto e recarga longa. A ação é do jogador
// (clique no mapa) e da IA (quando encontra um aglomerado). O dano é real no motor.
export function throwHeroGrenade(
  state: BattleState,
  side: Side,
  unitId: string,
  x: number,
  y: number,
): ActionResult {
  if (!state.running) return { ok: false, error: "A partida terminou." };
  const cfg = side === "blue" ? state.blue : state.red;
  const hero = cfg.units.find((u) => u.id === unitId && u.alive && u.hero);
  if (!hero) return { ok: false, error: "Chanceler fora de campo." };
  if ((hero.heroGrenadeCd ?? 0) > 0) {
    return { ok: false, error: `Granada recarregando (${Math.ceil(hero.heroGrenadeCd!)}s).` };
  }
  if (dist(hero.x, hero.y, x, y) > HERO_GRENADE.range) {
    return { ok: false, error: "Alvo fora do alcance da granada." };
  }
  hero.heroGrenadeCd = HERO_GRENADE.cooldown;
  hero.aim = Math.atan2(y - hero.y, x - hero.x);
  addEffect(state, "explosion", x, y, HERO_GRENADE.radius);
  addEffect(state, "smoke", x, y, HERO_GRENADE.radius * 0.9);
  const foes = side === "blue" ? state.red : state.blue;
  for (const e of foes.units) {
    if (!e.alive) continue;
    if (dist(e.x, e.y, x, y) > HERO_GRENADE.radius + e.radius) continue;
    damageUnit(state, e, HERO_GRENADE.damage, hero, hero.dmgVs);
    e.suppressed = Math.max(e.suppressed ?? 0, 1.2);
  }
  for (const s of state.structures) {
    if (!s.alive || s.side === side) continue;
    if (dist(s.x, s.y, x, y) > HERO_GRENADE.radius + s.radius) continue;
    damageStructure(state, s, HERO_GRENADE.damage * 0.7, hero);
  }
  pushLog(state, side, "evento", `${hero.name} lança uma granada.`);
  return { ok: true };
}

// Cria os chanceleres conforme o cenário: LIVRE (em campo desde o início) ou PRESO
// (dentro de uma prisão do adversário, que precisa ser destruída para libertá-lo).
function initHeroes(state: BattleState): void {
  const setups = state.config.heroSetup;
  // Sem cenário de herói, a batalha não tem chanceler: as regras antigas valem (base
  // principal). O chanceler é um OBJETIVO de missão, definido pelo cenário da operação.
  if (!setups || setups.length === 0) return;
  for (const setup of setups) {
    if (setup.status === "livre") {
      spawnChancellor(state, setup.side, setup.x, setup.y);
    } else {
      // Preso: a prisão pertence ao ADVERSÁRIO e mantém o chanceler cativo.
      const owner = other(setup.side);
      const captiveCfg = setup.side === "blue" ? state.blue : state.red;
      const spec: StructureSpec = {
        id: `prisao-${setup.side}`,
        kind: "prisao",
        side: owner,
        name: `Prisão · ${captiveCfg.countryName}`,
        x: setup.x,
        y: setup.y,
        radius: 4.6,
        hp: 1600,
        dmg: 0,
        range: 0,
        cooldown: 2,
        targets: "terra",
        captiveSide: setup.side,
      };
      const prison = makeStructure(spec);
      prison.captiveSide = setup.side;
      state.structures.push(prison);
      state.heroes[setup.side] = { state: "preso", prisonId: prison.id };
      pushLog(
        state,
        owner,
        "evento",
        `Chanceler ${captiveCfg.countryName} mantido preso em ${prison.name}.`,
      );
    }
  }
}

// Destruiu a prisão: liberta o chanceler cativo, que nasce em campo ao lado. Ele sai
// FUGINDO — recém-solto e ainda em território hostil. Só vence quem o trouxer de volta
// para o próprio território (aí sim "seguro").
function liberatePrison(state: BattleState, prison: Structure, liberator: BattleUnit | null): void {
  const captive = prison.captiveSide;
  if (!captive) return;
  const st = state.heroes[captive];
  if (st.state !== "preso") return;
  const cfg = captive === "blue" ? state.blue : state.red;
  const home = inFriendlyTerritory(state, captive, prison.x, prison.y);
  const hero = spawnChancellor(state, captive, prison.x, prison.y + 2, home ? "seguro" : "fugindo");
  pushLog(state, captive, "evento", `Chanceler ${cfg.countryName} foi resgatado!`);
  if (home) return;

  // ESCOLTA AUTOMÁTICA: quem derrubou a prisão passa a escoltar o resgatado — junto com
  // a tropa aliada que está na área do resgate. A extração começa imediatamente, sem
  // precisar de uma segunda ordem do jogador.
  const escorts = new Set<BattleUnit>();
  if (liberator && liberator.alive && liberator.side === captive && !liberator.hero)
    escorts.add(liberator);
  for (const u of cfg.units) {
    if (!u.alive || u.hero || u.escortId) continue;
    if (dist(u.x, u.y, prison.x, prison.y) <= RESCUE_ESCORT_RADIUS) escorts.add(u);
  }
  for (const u of escorts) {
    u.escortId = hero.id;
    u.order = "avancar";
    delete u.goalX;
    delete u.goalY;
    delete u.attackStructureId;
    delete u.attackTerritoryId;
    delete u.targetId;
  }
  pushLog(
    state,
    captive,
    "evento",
    escorts.size > 0
      ? `${escorts.size} unidade(s) formaram a escolta automática do chanceler ${cfg.countryName}.`
      : `Escolte o chanceler ${cfg.countryName} de volta ao território controlado.`,
  );
}

// Morreu um chanceler. Quem perde o chefe perde a guerra — para os DOIS lados. A partida
// encerra na hora: o posto de comando não se reagrupa.
function heroDied(state: BattleState, unit: BattleUnit): void {
  const side = unit.side;
  const cfg = side === "blue" ? state.blue : state.red;
  state.heroes[side] = { state: "morto", unitId: unit.id };
  pushLog(state, other(side), "evento", `Chanceler ${cfg.countryName} foi eliminado.`);
  resolveChancellorOutcome(state);
}

// O chanceler do lado saiu de combate? "morto" sempre conta. "preso" só conta quando foi
// CAPTURADO em campo (levado pelo carro-prisão): aí o chefe está nas mãos do adversário e
// a guerra acabou para ele. Um chanceler apenas detido numa prisão inicial ainda pode ser
// resgatado — não encerra a partida sozinho.
function heroOutOfAction(state: BattleState, side: Side): boolean {
  const st = state.heroes[side].state;
  return st === "morto" || (st === "preso" && state.heroes[side].captured === true);
}

// Resolve a partida pela sorte dos chanceleres: perder o nosso é derrota, neutralizar o
// adversário é vitória. Devolve true se encerrou.
function resolveChancellorOutcome(state: BattleState): boolean {
  if (!state.running) return true;
  if (state.config.heroDecisive !== true) return false;
  // Janela de resistência: um chanceler pode cair cedo, mas a guerra não termina no
  // primeiro minuto. Isso dá tempo para o jogador reagir e evita partidas de 30 s.
  if (state.t < (state.config.heroGraceSeconds ?? 0)) return false;
  // Os chanceleres são decisivos: o primeiro que sai de ação encerra a guerra. Um lado
  // sem herói no cenário permanece "livre" e nunca dispara esta checagem.
  if (heroOutOfAction(state, "blue")) {
    finish(state, "derrota", "Seu chanceler foi neutralizado — a guerra está perdida.");
    return true;
  }
  if (heroOutOfAction(state, "red")) {
    finish(state, "vitoria", "Chanceler adversário neutralizado — a guerra está vencida.");
    return true;
  }
  return false;
}

// O ponto está em território CONTROLADO pelo lado? Vale a zona de desdobramento, um
// território conquistado no raio, ou a proximidade de uma base aliada (principal ou
// avançada operacional).
function inFriendlyTerritory(state: BattleState, side: Side, x: number, y: number): boolean {
  const zone = state.config.arena.deployZone[side];
  if (x >= zone.x && x <= zone.x + zone.w && y >= zone.y && y <= zone.y + zone.h) return true;
  for (const t of state.territories) {
    if (t.owner === side && dist(x, y, t.x, t.y) <= t.radius + 2) return true;
  }
  for (const s of state.structures) {
    if (!s.alive || s.side !== side) continue;
    const isBase =
      s.kind === "base-principal" || (s.kind === "base-avancada" && !s.underConstruction);
    if (isBase && dist(x, y, s.x, s.y) <= s.radius + 6) return true;
  }
  return false;
}

// Posto de comando: o fundo da própria base, recuado do front (onde o chanceler nasce e
// reagrupa). Mesma lógica de recuo usada no posicionamento inicial das missões.
function heroHome(state: BattleState, side: Side): { x: number; y: number } | null {
  const own = state.structures.find(
    (s) => s.side === side && s.kind === "base-principal" && s.alive,
  );
  if (!own) return null;
  const foe = state.structures.find((s) => s.side === other(side) && s.kind === "base-principal");
  const midX = (own.x + (foe?.x ?? own.x + 1)) / 2;
  const f = own.x < midX ? -1 : 1;
  return { x: own.x + f * own.radius * 0.5, y: own.y };
}

// Atualiza o estado dos chanceleres a cada passo: um chanceler FUGINDO corre sozinho
// para a base aliada mais próxima e, ao alcançar território controlado, fica SEGURO —
// é a "extração" que habilita a vitória. Também reavalia a vitória quando ele chega.
function updateHeroes(state: BattleState): void {
  for (const side of ["blue", "red"] as Side[]) {
    const st = state.heroes[side];
    if (st.state !== "fugindo" || !st.unitId) continue;
    const cfg = side === "blue" ? state.blue : state.red;
    const hero = cfg.units.find((u) => u.id === st.unitId && u.alive);
    if (!hero) continue;
    if (inFriendlyTerritory(state, side, hero.x, hero.y)) {
      state.heroes[side] = { state: "seguro", unitId: hero.id };
      pushLog(state, side, "evento", `Chanceler ${cfg.countryName} alcançou território seguro.`);
      continue;
    }
    // Fuga automática: o chanceler ESCOLHE A ROTA mais segura até o território aliado
    // (não a mais curta), desviando dos bolsões de inimigos no caminho.
    const goal = heroEscapeGoal(state, side, hero);
    hero.goalX = goal.x;
    hero.goalY = goal.y;
    hero.holdAtGoal = true;
    hero.order = "avancar";
  }
}

// Ameaça inimiga num ponto: soma ponderada das unidades adversárias por perto (as mais
// próximas e mais letais pesam mais). Usada para avaliar rotas de fuga.
function threatAt(state: BattleState, side: Side, x: number, y: number): number {
  const enemy = other(side);
  const cfg = enemy === "blue" ? state.blue : state.red;
  let t = 0;
  for (const e of cfg.units) {
    if (!e.alive) continue;
    const d = dist(x, y, e.x, e.y);
    if (d >= HERO_THREAT_RADIUS) continue;
    t += (1 - d / HERO_THREAT_RADIUS) * (1 + e.dmg / 40);
  }
  return t;
}

// ROTA DE FUGA: escolhe o destino que minimiza risco + distância. Os candidatos são as
// bases e territórios aliados (âncoras seguras); a rota de cada um é amostrada em passos
// e penalizada pela ameaça inimiga ao longo do caminho. Se o caminho direto passa por um
// bolsão de inimigos, um ponto de contorno lateral vence — o chanceler dá a volta.
function heroEscapeGoal(
  state: BattleState,
  side: Side,
  hero: BattleUnit,
): { x: number; y: number } {
  const anchors: { x: number; y: number }[] = [];
  // Só contam âncoras que REALMENTE tornam o chanceler seguro (`inFriendlyTerritory`):
  // bases aliadas e territórios conquistados. As TORRES não contam lá — elegê-las aqui
  // fazia o chanceler correr até uma torre e orbitá-la para sempre, sem nunca ficar seguro.
  for (const s of state.structures) {
    if (!s.alive || s.side !== side || s.kind === "prisao") continue;
    if (s.kind === "base-principal" || s.kind === "base-avancada") {
      if (s.kind === "base-avancada" && s.underConstruction) continue;
      anchors.push({ x: s.x, y: s.y });
    }
  }
  for (const t of state.territories) {
    if (t.owner === side) anchors.push({ x: t.x, y: t.y });
  }
  if (anchors.length === 0) {
    const zone = state.config.arena.deployZone[side];
    return { x: zone.x + zone.w / 2, y: zone.y + zone.h / 2 };
  }

  // Só as âncoras mais próximas importam para a fuga: cortar o resto mantém o cálculo
  // barato (isto roda a cada quadro para cada chanceler em fuga).
  const near = anchors
    .slice()
    .sort((a, b) => dist(hero.x, hero.y, a.x, a.y) - dist(hero.x, hero.y, b.x, b.y))
    .slice(0, 5);

  const routeCost = (to: { x: number; y: number }): number => {
    const steps = 6;
    let threat = 0;
    for (let i = 1; i <= steps; i++) {
      const p = i / steps;
      threat += threatAt(state, side, hero.x + (to.x - hero.x) * p, hero.y + (to.y - hero.y) * p);
    }
    const length = dist(hero.x, hero.y, to.x, to.y);
    return threat * 1.6 + length * 0.25;
  };

  let best = near[0]!;
  let bestCost = Infinity;
  for (const a of near) {
    const c = routeCost(a);
    if (c < bestCost) {
      bestCost = c;
      best = a;
    }
  }

  // Contorno local: se o trecho imediato até o destino ainda é perigoso, testa desvios
  // laterais (±45°/±90°) e segue o mais seguro — a rota deixa de ser uma linha reta.
  const direct = Math.atan2(best.y - hero.y, best.x - hero.x);
  const here = threatAt(state, side, hero.x, hero.y);
  const ahead = threatAt(state, side, hero.x + Math.cos(direct) * 8, hero.y + Math.sin(direct) * 8);
  if (ahead > here && ahead > 0.4) {
    let bestAngle = direct;
    let bestAhead = ahead;
    for (const off of [0.7, -0.7, 1.4, -1.4]) {
      const a = direct + off;
      const t = threatAt(state, side, hero.x + Math.cos(a) * 8, hero.y + Math.sin(a) * 8);
      if (t < bestAhead) {
        bestAhead = t;
        bestAngle = a;
      }
    }
    if (bestAngle !== direct) {
      const r = Math.min(dist(hero.x, hero.y, best.x, best.y), 10);
      return {
        x: clamp(hero.x + Math.cos(bestAngle) * r, WORLD_X_MIN, WORLD_X_MAX),
        y: clamp(hero.y + Math.sin(bestAngle) * r, WORLD_Y_MIN, WORLD_Y_MAX),
      };
    }
  }
  return best;
}

// Cópia profunda da arena: listas e objetos internos deixam de ser compartilhados
// entre partidas. O config original nunca é mutado pelo motor.
export function cloneArena(arena: Arena): Arena {
  return {
    ...arena,
    controlPoints: arena.controlPoints.map((p) => ({
      ...p,
      owner: "neutro",
      progress: { blue: 0, red: 0 },
    })),
    territories: arena.territories.map((t) => ({
      ...t,
      owner: "neutro",
      progress: { blue: 0, red: 0 },
      ...(t.village ? { village: { ...t.village, progress: 0 } } : {}),
    })),
    structures: arena.structures.map((s) => ({ ...s })),
    obstacles: arena.obstacles.map((o) => ({ ...o })),
    routes: arena.routes.map((r) => ({ ...r })),
    // FAIXAS D'ÁGUA e ESTRADAS precisam de cópia PROFUNDA: o motor move os
    // retângulos de `water[].bridges` para `state.bridges` e esvazia a lista —
    // sem clonar, a segunda batalha criada do mesmo config herdava os rios já
    // "consumidos" (sem canteiros) e divergia do lockstep do PvP.
    water: (arena.water ?? []).map((w) => ({
      ...w,
      from: [...w.from] as [number, number],
      to: [...w.to] as [number, number],
      bridges: w.bridges.map((b) => ({ ...b })),
    })),
    roads: (arena.roads ?? []).map((r) => ({
      ...r,
      points: r.points.map((p) => [...p] as [number, number]),
    })),
    frontiers: (arena.frontiers ?? []).map((f) => ({ ...f })),
    deployZone: { blue: { ...arena.deployZone.blue }, red: { ...arena.deployZone.red } },
  };
}

function makeSide(side: Side, cfg: SideConfig, config: BattleConfig): SideState {
  const troopRules = config.troopRules ?? false;
  const troopPool = config.troopPool ?? TROOP_POOL;
  // Baralho EQUIPADO (1 a 8 cartas), na ordem exata escolhida pelo jogador. Sem mão
  // rotativa: todas as cartas ficam disponíveis e a posição é fixa. O freio contra o
  // spam é a RECARGA por carta (Sov finito é o limite de longo prazo).
  const deck = cfg.deck.slice(0, MAX_DECK);
  const hand = deck.map((cardId) => ({ cardId, ready: true, readyIn: 0 }));
  const queue: string[] = [];
  // A dificuldade é uma alavanca ECONÔMICA além da velocidade de decisão: o lado
  // controlado pela IA (vermelho) começa com mais/menos Sov conforme o degrau. Com o
  // recurso finito, isto muda o quão rápido o inimigo pode escalar a ofensiva.
  const diffMult = side === "red" ? (config.aiDifficulty?.commandMult ?? 1) : 1;
  const startSov = Math.max(20, Math.round((cfg.startSov ?? SOV_START) * diffMult));
  return {
    side,
    ...(cfg.hero ? { hero: cfg.hero } : {}),
    countryId: cfg.countryId,
    countryName: cfg.countryName,
    flag: cfg.flag,
    commander: cfg.commander,
    doctrine: cfg.doctrine,
    command: startSov,
    commandMax: startSov,
    regen: 0,
    coins: 0,
    income: 0,
    incomeTimer: 0,
    economyBonus: cfg.economyBonus,
    mods: cfg.mods,
    cardLevels: cfg.cardLevels ?? {},
    deck: { hand, queue, cycle: 0 },
    units: [],
    kills: 0,
    losses: 0,
    structuresDestroyed: 0,
    deployed: 0,
    // Efetivo igual para os dois lados: 50 soldados, nem um a mais para o azul.
    ...(troopRules
      ? { troops: troopPool, troopCap: troopPool }
      : { troops: Number.POSITIVE_INFINITY, troopCap: TROOP_POOL }),
    score: 0,
    prisonersTaken: 0,
    prisonersLost: 0,
    capturedCards: [],
  };
}

// Estado inicial da CARTA NOVA: o adversário entra em campo com um PORTADOR blindado
// (o comboio que traz o protótipo). Ele é uma unidade jogável normal do lado vermelho —
// anda com a própria ofensiva e pode ser abatido (carta perdida) ou capturado e
// conduzido à base azul (carta ganha). Nada de marcador decorativo no chão.
function initPrize(state: BattleState): void {
  const cardId = state.config.prizeCardId;
  if (!cardId) return;
  state.prize = { cardId, captured: false, lost: false, extracted: false };
  const home = state.structures.find(
    (s) => s.side === "red" && s.kind === "base-principal" && s.alive,
  );
  if (!home) return;
  // O comboio sai do fundo da base vermelha, no lado oposto ao campo (noroeste), e
  // AVANÇA na direção do centro — é lá que o jogador o intercepta.
  const mid = state.config.arena.controlPoints.find((p) => p.sector === "central");
  const aim = mid ?? HOME_POINT.blue;
  const dx = aim.x - home.x;
  const dy = aim.y - home.y;
  const len = Math.hypot(dx, dy) || 1;
  const x = home.x + (dx / len) * 35;
  const y = home.y + (dy / len) * 35;
  const u = spawnUnit(state, "red", PRIZE_CARRIER_CARD, x, y, {
    name: "Comboio · Carta Nova",
    groupId: `prize-${state.nextId}`,
  });
  u.hero = false;
  u.captureTarget = true;
  // Fica parado só quando alcança o objetivo (não persegue para dentro da base azul),
  // para dar tempo de armar a captura.
  u.goalX = aim.x;
  u.goalY = aim.y;
  u.holdAtGoal = true;
  u.order = "avancar";
  state.red.units.push(u);
  state.prize.unitId = u.id;
  pushLog(
    state,
    "red",
    "evento",
    `O adversário traz a carta ${cardId} em um comboio. Capture-o e conduza à base.`,
  );
}

// ---------------------------------------------------------------------------
// Custo efetivo de uma carta conforme a doutrina
// ---------------------------------------------------------------------------
export function effectiveCost(card: Card, doctrine: string): number {
  const mod = doctrines[doctrine as keyof typeof doctrines];
  const mult = mod?.costMultiplier[card.category as UnitCategory] ?? 1;
  return Math.max(1, Math.round(card.cost * mult));
}

export function cardCostFor(state: BattleState, side: Side, cardId: string): number {
  const cfg = side === "blue" ? state.blue : state.red;
  return effectiveCost(cardById(cardId), cfg.doctrine);
}

// ---------------------------------------------------------------------------
// Área de operações (SEM zona azul de posicionamento)
// ---------------------------------------------------------------------------
//
// Não existe mais "zona de desdobramento": o mapa inteiro recebe ORDENS. O clique
// no campo define o DESTINO da força, que sempre nasce na Base Principal (ou numa
// base avançada aliada próxima do destino) e caminha fisicamente até lá.

function insideRect(
  z: { x: number; y: number; w: number; h: number },
  x: number,
  y: number,
): boolean {
  return x >= z.x && x <= z.x + z.w && y >= z.y && y <= z.y + z.h;
}

// Mantida apenas para compatibilidade de leitura (missões/testes antigos): uma
// coordenada está "na área inicial" do lado se cair na metade de campo dele.
export function insideDeployZone(state: BattleState, side: Side, x: number, y: number): boolean {
  const z = state.config.arena.deployZone[side];
  if (insideRect(z, x, y)) return true;
  for (const s of state.structures) {
    if (!s.alive || s.side !== side || s.kind !== "base-avancada" || s.underConstruction) continue;
    if (dist(x, y, s.x, s.y) <= s.radius + 6) return true;
  }
  return false;
}

// Regra REAL de aceitação de uma ordem de desdobramento: o motor aceita um destino
// em QUALQUER ponto do teatro (a força nasce na base/avançada aliada mais próxima e
// marcha até lá). A única razão de recusa ligada à posição é o ponto ser inválido.
// `canDeploy` cobre o resto (energia e carta na mão), para a pré-visualização da UI
// nunca divergir do que `deploy` de fato aceita.
export function placementValid(_state: BattleState, _side: Side, x: number, y: number): boolean {
  return (
    Number.isFinite(x) &&
    Number.isFinite(y) &&
    x >= 0 &&
    x <= WORLD_X_MAX + 1 &&
    y >= 0 &&
    y <= WORLD_Y_MAX + 1
  );
}

export function canDeploy(
  state: BattleState,
  side: Side,
  cardId: string,
  x: number,
  y: number,
): boolean {
  if (!placementValid(state, side, x, y)) return false;
  const cfg = side === "blue" ? state.blue : state.red;
  const card = cardById(cardId);
  const noSov = state.config.troopRules ?? false;
  if (!noSov && cfg.command < effectiveCost(card, cfg.doctrine)) return false;
  if (!cfg.deck.hand.some((h) => h.cardId === cardId)) return false;
  // Teto de exército: a carta só entra se a unidade couber no limite do lado.
  if (card.kind === "militar") {
    if (aliveUnits(state, side) + 1 > MAX_UNITS_PER_SIDE) return false;
  }
  return true;
}

/** Unidades vivas de um lado (o teto de exército conta só quem está em campo). */
export function aliveUnits(state: BattleState, side: Side): number {
  const cfg = side === "blue" ? state.blue : state.red;
  let n = 0;
  // Prisioneiros rendidos não contam como força: saíram do combate. O CHANCELER também
  // não conta: é o comandante, não um corpo de tropa — senão ele ocupa uma vaga do teto.
  for (const u of cfg.units)
    if (u.alive && !u.prisonCar && !u.captive && !u.surrendered && !u.hero) n++;
  return n;
}

// ---------------------------------------------------------------------------
// Ordem de força: a carta nasce na base e caminha até o destino clicado
// ---------------------------------------------------------------------------

export interface DeployOrder {
  /** Ponto clicado no mapa (destino da força). */
  x: number;
  y: number;
  /** Alvo explícito do clique, quando o jogador clicou sobre algo do mapa. */
  targetUnitId?: string | undefined;
  targetStructureId?: string | undefined;
  targetTerritoryId?: string | undefined;
  /**
   * Ao alcançar o destino, a força para (posição defensiva) ou retoma o avanço?
   * Padrão `true` (a IA marca o objetivo e segura). Ordens do JOGADOR passam
   * `false`: a força marcha até o ponto e, de lá, volta a caçar o inimigo — em vez
   * de congelar no lugar (era o "as cartas não vão pra luta").
   */
  holdAtArrival?: boolean | undefined;
  /** Origem explícita escolhida pelo jogador (id da estrutura). Sem isto, o motor
   *  escolhe sozinho a base aliada mais próxima do destino (comportamento da IA). */
  originStructureId?: string | undefined;
  /** Lançamento em lote: não inicia a recarga da carta a cada unidade — a recarga é
   *  aplicada uma única vez, no fim do lote (ver `deployRepeat`). */
  skipRecharge?: boolean | undefined;
  /** Grupo compartilhado por todas as unidades do lote (permite reposicioná-las juntas). */
  groupId?: string | undefined;
  /** Rótulo do PELOTÃO ("Tropa A", …) que o jogador vê; dado uma vez por lançamento. */
  groupLabel?: string | undefined;
  /** ESCOLTA: id do chanceler aliado que a força deve acompanhar (cerco de proteção). */
  escortId?: string | undefined;
  /** Deslocamento de FORMAÇÃO aplicado ao nascimento e ao destino (coluna de marcha). */
  offsetX?: number | undefined;
  offsetY?: number | undefined;
}

// Uma base do jogador é um ponto de lançamento válido: a base principal ou uma base
// avançada OPERACIONAL (em obra não conta). A escolha é explícita — o jogador define
// de onde a tropa sai, em vez do motor adivinhar pela proximidade do destino.
export function launchBaseById(state: BattleState, side: Side, id: string): Structure | null {
  const s = state.structures.find((x) => x.id === id && x.alive && x.side === side);
  if (!s) return null;
  if (s.kind === "base-principal") return s;
  if (s.kind === "base-avancada" && !s.underConstruction) return s;
  return null;
}

/** Bases de lançamento do lado, na ordem de conquista (base principal primeiro, depois
 *  as bases avançadas por ordem de criação). A numeração do HUD segue esta lista. */
export function launchBases(state: BattleState, side: Side): Structure[] {
  const base = state.structures.find(
    (s) => s.alive && s.side === side && s.kind === "base-principal",
  );
  const adv = state.structures.filter(
    (s) => s.alive && s.side === side && s.kind === "base-avancada" && !s.underConstruction,
  );
  return base ? [base, ...adv] : adv;
}

export function deploy(
  state: BattleState,
  side: Side,
  cardId: string,
  x: number,
  y: number,
  order: DeployOrder = { x, y },
): boolean {
  return deployOne(state, side, cardId, x, y, order);
}

// Lançamento de UMA unidade. `order.originStructureId`, quando presente, fixa a base de
// origem (escolha do jogador); caso contrário a origem é automática (IA/ordens antigas).
function deployOne(
  state: BattleState,
  side: Side,
  cardId: string,
  x: number,
  y: number,
  order: DeployOrder,
): boolean {
  const cfg = side === "blue" ? state.blue : state.red;
  const card = cardById(cardId);
  const cost = effectiveCost(card, cfg.doctrine);
  const noSov = state.config.troopRules ?? false;
  if (!noSov && cfg.command < cost) return false;
  // O baralho pode ter a MESMA carta em vários espaços (ex.: 8× canhão). Cada lançamento
  // consome um espaço PRONTO; procurar só por `cardId` reaproveitava sempre o primeiro e
  // travava o resto da mão — o lado só conseguia lançar 1 unidade por ciclo.
  const inHand = cfg.deck.hand.find((h) => h.cardId === cardId && h.ready);
  if (!inHand) return false;

  if (card.kind === "militar") {
    // Teto de exército: recusa a carta se as unidades não couberem em campo (uma carta
    // de nível máximo lança 2, então o teto é checado pelo tamanho real da força).
    const forceCount = unitsPerDeploy(cfg.cardLevels?.[cardId] ?? 1);
    if (aliveUnits(state, side) + forceCount > MAX_UNITS_PER_SIDE) return false;
    // EFETIVO: a força custa homens. O tanque custa 4 por unidade, o fuzileiro 10 —
    // material caro gasta Sov, gente gasta soldado. Sem efetivo, a carta não sai.
    const men =
      (MEN_PER_UNIT[card.category] ?? 10) *
      Math.max(1, card.squad?.base ?? 1) *
      Math.max(1, forceCount);
    if (noSov && cfg.troops < men) return false;
    const force = deployForce(state, side, card.id, order);
    if (force === 0) return false;
    if (!noSov) cfg.command -= cost;
    if (noSov) cfg.troops = Math.max(0, cfg.troops - men);
    if (!order.skipRecharge) advanceDeck(cfg, cardId);
    pushLog(
      state,
      side,
      "deploy",
      `${cfg.countryName} envia ${card.name} para o setor ${Math.round(order.x)},${Math.round(order.y)}.`,
    );
    return true;
  }
  if (!applySupport(state, side, card as SupportCard, x, y)) return false;
  if (!noSov) cfg.command -= cost;
  if (!order.skipRecharge) advanceDeck(cfg, cardId);
  pushLog(state, side, "apoio", `${cfg.countryName} emprega ${card.name}.`);
  return true;
}

/**
 * Lança `count` unidades da MESMA carta. A recarga é aplicada UMA única vez, no fim:
 * `deployOne` marca a carta como recarregando logo no primeiro lançamento, então um
 * loop ingênuo pararia em 1 unidade (era o bug do "cliquei 3× e veio 1 soldado").
 * Devolve quantas foram efetivamente criadas.
 */
function deployRepeat(
  state: BattleState,
  side: Side,
  cardId: string,
  x: number,
  y: number,
  count: number,
  order: DeployOrder,
): number {
  const cfg = side === "blue" ? state.blue : state.red;
  const card = cardById(cardId);
  const cost = effectiveCost(card, cfg.doctrine);
  const noSov = state.config.troopRules ?? false;
  let created = 0;
  for (let i = 0; i < count; i++) {
    if (!noSov && cfg.command < cost) break;
    if (!deployOne(state, side, cardId, x, y, { ...order, skipRecharge: true })) break;
    created += 1;
  }
  if (created > 0) advanceDeck(cfg, cardId);
  return created;
}

export interface DeployRequest {
  cardId: string;
  count: number;
}

export interface DeployBatchResult {
  ok: boolean;
  deployed: number;
  spent: number;
  error?: string;
}

/**
 * Envio de uma OPERAÇÃO: várias unidades de várias cartas, todas partindo da MESMA
 * base escolhida pelo jogador, com destino clicado no mapa. Cada unidade continua
 * individual no motor — o lote é só uma facilidade de comando. A cobrança é atômica:
 * o lote inteiro é recusado se faltar Sov, se estourar o teto de exército ou se a
 * origem não for uma base válida do lado. Assim nunca há cobrança parcial nem unidades
 * "fantasma".
 *
 * As forças marcham em COLUNA: cada carta recebe um deslocamento perpendicular à
 * linha de avanço (blindados à frente no centro, infantaria nos flancos, apoio na
 * retaguarda), então o combo chega junto e escalonado, não amontoado no mesmo pixel.
 */
export function deployBatch(
  state: BattleState,
  side: Side,
  requests: DeployRequest[],
  order: DeployOrder,
): DeployBatchResult {
  const cfg = side === "blue" ? state.blue : state.red;
  const total = requests.reduce((a, r) => a + Math.max(0, Math.floor(r.count)), 0);
  if (total === 0)
    return { ok: false, deployed: 0, spent: 0, error: "Nenhuma unidade selecionada." };

  const origin = order.originStructureId
    ? launchBaseById(state, side, order.originStructureId)
    : null;
  if (order.originStructureId && !origin)
    return { ok: false, deployed: 0, spent: 0, error: "Origem inválida." };

  // Custo total: preço efetivo de cada carta × quantidade.
  let cost = 0;
  for (const r of requests) {
    const n = Math.max(0, Math.floor(r.count));
    if (n === 0) continue;
    const card = cardById(r.cardId);
    if (!cfg.deck.hand.some((h) => h.cardId === r.cardId))
      return { ok: false, deployed: 0, spent: 0, error: `${card.name} não está equipada.` };
    cost += effectiveCost(card, cfg.doctrine) * n;
  }
  const noSov = state.config.troopRules ?? false;
  if (!noSov && cfg.command < cost)
    return { ok: false, deployed: 0, spent: 0, error: "Sov insuficiente para o envio." };

  // EFETIVO: com a regra de soldados, o envio também GASTA HOMENS. O efetivo é o
  // limite real da partida e é idêntico nos dois lados; o Sov paga o material
  // (apoio, obra), os soldados pagam a guerra.
  const troopRules = state.config.troopRules ?? false;
  const men = requests.reduce((a, r) => {
    const card = cardById(r.cardId);
    if (card.kind !== "militar") return a;
    const force = Math.max(1, unitsPerDeploy(cfg.cardLevels?.[r.cardId] ?? 1));
    return a + (MEN_PER_UNIT[card.category] ?? 10) * force * Math.max(0, Math.floor(r.count));
  }, 0);
  if (troopRules && men > cfg.troops)
    return { ok: false, deployed: 0, spent: 0, error: "Efetivo insuficiente para o envio." };

  const military = requests.reduce(
    (a, r) =>
      a + Math.max(0, Math.floor(r.count)) * (cardById(r.cardId).kind === "militar" ? 1 : 0),
    0,
  );
  if (aliveUnits(state, side) + military > MAX_UNITS_PER_SIDE)
    return { ok: false, deployed: 0, spent: 0, error: "Teto de exército atingido." };

  const groupId = `g${state.nextId}`;
  // O lote INTEIRO é um pelotão: todas as cartas do envio formam uma só "Tropa X" que o
  // jogador nomeia e comanda como bloco.
  const groupLabel = nextPlatoonLabel(state, side);
  // Formação em coluna só faz sentido com uma força COMPOSTA (2+ cartas): aí os
  // blindados vão à frente e a artilharia/apoio atrás. Uma carta sozinha vai reta ao
  // destino, sem deslocamento — nada de "o soldado nasce torto".
  const distinct = new Set(requests.filter((r) => r.count > 0).map((r) => r.cardId));
  const formed = distinct.size > 1;
  // ORDEM DE MARCHA: os mais RESISTENTES vão à frente e os frágeis atrás, protegidos.
  // O tanque puxa a coluna; fuzileiros/artilharia marcham na retaguarda. Empate desfaz-se
  // pela velocidade (mais rápido na frente). Determinístico.
  const depthByCard = new Map<string, number>();
  if (formed) {
    const stats = (id: string): { hp: number; speed: number } => {
      const c = cardById(id);
      return c.kind === "militar" ? { hp: c.hp, speed: c.speed } : { hp: 0, speed: 0 };
    };
    const ordered = [...distinct].sort((a, b) => {
      const ca = stats(a);
      const cb = stats(b);
      if (cb.hp !== ca.hp) return cb.hp - ca.hp;
      return cb.speed - ca.speed;
    });
    ordered.forEach((id, i) => depthByCard.set(id, 8 - i * 5));
  }
  let deployed = 0;
  let spent = 0;
  for (const r of requests) {
    const n = Math.max(0, Math.floor(r.count));
    const offset = formed
      ? formationOffset(state, side, r.cardId, order, groupId, depthByCard)
      : { x: 0, y: 0 };
    const before = deployed;
    const made = deployRepeat(state, side, r.cardId, order.x, order.y, n, {
      ...order,
      groupId,
      groupLabel,
      offsetX: offset.x,
      offsetY: offset.y,
    });
    deployed += made;
    spent += (deployed - before) * effectiveCost(cardById(r.cardId), cfg.doctrine);
  }
  return { ok: deployed > 0, deployed, spent };
}

/**
 * Deslocamento de formação por carta: distribui as forças do lote pela LARGURA do
 * front (perpendicular à linha base→destino) e escalona em PROFUNDIDADE conforme a
 * doutrina de marcha — blindados à frente, infantaria no meio, artilharia/apoio na
 * retaguarda. Assim o combo marcha como uma coluna de batalha escalonada, com quem
 * atira de longe protegido atrás de quem aguenta o tranco. Determinístico.
 */
function formationOffset(
  state: BattleState,
  side: Side,
  cardId: string,
  order: DeployOrder,
  groupId: string,
  depthByCard: Map<string, number>,
): { x: number; y: number } {
  const card = cardById(cardId);
  // Eixo de avanço = da origem (base) ao destino; perpendicular = largura do front.
  const origin = order.originStructureId
    ? launchBaseById(state, side, order.originStructureId)
    : null;
  const from = origin ?? originFor(state, side, order.x, order.y);
  let ax = order.x - from.x;
  let ay = order.y - from.y;
  const len = Math.hypot(ax, ay) || 1;
  ax /= len;
  ay /= len;
  const px = -ay; // perpendicular
  const py = ax;
  // Fila da categoria no lote (0-based): define a posição na largura do front.
  const laneByCategory: Record<string, number> = {
    blindado: 0,
    infantaria: 1,
    artilharia: 2,
    reconhecimento: 3,
    defesa: 4,
    apoio: 5,
  };
  const lane = laneByCategory[card.category] ?? 3;
  const width = (lane - 2) * 6.5; // −13..+13 unidades pela largura do front
  // Profundidade: positivo = mais à frente (perto do inimigo). A frente é ocupada
  // pelos mais resistentes (depthByCard, montado por vida/velocidade da carta).
  const base = depthByCard.get(cardId) ?? 0;
  // Cartas repetidas no mesmo lote empilham um pouco mais atrás.
  const rank = rankInGroup(state, groupId);
  const depth = base - rank * 2.5;
  return { x: px * width + ax * depth, y: py * width + ay * depth };
}

/** Quantas cartas já entraram neste grupo (posição de profundidade na coluna). */
function rankInGroup(state: BattleState, groupId: string): number {
  const all = [...state.blue.units, ...state.red.units].filter((u) => u.groupId === groupId);
  const seen = new Set(all.map((u) => u.cardId));
  return seen.size;
}

// Ponto de origem da força: a base principal do lado (ou a base avançada aliada
// operacional mais próxima do destino — a expansão cria novas posições de lançamento).
export function originFor(
  state: BattleState,
  side: Side,
  x: number,
  y: number,
): { x: number; y: number } {
  const base = state.structures.find(
    (s) => s.alive && s.side === side && s.kind === "base-principal",
  );
  let best: { x: number; y: number; d: number } | null = null;
  for (const s of state.structures) {
    if (!s.alive || s.side !== side || s.kind !== "base-avancada" || s.underConstruction) continue;
    const d = dist(s.x, s.y, x, y);
    if (!best || d < best.d) best = { x: s.x, y: s.y, d };
  }
  const basePoint = base ? { x: base.x, y: base.y } : HOME_POINT[side];
  if (best && best.d < dist(basePoint.x, basePoint.y, x, y)) {
    return { x: best.x, y: best.y };
  }
  return basePoint;
}

// A IA não nasce no destino: toda leva sai da base principal (ou do posto de
// desembarque, se a base caiu) e MARCHA até o objetivo. Antes, `originFor` escolhia
// a estrutura aliada mais próxima do alvo e o inimigo surgia colado na linha azul.
function homeOriginFor(state: BattleState, side: Side): { x: number; y: number } {
  const base = state.structures.find(
    (s) => s.alive && s.side === side && s.kind === "base-principal",
  );
  if (base) return { x: base.x, y: base.y };
  const zone = state.config.arena.deployZone[side];
  return { x: zone.x + zone.w / 2, y: zone.y + zone.h / 2 };
}

// Próximo rótulo de PELOTÃO do lado ("Tropa A", "Tropa B", …). Cada lançamento novo
// recebe o próximo nome, então o jogador identifica e comanda o esquadrão pelo nome.
const PLATOON_LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

function nextPlatoonLabel(state: BattleState, side: Side): string {
  state.platoons = state.platoons ?? { blue: 0, red: 0 };
  const n = state.platoons[side];
  state.platoons[side] = n + 1;
  const letter = PLATOON_LETTERS[n % PLATOON_LETTERS.length]!;
  const cycle = Math.floor(n / PLATOON_LETTERS.length);
  return cycle === 0 ? `Tropa ${letter}` : `Tropa ${letter}${cycle + 1}`;
}

// Gera a força da carta em formação, na origem, com a ordem de destino. Devolve o
// número de unidades efetivamente criadas (0 = carta sem efeito).
function deployForce(state: BattleState, side: Side, cardId: string, order: DeployOrder): number {
  const cfg = side === "blue" ? state.blue : state.red;
  // UMA carta lança `unitsPerDeploy(nível)` unidades: 1 na carta comum, 2 no nível
  // máximo (50). É o marco de evolução — o pelotão de elite. Todas as unidades nascem
  // na origem (base escolhida ou a aliada mais próxima do destino) e marcham juntas.
  const level = cfg.cardLevels?.[cardId] ?? 1;
  const count = unitsPerDeploy(level);
  const chosen = order.originStructureId
    ? launchBaseById(state, side, order.originStructureId)
    : null;
  const origin =
    chosen ??
    (side === "red" ? homeOriginFor(state, side) : originFor(state, side, order.x, order.y));
  const ox = clamp(origin.x + (order.offsetX ?? 0), WORLD_X_MIN, WORLD_X_MAX);
  const oy = clamp(origin.y + (order.offsetY ?? 0), WORLD_Y_MIN, WORLD_Y_MAX);
  // Destino deslocado pela MESMA formação: a coluna inteira mantém o escalonamento ao
  // chegar, em vez de convergir num único ponto.
  const rawGoal = nearestLand(
    state.config.arena,
    clamp(order.x + (order.offsetX ?? 0), WORLD_X_MIN, WORLD_X_MAX),
    clamp(order.y + (order.offsetY ?? 0), WORLD_Y_MIN, WORLD_Y_MAX),
  );
  const gx = rawGoal.x;
  const gy = rawGoal.y;
  const groupId = order.groupId ?? `g${state.nextId}`;
  // Rótulo do pelotão: quando o lançamento já traz um (lote do jogador), todas as
  // unidades do lote compartilham o MESMO nome; senão, gera o próximo do lado.
  const groupLabel = order.groupLabel ?? nextPlatoonLabel(state, side);
  for (let i = 0; i < count; i++) {
    // Leve espaçamento perpendicular para as unidades do par não nascerem sobrepostas.
    const off = count > 1 ? (i - (count - 1) / 2) * 2.2 : 0;
    const u = spawnUnit(state, side, cardId, clamp(ox + off, WORLD_X_MIN, WORLD_X_MAX), oy, {
      groupId,
      groupLabel,
    });
    u.goalX = clamp(gx + off, WORLD_X_MIN, WORLD_X_MAX);
    u.goalY = gy;
    // Ordem da IA segura a posição ao chegar (padrão); a ordem do JOGADOR passa
    // holdAtArrival=false e a unidade volta a caçar o inimigo em vez de congelar.
    u.holdAtGoal = order.holdAtArrival ?? true;
    if (order.targetUnitId) u.targetId = order.targetUnitId;
    if (order.targetStructureId) u.attackStructureId = order.targetStructureId;
    if (order.targetTerritoryId) u.attackTerritoryId = order.targetTerritoryId;
    u.order = "avancar";
    // Escolta: a tropa destacada larga o destino e passa a orbitar o chanceler.
    if (order.escortId) {
      const hero = cfg.units.find((h) => h.id === order.escortId && h.alive && h.hero);
      if (hero) {
        u.escortId = hero.id;
        delete u.goalX;
        delete u.goalY;
      }
    }
    cfg.units.push(u);
  }
  // ENGENHEIRO LÍDER: cada carta é um pacote "engenheiro + tropa". O engenheiro nasce
  // no mesmo grupo, acompanha a marcha e, se houver canteiro livre perto do destino,
  // já recebe a missão de construir. Sem isso, a tropa chegava e ficava rodeando.
  if (
    state.config.engineerLeaders &&
    cardId !== "inf-engenheiro" &&
    cardId !== "inf-eng-canhao" &&
    cardId !== "inf-eng-blindado"
  ) {
    const leader = spawnUnit(state, side, "inf-engenheiro", ox, oy, { groupId, groupLabel });
    leader.goalX = clamp(gx + 2.4, WORLD_X_MIN, WORLD_X_MAX);
    leader.goalY = clamp(gy + 2.4, WORLD_Y_MIN, WORLD_Y_MAX);
    leader.order = "avancar";
    const freeSite = state.territories
      .filter(
        (t) =>
          t.owner === side &&
          !state.structures.some(
            (s) =>
              s.alive &&
              s.side === side &&
              s.kind !== "prisao" &&
              Math.hypot(s.x - t.x, s.y - t.y) <= t.radius + 10,
          ),
      )
      .sort(
        (a, b) => Math.hypot(a.x - gx, a.y - gy) - Math.hypot(b.x - gx, b.y - gy),
      )[0];
    if (freeSite) leader.buildTerritoryId = freeSite.id;
    cfg.units.push(leader);
  }
  return count;
}

// Habilidades de área podem ser lançadas sobre qualquer ponto do teatro.
export const GLOBAL_SUPPORT: SupportCard["ability"][] = [
  "ataque_aereo",
  "fumaca",
  "gas",
  "interferencia",
  "reconhecimento",
  "paraquedistas",
  "bombardeiro",
];

// Baralho FIXO: a carta usada NÃO sai da mão nem é substituída. Nada de fila/rotação
// — o jogador escolheu o baralho e a posição de cada carta é estável na partida toda.
// O que muda ao usar é a RECARGA: a carta entra em espera por alguns segundos.
function advanceDeck(cfg: SideState, cardId: string): void {
  const h = cfg.deck.hand.find((x) => x.cardId === cardId);
  if (!h) return;
  const card = cardById(cardId);
  h.readyIn = rechargeFor(card);
  h.ready = false;
}

// Recarga da carta: cresce com o custo, então a carta barata volta rápido e a cara
// (tanque, artilharia pesada) exige planejamento. É o freio de CURTO prazo contra o
// spam; o Sov finito é o freio de longo prazo da partida.
export function rechargeFor(card: Card): number {
  return 3 + card.cost * 0.22;
}

// Avança a recarga das cartas de um lado e devolve as que ficaram prontas.
function tickRecharge(cfg: SideState, dt: number): void {
  for (const h of cfg.deck.hand) {
    if ((h.readyIn ?? 0) > 0) {
      h.readyIn = Math.max(0, (h.readyIn ?? 0) - dt);
      if (h.readyIn === 0) h.ready = true;
    }
  }
}

// Variação natural de velocidade por unidade (±7%): duas tropas da mesma carta não
// marcham exatamente no mesmo ritmo, então o grupo lê como coluna em deslocamento em
// vez de blocos sincronizados. Determinística (deriva do id) para o replay ser estável.
function speedJitter(seed: number): number {
  const h = Math.sin(seed * 12.9898) * 43758.5453;
  return 0.93 + (h - Math.floor(h)) * 0.14;
}

function spawnUnit(
  state: BattleState,
  side: Side,
  cardId: string,
  x: number,
  y: number,
  opts: { name?: string; groupId?: string; groupLabel?: string } = {},
): BattleUnit {
  const card = militaryById(cardId);
  const cfg = side === "blue" ? state.blue : state.red;
  const mod = doctrines[cfg.doctrine as keyof typeof doctrines];
  const sideMods = cfg.mods;
  const level = cfg.cardLevels?.[cardId] ?? 1;
  const levelMult = cardLevelMultiplier(level);
  // Atributos COMPLETOS da carta: a unidade é individual e tem a vida, o dano e a
  // resistência cheios definidos no catálogo. Não há mais divisão de esquadrão.
  const hpMult =
    (mod?.hpMultiplier[card.category as UnitCategory] ?? 1) *
    (1 + (sideMods?.hp?.[card.category] ?? 0)) *
    levelMult;
  const dmgMult =
    (mod?.dmgMultiplier[card.category as UnitCategory] ?? 1) *
    (1 + (sideMods?.dmg?.[card.category] ?? 0)) *
    levelMult;
  const speedMult =
    (mod?.speedMultiplier[card.category as UnitCategory] ?? 1) *
    (1 + (sideMods?.speed?.[card.category] ?? 0)) *
    cardSpeedMultiplier(level);
  const arenaHp = state.config.arena.unitHp ?? 1;
  const maxHp = Math.max(1, Math.round(card.hp * hpMult * arenaHp));
  // Nascer no rio era o "efeito de nadar": o ponto de origem é empurrado para a
  // margem mais próxima antes da unidade existir. Aéreos seguem livres no ar.
  const spot = card.domain === "aereo" ? { x, y } : nearestLand(state.config.arena, x, y);
  cfg.deployed += 1;
  // INTELIGÊNCIA DE CAPTURA: a unidade porta uma carta listada como espólio (ausente do
  // arsenal do jogador). As tropas azuis a reconhecem em campo e a priorizam — abatê-la
  // pode render a carta como prêmio de guerra.
  const bounty = Boolean(cardId && state.config.bountyCardIds?.includes(cardId));
  // ALVO DE CAPTURA: o CHANCELER adversário pode ser preso em campo. O comboio da carta
  // nova recebe a marca direto em initPrize. Recebe marcador próprio e é o alvo válido da
  // ordem "capturar".
  const isHero = Boolean(card.hero);
  const captureTarget = isHero;
  // Capacidade de prender: infantaria de assalto e fuzileiros. O resto abate à distância.
  const canCapture = cardId === "inf-assalto" || cardId === "inf-fuzileiros";
  return {
    id: `u${state.nextId++}`,
    side,
    cardId,
    name: opts.name ?? card.name,
    short: card.short,
    category: card.category,
    model: card.model,
    weapon: card.weapon,
    builder: Boolean(card.builder),
    ...(card.producer ? { producer: card.producer } : {}),
    ...(card.factoryType ? { factoryType: card.factoryType } : {}),
    x: spot.x,
    y: spot.y,
    hp: maxHp,
    maxHp,
    dmg: card.dmg * dmgMult,
    speed: card.speed * speedMult * speedJitter(state.nextId),
    speedCur: 0,
    range: card.range,
    cooldown: card.cooldown,
    readyIn: 0,
    radius: card.radius,
    targets: card.targets,
    domain: card.domain,
    ...(card.hero ? { hero: true } : {}),
    ...(card.dmgVs ? { dmgVs: card.dmgVs } : {}),
    order: "avancar",
    groupId: opts.groupId ?? `g${state.nextId}`,
    ...(opts.groupLabel ? { groupLabel: opts.groupLabel } : {}),
    aim: HOME_AIM[side],
    heading: HOME_AIM[side],
    recoil: 0,
    alive: true,
    engaged: false,
    smoke: 0,
    jammed: 0,
    revealed: 0,
    seen: { blue: false, red: false },
    heal: cardId === "apo-posto" ? Math.round(HEAL_PER_PULSE * levelMult) : 0,
    level,
    armor: cardArmorFraction(level),
    hitFlash: 0,
    wear: 0,
    ...(bounty ? { bounty: true } : {}),
    ...(captureTarget ? { captureTarget: true } : {}),
    ...(canCapture ? { canCapture: true } : {}),
  };
}

// ---------------------------------------------------------------------------
// Cartas de apoio
// ---------------------------------------------------------------------------

// Seleciona as unidades de um lado afetadas por uma ordem de movimento: um grupo
// (esquadrão) ou uma unidade avulsa. Sem alvo, devolve todas as unidades vivas.
function unitsForSelection(
  state: BattleState,
  side: Side,
  sel: { groupId?: string; unitId?: string },
): BattleUnit[] {
  const cfg = side === "blue" ? state.blue : state.red;
  if (sel.groupId) return cfg.units.filter((u) => u.alive && u.groupId === sel.groupId);
  if (sel.unitId) return cfg.units.filter((u) => u.alive && u.id === sel.unitId);
  return cfg.units.filter((u) => u.alive);
}

// Quebra uma tropa em unidades independentes: cada uma passa a ter o próprio grupo e,
// portanto, escolhe sozinha o alvo que neutraliza melhor (selectTarget por prioridade).
// Devolve quantas unidades foram separadas (0 = nada a fazer).
export function separate(state: BattleState, side: Side, groupId: string): number {
  const cfg = side === "blue" ? state.blue : state.red;
  const members = cfg.units.filter((u) => u.alive && u.groupId === groupId);
  if (members.length < 2) return 0;
  for (const u of members) u.groupId = `g${state.nextId++}`;
  return members.length;
}

// ESCOLTA: manda as unidades selecionadas acompanharem um chanceler aliado. A tropa
// abandona o avanço automático e passa a orbitar o herói, fechando o cerco pelo lado
// da ameaça — mas SEM encostar nele (cada uma guarda um posto no anel de proteção).
export function assignEscort(
  state: BattleState,
  side: Side,
  heroUnitId: string,
  sel: { groupId?: string; unitId?: string } = {},
): number {
  const cfg = side === "blue" ? state.blue : state.red;
  const hero = cfg.units.find((u) => u.id === heroUnitId && u.alive && u.hero);
  if (!hero) return 0;
  const targets = unitsForSelection(state, side, sel).filter((u) => !u.hero);
  if (targets.length === 0) return 0;
  for (const u of targets) {
    u.escortId = hero.id;
    u.order = "avancar";
    delete u.goalX;
    delete u.goalY;
    delete u.garrisonStructureId;
    delete u.attackStructureId;
    delete u.attackTerritoryId;
    delete u.targetId;
  }
  pushLog(
    state,
    side,
    "ordem",
    `${cfg.countryName}: ${targets.length} unidade(s) destacada(s) para escoltar o chanceler.`,
  );
  return targets.length;
}

// Posto de escolta: um anel em volta do chanceler, de frente para a AMEAÇA mais
// próxima, com o raio calculado para NÃO encostar nele.
function escortGoal(state: BattleState, u: BattleUnit, hero: BattleUnit): { x: number; y: number } {
  const cfg = u.side === "blue" ? state.blue : state.red;
  const mates = cfg.units.filter((x) => x.alive && x.escortId === hero.id);
  const idx = Math.max(0, mates.indexOf(u));
  const n = Math.max(1, mates.length);
  const R = hero.radius + 3.2; // folga: o cerco nunca cola no chanceler
  const threat = nearestEnemy(state, u.side, hero.x, hero.y);
  // Sem inimigo em campo, o cerco se abre na direção da base adversária (a ameaça
  // futura), seja qual for a geometria do mapa.
  const foeBase = state.structures.find(
    (s) => s.alive && s.side === other(u.side) && s.kind === "base-principal",
  );
  const baseAngle = threat
    ? Math.atan2(threat.y - hero.y, threat.x - hero.x)
    : foeBase
      ? Math.atan2(foeBase.y - hero.y, foeBase.x - hero.x)
      : 0;
  // Distribui os escoltas num arco de ~210° voltado para a ameaça (não em círculo
  // completo: ninguém fica "atrás" exposto, todos barram a aproximação).
  const spread = (Math.PI * 2 * 0.58) / n;
  const angle = baseAngle + (idx - (n - 1) / 2) * spread;
  return { x: hero.x + Math.cos(angle) * R, y: hero.y + Math.sin(angle) * R };
}

function nearestEnemy(
  state: BattleState,
  side: Side,
  x: number,
  y: number,
): { x: number; y: number } | null {
  const enemy = other(side);
  const cfg = enemy === "blue" ? state.blue : state.red;
  let best: { x: number; y: number } | null = null;
  let bestD = Infinity;
  for (const e of cfg.units) {
    if (!e.alive) continue;
    const d = dist(x, y, e.x, e.y);
    if (d < bestD) {
      bestD = d;
      best = { x: e.x, y: e.y };
    }
  }
  if (best) return best;
  // Sem inimigo em campo, aponta para a base adversária (direção geral da ameaça).
  const base = state.structures.find(
    (s) => s.alive && s.side === enemy && s.kind === "base-principal",
  );
  return base ? { x: base.x, y: base.y } : null;
}

/**
 * Distribui a tropa em VOLTA do destino, preservando a ordem relativa (esquerda/direita)
 * e a orientação da marcha. Sem isto, todos recebiam o MESMO ponto e a separação abria o
 * grupo num leque — a "tropa que se dispersa" ao receber uma ordem.
 */
function assignFormationGoals(
  targets: BattleUnit[],
  anchor: { x: number; y: number },
  holdAtGoal: boolean,
): void {
  if (targets.length === 0) return;
  const cx = targets.reduce((a, u) => a + u.x, 0) / targets.length;
  const cy = targets.reduce((a, u) => a + u.y, 0) / targets.length;
  let fx = anchor.x - cx;
  let fy = anchor.y - cy;
  const len = Math.hypot(fx, fy);
  if (len < 0.5) {
    fx = 1;
    fy = 0;
  } else {
    fx /= len;
    fy /= len;
  }
  const px = -fy;
  const py = fx;
  // Ordena pela largura do front e, no empate, pela profundidade: cada unidade mantém o
  // lado em que já estava, então a formação não "embaralha" ao receber a ordem.
  const sorted = [...targets].sort((a, b) => {
    const pa = (a.x - cx) * px + (a.y - cy) * py;
    const pb = (b.x - cx) * px + (b.y - cy) * py;
    if (Math.abs(pa - pb) > 0.5) return pa - pb;
    return (a.x - cx) * fx + (a.y - cy) * fy - ((b.x - cx) * fx + (b.y - cy) * fy);
  });
  const cols = Math.ceil(Math.sqrt(sorted.length));
  const rows = Math.ceil(sorted.length / cols);
  const maxR = Math.max(...sorted.map((u) => u.radius));
  const gap = Math.max(3.4, maxR * 2 * 1.35);
  sorted.forEach((u, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const lateral = (col - (cols - 1) / 2) * gap;
    const depth = ((rows - 1) / 2 - row) * gap;
    u.goalX = clamp(anchor.x + px * lateral + fx * depth, WORLD_X_MIN, WORLD_X_MAX);
    u.goalY = clamp(anchor.y + py * lateral + fy * depth, WORLD_Y_MIN, WORLD_Y_MAX);
    u.holdAtGoal = holdAtGoal;
  });
}

// Reposiciona uma força existente para um novo destino/alvo no mapa.
export function reposition(
  state: BattleState,
  side: Side,
  sel: { groupId?: string; unitId?: string },
  order: DeployOrder,
  opts: { holdAtArrival?: boolean } = {},
): boolean {
  const targets = unitsForSelection(state, side, sel);
  if (targets.length === 0) return false;
  for (const u of targets) {
    delete u.captureDetach;
    delete u.escortId; // uma ordem manual desfaz a escolta
    delete u.garrisonStructureId;
    delete u.attackStructureId;
    delete u.attackTerritoryId;
    delete u.targetId;
    if (order.targetUnitId) u.targetId = order.targetUnitId;
    if (order.targetStructureId) u.attackStructureId = order.targetStructureId;
    if (order.targetTerritoryId) u.attackTerritoryId = order.targetTerritoryId;
    u.order = "avancar";
    if (u.builder) delete u.buildTerritoryId;
  }
  const dest = {
    x: clamp(order.x, WORLD_X_MIN, WORLD_X_MAX),
    y: clamp(order.y, WORLD_Y_MIN, WORLD_Y_MAX),
  };
  // Clique perto de um ponto de controle: um soldado se destaca para capturar e o
  // restante do pelotão segue para o próximo ponto, sem parar inteiro no posto.
  const cp =
    !order.targetStructureId && !order.targetUnitId
      ? (state.config.arena.controlPoints.find(
          (p) => dist(dest.x, dest.y, p.x, p.y) <= p.radius + 4 && p.owner !== side,
        ) ?? null)
      : null;
  if (cp && targets.length > 1) {
    const { det, rest, next } = assignCaptureDetachment(state, side, targets, cp);
    if (det && rest.length > 0) {
      const nextAnchor = next ?? enemyBasePoint(state, side) ?? dest;
      for (const u of rest) {
        if (next) {
          u.objectiveId = next.id;
          u.navCpId = next.id;
        }
      }
      assignFormationGoals(rest, nextAnchor, opts.holdAtArrival ?? true);
    } else {
      assignFormationGoals(targets, dest, opts.holdAtArrival ?? true);
    }
  } else {
    assignFormationGoals(targets, dest, opts.holdAtArrival ?? true);
  }
  const cfg = side === "blue" ? state.blue : state.red;
  pushLog(
    state,
    side,
    "ordem",
    `${cfg.countryName} reposiciona ${targets.length} unidade(s) para ${Math.round(order.x)},${Math.round(order.y)}.`,
  );
  return true;
}

function applySupport(
  state: BattleState,
  side: Side,
  card: SupportCard,
  x: number,
  y: number,
): boolean {
  const cfg = side === "blue" ? state.blue : state.red;
  const enemy = other(side);
  const enemyCfg = enemy === "blue" ? state.blue : state.red;
  switch (card.ability) {
    case "ataque_aereo": {
      const r = card.radius ?? 8;
      const dmg = card.magnitude ?? 150;
      for (const u of enemyCfg.units) {
        if (!u.alive) continue;
        if (dist(u.x, u.y, x, y) <= r) damageUnit(state, u, dmg, null);
      }
      for (const s of state.structures) {
        if (s.alive && s.side === enemy && dist(s.x, s.y, x, y) <= r)
          damageStructure(state, s, dmg * 0.6, null);
      }
      addEffect(state, "explosion", x, y, r);
      addZone(state, { kind: "fumaca", side, x, y, radius: r, remaining: 1.5, magnitude: 0 });
      pushLog(state, side, "apoio", `Ataque aéreo em ${Math.round(x)},${Math.round(y)}.`);
      return true;
    }
    case "fumaca": {
      addZone(state, {
        kind: "fumaca",
        side,
        x,
        y,
        radius: card.radius ?? 8,
        remaining: card.duration ?? 8,
        magnitude: 0,
      });
      return true;
    }
    case "gas": {
      // Nuvem tóxica: NÃO é bloqueio visual. Cada segundo dentro dela drena a vida
      // de QUALQUER unidade terrestre (aliada ou inimiga) até a morte. Aéreos passam
      // por cima; a máscara de proteção (campo `smoke`) imuniza quem estiver coberto.
      addZone(state, {
        kind: "gas",
        side,
        x,
        y,
        radius: card.radius ?? 8,
        remaining: card.duration ?? 10,
        magnitude: card.magnitude ?? 26,
      });
      addEffect(state, "gas", x, y, card.radius ?? 8, { side });
      pushLog(state, side, "apoio", "Bomba de gás lacrimogêneo lançada sobre o setor.");
      return true;
    }
    case "reforcos": {
      const count = card.magnitude ?? 2;
      const groupId = `g${state.nextId++}`;
      const groupLabel = nextPlatoonLabel(state, side);
      for (let i = 0; i < count; i++) {
        const off = i * 4 - (count - 1) * 2;
        cfg.units.push(
          spawnUnit(
            state,
            side,
            "inf-fuzileiros",
            clamp(x + off, WORLD_X_MIN, WORLD_X_MAX),
            clamp(y + 2, WORLD_Y_MIN, WORLD_Y_MAX),
            {
              name: "Pelotão de Reforço",
              groupId,
              groupLabel,
            },
          ),
        );
      }
      return true;
    }
    case "reparacao": {
      addZone(state, {
        kind: "reparacao",
        side,
        x,
        y,
        radius: card.radius ?? 6,
        remaining: 1,
        magnitude: card.magnitude ?? 200,
      });
      for (const u of cfg.units) {
        if (
          u.alive &&
          (u.category === "blindado" || u.category === "reconhecimento") &&
          dist(u.x, u.y, x, y) <= (card.radius ?? 6)
        ) {
          u.hp = Math.min(u.maxHp, u.hp + (card.magnitude ?? 200));
        }
      }
      return true;
    }
    case "barricada": {
      const ob: Obstacle = {
        id: `bar-${state.nextId++}`,
        kind: "barricada",
        x,
        y,
        radius: card.radius ?? 4,
        blocksGround: true,
        slow: 0.6,
        cover: 0.2,
        side,
      };
      state.config.arena.obstacles.push(ob);
      addZone(state, {
        kind: "barricada",
        side,
        x,
        y,
        radius: ob.radius,
        remaining: card.duration ?? 30,
        magnitude: 0,
      });
      return true;
    }
    case "minas": {
      addZone(state, {
        kind: "minas",
        side,
        x,
        y,
        radius: card.radius ?? 6,
        remaining: card.duration ?? 45,
        magnitude: card.magnitude ?? 55,
      });
      addEffect(state, "build", x, y, card.radius ?? 6, { side });
      pushLog(state, side, "apoio", "Mineiro espalha campo minado no gargalo.");
      return true;
    }
    case "ninho": {
      const spec: StructureSpec = {
        id: `nest-${state.nextId++}`,
        kind: "ninho",
        side,
        name: "Ninho de Metralhadora",
        x: clamp(x, WORLD_X_MIN, WORLD_X_MAX),
        y: clamp(y, WORLD_Y_MIN, WORLD_Y_MAX),
        radius: card.radius ?? 2.6,
        hp: 420,
        dmg: card.magnitude ?? 14,
        range: 26,
        cooldown: 0.22,
        targets: "ambos",
      };
      state.structures.push(makeStructure(spec));
      addEffect(state, "build", x, y, card.radius ?? 2.6, { side });
      pushLog(state, side, "construcao", "Ninho de metralhadora fincado no corredor.");
      return true;
    }
    case "interferencia": {
      addZone(state, {
        kind: "reconhecimento",
        side,
        x,
        y,
        radius: card.radius ?? 10,
        remaining: card.duration ?? 6,
        magnitude: 0,
      });
      const r = card.radius ?? 10;
      for (const u of enemyCfg.units) {
        if (
          u.alive &&
          dist(u.x, u.y, x, y) <= r &&
          (u.category === "artilharia" || u.category === "reconhecimento")
        ) {
          u.jammed = card.duration ?? 6;
        }
      }
      pushLog(state, side, "apoio", "Interferência eletrônica sobre o setor.");
      return true;
    }
    case "evacuacao": {
      let best: BattleUnit | null = null;
      let worst = 1;
      for (const u of cfg.units) {
        if (!u.alive || dist(u.x, u.y, x, y) > (card.radius ?? 6)) continue;
        const ratio = u.hp / u.maxHp;
        if (ratio < worst) {
          worst = ratio;
          best = u;
        }
      }
      if (best) {
        best.hp = Math.min(best.maxHp, best.hp + (card.magnitude ?? 160));
        best.x = clamp(best.x, WORLD_X_MIN, WORLD_X_MAX);
      } else {
        for (const u of cfg.units) {
          if (u.alive && dist(u.x, u.y, x, y) <= (card.radius ?? 6))
            u.hp = Math.min(u.maxHp, u.hp + (card.magnitude ?? 160) * 0.5);
        }
      }
      return true;
    }
    case "reconhecimento": {
      addZone(state, {
        kind: "reconhecimento",
        side,
        x,
        y,
        radius: card.radius ?? 16,
        remaining: card.duration ?? 12,
        magnitude: 0,
      });
      for (const u of enemyCfg.units) {
        if (u.alive && dist(u.x, u.y, x, y) <= (card.radius ?? 16))
          u.revealed = Math.max(u.revealed, card.duration ?? 12);
      }
      return true;
    }
    case "paraquedistas": {
      const count = card.magnitude ?? 2;
      const r = card.radius ?? 5;
      addEffect(state, "build", x, y, r, { side });
      const groupId = `g${state.nextId++}`;
      const groupLabel = nextPlatoonLabel(state, side);
      for (let i = 0; i < count; i++) {
        const off = i * 4 - (count - 1) * 2;
        const px = clamp(x + off, WORLD_X_MIN, WORLD_X_MAX);
        const py = clamp(y + 1, WORLD_Y_MIN, WORLD_Y_MAX);
        const u = spawnUnit(state, side, "inf-fuzileiros", px, py, {
          name: "Pelotão Paraquedista",
          groupId,
          groupLabel,
        });
        u.model = "paraquedista";
        cfg.units.push(u);
      }
      pushLog(state, side, "apoio", "Paraquedistas lançados atrás das linhas.");
      return true;
    }
    case "bombardeiro": {
      const r = card.radius ?? 11;
      const dmg = card.magnitude ?? 200;
      const strikes = 4;
      for (let i = 0; i < strikes; i++) {
        const off = (i - (strikes - 1) / 2) * (r / strikes);
        const bx = clamp(x + off, WORLD_X_MIN, WORLD_X_MAX);
        const by = clamp(y + (i % 2 === 0 ? 1 : -1), WORLD_Y_MIN, WORLD_Y_MAX);
        for (const u of enemyCfg.units) {
          if (u.alive && dist(u.x, u.y, bx, by) <= r * 0.5)
            damageUnit(state, u, dmg / strikes, null);
        }
        for (const s of state.structures) {
          if (s.alive && s.side === enemy && dist(s.x, s.y, bx, by) <= r * 0.5)
            damageStructure(state, s, (dmg * 0.65) / strikes, null);
        }
        addEffect(state, "explosion", bx, by, r * 0.5);
      }
      addZone(state, { kind: "fumaca", side, x, y, radius: r, remaining: 2, magnitude: 0 });
      pushLog(state, side, "apoio", "Bombardeiro tático: sequência de impactos.");
      return true;
    }
  }
  return false;
}

function addZone(state: BattleState, z: Omit<EffectZone, "id">): void {
  state.zones.push({ id: `z${state.fxSeq++}`, ...z });
}

function addEffect(
  state: BattleState,
  kind: VisualEffect["kind"],
  x: number,
  y: number,
  radius: number,
  extra?: Partial<VisualEffect>,
): void {
  const ttl =
    kind === "explosion"
      ? 0.5
      : kind === "gas"
        ? 0.9
        : kind === "impact"
          ? 0.35
          : kind === "smoke"
            ? 0.85
            : kind === "tracer"
              ? 0.12
              : kind === "decal"
                ? 55
                : kind === "text"
                  ? 1.15
                  : 0.18;
  state.effects.push({
    id: `fx${state.fxSeq++}`,
    kind,
    x,
    y,
    radius,
    remaining: ttl,
    ttl,
    ...extra,
  });
  // ORÇAMENTO DE EFEITOS: os transitórios estouram primeiro; as marcas de guerra
  // (decal) têm cota própria — uma batalha longa não pode apagar o próprio rastro.
  if (state.effects.length > MAX_EFFECTS) {
    const idx = state.effects.findIndex((e) => e.kind !== "decal");
    state.effects.splice(idx >= 0 ? idx : 0, 1);
  }
  if (kind === "decal") {
    let decals = 0;
    for (const e of state.effects) if (e.kind === "decal") decals += 1;
    while (decals > MAX_DECALS) {
      const i = state.effects.findIndex((e) => e.kind === "decal");
      if (i < 0) break;
      state.effects.splice(i, 1);
      decals -= 1;
    }
  }
}

// ---------------------------------------------------------------------------
// Ordens
// ---------------------------------------------------------------------------

// Rótulo do pelotão de um grupo, para a interface (HUD, faixa de seleção). Lê o rótulo
// gravado na unidade do grupo; devolve null quando o grupo não existe mais.
export function troopLabel(state: BattleState, side: Side, groupId: string): string | null {
  const cfg = side === "blue" ? state.blue : state.red;
  const u = cfg.units.find((x) => x.groupId === groupId && x.alive);
  return u?.groupLabel ?? null;
}

// Unidades vivas de um pelotão (grupo) de um lado.
export function troopUnits(state: BattleState, side: Side, groupId: string): BattleUnit[] {
  const cfg = side === "blue" ? state.blue : state.red;
  return cfg.units.filter((u) => u.alive && u.groupId === groupId);
}

function nearestTo<T extends { x: number; y: number }>(list: T[], x: number, y: number): T | null {
  let best: T | null = null;
  let bestD = Infinity;
  for (const p of list) {
    const d = dist(x, y, p.x, p.y);
    if (d < bestD) {
      bestD = d;
      best = p;
    }
  }
  return best;
}

/** Próximo ponto de controle ainda não conquistado, medido a partir do ponto atual. */
function nextUncapturedPoint(
  state: BattleState,
  side: Side,
  from: { x: number; y: number },
  excludeId?: string,
): ControlPoint | null {
  return nearestTo(
    state.config.arena.controlPoints.filter((p) => p.owner !== side && p.id !== excludeId),
    from.x,
    from.y,
  );
}

/**
 * DESTACAMENTO DE CAPTURA: um único soldado (o mais rápido do pelotão) sai para tomar
 * o ponto. O resto continua em formação para o próximo objetivo — o batalhão não para
 * inteiro só porque passou por um posto. O destacado volta ao grupo assim que o ponto
 * muda de dono (ver objectiveFor).
 */
function assignCaptureDetachment(
  state: BattleState,
  side: Side,
  targets: BattleUnit[],
  point: ControlPoint,
): { det: BattleUnit | null; rest: BattleUnit[]; next: ControlPoint | null } {
  const candidates = targets.filter((u) => !u.hero && !u.builder && u.category !== "artilharia");
  const pool = candidates.length > 0 ? candidates : targets.filter((u) => !u.hero);
  const det = [...pool].sort((a, b) => b.speed - a.speed || a.id.localeCompare(b.id))[0] ?? null;
  if (!det) return { det: null, rest: targets, next: null };
  const next = nextUncapturedPoint(state, side, point, point.id);
  for (const u of targets) delete u.captureDetach;
  det.captureDetach = true;
  det.objectiveId = point.id;
  det.navCpId = point.id;
  det.goalX = point.x;
  det.goalY = point.y;
  det.holdAtGoal = true;
  det.order = "avancar";
  return { det, rest: targets.filter((u) => u !== det), next };
}

/**
 * Ordem de PELOTÃO: todos marcham para o MESMO objetivo e recebem postos de formação.
 * Sem o objetivo comum, cada unidade escolhia o alvo mais próximo e o grupo se abria em
 * leque; sem os postos, todas convergiam para o mesmo pixel e a separação as espalhava.
 */
function assignGroupOrderGoals(
  state: BattleState,
  side: Side,
  targets: BattleUnit[],
  order: Order,
  objectiveId?: string,
): void {
  for (const u of targets) delete u.captureDetach;
  const cx = targets.reduce((a, u) => a + u.x, 0) / targets.length;
  const cy = targets.reduce((a, u) => a + u.y, 0) / targets.length;
  let anchor = { x: cx, y: cy };
  const hold = order !== "avancar";
  if (order === "recuar") {
    const home =
      side === "blue" ? state.config.arena.deployZone.blue : state.config.arena.deployZone.red;
    anchor = { x: home.x + home.w / 2, y: home.y + home.h / 2 };
  } else if (order === "defender") {
    const owned = nearestTo(
      state.config.arena.controlPoints.filter((p) => p.owner === side),
      cx,
      cy,
    );
    if (owned) {
      anchor = { x: owned.x, y: owned.y };
      for (const u of targets) u.navCpId = owned.id;
    }
  } else if (order === "avancar") {
    const chosen = objectiveId
      ? (state.config.arena.controlPoints.find((p) => p.id === objectiveId) ?? null)
      : nearestTo(
          state.config.arena.controlPoints.filter((p) => p.owner !== side),
          cx,
          cy,
        );
    if (chosen) {
      const { det, rest, next } = assignCaptureDetachment(state, side, targets, chosen);
      if (det && rest.length > 0) {
        const nextAnchor = next ?? enemyBasePoint(state, side) ?? { x: chosen.x, y: chosen.y };
        for (const u of rest) {
          if (next) {
            u.objectiveId = next.id;
            u.navCpId = next.id;
          }
        }
        assignFormationGoals(rest, nextAnchor, hold);
        return;
      }
      anchor = { x: chosen.x, y: chosen.y };
      for (const u of targets) {
        u.objectiveId = chosen.id;
        u.navCpId = chosen.id;
      }
    } else {
      const terr = nearestTo(
        state.territories.filter((t) => t.owner !== side),
        cx,
        cy,
      );
      if (terr) {
        anchor = { x: terr.x, y: terr.y };
        for (const u of targets) u.navTerrId = terr.id;
      } else {
        const base = enemyBasePoint(state, side);
        if (base) anchor = base;
      }
    }
  }
  assignFormationGoals(targets, anchor, hold);
}

export function issueOrder(
  state: BattleState,
  side: Side,
  order: Order,
  unitId?: string,
  objectiveId?: string,
  opts: { preserveGoals?: boolean; groupId?: string } = {},
): boolean {
  const cfg = side === "blue" ? state.blue : state.red;
  // Ordens GLOBAIS (sem alvo) não arrastam o chanceler: o herói só se move por ordem
  // direta ao próprio (unitId), para o jogador não jogá-lo na frente de batalha sem querer.
  const targets = opts.groupId
    ? cfg.units.filter((u) => u.alive && u.groupId === opts.groupId)
    : unitId
      ? cfg.units.filter((u) => u.id === unitId && u.alive)
      : cfg.units.filter((u) => u.alive && !u.hero);
  if (targets.length === 0) return false;
  for (const u of targets) {
    u.order = order;
    // Trocar de ordem (ou de objetivo) reabre a escolha de alvo de navegação.
    delete u.navTerrId;
    delete u.navCpId;
    if (objectiveId) u.objectiveId = objectiveId;
    else delete u.objectiveId;
    if (opts.preserveGoals) continue;
    // Uma ordem explícita do jogador cancela o destino anterior: ele assumiu o controle.
    delete u.goalX;
    delete u.goalY;
    delete u.garrisonStructureId;
    delete u.attackStructureId;
    delete u.attackTerritoryId;
    if (u.builder && order !== "manter") delete u.buildTerritoryId;
  }
  if (opts.groupId && !opts.preserveGoals) {
    assignGroupOrderGoals(state, side, targets, order, objectiveId);
  }
  const label = {
    avancar: "Avançar",
    defender: "Defender",
    manter: "Manter posição",
    recuar: "Recuar",
    capturar: "Capturar alvo",
  }[order];
  pushLog(state, side, "ordem", `${cfg.countryName} ordena: ${label}.`);
  return true;
}

// ---------------------------------------------------------------------------
// Passo de simulação
// ---------------------------------------------------------------------------

export function stepBattle(state: BattleState, dt: number): BattleState {
  if (!state.running) return state;
  state.t += dt;
  const pressao = state.t >= state.config.duration - PRESSAO_SECONDS;
  state.phase = state.t < MOBILIZACAO_SECONDS ? "mobilizacao" : pressao ? "pressao" : "combate";

  updateEconomy(state, dt);
  updateVillages(state, dt);
  // A recarga das CARTAS continua: é o freio de curto prazo contra o spam. O Sov (finito)
  // é o freio de longo prazo — não regenera, só volta de território conquistado.
  tickRecharge(state.blue, dt);
  tickRecharge(state.red, dt);

  updateZones(state, dt);
  // ORDEM JUSTA: quem atualiza primeiro dispara primeiro. Com o azul fixo na frente, ele
  // levava o primeiro tiro de TODO engajamento — com o tiro "parado no alcance" essa
  // iniciativa virava vitória automática. Alternamos a ordem a cada passo (determinístico)
  // para que a iniciativa se divida igualmente entre os lados.
  state.tick += 1;
  const updateOrder: Side[] = state.tick % 2 === 0 ? ["blue", "red"] : ["red", "blue"];
  for (const side of updateOrder) {
    const cfg = side === "blue" ? state.blue : state.red;
    for (const u of cfg.units) {
      if (!u.alive) continue;
      const px = u.x;
      const py = u.y;
      updateUnit(state, u, dt);
      const moved = Math.hypot(u.x - px, u.y - py);
      updateStall(state, u, moved, dt);
      applyWear(state, u, moved, dt);
    }
  }
  if (state.tick % 30 === 0) {
    autoCrewTick(state, "blue");
    autoCrewTick(state, "red");
  }
  applySeparation(state);
  updateStructures(state, dt);
  updateProjectiles(state, dt);
  updateEffects(state, dt);
  updateCapture(state, dt);
  clearDeadCaptureOrders(state);
  updateCaptureOrders(state, dt);
  updatePrisonCars(state, dt);
  updatePrize(state);
  updateVisibility(state);
  updateHeroes(state);
  cleanup(state);
  updateScore(state);
  checkVictory(state, dt);
  return state;
}

// Economia da partida: cada base avançada operacional gera renda (energia/s) e
// moeda. Destruir bases inimigas corta a renda do adversário — a expansão paga.
function updateEconomy(state: BattleState, dt: number): void {
  // O Sov só volta de TERRITÓRIO: cada ponto conquistado paga um lote a cada 60 s.
  // Não há regeneração passiva nem recompensa por abate — se o recurso acabar e não
  // houver território rendendo, a operação quebra (é o relógio da guerra).
  if (state.config.troopRules) {
    for (const side of ["blue", "red"] as Side[]) {
      const cfg = side === "blue" ? state.blue : state.red;
      cfg.income = 0;
    }
    return;
  }
  for (const side of ["blue", "red"] as Side[]) {
    const cfg = side === "blue" ? state.blue : state.red;
    let held = 0;
    for (const t of state.territories) if (t.owner === side) held += 1;
    // O Nó Central dobra a renda de TODOS os territórios do lado enquanto estiver
    // sob seu controle: o prêmio paga a linha de suprimento inteira.
    const strategic = holdsStrategic(state, side);
    const perTerritory = SOV_PER_TERRITORY * (1 + cfg.economyBonus) * (strategic ? 2 : 1);
    cfg.income = (held * perTerritory) / SOV_TERRITORY_INTERVAL; // Sov/s (para o HUD)
    if (held === 0) {
      cfg.incomeTimer = 0;
      continue;
    }
    cfg.incomeTimer += dt;
    while (cfg.incomeTimer >= SOV_TERRITORY_INTERVAL) {
      cfg.incomeTimer -= SOV_TERRITORY_INTERVAL;
      const grant = Math.round(held * perTerritory);
      cfg.command = Math.min(cfg.commandMax, cfg.command + grant);
      cfg.coins += grant;
    }
  }
}

/** VILAREJOS: fábricas do mapa. O dono recebe a peça da especialidade quando a obra
 *  termina; inimigo dentro do perímetro sabota a linha (progresso recua). O custo é
 *  o mesmo da produção normal — Sov e efetivo — para o vilarejo não virar exército
 *  infinito de graça. */
function updateVillages(state: BattleState, dt: number): void {
  // Vilarejos são uma regra do TEATRO DE SOLDADOS (battle/campaign). Simulações de
  // balanceamento sem efetivo continuam com o motor clássico, sem fábricas no mapa.
  if (!(state.config.troopRules ?? false)) return;
  for (const t of state.territories) {
    const v = t.village;
    if (!v || t.owner === "neutro") continue;
    const owner = t.owner;
    const cfg = owner === "blue" ? state.blue : state.red;
    const foe = owner === "blue" ? state.red : state.blue;
    const contested = foe.units.some(
      (u) => u.alive && !u.surrendered && dist(u.x, u.y, t.x, t.y) <= t.radius + 1,
    );
    if (contested) {
      v.progress = Math.max(0, v.progress - dt * 6);
      continue;
    }
    v.progress = Math.min(
      100,
      v.progress +
        (100 / Math.max(8, v.buildTime)) * dt * (holdsStrategic(state, owner) ? 1.25 : 1),
    );
    if (v.progress < 100) continue;
    if (aliveUnits(state, owner) + 1 > MAX_UNITS_PER_SIDE) continue;
    const card = militaryById(v.cardId);
    if (card.kind !== "militar" || card.hero) continue;
    // No teatro de soldados o vilarejo é fábrica de verdade: produz sem cobrar Sov
    // nem gastar o efetivo inicial — o custo é o tempo e a exposição do território.
    const troopRules = state.config.troopRules ?? false;
    const sov = effectiveCost(card, cfg.doctrine);
    if (!troopRules && cfg.command < sov) continue;
    if (!troopRules) cfg.command -= sov;
    const groupLabel = nextPlatoonLabel(state, owner);
    const nu = spawnUnit(
      state,
      owner,
      card.id,
      clamp(t.x + (owner === "blue" ? 2.5 : -2.5), WORLD_X_MIN, WORLD_X_MAX),
      clamp(t.y + 3, WORLD_Y_MIN, WORLD_Y_MAX),
      { groupId: `g${state.nextId}`, groupLabel },
    );
    nu.goalX = t.x;
    nu.goalY = t.y;
    nu.holdAtGoal = true;
    nu.order = "defender";
    cfg.units.push(nu);
    v.progress = 0;
    addEffect(state, "build", t.x, t.y, t.radius * 0.9, { side: owner });
    pushLog(
      state,
      owner,
      "construcao",
      `${v.label} entrega ${card.name} — ${groupLabel} pronto para a linha.`,
    );
  }
}

function updateZones(state: BattleState, dt: number): void {
  const expiredBarricades = state.zones.filter(
    (z) => z.kind === "barricada" && z.remaining - dt <= 0,
  );
  // MINAS: o campo é do lado que o plantou; só o INIMIGO que cruza sofre. O dano é
  // contínuo enquanto a peça permanece na área — a coluna perde o ímpeto e a coesão.
  for (const z of state.zones) {
    if (z.kind !== "minas" || z.remaining <= 0) continue;
    const foe = other(z.side);
    const foeCfg = foe === "blue" ? state.blue : state.red;
    const dps = z.magnitude > 0 ? z.magnitude : 55;
    for (const u of foeCfg.units) {
      if (!u.alive || u.domain === "aereo") continue;
      if (dist(u.x, u.y, z.x, z.y) > z.radius) continue;
      damageUnit(state, u, dps * dt, null);
      u.suppressed = Math.max(u.suppressed ?? 0, 0.5);
    }
  }
  // Gás: dano contínuo a qualquer unidade terrestre dentro da nuvem (sem exceção de
  // lado). O dano vem do motor, não da animação — quem cruza a nuvem morre de verdade.
  for (const z of state.zones) {
    if (z.kind !== "gas" || z.remaining <= 0) continue;
    const dps = z.magnitude > 0 ? z.magnitude : 26;
    for (const side of ["blue", "red"] as Side[]) {
      const cfg = side === "blue" ? state.blue : state.red;
      for (const u of cfg.units) {
        if (!u.alive || u.domain === "aereo") continue;
        if (u.smoke > 0) continue; // máscara/proteção ativa
        if (dist(u.x, u.y, z.x, z.y) <= z.radius) {
          damageUnit(state, u, dps * dt, null);
          u.smoke = Math.max(u.smoke, 0.35);
        }
      }
    }
  }
  for (const z of state.zones) z.remaining -= dt;
  state.zones = state.zones.filter((z) => z.remaining > 0);
  if (expiredBarricades.length) {
    state.config.arena.obstacles = state.config.arena.obstacles.filter(
      (o) => !expiredBarricades.some((e) => o.kind === "barricada" && dist(o.x, o.y, e.x, e.y) < 1),
    );
  }
}

function updateEffects(state: BattleState, dt: number): void {
  for (const e of state.effects) e.remaining -= dt;
  state.effects = state.effects.filter((e) => e.remaining > 0);
}

// ---------------------------------------------------------------------------
// Unidades: movimento, seleção de alvo e disparo
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// RENDIÇÃO
// ---------------------------------------------------------------------------
//
// Cercada por força MUITO superior (1 contra 3+), a unidade não fica lutando no vazio:
// o MOTOR decide se ela se rende ou resiste. Tropas de elite e o chanceler RECUSAM a
// rendição — é o que dá emoção: o cerco aperta, mas nem todo mundo se entrega. Quem se
// rende vira prisioneiro (sai de combate) e é capturado por quem o cercou.
const SURRENDER_RATIO = 3; // força inimiga necessária (em peso) para forçar a decisão
const SURRENDER_DELAY = 2.5; // segundos de hesitação antes de decidir
const SURRENDER_RADIUS = 9;

// Peso de combate de uma unidade: quanto "vale" numa disputa de cerco. Blindados e
// artilharia pesam mais que infantaria; apoio/reconhecimento pesam pouco.
function combatWeight(u: BattleUnit): number {
  if (u.hero) return 3;
  switch (u.category) {
    case "blindado":
      return 2.4;
    case "artilharia":
      return 1.6;
    case "infantaria":
      return 1;
    case "defesa":
      return 1.4;
    default:
      return 0.7;
  }
}

// Chance de render-se: alta para tropa comum cercada, nula para herois e baixa para
// veteranos (nível alto). É uma decisão DETERMINÍSTICA por semente + id, para o motor
// ser reproduzível nos testes.
function surrenders(state: BattleState, u: BattleUnit): boolean {
  // O portador da carta-espólio tem doutrina de não-captura: rendê-lo entregaria
  // a carta ao inimigo — ele luta até o fim ou morre.
  if (u.hero || u.bounty || u.prisonCar || u.captive) return false;
  // Tropa de elite (nível alto) resiste; recruta cercado se entrega.
  const resist = Math.min(0.75, 0.08 * u.level);
  const roll =
    ((hash32(`${state.config.seed}:${u.id}:${Math.floor(state.t)}`) >>> 0) % 1000) / 1000;
  return roll > resist;
}

function hash32(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function updateSurrender(state: BattleState, u: BattleUnit, dt: number): void {
  if (u.surrendered) return;
  const enemy = other(u.side);
  const enemyCfg = enemy === "blue" ? state.blue : state.red;
  let foe = 0;
  let allies = 0;
  for (const e of enemyCfg.units) {
    if (!e.alive || e.surrendered || e.prisonCar || e.captive) continue;
    if (dist(e.x, e.y, u.x, u.y) <= SURRENDER_RADIUS) foe += combatWeight(e);
  }
  const myCfg = u.side === "blue" ? state.blue : state.red;
  for (const a of myCfg.units) {
    if (a === u || !a.alive || a.surrendered) continue;
    if (dist(a.x, a.y, u.x, u.y) <= SURRENDER_RADIUS) allies += combatWeight(a);
  }
  const total = combatWeight(u) + allies;
  // Sem cerco decisivo, a hesitação zera: o soldado volta a lutar normalmente.
  if (foe < total * SURRENDER_RATIO) {
    u.surrenderCheck = 0;
    return;
  }
  u.surrenderCheck = (u.surrenderCheck ?? 0) + dt;
  if (u.surrenderCheck < SURRENDER_DELAY) return;
  if (surrenders(state, u)) {
    u.surrendered = true;
    u.engaged = false;
    delete u.targetId;
    delete u.targetStructureId;
    enemyCfg.prisonersTaken += 1;
    myCfg.prisonersLost += 1;
    addEffect(state, "build", u.x, u.y, u.radius + 2, { side: enemy });
    pushLog(state, enemy, "captura", `${u.name} cercado: rendeu-se e foi feito prisioneiro.`);
  } else {
    // Resistiu: ganha um instante de fúria (recarrega e reage) e não é mais checado por
    // um tempo — o cerco apertou, mas a tropa escolheu lutar.
    u.surrenderCheck = -SURRENDER_DELAY * 4;
    u.readyIn = 0;
    pushLog(state, u.side, "evento", `${u.name} cercado, mas recusou a rendição.`);
  }
}

// ---------------------------------------------------------------------------
// RETIRADA (rout): a moral cede quando a tropa está sangrando e sem apoio.
// ---------------------------------------------------------------------------
//
// Diferente da rendição (cerco → prisioneiro), a retirada é FUGA: a unidade corre
// para a base aliada e volta a lutar ao fim do pânico. Gatilhos: vida abaixo de
// ROUT_HP combinada a supressão ou dano recente (hitFlash). Veteranos e o chanceler
// resistem; a decisão usa o mesmo hash determinístico da rendição.
function updateMorale(state: BattleState, u: BattleUnit, dt: number): void {
  // O portador da carta-espólio luta até o fim: fugir ou render entregaria a
  // inteligência capturada — a mesma doutrina de não-captura da rendição.
  if (u.hero || u.bounty || u.prisonCar || u.captive || u.surrendered) {
    u.routCheck = 0;
    return;
  }
  const hpRatio = u.hp / u.maxHp;
  const stressed = hpRatio < ROUT_HP && ((u.suppressed ?? 0) > 0 || u.hitFlash > 0);
  if (!stressed) {
    if ((u.routCheck ?? 0) > 0) u.routCheck = 0;
    return;
  }
  u.routCheck = (u.routCheck ?? 0) + dt;
  if (u.routCheck < ROUT_CHECK) return;
  // Apoio próximo segura a linha: aliado do MESMO grupo por perto reduz o pânico.
  // Só conta na hora da decisão — checar todo tick seria O(n²) por passo à toa.
  const cfg = u.side === "blue" ? state.blue : state.red;
  let mates = 0;
  for (const a of cfg.units) {
    if (a === u || !a.alive || a.surrendered || a.groupId !== u.groupId) continue;
    if (dist(a.x, a.y, u.x, u.y) <= ROUT_ISO_RADIUS) mates += 1;
  }
  const isolated = mates === 0;
  // Probabilidade de quebrar: cresce com o desespero (pouca vida, supressão, isolamento)
  // e cai com a veterania. O herói nunca foge; recruta quebra fácil.
  const p = Math.min(
    0.85,
    0.3 + (1 - hpRatio) * 0.55 + (u.suppressed ? 0.15 : 0) + (isolated ? 0.2 : 0) - u.level * 0.03,
  );
  const roll =
    ((hash32(`${state.config.seed}:${u.id}:r${Math.floor(state.t)}`) >>> 0) % 1000) / 1000;
  if (roll >= p) {
    u.routCheck = -ROUT_COOLDOWN; // resistiu: não re-decide tão cedo
    return;
  }
  u.routed = ROUT_SECONDS * (0.8 + nextRng(state) * 0.5);
  u.routOrder = u.order;
  delete u.targetId;
  delete u.targetStructureId;
  delete u.goalX;
  delete u.goalY;
  delete u.attackStructureId;
  delete u.attackTerritoryId;
  pushLog(state, u.side, "evento", `${u.name} está em retirada — a moral da tropa quebrou.`);
}

// Destino da fuga: a base aliada mais próxima (principal ou avançada); sem base,
// o centro da zona de desdobramento do lado.
function routDestination(state: BattleState, u: BattleUnit): { x: number; y: number } | null {
  const base = nearestFriendlyBase(state, u.side, u.x, u.y);
  if (base) return { x: base.x, y: base.y };
  const z = state.config.arena.deployZone[u.side];
  return { x: z.x + z.w / 2, y: z.y + z.h / 2 };
}

function updateUnit(state: BattleState, u: BattleUnit, dt: number): void {
  // AVISO DE SUPRESSÃO: quem está sob fogo próximo perde cadência e precisão. O
  // texto não é decoração — avisa o jogador por que aquele pelotão "travou".
  if (
    (state.config.troopRules ?? false) &&
    (u.suppressed ?? 0) > 0 &&
    state.t - (u.suppressFlash ?? -99) > 3
  ) {
    u.suppressFlash = state.t;
    addEffect(state, "text", u.x, u.y - u.radius - 2.2, 0, {
      text: "SUPRIMIDO",
      side: u.side,
      ttl: 1,
      remaining: 1,
    });
  }
  if (u.smoke > 0) u.smoke = Math.max(0, u.smoke - dt);
  if (u.hitFlash > 0) u.hitFlash = Math.max(0, u.hitFlash - dt);
  if (u.revealed > 0) u.revealed = Math.max(0, u.revealed - dt);
  if (u.jammed > 0) u.jammed = Math.max(0, u.jammed - dt);
  if (u.readyIn > 0) u.readyIn = Math.max(0, u.readyIn - dt);
  if ((u.heroGrenadeCd ?? 0) > 0) u.heroGrenadeCd = Math.max(0, (u.heroGrenadeCd ?? 0) - dt);
  if (u.recoil > 0) u.recoil = Math.max(0, u.recoil - dt * 4);
  if ((u.markTimer ?? 0) > 0) u.markTimer = Math.max(0, (u.markTimer ?? 0) - dt);
  if ((u.suppressed ?? 0) > 0) u.suppressed = Math.max(0, (u.suppressed ?? 0) - dt);

  const friendlySmoke = state.zones.some(
    (z) =>
      z.kind === "fumaca" &&
      z.side === u.side &&
      z.remaining > 0.5 &&
      dist(z.x, z.y, u.x, u.y) <= z.radius,
  );
  if (friendlySmoke) u.smoke = Math.max(u.smoke, 0.6);

  // RENDIÇÃO: cercada, a unidade decide entre entregar-se ou resistir. Rendeu-se, para
  // de combater e permanece como prisioneira até ser recolhida.
  updateSurrender(state, u, dt);
  if (u.surrendered) return;

  // MORAL DE COMBATE: muito ferida e sob fogo, a unidade pode quebrar e fugir.
  // A decisão é do motor (determinística), não um efeito visual.
  updateMorale(state, u, dt);
  if ((u.routed ?? 0) > 0) {
    u.routed = Math.max(0, (u.routed ?? 0) - dt);
    const obstacle = obstacleAt(state.config.arena, u.x, u.y);
    const slow = u.domain === "aereo" ? 1 : (obstacle?.slow ?? 1);
    const dest = routDestination(state, u);
    if (dest) {
      u.aim = Math.atan2(dest.y - u.y, dest.x - u.x);
      moveToward(state, u, dest.x, dest.y, dt, slow);
    }
    if (u.routed <= 0) {
      // Recuperada a coragem (ou alcançou a retaguarda), volta à ordem anterior.
      u.order = u.routOrder ?? "avancar";
      delete u.routOrder;
      delete u.routCheck;
    }
    return;
  }

  if (u.unmanned) return;
  if (u.crewTargetId && updateCrew(state, u, dt)) return;
  if (u.builder && updateBuilder(state, u, dt)) return;
  if (u.heal > 0 && updateSupport(state, u, dt)) return;

  const obstacle = obstacleAt(state.config.arena, u.x, u.y);
  const slow = u.domain === "aereo" ? 1 : (obstacle?.slow ?? 1);

  // CONTROLE DIRETO DO CHANCELER: com o vetor de comando ativo, o herói anda na direção
  // pedida (setas/analógico) a cada passo — com o MESMO contorno de obstáculo das outras
  // tropas — e continua atirando para se defender. Enquanto dirige, a IA não o puxa para
  // objetivo nenhum: o jogador tem a mão no volante.
  const driving = (u.driveX ?? 0) !== 0 || (u.driveY ?? 0) !== 0;
  if (driving) applyDrive(state, u, dt, slow);

  // Descarta alvos explícitos que já morreram — a força nunca fica travada
  // perseguindo algo que não existe mais.
  clearDeadOrders(state, u);

  // O ENGENHEIRO não combate: não deve escolher unidade como alvo, senão ele "persegue"
  // um inimigo que não pode atacar e para colado nele (travamento). Ele só repara e
  // constrói — o passo dele é resolvido em updateBuilder.
  const target = u.builder ? null : selectTarget(state, u);
  u.engaged = false;
  // ORDEM CAPTURAR: encostada no alvo designado, a tropa de assalto PARA de atirar e
  // carrega a prisão (ver updateCaptureOrders). Matar de perto impediria a captura.
  const grabbing =
    Boolean(u.captureOrder) &&
    canCaptureUnit(u) &&
    target?.kind === "unit" &&
    target.id === u.captureTargetId &&
    dist(u.x, u.y, target.x, target.y) <= u.radius + (target.radius ?? 0) + CAPTURE_GRAB_RANGE;
  if (target && u.jammed <= 0 && canShoot(u)) {
    u.engaged = true;
    turnAim(u, target.x, target.y, dt);
    if (grabbing) return; // prende, não atira
    const distToTarget = dist(u.x, u.y, target.x, target.y);
    // O alvo de captura pode estar FORA do alcance (é uma caçada): só atira quando
    // entra em alcance, senão gastaria tiros que nunca acertariam.
    if (distToTarget <= u.range + (target.radius ?? 0) && u.readyIn <= 0) {
      fireWeapon(state, u, target);
      // SUPRESSÃO: sob fogo próximo a cadência cai — a tropa continua atirando,
      // mas cada vez mais devagar e imprecisa.
      const suppressed = (u.suppressed ?? 0) > 0 ? SUPPRESS_CD_MULT : 1;
      // FOGO DE SUPRESSÃO (fuzileiros): engajado e no lugar, a cadência sobe 40%.
      u.readyIn = u.cooldown * (signatureOf(state, u) === "supressao" ? 0.6 : 1) * suppressed;
    }
    // ZONA DE ALCANCE COM FOLGA: a unidade avança até ficar a ENGAGE_STANDOFF do
    // alcance e PARA ali para atirar — não encosta no alvo. O alcance é medido até a
    // BORDA do alvo (igual a selectTarget); a folga evita o "amontoa e gira". A tropa em
    // ordem de captura avança ATÉ a distância de prender, para encostar e carregar.
    const tactics = (state.config.troopRules ?? false) ? tacticsFor(u.cardId) : null;
    const stopDist = u.captureOrder
      ? Math.max(0, u.radius + (target.radius ?? 0) + CAPTURE_GRAB_RANGE - 1)
      : (u.range + (target.radius ?? 0)) * (tactics?.standoff ?? ENGAGE_STANDOFF);
    const advance = Boolean(u.captureOrder) || u.range < ENGAGE_RADIUS;
    if (!driving && advance && distToTarget > stopDist) {
      // MANOBRA DE FLANCO: assalto e drones não entram de frente. Aproximam-se por
      // um arco lateral e só endireitam no último trecho — é o que produz o "FLANCO"
      // no dano e o movimento de pinça visível no campo.
      let tx = target.x;
      let ty = target.y;
      if (tactics?.flanker && target.kind === "unit" && distToTarget > stopDist * 1.8) {
        const sign = Number(u.id.replace(/\D/g, "")) % 2 === 0 ? 1 : -1;
        const approach = Math.atan2(target.y - u.y, target.x - u.x) + sign * 0.85;
        tx = target.x - Math.cos(approach) * stopDist;
        ty = target.y - Math.sin(approach) * stopDist;
      } else if (
        u.domain === "terra" &&
        !u.hero &&
        !u.builder &&
        !u.engaged &&
        distToTarget > ROAD_MIN_DIST
      ) {
        // Aproximação tática longa também corre pela estrada programada.
        const wp = roadWaypoint(state, u, target.x, target.y);
        if (wp) {
          tx = wp.x;
          ty = wp.y;
        }
      }
      moveToward(state, u, tx, ty, dt, slow);
    }
    return;
  }
  delete u.targetId;
  delete u.targetStructureId;

  // Dirigindo, o chanceler NÃO segue objetivo automático: só o que o jogador mandar.
  if (driving) return;

  // A arma guarnecida foi destruída: o posto acabou e a unidade volta a segurar a área.
  if (u.garrisonStructureId) {
    const post = state.structures.find((s) => s.id === u.garrisonStructureId);
    if (!post || !post.alive) delete u.garrisonStructureId;
  }

  const goal = objectiveFor(state, u);
  if (goal) {
    u.aim = Math.atan2(goal.y - u.y, goal.x - u.x);
    // ESTRADA PROGRAMADA: marcha longa terrestre entra na malha viária — o
    // percurso é escolhido pelo DESTINO da ordem e a tropa executa o caminho
    // fixo (conquista no trajeto, espera de ponte, saída para o alvo).
    let stepX = goal.x;
    let stepY = goal.y;
    if (
      u.domain === "terra" &&
      !u.hero &&
      !u.builder &&
      !u.engaged &&
      !u.crewTargetId &&
      !u.escortId &&
      dist(u.x, u.y, goal.x, goal.y) > ROAD_MIN_DIST
    ) {
      const wp = roadWaypoint(state, u, goal.x, goal.y);
      if (wp) {
        stepX = wp.x;
        stepY = wp.y;
      }
    }
    moveToward(state, u, stepX, stepY, dt, slow);
    // Ao chegar no destino da ordem, a força assume posição defensiva no local.
    if (u.goalX !== undefined && dist(u.x, u.y, u.goalX, u.goalY ?? 0) <= GOAL_ARRIVAL) {
      delete u.goalX;
      delete u.goalY;
      if (u.holdAtGoal) u.order = "manter";
    }
  }
}

// ANTI-TRAVAMENTO: observa o deslocamento efetivo de uma unidade em marcha. Se ela
// passa STALL_SECONDS praticamente imóvel (obstáculo, aperto na separação, alvo
// inalcançável), aciona um contorno lateral persistente por STALL_BYPASS_SECONDS e
// memoriza o lado do desvio. Enquanto progride, o contador zera e o desvio é liberado.
function updateStall(state: BattleState, u: BattleUnit, moved: number, dt: number): void {
  void moved;
  if (!u.alive) return;
  if (u.stallBypass !== undefined && u.stallBypass > 0) {
    u.stallBypass = Math.max(0, u.stallBypass - dt);
  }
  // Estados em que ficar parado é CORRETO: segurar posição, engajado atirando, sob
  // interferência, rendido ou TRABALHANDO (engenheiro construindo/reparando). Só a
  // marcha emperrada interessa aqui.
  const working =
    u.builder &&
    (u.buildTerritoryId !== undefined ||
      // PONTE EM OBRA e FÁBRIA RODANDO também são trabalho parado: o engenheiro
      // fica no posto até a conclusão — não é travamento.
      u.bridgeSiteId !== undefined ||
      u.prodCardId !== undefined ||
      (u.prodQueue?.length ?? 0) > 0 ||
      state.structures.some(
        (st) =>
          st.alive &&
          !st.underConstruction &&
          st.side === u.side &&
          st.hp < st.maxHp &&
          dist(st.x, st.y, u.x, u.y) <= u.range + st.radius,
      ));
  const stationaryOk =
    u.order === "manter" ||
    u.engaged ||
    u.jammed > 0 ||
    u.surrendered ||
    working ||
    // ESPERA NA MARGEM: ordenada para o outro lado de um rio sem ponte pronta, a
    // tropa para na cabeceira e aguarda a travessia — não é travamento, é espera
    // tática. A bandeira é marcada pelo próprio moveToward.
    u.waitingWater === true;
  if (stationaryOk) {
    u.stall = 0;
    delete u.stallAnchorX;
    return;
  }
  // Mede PROGRESSO em relação a uma âncora, não o passo de cada quadro: assim o jitter
  // da separação (que move a unidade alguns centímetros) não reinicia o contador.
  if (u.stallAnchorX === undefined || u.stallAnchorY === undefined) {
    u.stallAnchorX = u.x;
    u.stallAnchorY = u.y;
    u.stall = 0;
    return;
  }
  const progress = Math.hypot(u.x - u.stallAnchorX, u.y - u.stallAnchorY);
  if (progress >= STALL_PROGRESS) {
    u.stallAnchorX = u.x;
    u.stallAnchorY = u.y;
    u.stall = 0;
    // NÃO apagar o stallSign aqui: quem arranha a borda de um obstáculo alterna entre
    // "progredir um pouco" e "travar", e limpar o lado a cada progresso invertia o
    // sentido do contorno — a unidade oscilava em torno da borda em vez de contorná-la.
    // O lado persiste até o próximo episódio de travamento, que o troca de propósito.
    return;
  }
  u.stall = (u.stall ?? 0) + dt;
  if (u.stall >= STALL_SECONDS) {
    u.stall = 0;
    u.stallAnchorX = u.x;
    u.stallAnchorY = u.y;
    u.stallBypass = STALL_BYPASS_SECONDS;
    // Alterna o lado a cada episódio para não repetir o mesmo contorno que já falhou.
    u.stallSign = u.stallSign === undefined ? 1 : -u.stallSign;
  }
}

// ATRITO DE CAMPANHA: aplica o desgaste por tempo de campo e por deslocamento. A
// unidade perde uma fração da vida máxima; a distância até a base aliada mais próxima
// (linha de suprimento) multiplica o atrito. Longe de qualquer base, a coluna definha
// rápido — é isso que dá valor estratégico às bases avançadas.
function applyWear(state: BattleState, u: BattleUnit, moved: number, dt: number): void {
  // O carro-prisão não sofre atrito: ele é destruído em combate ou entrega o cativo.
  if (u.prisonCar) return;
  const base = nearestFriendlyBase(state, u.side, u.x, u.y);
  const supplyDist = base ? dist(u.x, u.y, base.x, base.y) : WEAR_FIELD * 2;
  if (u.hero) {
    // O CHANCELER sofre o atrito de campanha em marcha, mas REGENERA quando para (e
    // fora de combate) — por isso o desgaste nunca o mata sozinho: ele só cai sob fogo.
    if (moved > 0.02) {
      const sf = 1 + Math.min(2, Math.max(0, supplyDist - SUPPLY_RADIUS) / WEAR_FIELD);
      const floor = u.maxHp * (1 - MAX_WEAR_FRACTION);
      if (u.hp > floor) u.hp = Math.max(floor, u.hp - u.maxHp * WEAR_MOVE * sf * dt);
    } else if (!u.engaged && u.hitFlash <= 0) {
      u.hp = Math.min(u.maxHp, u.hp + u.maxHp * HERO_REGEN * dt);
    }
    u.wear = u.maxHp - u.hp;
    return;
  }
  if (supplyDist <= SUPPLY_RADIUS) {
    // Na zona de suprimento de uma base aliada a tropa se reabastece: sem desgaste.
    u.wear = 0;
    return;
  }
  const supplyFactor = 1 + Math.min(2, (supplyDist - SUPPLY_RADIUS) / WEAR_FIELD);
  const moveFactor = moved > 0.02 ? WEAR_MOVE : WEAR_IDLE;
  const loss = u.maxHp * moveFactor * supplyFactor * dt;
  const floor = u.maxHp * (1 - MAX_WEAR_FRACTION);
  if (u.hp > floor) u.hp = Math.max(floor, u.hp - loss);
  u.wear = u.maxHp - u.hp;
}

// Base aliada (principal ou avançada operacional) mais próxima — a âncora logística.
function nearestFriendlyBase(
  state: BattleState,
  side: Side,
  x: number,
  y: number,
): Structure | null {
  let best: Structure | null = null;
  let bestD = Infinity;
  for (const s of state.structures) {
    if (!s.alive || s.side !== side) continue;
    if (s.kind !== "base-principal" && (s.kind !== "base-avancada" || s.underConstruction)) {
      continue;
    }
    const d = dist(x, y, s.x, s.y);
    if (d < bestD) {
      bestD = d;
      best = s;
    }
  }
  return best;
}

// Remove ordens cujo alvo explícito já foi destruído, para a força voltar ao
// comportamento natural (avançar/defender) em vez de perseguir um alvo morto.
function clearDeadOrders(state: BattleState, u: BattleUnit): void {
  if (u.targetId) {
    const t = findUnit(state, u.targetId);
    if (!t || !t.alive) delete u.targetId;
  }
  if (u.attackStructureId) {
    const s = state.structures.find((x) => x.id === u.attackStructureId);
    if (!s || !s.alive) delete u.attackStructureId;
  }
  if (u.attackTerritoryId) {
    const t = state.territories.find((x) => x.id === u.attackTerritoryId);
    if (!t) delete u.attackTerritoryId;
  }
}

// Ponto para onde a unidade deve marchar quando não há alvo ao alcance:
// estrutura atacada > unidade perseguida > destino clicado > objetivo da ordem.
function objectiveFor(state: BattleState, u: BattleUnit): { x: number; y: number } | null {
  // Ponto já tomado: o objetivo deixa de existir e a tropa segue para o PRÓXIMO posto.
  // O destacado de captura volta ao grupo assim que o posto muda de dono.
  if (u.objectiveId) {
    const cp = state.config.arena.controlPoints.find((p) => p.id === u.objectiveId);
    if (!cp || cp.owner === u.side) {
      delete u.objectiveId;
      delete u.navCpId;
      delete u.goalX;
      delete u.goalY;
      delete u.captureDetach;
    }
  }
  if (u.attackStructureId) {
    const s = state.structures.find((x) => x.id === u.attackStructureId);
    if (s && s.alive) return { x: s.x, y: s.y };
  }
  if (u.attackTerritoryId && !u.builder) {
    const t = state.territories.find((x) => x.id === u.attackTerritoryId);
    if (t) return { x: t.x, y: t.y };
  }
  // O ENGENHEIRO se desloca SÓ por `updateBuilder` (marcha à obra / repara). Deixar o
  // objetivo genérico puxá-lo para um território o empilhava com os demais construtores
  // no mesmo canteiro — a separação os arremessava e eles vibravam no lugar.
  // O engenheiro não caça unidades (não atira): perseguir um alvo que não pode atacar
  // só o deixava parado em cima dele. Ele ignora alvos-unidade e segue para a obra.
  if (u.targetId && !u.builder) {
    const e = findUnit(state, u.targetId);
    if (e && e.alive) return { x: e.x, y: e.y };
  }
  if (u.goalX !== undefined && u.goalY !== undefined) {
    return { x: u.goalX, y: u.goalY };
  }
  // Escolta: sem destino próprio, a unidade toma posição no cerco em volta do chanceler.
  if (u.escortId) {
    const hero = findUnit(state, u.escortId);
    if (hero && hero.alive) return escortGoal(state, u, hero);
    delete u.escortId; // chanceler caiu: volta ao comportamento normal
  }
  // Sem obra nem destino explícito, o ENGENHEIRO fica OCIOSO (só repara o que está ao
  // lado). O objetivo genérico o arrastava para um território qualquer, onde ele se
  // empilhava com outros construtores e vibrava.
  if (u.builder) return null;
  // COESÃO: nenhum membro do pelotão se afasta do centro do grupo. Se a separação ou
  // um alvo o puxou para longe, ele volta para a formação; o destacado de captura é a
  // única exceção (foi mandado sozinho ao posto).
  if (u.groupId && !u.captureDetach) {
    const cfg = u.side === "blue" ? state.blue : state.red;
    const mates = cfg.units.filter(
      (x) => x.alive && x.groupId === u.groupId && !x.hero && !x.captureDetach,
    );
    if (mates.length > 1) {
      const cx = mates.reduce((a, x) => a + x.x, 0) / mates.length;
      const cy = mates.reduce((a, x) => a + x.y, 0) / mates.length;
      if (dist(u.x, u.y, cx, cy) > 30) return { x: cx, y: cy };
    }
  }
  return goalFor(state, u);
}

/** Uma linha de produção é um engenheiro trabalhando num canteiro. Vários engenheiros
 *  no mesmo território = várias linhas simultâneas, cada uma com sua própria fila e
 *  seu próprio relógio de obra. */
export interface ProductionLine {
  engineerId: string;
  cardId?: string;
  progress: number;
  buildTime: number;
  queued: number;
}

export function productionLines(
  state: BattleState,
  side: Side,
  territoryId: string,
): ProductionLine[] {
  const cfg = side === "blue" ? state.blue : state.red;
  return cfg.units
    .filter(
      (u) =>
        u.alive &&
        u.producer?.length &&
        u.prodTerritoryId === territoryId &&
        (u.prodCardId || (u.prodQueue?.length ?? 0) > 0),
    )
    .map((u) => {
      const entry = u.prodCardId ? u.producer?.find((p) => p.cardId === u.prodCardId) : undefined;
      return {
        engineerId: u.id,
        ...(u.prodCardId ? { cardId: u.prodCardId } : {}),
        progress: u.prodProgress ?? 0,
        buildTime: entry?.buildTime ?? 0,
        queued: u.prodQueue?.length ?? 0,
      };
    });
}

function productionLoad(state: BattleState, side: Side, territoryId: string): number {
  return productionLines(state, side, territoryId).length;
}

/** NÓ ESTRATÉGICO: o centro do teatro. Quem o domina dobra a renda territorial e
 *  produz 25% mais rápido — a vantagem que compensa a exposição de lutar no meio. */
export function holdsStrategic(state: BattleState, side: Side): boolean {
  return state.territories.some((t) => t.strategic && t.owner === side);
}

/** ORDEM PREDITIVA: programa a missão de uma peça ANTES de ela existir. A ordem fica
 *  na fila do canteiro e é consumida no nascimento da próxima peça compatível. */
export function queueProductionOrder(
  state: BattleState,
  side: Side,
  territoryId: string,
  input: Omit<PendingOrder, "id" | "side" | "territoryId" | "createdAt">,
): string | null {
  const terr = state.territories.find((t) => t.id === territoryId && t.owner === side);
  if (!terr) return null;
  const po: PendingOrder = {
    id: `po${state.nextId++}`,
    side,
    territoryId,
    createdAt: state.t,
    ...input,
  };
  state.pendingOrders.push(po);
  const cfg = side === "blue" ? state.blue : state.red;
  pushLog(
    state,
    side,
    "ordem",
    `${cfg.countryName} programa ordem para a próxima peça de ${terr.name}.`,
  );
  return po.id;
}

export function cancelProductionOrder(state: BattleState, side: Side, id: string): boolean {
  const idx = state.pendingOrders.findIndex((p) => p.id === id && p.side === side);
  if (idx < 0) return false;
  state.pendingOrders.splice(idx, 1);
  return true;
}

function orderLabel(order: Order): string {
  return {
    avancar: "Avançar",
    defender: "Defender",
    manter: "Manter posição",
    recuar: "Recuar",
    capturar: "Capturar alvo",
  }[order];
}

function applyPendingOrder(
  state: BattleState,
  producer: BattleUnit,
  born: BattleUnit,
  cardId: string,
): boolean {
  const idx = state.pendingOrders.findIndex(
    (p) =>
      p.side === producer.side &&
      p.territoryId === producer.prodTerritoryId &&
      (!p.cardId || p.cardId === cardId),
  );
  if (idx < 0) return false;
  const po = state.pendingOrders.splice(idx, 1)[0]!;
  born.order = po.order;
  if (po.objectiveId) born.objectiveId = po.objectiveId;
  if (po.x !== undefined && po.y !== undefined) {
    born.goalX = clamp(po.x, WORLD_X_MIN, WORLD_X_MAX);
    born.goalY = clamp(po.y, WORLD_Y_MIN, WORLD_Y_MAX);
    born.holdAtGoal = po.holdAtArrival ?? (po.order === "manter" || po.order === "defender");
  } else {
    delete born.goalX;
    delete born.goalY;
    born.holdAtGoal = false;
  }
  const cfg = producer.side === "blue" ? state.blue : state.red;
  pushLog(
    state,
    producer.side,
    "ordem",
    `${cfg.countryName}: ${born.groupLabel ?? "nova tropa"} nasce com ordem preditiva — ${orderLabel(po.order)}.`,
  );
  return true;
}

/** GUARNIÇÃO AUTOMÁTICA: infantaria recém-fabricada não fica parada no pátio. Se há
 *  uma arma pesada aliada por perto (torre, canhão, base avançada), ela marcha para
 *  tripular a posição — a não ser que uma ordem preditiva já tenha dado outro destino. */
function autoGarrison(
  state: BattleState,
  producer: BattleUnit,
  born: BattleUnit,
  category: UnitCategory,
): void {
  if (category !== "infantaria") return;
  const cfg = born.side === "blue" ? state.blue : state.red;
  let best: Structure | null = null;
  let bestScore = Infinity;
  for (const s of state.structures) {
    if (!s.alive || s.side !== born.side || s.dmg <= 0 || s.underConstruction) continue;
    const d = dist(born.x, born.y, s.x, s.y);
    if (d > 60) continue;
    const crew = cfg.units.filter(
      (x) =>
        x.alive &&
        !x.hero &&
        !x.surrendered &&
        !x.captive &&
        dist(x.x, x.y, s.x, s.y) <= MANNED_RADIUS + s.radius,
    ).length;
    const sameTerritory = Boolean(s.territoryId && s.territoryId === producer.prodTerritoryId);
    const score = d + crew * 7 + (sameTerritory ? 0 : 14);
    if (score < bestScore) {
      bestScore = score;
      best = s;
    }
  }
  if (!best) return;
  const crew = cfg.units.filter(
    (x) => x.alive && !x.hero && dist(x.x, x.y, best!.x, best!.y) <= MANNED_RADIUS + best!.radius,
  ).length;
  const angle = (crew * 2.39996) % (Math.PI * 2);
  const r = best.radius + 2.4 + (crew % 3) * 1.2;
  born.garrisonStructureId = best.id;
  born.goalX = clamp(best.x + Math.cos(angle) * r, WORLD_X_MIN, WORLD_X_MAX);
  born.goalY = clamp(best.y + Math.sin(angle) * r, WORLD_Y_MIN, WORLD_Y_MAX);
  born.holdAtGoal = true;
  born.order = "manter";
  pushLog(
    state,
    born.side,
    "construcao",
    `${born.groupLabel ?? "Infantaria"} guarnece ${best.name} — arma pesada tripulada.`,
  );
}

// TRIPULAÇÃO: blindados saem da fábrica SEM tripulação. Um fuzileiro produzido no
// mesmo bloco caminha até o veículo e assume o posto; só então o tanque entra em combate.
// É a corrente "infantaria primeiro, blindado depois" que o jogador precisa montar.
function assignCrewTarget(state: BattleState, born: BattleUnit): boolean {
  if (born.category !== "infantaria") return false;
  const cfg = born.side === "blue" ? state.blue : state.red;
  const moduleWidth = WORLD_W / 5;
  const moduleOf = (x: number) => Math.max(0, Math.min(4, Math.floor(x / moduleWidth)));
  let best: BattleUnit | null = null;
  let bestD = Infinity;
  for (const v of cfg.units) {
    if (!v.alive || !v.unmanned || v.crewUnitId) continue;
    if (moduleOf(v.x) !== moduleOf(born.x)) continue;
    const d = dist(born.x, born.y, v.x, v.y);
    if (d < bestD) {
      bestD = d;
      best = v;
    }
  }
  if (!best) return false;
  born.crewTargetId = best.id;
  delete born.garrisonStructureId;
  born.order = "manter";
  born.goalX = best.x;
  born.goalY = best.y;
  pushLog(
    state,
    born.side,
    "construcao",
    `${born.groupLabel ?? "Fuzileiros"} segue para tripular ${best.name} — veículo aguardando.`,
  );
  return true;
}

function updateCrew(state: BattleState, u: BattleUnit, dt: number): boolean {
  if (!u.crewTargetId) return false;
  const cfg = u.side === "blue" ? state.blue : state.red;
  const vehicle = cfg.units.find((v) => v.id === u.crewTargetId && v.alive);
  if (!vehicle || !vehicle.unmanned) {
    delete u.crewTargetId;
    return false;
  }
  const d = dist(u.x, u.y, vehicle.x, vehicle.y);
  if (d <= u.radius + vehicle.radius + 1.8) {
    vehicle.unmanned = false;
    vehicle.crewUnitId = u.id;
    vehicle.order = "manter";
    vehicle.goalX = vehicle.x;
    vehicle.goalY = vehicle.y;
    vehicle.holdAtGoal = true;
    addEffect(state, "text", vehicle.x, vehicle.y - vehicle.radius - 2, 0, {
      text: "TRIPULAÇÃO",
      side: u.side,
      ttl: 1.4,
      remaining: 1.4,
    });
    pushLog(
      state,
      u.side,
      "construcao",
      `${vehicle.name} recebe tripulação — pronto para combate.`,
    );
    u.alive = false;
    return true;
  }
  u.aim = Math.atan2(vehicle.y - u.y, vehicle.x - u.x);
  moveToward(state, u, vehicle.x, vehicle.y, dt, 1);
  return true;
}

// Varredura periódica: se um blindado ficou sem tripulação e há infantaria ociosa no
// mesmo bloco, ela é destacada para assumir o veículo.
function autoCrewTick(state: BattleState, side: Side): void {
  const cfg = side === "blue" ? state.blue : state.red;
  const moduleWidth = WORLD_W / 5;
  const moduleOf = (x: number) => Math.max(0, Math.min(4, Math.floor(x / moduleWidth)));
  for (const vehicle of cfg.units) {
    if (!vehicle.alive || !vehicle.unmanned || vehicle.crewUnitId) continue;
    let best: BattleUnit | null = null;
    let bestD = Infinity;
    for (const u of cfg.units) {
      if (!u.alive || u.hero || u.builder || u.prodCardId) continue;
      if (u.category !== "infantaria" || u.crewTargetId) continue;
      if (u.engaged || u.surrendered || u.captive) continue;
      if (u.order !== "manter" && u.order !== "defender") continue;
      if (moduleOf(u.x) !== moduleOf(vehicle.x)) continue;
      const d = dist(u.x, u.y, vehicle.x, vehicle.y);
      if (d > 70 || d >= bestD) continue;
      bestD = d;
      best = u;
    }
    if (best) {
      best.crewTargetId = vehicle.id;
      delete best.garrisonStructureId;
      best.order = "manter";
      pushLog(
        state,
        side,
        "construcao",
        `${best.groupLabel ?? "Infantaria"} destacada para tripular ${vehicle.name}.`,
      );
    }
  }
}

// PRODUÇÃO TERRITORIAL: o engenheiro postado num território aliado fabrica a fila de
// peças designada pelo plano de guerra. A fábrica gasta Sov, mas NÃO consome a reserva
// inicial de 200 homens: a peça nasce como tropa nova no campo, além do efetivo de
// partida. Ela sai junto ao canteiro como pelotão próprio ("Tropa X"), em ordem de
// guarnição: protege a posição até receber a próxima missão.
function updateProduction(state: BattleState, u: BattleUnit, dt: number): boolean {
  const cfg = u.side === "blue" ? state.blue : state.red;
  const territory = u.prodTerritoryId
    ? state.territories.find((t) => t.id === u.prodTerritoryId)
    : null;
  if (!territory || territory.owner !== u.side) {
    // Canteiro perdido/sem destino: limpa a missão de produção e volta à engenharia.
    delete u.prodQueue;
    delete u.prodCardId;
    delete u.prodProgress;
    delete u.prodTerritoryId;
    return false;
  }
  if (!u.prodCardId && (u.prodQueue?.length ?? 0) === 0) {
    if (u.prodRepeat && u.prodTemplate?.length) {
      u.prodQueue = [...u.prodTemplate];
    } else {
      delete u.prodTerritoryId;
      return false;
    }
  }
  // POSTO FIXO: vários engenheiros no mesmo canteiro ficavam empilhados no centro e a
  // separação os jogava de um lado para o outro a cada quadro. Cada um recebe um posto
  // estável num anel (ângulo áureo pelo índice), então a fábrica fica parada. O posto
  // vale também na APROXIMAÇÃO: sem isso todos miravam o mesmo centro, se atropelavam
  // na entrada e voltavam para fora antes de alcançar o anel.
  const peers = cfg.units.filter((x) => x.alive && x.prodTerritoryId === territory.id);
  if (peers.length > 1) {
    const idx = Math.max(0, peers.indexOf(u));
    const angle = (idx * 2.39996) % (Math.PI * 2);
    const postR = Math.max(2.5, territory.radius * 0.38);
    const postX = territory.x + Math.cos(angle) * postR;
    const postY = territory.y + Math.sin(angle) * postR;
    if (dist(u.x, u.y, postX, postY) > 0.7) {
      u.aim = Math.atan2(postY - u.y, postX - u.x);
      moveToward(state, u, postX, postY, dt, 1);
      return true;
    }
  } else if (dist(u.x, u.y, territory.x, territory.y) > territory.radius) {
    u.aim = Math.atan2(territory.y - u.y, territory.x - u.x);
    moveToward(state, u, territory.x, territory.y, dt, 1);
    return true;
  }
  // OBRA DA FÁBRICA: o engenheiro levanta a instalação antes de produzir. Cada
  // engenheiro tem a sua — por isso três engenheiros no mesmo campo podem erguer
  // fuzileiros, canhões e aeronaves lado a lado.
  if ((state.config.troopRules ?? false) && (u.factoryBuildProgress ?? 100) < 100) {
    u.factoryBuildTime ??= u.factoryType ? FACTORY_BUILD_SECONDS[u.factoryType] : 20;
    u.factoryBuildProgress = Math.min(
      100,
      (u.factoryBuildProgress ?? 0) + (100 / Math.max(1, u.factoryBuildTime)) * dt,
    );
    addEffect(state, "build", u.x, u.y, u.radius * 2, { side: u.side });
    if (u.factoryBuildProgress >= 100 && u.factoryType) {
      addEffect(state, "text", u.x, u.y - u.radius - 2, 0, {
        text: factoryLabel(u.factoryType).toUpperCase(),
        side: u.side,
        ttl: 1.6,
        remaining: 1.6,
      });
      pushLog(
        state,
        u.side,
        "construcao",
        `${cfg.countryName} ergue a ${factoryLabel(u.factoryType)} em ${territory.name}.`,
      );
    }
    return true;
  }
  // Inicia a próxima peça da fila.
  if (!u.prodCardId) {
    const next = u.prodQueue?.shift();
    if (!next) {
      delete u.prodTerritoryId;
      return false;
    }
    const entry = u.producer?.find((p) => p.cardId === next);
    const card = militaryById(next);
    if (!entry || !card || card.kind !== "militar" || card.hero) {
      pushLog(state, u.side, "evento", `${card?.name ?? next} não pode ser produzido aqui.`);
      return true;
    }
    if (u.factoryType && factoryTypeForCard(next) !== u.factoryType) {
      pushLog(
        state,
        u.side,
        "construcao",
        `${factoryLabel(u.factoryType)} não produz ${card.name}.`,
      );
      return true;
    }
    // A fábrica PARA quando o campo está cheio ou o Sov acabou — a fila espera, não
    // se perde: quando houver Sov de novo, a obra recomeça. O efetivo NÃO é debitado:
    // a peça é recruta novo da fábrica, somado aos 200 homens da mobilização.
    const noSov = state.config.troopRules ?? false;
    const sov = effectiveCost(card, cfg.doctrine);
    if (aliveUnits(state, u.side) + 1 > MAX_UNITS_PER_SIDE) return true;
    if (!noSov && cfg.command < sov) return true;
    if (!noSov) cfg.command -= sov;
    u.prodCardId = next;
    u.prodProgress = 0;
    pushLog(state, u.side, "construcao", `${cfg.countryName} inicia produção de ${card.name}.`);
    return true;
  }
  // Obra em andamento: anda enquanto o engenheiro estiver no território.
  const entry = u.producer?.find((p) => p.cardId === u.prodCardId);
  const card = u.prodCardId ? militaryById(u.prodCardId) : null;
  // O Nó Central acelera a linha: 25% menos tempo de obra enquanto o lado o domina.
  u.prodProgress = (u.prodProgress ?? 0) + dt * (holdsStrategic(state, u.side) ? 1.25 : 1);
  addEffect(state, "build", u.x, u.y, 6, { side: u.side });
  if (u.prodProgress < (entry?.buildTime ?? 30) || !card) return true;
  // CONCLUSÃO: a peça nasce como pelotão próprio junto ao canteiro, ordem de
  // guarnição — protege a base até o plano de guerra dar a próxima missão.
  const groupId = `g${state.nextId}`;
  const groupLabel = nextPlatoonLabel(state, u.side);
  const nu = spawnUnit(
    state,
    u.side,
    card.id,
    clamp(u.x + 3, WORLD_X_MIN, WORLD_X_MAX),
    clamp(u.y + 4, WORLD_Y_MIN, WORLD_Y_MAX),
    {
      groupId,
      groupLabel,
    },
  );
  nu.goalX = nu.x;
  nu.goalY = nu.y;
  nu.holdAtGoal = true;
  nu.order = "manter";
  const needsCrew = card.category === "blindado" || card.domain === "aereo";
  if (needsCrew) nu.unmanned = true;
  cfg.units.push(nu);
  pushLog(
    state,
    u.side,
    "construcao",
    needsCrew
      ? `${cfg.countryName} conclui ${card.name} — SEM tripulação, aguardando fuzileiros.`
      : `${cfg.countryName} conclui ${card.name} — ${groupLabel} pronto para ordens.`,
  );
  // A ordem preditiva vence a guarnição padrão: se o jogador já programou o destino
  // desta peça, ela nasce marchando. Sem ordem, infantaria procura uma arma pesada
  // ou, se houver blindado vazio no bloco, vai tripulá-lo.
  if (!applyPendingOrder(state, u, nu, card.id)) {
    if (!needsCrew && !assignCrewTarget(state, nu)) {
      autoGarrison(state, u, nu, card.category);
    }
  }
  delete u.prodCardId;
  delete u.prodProgress;
  // FÁBRICA EM CICLO: só recomeça quando a fila inteira terminou; assim a ordem
  // "fuzileiro, tanque" se repete sem duplicar as peças no meio do ciclo.
  if (u.prodRepeat && (u.prodQueue?.length ?? 0) === 0 && u.prodTemplate?.length) {
    u.prodQueue = [...u.prodTemplate];
  }
  return true;
}

// TIPO DA FÁBRICA: a peça define a linha. O engenheiro que começa a fila com
// fuzileiros levanta uma fábrica de infantaria; outro, com canhões, levanta a de
// artilharia no MESMO campo. Um engenheiro não vira fábrica universal.
export function factoryTypeForCard(cardId: string): FactoryType {
  const card = militaryById(cardId);
  if (!card) return "apoio";
  if (card.category === "infantaria") return "infantaria";
  if (card.category === "artilharia") return "artilharia";
  if (card.category === "blindado") return "blindado";
  if (card.domain === "aereo") return "aereo";
  return "apoio";
}

export function factoryLabel(type: FactoryType): string {
  switch (type) {
    case "infantaria":
      return "Fábrica de Fuzileiros";
    case "artilharia":
      return "Fábrica de Canhões";
    case "blindado":
      return "Fábrica de Blindados";
    case "aereo":
      return "Fábrica de Aeronaves";
    default:
      return "Fábrica de Apoio";
  }
}

const FACTORY_BUILD_SECONDS: Record<FactoryType, number> = {
  infantaria: 18,
  artilharia: 24,
  blindado: 30,
  aereo: 30,
  apoio: 20,
};

/** Garante que o engenheiro tenha uma obra de fábrica do seu tipo. Não reinicia uma
 *  fábrica já pronta: o especialista que assume o canteiro herda a estrutura. */
function ensureFactory(u: BattleUnit): void {
  if (!u.factoryType || u.factoryBuildProgress !== undefined) return;
  u.factoryBuildProgress = 0;
  u.factoryBuildTime = FACTORY_BUILD_SECONDS[u.factoryType];
}

// Designa a missão de produção de um conjunto de unidades (só engenheiros com
// tabela de produção aceitam). `cardIds` é a fila na ordem de fabricação;
// `territoryId` é o canteiro. Devolve quantos engenheiros receberam a missão.
export function setProduction(
  state: BattleState,
  side: Side,
  sel: { groupId?: string; unitId?: string },
  cardIds: string[],
  territoryId?: string,
  repeat = false,
): number {
  const targets = unitsForSelection(state, side, sel).filter(
    (u) => u.alive && u.builder && u.producer?.length,
  );
  let assigned = 0;
  for (const u of targets) {
    const allowed = cardIds.filter((id) => u.producer?.some((p) => p.cardId === id));
    const firstType = allowed[0] ? factoryTypeForCard(allowed[0]!) : undefined;
    if (firstType && !u.factoryType) u.factoryType = firstType;
    ensureFactory(u);
    const queue = u.factoryType
      ? allowed.filter((id) => factoryTypeForCard(id) === u.factoryType)
      : allowed;
    if (allowed.length > 0 && queue.length === 0 && u.factoryType) {
      pushLog(
        state,
        side,
        "construcao",
        `${factoryLabel(u.factoryType)} não produz ${allowed
          .map((id) => militaryById(id)?.name ?? id)
          .join(", ")}.`,
      );
      continue;
    }
    u.prodQueue = [...queue];
    u.prodRepeat = repeat;
    if (repeat && queue.length > 0) u.prodTemplate = [...queue];
    else delete u.prodTemplate;
    if (territoryId) u.prodTerritoryId = territoryId;
    delete u.prodCardId;
    delete u.prodProgress;
    if (queue.length > 0 || territoryId) assigned += 1;
  }
  return assigned;
}

/** ACRESCENTA uma peça à fila sem cancelar a obra em andamento. É o gesto do jogador
 *  montando a linha: "mais um fuzileiro", "agora um tanque". */
export function addProduction(
  state: BattleState,
  side: Side,
  sel: { groupId?: string; unitId?: string },
  cardId: string,
  territoryId?: string,
  repeat?: boolean,
): number {
  const targets = unitsForSelection(state, side, sel).filter(
    (u) => u.alive && u.builder && u.producer?.some((p) => p.cardId === cardId),
  );
  let assigned = 0;
  const type = factoryTypeForCard(cardId);
  for (const u of targets) {
    if (!u.factoryType) u.factoryType = type;
    ensureFactory(u);
    if (u.factoryType !== type) {
      pushLog(
        state,
        side,
        "construcao",
        `${factoryLabel(u.factoryType)} não produz ${militaryById(cardId)?.name ?? cardId}.`,
      );
      continue;
    }
    if (territoryId && u.prodTerritoryId && u.prodTerritoryId !== territoryId) {
      // Mudou de canteiro: a obra anterior não continua no ar.
      delete u.prodCardId;
      delete u.prodProgress;
      u.prodQueue = [];
    }
    if (territoryId) u.prodTerritoryId = territoryId;
    u.prodQueue = [...(u.prodQueue ?? []), cardId];
    if (repeat !== undefined) u.prodRepeat = repeat;
    if (u.prodRepeat) {
      u.prodTemplate = [...(u.prodCardId ? [u.prodCardId] : []), ...(u.prodQueue ?? [])];
    }
    assigned += 1;
  }
  return assigned;
}

/** Liga/desliga o ciclo da fábrica sem tocar na fila atual. */
export function setProductionRepeat(
  state: BattleState,
  side: Side,
  sel: { groupId?: string; unitId?: string },
  repeat: boolean,
): number {
  const targets = unitsForSelection(state, side, sel).filter(
    (u) => u.alive && u.builder && u.producer?.length,
  );
  for (const u of targets) {
    ensureFactory(u);
    u.prodRepeat = repeat;
    if (repeat) {
      u.prodTemplate = [...(u.prodCardId ? [u.prodCardId] : []), ...(u.prodQueue ?? [])];
    } else {
      delete u.prodTemplate;
    }
  }
  return targets.length;
}

/** ESPECIALISTA ASSUME A FÁBRICA: o engenheiro especializado (canhão/blindado) toma
 *  o canteiro, troca a fila e libera as linhas dos engenheiros comuns que estavam ali
 *  — a fábrica passa a produzir a especialidade, não uma mistura. Devolve 1 se a
 *  assunção valeu (0 = sem especialista compatível ou canteiro inválido). */
export function takeoverProduction(
  state: BattleState,
  side: Side,
  sel: { groupId?: string; unitId?: string },
  territoryId: string,
  cardIds: string[],
): number {
  const territory = state.territories.find((t) => t.id === territoryId && t.owner === side);
  if (!territory) return 0;
  const cfg = side === "blue" ? state.blue : state.red;
  const specialist = unitsForSelection(state, side, sel).find(
    (u) => u.alive && u.producer?.some((p) => cardIds.includes(p.cardId)),
  );
  if (!specialist) return 0;
  const queue = cardIds.filter((id) => specialist.producer?.some((p) => p.cardId === id));
  if (queue.length === 0) return 0;
  // Engenheiros comuns do mesmo canteiro devolvem a linha: voltam a reparar/construir.
  for (const u of cfg.units) {
    if (u.id === specialist.id || u.prodTerritoryId !== territoryId) continue;
    delete u.prodQueue;
    delete u.prodCardId;
    delete u.prodProgress;
    delete u.prodTerritoryId;
  }
  setProduction(state, side, { unitId: specialist.id }, queue, territoryId);
  pushLog(
    state,
    side,
    "construcao",
    `${cfg.countryName}: especialista assume a fábrica de ${territory.name} — nova fila de produção.`,
  );
  return 1;
}

// Designa um engenheiro para construir uma ponte. Devolve 1 se alguém aceitou a
// missão (0 = sem construtor elegível ou ponte inexistente/já pronta).
export function setBridgeMission(
  state: BattleState,
  side: Side,
  sel: { groupId?: string; unitId?: string },
  bridgeSiteId: string,
): number {
  const site = state.bridges?.find((b) => b.id === bridgeSiteId && !b.built);
  if (!site) return 0;
  const targets = unitsForSelection(state, side, sel).filter((u) => u.alive && u.builder);
  if (targets.length === 0) return 0;
  const u = targets[0]!;
  u.bridgeSiteId = site.id;
  delete u.goalX;
  delete u.goalY;
  delete u.prodCardId;
  delete u.prodProgress;
  u.prodQueue = [];
  delete u.prodTerritoryId;
  delete u.buildTerritoryId;
  delete u.buildReservedId;
  return 1;
}

// Engenheiro: repara estruturas aliadas danificadas e, quando não há reparo a
// fazer, procura um território conquistado sem base e ergue a instalação. Nunca
// fica parado: construir → reparar → expandir → repetir enquanto estiver vivo.
// Retorna true quando consumiu o passo da unidade (trabalho ou deslocamento).
function updateBuilder(state: BattleState, u: BattleUnit, dt: number): boolean {
  // -1. PONTE: engenheiro designado marcha até o tabuleiro e ergue a travessia.
  // Concluída, o retângulo volta a `water[].bridges` e a água passa a deixar cruzar.
  if (u.bridgeSiteId) {
    const site = state.bridges?.find((b) => b.id === u.bridgeSiteId);
    if (!site || site.built) {
      delete u.bridgeSiteId;
    } else {
      // O canteiro fica no MEIO do rio: a margem já está ao alcance quando o vão
      // é largo. Medir 5 unidades fixas prendia o engenheiro na beira, tentando
      // entrar na água para sempre.
      const reach = Math.max(5, Math.max(site.w, site.h) / 2 + 2);
      if (dist(u.x, u.y, site.x, site.y) > reach) {
        u.aim = Math.atan2(site.y - u.y, site.x - u.x);
        moveToward(state, u, site.x, site.y, dt, 1);
        return true;
      }
      site.progress = Math.min(100, site.progress + (100 / site.buildTime) * dt);
      site.builderId = u.id;
      addEffect(state, "build", site.x, site.y, Math.max(site.w, site.h) * 0.6, { side: u.side });
      if (site.progress >= 100) {
        site.built = true;
        const band = state.config.arena.water?.[site.bandIndex];
        if (band) {
          band.bridges.push({
            x: site.x - site.w / 2,
            y: site.y - site.h / 2,
            w: site.w,
            h: site.h,
          });
        }
        const countryName = u.side === "blue" ? state.blue.countryName : state.red.countryName;
        pushLog(
          state,
          u.side,
          "construcao",
          `${countryName} inaugura a ponte — a travessia está aberta.`,
        );
      }
      return true;
    }
  }

  // 0. PRODUÇÃO: engenheiro com fila designada fabrica tropas no território. Enquanto
  // produz, ele está vulnerável e não repara/constrói — é a aposta do canteiro.
  if ((u.prodQueue?.length ?? 0) > 0 || u.prodCardId) {
    if (updateProduction(state, u, dt)) return true;
  }

  // PLANO DE GUERRA: sem missão de produção própria, o engenheiro assume o canteiro
  // automático do lado — o território aliado mais próximo fabrica a rotação da
  // doutrina. É a fábrica pré-estabelecida: ninguém precisa mandar, a fase já sabe
  // o que cada canteiro deve produzir.
  if (u.producer?.length && !u.prodCardId && (u.prodQueue?.length ?? 0) === 0) {
    const plan = state.config.warPlan?.production?.[u.side];
    if (plan?.length) {
      // DISTRIBUI AS LINHAS: o engenheiro procura o canteiro aliado com MENOS linhas
      // ativas; empate resolve pela distância. Assim mais território = mais fábricas
      // de verdade, em vez de todo mundo se empilhar no canteiro mais próximo.
      const site = state.territories
        .filter((t) => t.owner === u.side)
        .sort(
          (a, b) =>
            productionLoad(state, u.side, a.id) - productionLoad(state, u.side, b.id) ||
            dist(u.x, u.y, a.x, a.y) - dist(u.x, u.y, b.x, b.y),
        )[0];
      if (site) {
        setProduction(
          state,
          u.side,
          { unitId: u.id },
          [...plan, ...plan, ...plan, ...plan],
          site.id,
        );
        return true;
      }
    }
  }

  // 0. Ordem explícita de reparo: o jogador clicou numa estrutura aliada danificada.
  if (u.attackStructureId) {
    const ordered = state.structures.find((x) => x.id === u.attackStructureId);
    if (ordered && ordered.alive && ordered.side === u.side) {
      if (dist(u.x, u.y, ordered.x, ordered.y) > u.range + ordered.radius) {
        u.aim = Math.atan2(ordered.y - u.y, ordered.x - u.x);
        moveToward(state, u, ordered.x, ordered.y, dt, 1);
        return true;
      }
      if (ordered.hp < ordered.maxHp) {
        ordered.hp = Math.min(ordered.maxHp, ordered.hp + 26 * dt);
        addEffect(state, "build", ordered.x, ordered.y, ordered.radius * 0.8, { side: u.side });
        return true;
      }
      delete u.attackStructureId;
    }
  }

  // 1. Reparo imediato quando há estrutura aliada danificada ao alcance.
  const adjacent = state.structures.find(
    (s) =>
      s.alive &&
      !s.underConstruction &&
      s.side === u.side &&
      s.hp < s.maxHp &&
      dist(s.x, s.y, u.x, u.y) <= u.range + s.radius,
  );
  if (adjacent) {
    adjacent.hp = Math.min(adjacent.maxHp, adjacent.hp + 18 * dt);
    addEffect(state, "build", adjacent.x, adjacent.y, adjacent.radius * 0.8, { side: u.side });
    return true;
  }

  // 2. Ocioso: caminha até uma base aliada danificada próxima para repará-la. Um
  // engenheiro já comprometido com um canteiro NÃO larga a obra a cada arranhão numa
  // base vizinha — esse vaivém era uma das causas da marcha sem rumo.
  if (!u.buildTerritoryId && !u.buildReservedId) {
    const hurt = nearestDamagedAlly(state, u, 34);
    if (hurt && dist(u.x, u.y, hurt.x, hurt.y) > u.range + hurt.radius) {
      u.aim = Math.atan2(hurt.y - u.y, hurt.x - u.x);
      moveToward(state, u, hurt.x, hurt.y, dt, 1);
      return true;
    }
  }

  const site = buildSite(state, u);
  if (!site) {
    delete u.buildTerritoryId;
    return false;
  }
  const underConstruction = state.structures.find(
    (s) => s.alive && s.underConstruction && s.side === u.side && s.territoryId === site.id,
  );
  if (underConstruction) {
    if (dist(u.x, u.y, underConstruction.x, underConstruction.y) > BUILD_RANGE) {
      u.aim = Math.atan2(underConstruction.y - u.y, underConstruction.x - u.x);
      moveToward(state, u, underConstruction.x, underConstruction.y, dt, 1);
    } else {
      underConstruction.buildProgress = Math.min(
        100,
        underConstruction.buildProgress + (100 / Math.max(1, underConstruction.buildTime)) * dt,
      );
      underConstruction.hp = Math.max(
        underConstruction.hp,
        Math.round(underConstruction.maxHp * 0.15 * (1 + underConstruction.buildProgress / 100)),
      );
      if (underConstruction.buildProgress >= 100) {
        underConstruction.underConstruction = false;
        underConstruction.hp = underConstruction.maxHp;
        const countryName = u.side === "blue" ? state.blue.countryName : state.red.countryName;
        pushLog(state, u.side, "construcao", `${countryName} conclui ${underConstruction.name}.`);
      } else {
        addEffect(
          state,
          "build",
          underConstruction.x,
          underConstruction.y,
          underConstruction.radius,
          { side: u.side },
        );
      }
    }
    return true;
  }

  if (dist(u.x, u.y, site.x, site.y) > site.radius) {
    u.aim = Math.atan2(site.y - u.y, site.x - u.x);
    moveToward(state, u, site.x, site.y, dt, 1);
    return true;
  }
  startConstruction(state, u, site);
  return true;
}

function nearestDamagedAlly(state: BattleState, u: BattleUnit, search: number): Structure | null {
  let best: { s: Structure; d: number } | null = null;
  for (const s of state.structures) {
    if (!s.alive || s.underConstruction || s.side !== u.side || s.hp >= s.maxHp) continue;
    const d = dist(u.x, u.y, s.x, s.y);
    if (d > search) continue;
    if (!best || d < best.d) best = { s, d };
  }
  return best?.s ?? null;
}

function buildSite(state: BattleState, u: BattleUnit): Territory | null {
  const cfg = u.side === "blue" ? state.blue : state.red;
  // Territórios já reservados por OUTRO engenheiro aliado (marchando para lá ou já
  // construindo): dois construtores no mesmo canteiro ficavam empilhados e a separação
  // os jogava de um lado para o outro. Cada engenheiro busca um canteiro livre antes de
  // dividir um já ocupado.
  const claimed = new Set(
    cfg.units
      .filter((x) => x.alive && x.id !== u.id)
      .map((x) => x.buildReservedId ?? x.buildTerritoryId)
      .filter((id): id is string => Boolean(id)),
  );
  const free = (t: Territory) =>
    t.owner === u.side && canBuildAt(state, u.side, t) && !claimed.has(t.id);
  const claim = (t: Territory): Territory => {
    u.buildReservedId = t.id;
    return t;
  };
  // Ordem explícita do jogador tem prioridade: construir/segurar aquele território.
  if (u.attackTerritoryId) {
    const forced = state.territories.find((t) => t.id === u.attackTerritoryId);
    if (forced && free(forced)) return claim(forced);
  }
  const candidates = state.territories.filter(free);
  // Sem canteiro LIVRE, o engenheiro NÃO se junta a um canteiro ocupado: dois construtores
  // no mesmo alvo ficavam empilhados e a separação os arremessava de um lado para o outro
  // (o vaivém). Ele fica ocioso (repara, ou espera) até abrir um canteiro.
  if (candidates.length === 0) return null;
  // ALVO FIXO: o engenheiro escolhe UM território e marcha até ele. Reavaliar o "mais
  // próximo" a cada quadro o fazia trocar de alvo entre dois territórios quase
  // equidistantes (a distância oscila enquanto ele anda) e inverter o sentido da marcha.
  if (u.buildReservedId) {
    const held = candidates.find((t) => t.id === u.buildReservedId);
    if (held) return held;
  }
  return claim(candidates.sort((a, b) => dist(u.x, u.y, a.x, a.y) - dist(u.x, u.y, b.x, b.y))[0]!);
}

// Um território aceita obra se ainda não tem base concluída nem outra base aliada
// operacional por perto (distância mínima entre bases). Uma base ainda EM OBRA no
// próprio território libera o engenheiro para continuar a construção.
function canBuildAt(state: BattleState, side: Side, t: Territory): boolean {
  for (const s of state.structures) {
    if (!s.alive || s.side !== side) continue;
    if (s.territoryId === t.id) return s.underConstruction;
    if (s.kind === "base-avancada" && dist(s.x, s.y, t.x, t.y) < MIN_TERRITORY_GAP) return false;
  }
  return true;
}

// Posto de Socorro: não combate; cura infantaria aliada ferida num pulso por cadência.
// Retorna true quando consumiu o passo da unidade (cura em andamento).
function updateSupport(state: BattleState, u: BattleUnit, dt: number): boolean {
  const cfg = u.side === "blue" ? state.blue : state.red;
  const wounded = cfg.units.find(
    (a) =>
      a.alive &&
      a.id !== u.id &&
      a.category === "infantaria" &&
      a.hp < a.maxHp &&
      dist(a.x, a.y, u.x, u.y) <= u.range + a.radius,
  );
  if (wounded) {
    if (u.readyIn <= 0) {
      wounded.hp = Math.min(wounded.maxHp, wounded.hp + u.heal);
      u.readyIn = u.cooldown;
      addEffect(state, "build", wounded.x, wounded.y, wounded.radius, { side: u.side });
    }
    u.aim = Math.atan2(wounded.y - u.y, wounded.x - u.x);
    return true;
  }
  return false;
}

function startConstruction(state: BattleState, u: BattleUnit, site: Territory): void {
  const spec: StructureSpec = {
    id: `adv-${state.nextId++}`,
    kind: "base-avancada",
    side: u.side,
    name: `Base Avançada ${site.name}`,
    x: site.x,
    y: site.y,
    radius: 6,
    hp: 1600,
    dmg: 60,
    range: 16,
    cooldown: 1.1,
    targets: "ambos",
    buildTime: BUILD_TIME,
  };
  const s = makeStructure(spec);
  s.territoryId = site.id;
  state.structures.push(s);
  u.buildTerritoryId = site.id;
  const countryName = u.side === "blue" ? state.blue.countryName : state.red.countryName;
  pushLog(state, u.side, "construcao", `${countryName} inicia base avançada em ${site.name}.`);
}

function canShoot(u: BattleUnit): boolean {
  return u.dmg > 0 && u.weapon.projectileSpeed > 0;
}

interface TargetRef {
  x: number;
  y: number;
  id: string;
  kind: "unit" | "structure";
  category?: UnitCategory;
  domain?: string;
  radius: number;
  // A unidade porta uma carta ausente do nosso arsenal: alvo de CAPTURA prioritário.
  bounty?: boolean;
}

function normalizeAngle(a: number): number {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

/** FLANCO: atacar pela lateral ou pelas costas de quem está engajado vale mais.
 *  O alvo aponta a arma para o inimigo atual; quem chega de outro ângulo pega a
 *  formação desprevenida. É a recompensa por manobrar em vez de empilhar no centro. */
function flankingMultiplier(
  from: BattleUnit | null,
  target: BattleUnit,
): { mult: number; label: string | null } {
  if (!from || from.domain !== "terra" || target.domain !== "terra")
    return { mult: 1, label: null };
  const facing = target.heading ?? target.aim;
  const toAttacker = Math.atan2(from.y - target.y, from.x - target.x);
  const delta = Math.abs(normalizeAngle(toAttacker - facing));
  const rear = delta > Math.PI * 0.66;
  const side = delta > Math.PI * 0.36;
  if (!rear && !side) return { mult: 1, label: null };
  let mult = rear ? 1.35 : 1.15;
  if (target.engaged) mult += 0.05;
  return { mult, label: rear ? "FLANCO" : "LATERAL" };
}

/** FOCO: cada aliado que já mira o mesmo alvo soma 8% de dano, até +24%. */
function focusMultiplier(
  state: BattleState,
  from: BattleUnit | null,
  target: BattleUnit,
): { mult: number; count: number } {
  if (!from) return { mult: 1, count: 0 };
  const cfg = from.side === "blue" ? state.blue : state.red;
  let count = 0;
  for (const a of cfg.units) {
    if (!a.alive || a.id === from.id) continue;
    if (a.targetId === target.id) count += 1;
  }
  return { mult: 1 + Math.min(0.24, count * 0.08), count };
}

/** AURA DO CHANCELER: o comandante inspira quem está perto. +10% de dano e um
 *  anel visível no campo; perder o herói também é perder essa coesão. */
function heroAuraMultiplier(state: BattleState, u: BattleUnit): number {
  if (!(state.config.troopRules ?? false) || u.hero) return 1;
  const heroId = state.heroes[u.side].unitId;
  if (!heroId) return 1;
  const hero = findUnit(state, heroId);
  if (!hero?.alive) return 1;
  return dist(u.x, u.y, hero.x, hero.y) <= 18 ? 1.1 : 1;
}

function selectTarget(state: BattleState, u: BattleUnit): TargetRef | null {
  const enemy = other(u.side);
  const enemyCfg = enemy === "blue" ? state.blue : state.red;
  const priority = priorityFor(u);
  const tactics = tacticsFor(u.cardId);

  const units: TargetRef[] = [];
  for (const e of enemyCfg.units) {
    if (!e.alive) continue;
    // Prisioneiro rendido já saiu do combate: não se atira em quem se rendeu.
    if (e.surrendered) continue;
    if (!isVisibleTo(state, e, u.side)) continue;
    if (!targetsDomain(u.targets, e.domain)) continue;
    const d = dist(u.x, u.y, e.x, e.y);
    // ORDEM CAPTURAR: o alvo designado é sempre considerado — a tropa marcha até ele
    // mesmo fora do alcance de tiro (é uma caçada, não um engajamento parado).
    const isCaptureTarget = u.captureOrder === true && e.id === u.captureTargetId;
    if (d > u.range + e.radius && !isCaptureTarget) continue;
    units.push({
      x: e.x,
      y: e.y,
      id: e.id,
      kind: "unit",
      category: e.category,
      domain: e.domain,
      radius: e.radius,
      ...(e.bounty ? { bounty: true } : {}),
    });
  }

  const structures: TargetRef[] = [];
  if (!u.builder) {
    for (const s of state.structures) {
      if (!s.alive || s.side === u.side) continue;
      if (!targetsDomain(u.targets, "terra")) continue;
      const d = dist(u.x, u.y, s.x, s.y);
      if (d > u.range + s.radius) continue;
      structures.push({ x: s.x, y: s.y, id: s.id, kind: "structure", radius: s.radius });
    }
  }

  const score = (t: TargetRef): number => {
    const d = dist(u.x, u.y, t.x, t.y);
    let s = -d;
    // Alvo ordenado pelo jogador tem prioridade absoluta sobre a escolha automática.
    if (t.id === u.attackStructureId || t.id === u.attackTerritoryId || t.id === u.targetId)
      s += 1000;
    if (t.kind === "unit" && t.category && priority.includes(t.category)) s += 40;
    if (t.kind === "structure") s += 6;
    // ESPÓLIO: a tropa reconhece a unidade que porta uma carta que ainda não temos e a
    // caça com afinco — capturar a carta vale mais que a baixa em si.
    if (t.bounty) s += 120;
    if (t.kind === "unit" && (state.config.troopRules ?? false)) {
      const e = findUnit(state, t.id);
      if (e) {
        // FOGO CONCENTRADO: alvo já ferido, marcado ou suprimido vira ímã. O pelotão
        // não se dispersa em duelo individual — ele derruba a peça mais fraca primeiro.
        if (tactics.focus) s += (1 - Math.max(0, e.hp) / Math.max(1, e.maxHp)) * 30;
        if ((e.markTimer ?? 0) > 0) s += 34;
        if ((e.suppressed ?? 0) > 0) s += 8;
        if (e.hero) s += 18;
        if (u.category === "reconhecimento" && e.category === "artilharia") s += 28;
        if (u.category === "blindado" && e.category === "infantaria") s += 14;
        if (
          u.category === "infantaria" &&
          e.category === "blindado" &&
          u.cardId === "inf-antitanque"
        )
          s += 34;
      }
      const cfg = u.side === "blue" ? state.blue : state.red;
      let focus = 0;
      for (const a of cfg.units) if (a.alive && a.id !== u.id && a.targetId === t.id) focus += 1;
      s += Math.min(3, focus) * 12;
    }
    return s;
  };

  const all = [...units, ...structures];
  if (all.length === 0) return null;
  all.sort((a, b) => score(b) - score(a));
  const best = all[0]!;
  if (best.kind === "unit") {
    u.targetId = best.id;
    delete u.targetStructureId;
  } else {
    u.targetStructureId = best.id;
    delete u.targetId;
  }
  return best;
}

function priorityFor(u: BattleUnit): UnitCategory[] {
  try {
    return militaryById(u.cardId).priority ?? [];
  } catch {
    return [];
  }
}

function targetsDomain(profile: string, domain: string): boolean {
  if (profile === "ambos") return true;
  return profile === domain;
}

// ---------------------------------------------------------------------------
// Sistema universal de armas: cada disparo gera projétil real + efeitos
// ---------------------------------------------------------------------------

// Habilidade ativa da unidade (definida em troops.ts). Só vale no teatro de soldados:
// as simulações antigas de balanceamento continuam rodando com o motor clássico.
function signatureOf(state: BattleState, u: BattleUnit): ActiveSignatureId | null {
  if (!(state.config.troopRules ?? false)) return null;
  return activeSignature(u.cardId)?.id ?? null;
}

// Desvio padrão do impacto: dispersão da arma escalada pela distância do alvo e
// pela supressão do atirador. O erro em si é triangular (soma de dois uniformes
// do RNG determinístico) — nem sempre no centro, nem sempre no limite.
function dispersionSigma(u: BattleUnit, w: WeaponSpec, distTo: number): number {
  const base = w.dispersion ?? DISPERSION_BY_KIND[w.kind] ?? 0.3;
  return base * (distTo / 30) * ((u.suppressed ?? 0) > 0 ? SUPPRESS_ACC_MULT : 1);
}

function spreadOffset(state: BattleState, sigma: number): number {
  if (sigma <= 0) return 0;
  return (nextRng(state) - 0.5 + (nextRng(state) - 0.5)) * sigma;
}

function fireWeapon(state: BattleState, u: BattleUnit, target: TargetRef): void {
  const w = u.weapon;
  const angle = Math.atan2(target.y - u.y, target.x - u.x);
  const mx = u.x + Math.cos(angle) * (u.radius + w.muzzle);
  const my = u.y + Math.sin(angle) * (u.radius + w.muzzle);
  let dmg = u.dmg * combinedArmsMultiplier(state, u) * heroAuraMultiplier(state, u);
  u.shots = (u.shots ?? 0) + 1;
  const sig = signatureOf(state, u);
  // EMBOSCADA (caça-tanques): o primeiro disparo contra blindado é o dobro — quem
  // entrou no ângulo preparado paga o preço de uma vez.
  if (sig === "emboscada" && u.shots === 1 && target.kind === "unit") {
    const first = findUnit(state, target.id);
    if (first?.category === "blindado") dmg *= 2;
  }
  u.recoil = 1;
  addEffect(state, "muzzle", mx, my, u.radius * 0.8, { side: u.side });

  // PRECISÃO: a arma não acerta o centro do alvo — o ponto de impacto erra em torno
  // dele conforme a dispersão, a distância e a supressão do atirador. O acerto direto
  // exige que o erro caia dentro do raio do alvo (+ folga); fora disso é tiro que
  // passa perto — e perto também cala (supressão).
  const sigma = dispersionSigma(u, w, dist(u.x, u.y, target.x, target.y));
  const aimX = target.x + spreadOffset(state, sigma);
  const aimY = target.y + spreadOffset(state, sigma);
  const missDist = dist(aimX, aimY, target.x, target.y);
  const directHit = missDist <= target.radius + HIT_SLACK;
  // RASPÃO: o erro que passa perto ainda fere — estilhaço e pressão de gases não
  // perdoam. Sem isto, cada metro de dispersão virava letalidade zero e as batalhas
  // longas nunca terminavam (foi o que desequilibrou a campanha inteira).
  const nearMiss = !directHit && missDist <= target.radius + HIT_SLACK + 1.8;

  if (w.tracer) {
    addEffect(state, "tracer", mx, my, 0, { x2: aimX, y2: aimY, side: u.side });
    // RAJADA: o gatilho automático cospe mais traçantes no mesmo instante. São
    // visuais — o dano continua concentrado no disparo principal — mas é o que faz
    // fuzil automático, VBTP e assalto parecerem armas de verdade no campo.
    const burst = Math.max(1, Math.min(6, w.burst ?? 1));
    const reach = dist(mx, my, aimX, aimY);
    for (let b = 1; b < burst; b++) {
      const jitter = (b - (burst - 1) / 2) * 0.028;
      addEffect(state, "tracer", mx, my, 0, {
        x2: mx + Math.cos(angle + jitter) * reach,
        y2: my + Math.sin(angle + jitter) * reach,
        side: u.side,
      });
      addEffect(state, "muzzle", mx, my, u.radius * 0.35, { side: u.side });
    }
    if (directHit) {
      applyHit(state, u, target, dmg, aimX, aimY, u.dmgVs);
    } else if (nearMiss) {
      applyHit(state, u, target, dmg * 0.35, aimX, aimY, u.dmgVs);
      addEffect(state, "smoke", aimX, aimY, 0.7);
    } else {
      // TIRO QUE PASSA: o rastro termina no erro — poeira no chão e supressão em quem
      // estava perto. Fuzil de trincheira erra, mas o zumbido continua assustando.
      addEffect(state, "impact", aimX, aimY, 0.8);
      addEffect(state, "smoke", aimX, aimY, 0.7);
      suppressNearMiss(state, aimX, aimY);
    }
    // GRANADA DE ASSALTO: a cada 4º disparo a explosão atinge o grupo inimigo ao redor
    // do alvo, não só a unidade mirada.
    if (sig === "granada" && u.shots % 4 === 0) {
      const foes = u.side === "blue" ? state.red : state.blue;
      const blast = u.radius + 4;
      for (const e of foes.units) {
        if (!e.alive || e.id === target.id) continue;
        if (dist(e.x, e.y, target.x, target.y) > blast) continue;
        applyHit(
          state,
          u,
          { x: e.x, y: e.y, id: e.id, kind: "unit", radius: e.radius },
          dmg * 0.7,
          e.x,
          e.y,
          u.dmgVs,
        );
      }
      addEffect(state, "explosion", target.x, target.y, blast);
    }
    return;
  }

  const kind: Projectile["kind"] =
    w.kind === "missil" ? "missile" : w.kind === "atgm" || w.kind === "lmf" ? "rocket" : "shell";

  const create = (tx: number, ty: number, shotDmg: number): void => {
    const ang = Math.atan2(ty - my, tx - mx);
    state.projectiles.push({
      id: `p${state.nextId++}`,
      side: u.side,
      kind,
      x: mx,
      y: my,
      startX: mx,
      startY: my,
      vx: Math.cos(ang) * w.projectileSpeed,
      vy: Math.sin(ang) * w.projectileSpeed,
      speed: w.projectileSpeed,
      dmg: shotDmg,
      splash: w.splash,
      arc: w.arc,
      homing: w.homing,
      ...(u.dmgVs ? { dmgVs: u.dmgVs } : {}),
      targetId: target.id,
      targetKind: target.kind,
      targetX: tx,
      targetY: ty,
      travelled: 0,
      totalDistance: Math.max(0.1, dist(mx, my, tx, ty)),
      remaining: 6,
      alive: true,
    });
  };

  if (w.kind === "lmf") {
    // Salva de foguetes: o dano é DIVIDIDO entre os foguetes. Sem isso, cada foguete
    // aplicava o dano cheio e a salva multiplicava o poder por 5 (dizimava infantaria).
    // O centro da salva herda o erro de pontaria da peça; cada foguete ainda espalha.
    const rockets = 5;
    const shotDmg = dmg / rockets;
    for (let i = 0; i < rockets; i++) {
      const spread = (i - 2) * 2.2;
      const jitter = (nextRng(state) - 0.5) * 2;
      create(aimX + spread + jitter, aimY + jitter, shotDmg);
    }
  } else if (sig === "rajada" && u.shots % 5 === 0) {
    // RAJADA DE TRÊS (canhão de campanha): a cada 5º disparo, três granadas em leque.
    for (let i = -1; i <= 1; i++) {
      create(aimX + i * 2.8, aimY + Math.abs(i) * 1.6, dmg * 0.6);
    }
  } else {
    create(aimX, aimY, dmg);
  }
}

function applyHit(
  state: BattleState,
  source: BattleUnit,
  target: TargetRef,
  dmg: number,
  hx: number,
  hy: number,
  dmgVs?: Partial<Record<UnitCategory, number>>,
): void {
  const sig = signatureOf(state, source);
  if (target.kind === "unit") {
    const e = findUnit(state, target.id);
    if (e && e.alive) {
      damageUnit(state, e, dmg, source, dmgVs);
      // SER ATINGIDO CALA: mesmo sem explosão, o impacto direto suprime um instante.
      e.suppressed = Math.max(e.suppressed ?? 0, 0.6);
      // MARCA ALVO (drone de combate): o marcado leva +25% de toda a força por 6 s.
      if (sig === "marca") e.markTimer = 6;
      addEffect(state, "impact", e.x, e.y, e.radius * 0.6);
    }
  } else {
    const s = state.structures.find((x) => x.id === target.id);
    if (s && s.alive) {
      // DEMOLIÇÃO (engenheiros): obra parada cai na metade do tempo.
      damageStructure(state, s, sig === "demolicao" ? dmg * 2 : dmg, source);
      // FOGO DIRETO DELATA: atirar numa instalação revela o atirador por instantes —
      // clarão e estrondo não se escondem.
      source.revealed = Math.max(source.revealed ?? 0, 5);
      addEffect(state, "impact", hx, hy, 2);
    }
  }
}

// ---------------------------------------------------------------------------
// Projéteis: física, perseguição, colisão e explosão
// ---------------------------------------------------------------------------

function updateProjectiles(state: BattleState, dt: number): void {
  for (const p of state.projectiles) {
    if (!p.alive) continue;
    p.remaining -= dt;
    if (p.remaining <= 0) {
      explode(state, p);
      continue;
    }

    if (p.homing && p.targetId) {
      const t =
        p.targetKind === "structure"
          ? findStructure(state, p.targetId)
          : findUnit(state, p.targetId);
      if (t && t.alive !== false) {
        p.targetX = t.x;
        p.targetY = t.y;
      }
    }

    const dx = p.targetX - p.x;
    const dy = p.targetY - p.y;
    const d = Math.hypot(dx, dy);
    const step = p.speed * dt;

    if (d <= step) {
      p.x = p.targetX;
      p.y = p.targetY;
      explode(state, p);
      continue;
    }

    p.vx = (dx / d) * p.speed;
    p.vy = (dy / d) * p.speed;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.travelled += step;
    // RASTRO DE FOGUETE: a cada ~2,5 unidades o míssil deixa uma bolha de fumaça.
    // É o que dá leitura de "foguete de verdade" cruzando o campo, não um ponto seco.
    if (p.kind === "rocket" || p.kind === "missile") {
      p.trail = (p.trail ?? 0) + step;
      if (p.trail >= 2.5) {
        p.trail = 0;
        addEffect(state, "smoke", p.x, p.y, p.kind === "missile" ? 0.8 : 0.55, { side: p.side });
      }
    }

    if (intercept(state, p)) explode(state, p);
  }
  state.projectiles = state.projectiles.filter((p) => p.alive);
}

function intercept(state: BattleState, p: Projectile): boolean {
  const enemy = other(p.side);
  const enemyCfg = enemy === "blue" ? state.blue : state.red;
  for (const u of enemyCfg.units) {
    if (!u.alive) continue;
    if (p.targetKind === "unit" && u.id === p.targetId) continue;
    if (dist(p.x, p.y, u.x, u.y) <= u.radius * 0.7) return true;
  }
  for (const s of state.structures) {
    if (!s.alive || s.side !== enemy) continue;
    if (p.targetKind === "structure" && s.id === p.targetId) continue;
    if (dist(p.x, p.y, s.x, s.y) <= s.radius * 0.7) return true;
  }
  return false;
}

function explode(state: BattleState, p: Projectile): void {
  p.alive = false;
  const enemy = other(p.side);
  // Projétil sem área (tiro direto que errou o centro) só fere quem está BEM perto:
  // sem isso, qualquer raspão do raio generoso aplicava dano cheio e o erro de
  // pontaria não mudava nada.
  const radius = p.splash > 0 ? p.splash : 0.9;
  addEffect(state, p.splash > 0 ? "explosion" : "impact", p.x, p.y, radius);
  // Fumaça em TODA detonação: o impacto de fuzil levanta poeira, o obus deixa
  // coluna de fumaça. É o que dá peso ao combate e diferencia calibres.
  addEffect(state, "smoke", p.x, p.y, radius * (p.splash > 0 ? 1.25 : 0.7));
  if (p.splash > 0) addEffect(state, "spark", p.x, p.y, radius * 0.5);
  // MARCA DE GUERRA: explosões grandes deixam cratera/queimado no campo por dezenas
  // de segundos — o teatro conta a batalha depois que o fogo apaga.
  if (p.splash >= 2.5) {
    addEffect(state, "decal", p.x, p.y, p.splash * 0.85, { ttl: 55, remaining: 55 });
  }

  // SUPRESSÃO: a explosão não precisa matar para calar — quem está perto fica
  // atordoado, atira mais devagar e erra mais. Vale para os DOIS lados: a
  // artilharia não distingue amigo de inimigo no estouro.
  const supR = radius + SUPPRESS_NEAR;
  for (const side of ["blue", "red"] as Side[]) {
    const cfg = side === "blue" ? state.blue : state.red;
    for (const u of cfg.units) {
      if (!u.alive) continue;
      const reach = supR + u.radius;
      const d = dist(p.x, p.y, u.x, u.y);
      if (d <= reach) {
        u.suppressed = Math.max(u.suppressed ?? 0, 0.4 + SUPPRESS_MAX * (1 - d / reach));
      }
    }
  }

  const enemyCfg = enemy === "blue" ? state.blue : state.red;
  for (const u of enemyCfg.units) {
    if (!u.alive) continue;
    if (dist(p.x, p.y, u.x, u.y) <= radius + u.radius) {
      const falloff =
        p.splash > 0 ? Math.max(0.45, 1 - dist(p.x, p.y, u.x, u.y) / (radius + u.radius)) : 1;
      damageUnit(state, u, p.dmg * falloff, null, p.dmgVs);
    }
  }
  for (const s of state.structures) {
    if (!s.alive || s.side !== enemy) continue;
    if (dist(p.x, p.y, s.x, s.y) <= radius + s.radius) {
      const falloff =
        p.splash > 0 ? Math.max(0.45, 1 - dist(p.x, p.y, s.x, s.y) / (radius + s.radius)) : 1;
      damageStructure(state, s, p.dmg * falloff, null);
      // CONTRA-BATERIA: o impacto na instalação denuncia a posição do atirador —
      // o estrondo e o clarão do disparo revelam a bateria por instantes. Sem isto,
      // uma artilharia plantada no limite do alcance executava a base sem nunca
      // ser vista (fog-of-war degenerado).
      const shooterCfg = p.side === "blue" ? state.blue : state.red;
      for (const su of shooterCfg.units) {
        if (su.alive && dist(su.x, su.y, p.startX, p.startY) <= 14) {
          su.revealed = Math.max(su.revealed, 7);
        }
      }
    }
  }
}

// SUPRESSÃO POR IMPACTO PRÓXIMO: um tiro que passa raspando (traçante errado,
// projétil que cai perto) ainda cala quem estava na trajetória.
function suppressNearMiss(state: BattleState, x: number, y: number): void {
  for (const side of ["blue", "red"] as Side[]) {
    const cfg = side === "blue" ? state.blue : state.red;
    for (const u of cfg.units) {
      if (!u.alive) continue;
      if (dist(x, y, u.x, u.y) <= SUPPRESS_NEAR + u.radius) {
        u.suppressed = Math.max(u.suppressed ?? 0, 0.5);
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Separação entre unidades — sem empilhamento
// ---------------------------------------------------------------------------
//
// Sem isto as tropas convergem para o mesmo ponto e atravessam umas às outras,
// parecendo um único pixel se movendo. A separação empurra suavemente cada par de
// unidades próximas para lados opostos, preservando a formação como um grupo em
// marcha. Quem recebeu ordem de MANTER posição é imóvel: só a unidade em movimento é
// desviada, então a tropa "segurando o terreno" não é arrastada. Unidades aéreas não
// colidem com terrestres (voam por cima).
function applySeparation(state: BattleState): void {
  const list: BattleUnit[] = [];
  for (const side of ["blue", "red"] as Side[]) {
    const cfg = side === "blue" ? state.blue : state.red;
    for (const u of cfg.units) if (u.alive) list.push(u);
  }
  if (list.length < 2) return;
  // Quem está PARADO e atirando (engajado) ou segurando posição cede menos no empurrão:
  // ele já está na posição de tiro e não deve ser arrastado para fora do alcance. Quem
  // marcha cede mais e contorna. Sem isto, duas tropas em fogo trocavam empurrões e
  // ficavam "girando coladas".
  const immovable = (u: BattleUnit) =>
    (u.order === "manter" || u.engaged || u.bankHold === true) && !u.hero;
  // Passadas de relaxamento: uma única correção deixa pares muito sobrepostos ainda
  // colados por vários quadros. A grade espacial abaixo mantém cada passada quase
  // linear, então iterar é barato mesmo com o exército cheio.
  const passes = 8;
  const cell = SEPARATION_CELL;
  for (let pass = 0; pass < passes; pass++) {
    // Grade espacial: só pares na mesma célula (ou vizinhas) podem estar perto o
    // bastante para colidir. Sem isso, a separação é O(n²) e trava a simulação.
    const grid = new Map<number, BattleUnit[]>();
    for (const u of list) {
      const key = gridKey(Math.floor(u.x / cell), Math.floor(u.y / cell));
      const bucket = grid.get(key);
      if (bucket) bucket.push(u);
      else grid.set(key, [u]);
    }
    for (const [key, bucket] of grid) {
      const gx = (key >> 16) - GRID_OFFSET;
      const gy = (key & 0xffff) - GRID_OFFSET;
      // Mesma célula + metade das vizinhas: cada par é processado exatamente uma vez.
      const neighbors: Array<[number, number]> = [
        [0, 0],
        [1, 0],
        [1, 1],
        [1, -1],
        [0, 1],
      ];
      for (const [ox, oy] of neighbors) {
        const otherBucket = grid.get(gridKey(gx + ox, gy + oy));
        if (!otherBucket) continue;
        const same = ox === 0 && oy === 0;
        for (let i = 0; i < bucket.length; i++) {
          const a = bucket[i]!;
          for (let j = same ? i + 1 : 0; j < otherBucket.length; j++) {
            separatePair(a, otherBucket[j]!, immovable, state.config.arena);
          }
        }
      }
    }
  }
}

// Chave da grade espacial. As coordenadas do mundo são pequenas e positivas, então
// deslocar por um offset fixo evita chaves negativas.
const GRID_OFFSET = 4096;
function gridKey(cx: number, cy: number): number {
  return ((cx + GRID_OFFSET) << 16) | ((cy + GRID_OFFSET) & 0xffff);
}

// Empurra um par de unidades sobrepostas para lados opostos.
function separatePair(
  a: BattleUnit,
  b: BattleUnit,
  immovable: (u: BattleUnit) => boolean,
  arena: Arena,
): void {
  if (a.domain !== b.domain) return;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const d = Math.hypot(dx, dy);
  const minDist = (a.radius + b.radius) * SEPARATION_FACTOR;
  if (d >= minDist) return;
  // Direção de empurrão: quando as duas estão no MESMO ponto (d≈0), usa um ângulo
  // determinístico derivado das posições para elas se abrirem em vez de ficar coladas.
  let ux: number;
  let uy: number;
  if (d < 1e-4) {
    const ang = (Math.abs(Math.floor(a.x * 7 + a.y * 13)) % 360) * (Math.PI / 180);
    ux = Math.cos(ang);
    uy = Math.sin(ang);
  } else {
    ux = dx / d;
    uy = dy / d;
  }
  const overlap = (minDist - d) * SEPARATION_PUSH;
  const aPinned = immovable(a);
  const bPinned = immovable(b);
  // ENGENHEIRO DE PONTE NA MARGEM: quem tem canteiro e está à espera na barranca
  // não cede NADA — a fila se abre em volta dele, na ida e na obra. Sem isso a
  // multidão o expulsava do posto num ciclo de oscilar/soltar (centenas de
  // reversões por partida). São poucas unidades por lado, então o "muro
  // impenetrável" não se forma.
  // ENGENHEIRO TRABALHANDO NÃO CEDES: quem está na margem com canteiro, produzindo
  // num território ou erguendo uma base é mão-de-obra PARADA — a fila e a coluna
  // passam em volta. Sem isso a tropa em marcha (agora pela estrada, que passa
  // encostada nos territórios) empurrava o operário para lá e para cá o turno
  // inteiro: centenas de reversões por partida. São poucas unidades por lado.
  const working = (u: BattleUnit) =>
    (u.bridgeSiteId !== undefined && u.waitingWater === true) ||
    (u.builder && u.bankHold === true) ||
    u.prodTerritoryId !== undefined ||
    u.prodCardId !== undefined ||
    u.buildTerritoryId !== undefined ||
    u.buildReservedId !== undefined;
  const aPosted = working(a);
  const bPosted = working(b);
  // Quem SEGURA posição cede menos, mas NÃO é parede: com cessão zero, um punhado de
  // aliados em "manter" formava um muro impenetrável e quem marchava atrás congelava.
  const PIN_YIELD = 0.35;
  const aShare = aPosted
    ? 0
    : bPosted && !aPinned
      ? overlap
      : aPinned && !bPinned
        ? overlap * PIN_YIELD
        : bPinned && !aPinned
          ? overlap * (1 - PIN_YIELD)
          : overlap / 2;
  const bShare = bPosted
    ? 0
    : aPosted && !bPinned
      ? overlap
      : bPinned && !aPinned
        ? overlap * PIN_YIELD
        : aPinned && !bPinned
          ? overlap * (1 - PIN_YIELD)
          : overlap / 2;
  pushRespectingAim(a, -ux * aShare, -uy * aShare, aPinned, arena);
  pushRespectingAim(b, ux * bShare, uy * bShare, bPinned, arena);
}

// Aplica o empurrão da separação a uma unidade. Para quem está EM MARCHA, a componente
// que a empurraria PARA TRÁS (contra a direção da mira) é removida: sem isto a tropa
// ficava congelada em equilíbrio — o passo do movimento e o empurrão da multidão se
// anulavam e a unidade repetia a mesma coordenada quadro após quadro. Removendo só a
// componente traseira, ela desliza de lado e contorna o engarrafamento. Quem segura
// posição (pinned) recebe o empurrão inteiro.
function pushRespectingAim(
  u: BattleUnit,
  px: number,
  py: number,
  pinned: boolean,
  arena: Arena,
): void {
  let dx = px;
  let dy = py;
  if (!pinned) {
    const ax = Math.cos(u.aim);
    const ay = Math.sin(u.aim);
    const along = dx * ax + dy * ay;
    if (along < 0) {
      // Remove a parcela contrária à direção de marcha (mantém a lateral).
      dx -= along * ax;
      dy -= along * ay;
    }
  }
  const nx = clamp(u.x + dx, WORLD_X_MIN, WORLD_X_MAX);
  const ny = clamp(u.y + dy, WORLD_Y_MIN, WORLD_Y_MAX);
  // A separação também respeita a água: ninguém é empurrado para dentro do rio.
  if (u.domain === "terra" && inWater(arena, nx, ny) && !inWater(arena, u.x, u.y)) return;
  u.x = nx;
  u.y = ny;
}

// ---------------------------------------------------------------------------
// GUARNIÇÃO — instalação sem soldado não dispara
// ---------------------------------------------------------------------------
//
// Base e torre não são canhões automáticos: são POSIÇÕES de tiro que precisam de
// guarnição. Sem tropa aliada por perto pra operar, a arma cala e a estrutura
// vira só um alvo para o inimigo moer. É o que obriga jogador e IA a deixar
// defesa na retaguarda em vez de mandar o exército inteiro para a frente —
// e é o que faz "cercar a base" ser uma decisão de verdade no jogo.
const MANNED_RADIUS = 22;

function mannedBy(state: BattleState, s: Structure): boolean {
  const cfg = s.side === "blue" ? state.blue : state.red;
  for (const u of cfg.units) {
    if (!u.alive || u.surrendered || u.prisonCar || u.captive) continue;
    if (dist(u.x, u.y, s.x, s.y) <= MANNED_RADIUS + s.radius) return true;
  }
  return false;
}

function updateStructures(state: BattleState, dt: number): void {
  for (const s of state.structures) {
    if (!s.alive) continue;
    if (s.recoil > 0) s.recoil = Math.max(0, s.recoil - dt * 4);
    if (s.underConstruction) continue;
    if (s.readyIn > 0) s.readyIn = Math.max(0, s.readyIn - dt);
    if (s.dmg <= 0) continue;
    // SEM GUARNIÇÃO, SEM TIRO: a posição está desguarnecida — a arma não fala.
    if (!mannedBy(state, s)) continue;
    const enemy = other(s.side);
    const enemyCfg = enemy === "blue" ? state.blue : state.red;
    let best: BattleUnit | null = null;
    let bestD = Infinity;
    for (const u of enemyCfg.units) {
      if (!u.alive) continue;
      if (!targetsDomain(s.targets, u.domain)) continue;
      const d = dist(s.x, s.y, u.x, u.y);
      if (d <= s.range + u.radius && d < bestD) {
        bestD = d;
        best = u;
      }
    }
    if (!best) continue;
    s.aim = Math.atan2(best.y - s.y, best.x - s.x);
    if (s.readyIn <= 0) {
      const angle = s.aim;
      const mx = s.x + Math.cos(angle) * (s.radius + 1.4);
      const my = s.y + Math.sin(angle) * (s.radius + 1.4);
      addEffect(state, "muzzle", mx, my, 1.6, { side: s.side });
      // A torre também erra: dispersão modesta, maior em alvos distantes. O erro
      // que passa perto suprime — ninho de metralhadora calado também mata aos poucos.
      const sigma = (s.range / 30) * 0.9;
      const aimX = best.x + spreadOffset(state, sigma);
      const aimY = best.y + spreadOffset(state, sigma);
      const hit = dist(aimX, aimY, best.x, best.y) <= best.radius + HIT_SLACK + 0.6;
      addEffect(state, "tracer", mx, my, 0, { x2: aimX, y2: aimY, side: s.side });
      if (hit) {
        damageUnit(state, best, s.dmg, null);
        best.suppressed = Math.max(best.suppressed ?? 0, 0.9);
      } else {
        addEffect(state, "impact", aimX, aimY, 0.9);
        suppressNearMiss(state, aimX, aimY);
      }
      s.readyIn = s.cooldown;
      s.recoil = 1;
    }
  }
}

// ---------------------------------------------------------------------------
// Dano, baixas e destruição
// ---------------------------------------------------------------------------

function damageUnit(
  state: BattleState,
  target: BattleUnit,
  dmg: number,
  from: BattleUnit | null,
  dmgVs?: Partial<Record<UnitCategory, number>>,
): void {
  const ob = obstacleAt(state.config.arena, target.x, target.y);
  const fort = coverBonusAt(state, target);
  const cover = target.domain === "aereo" ? 0 : Math.min(0.6, (ob?.cover ?? 0) + fort);
  // Resistência de veterano: a unidade de nível alto ignora parte do dano. Combinada
  // com a cobertura, o dano final nunca fica negativo.
  // PERFURAÇÃO DE BLINDAGEM (antitanque): metade da blindagem do alvo não conta.
  const armor =
    from && signatureOf(state, from) === "perfuracao" ? target.armor * 0.5 : target.armor;
  let final = dmg * (1 - cover) * (1 - Math.min(0.6, armor));
  // Contrapesos: multiplicador do atirador contra a CATEGORIA do alvo. Vale para armas
  // de projétil (canhão, míssil, foguete) e para o fuzil, além da regra de ouro do
  // antitanque contra blindado.
  const vs = dmgVs?.[target.category];
  if (vs) final *= vs;
  // Alvo marcado por drone: +25% de dano de qualquer fonte, por 6 s.
  if ((target.markTimer ?? 0) > 0) final *= 1.25;
  // CICLO DE CONTRAPESOS: no teatro de soldados, a categoria do atirador vence uma e
  // perde para outra, sempre. Canhão contra fuzileiro é vitória do canhão; canhão
  // contra reconhecimento é derrota. Ninguém é imbatível e ninguém é inútil.
  if (from && (state.config.troopRules ?? false))
    final *= counterMultiplier(from.category, target.category);
  if (
    from &&
    from.category === "infantaria" &&
    from.cardId === "inf-antitanque" &&
    target.category === "blindado"
  )
    final *= 1.6;
  const tactical = state.config.troopRules ?? false;
  const flank = tactical ? flankingMultiplier(from, target) : { mult: 1, label: null };
  final *= flank.mult;
  const focus = tactical ? focusMultiplier(state, from, target) : { mult: 1, count: 0 };
  final *= focus.mult;
  if (flank.label && from && state.t - (target.flankFlash ?? -99) > 1.6) {
    target.flankFlash = state.t;
    addEffect(state, "text", target.x, target.y - target.radius - 1.2, 0, {
      text: `${flank.label} +${Math.round((flank.mult - 1) * 100)}%`,
      side: from.side,
      ttl: 1.15,
      remaining: 1.15,
    });
  }
  if (focus.count > 0 && from && state.t - (target.focusFlash ?? -99) > 2.2) {
    target.focusFlash = state.t;
    addEffect(state, "text", target.x, target.y - target.radius - 3.1, 0, {
      text: `FOCO x${focus.count + 1}`,
      side: from.side,
      ttl: 1.1,
      remaining: 1.1,
    });
  }
  target.hp -= final;
  if (final > 0) target.hitFlash = 2.5;
  if (target.hp <= 0 && target.alive) {
    target.alive = false;
    addEffect(
      state,
      target.domain === "aereo" ? "explosion" : "impact",
      target.x,
      target.y,
      target.radius * 1.4,
    );
    addEffect(state, "smoke", target.x, target.y, target.radius * 1.2);
    // MANCHA DE COMBATE: a baixa deixa marca no chão — terra e veículos deixam
    // cicatriz maior; infantaria deixa pouco. O campo acumula a história da luta.
    if (target.domain === "terra") {
      const scar = target.category === "infantaria" ? 0.8 : 1.6;
      addEffect(state, "decal", target.x, target.y, target.radius * scar, {
        ttl: 40,
        remaining: 40,
      });
    }
    const killerSide = other(target.side);
    const killerCfg = killerSide === "blue" ? state.blue : state.red;
    const victimCfg = target.side === "blue" ? state.blue : state.red;
    killerCfg.kills += 1;
    victimCfg.losses += 1;
    // Sem recompensa por abate: o Sov é FINITO e só volta de território conquistado.
    pushLog(state, killerSide, "baixa", `${victimCfg.countryName} perde ${target.name}.`);
    // ESPÓLIO: a unidade portava uma carta que o nosso lado não tinha. Abatê-la rende a
    // carta ao vencedor (uma vez por operação), desde que o alvo não tenha se rendido —
    // prisioneiro vivo já é recompensa suficiente e a carta sai do espólio.
    if (target.bounty && !target.surrendered && killerSide === "blue") {
      const already = state.blue.capturedCards.includes(target.cardId);
      if (!already) {
        state.blue.capturedCards.push(target.cardId);
        pushLog(
          state,
          "blue",
          "captura",
          `Espólio de guerra: ${cardById(target.cardId).name} capturada em campo.`,
        );
      }
    }
    // O chanceler é a peça que decide a guerra: perder o seu ou eliminar o outro encerra.
    if (target.hero) heroDied(state, target);
  }
}

// Cobertura concedida pela Fortificação de Campanha aliada próxima (não se aplica a alvos aéreos).
function coverBonusAt(state: BattleState, target: BattleUnit): number {
  const cfg = target.side === "blue" ? state.blue : state.red;
  for (const a of cfg.units) {
    if (!a.alive || a.model !== "fortificacao") continue;
    if (dist(a.x, a.y, target.x, target.y) <= FORT_COVER_RADIUS) return FORT_COVER;
  }
  return 0;
}

function damageStructure(
  state: BattleState,
  target: Structure,
  dmg: number,
  from: BattleUnit | null,
): void {
  let final = dmg;
  if (from && from.cardId === "inf-antitanque") final *= 1.4;
  target.hp -= final;
  if (target.hp <= 0 && target.alive) {
    target.alive = false;
    addEffect(state, "explosion", target.x, target.y, target.radius * 1.6);
    addEffect(state, "fire", target.x, target.y, target.radius);
    // ESTRUTURA DESTRUÍDA: a instalação queimada vira cicatriz permanente no mapa.
    addEffect(state, "decal", target.x, target.y, target.radius * 1.5, {
      ttl: 80,
      remaining: 80,
    });
    const killerSide = other(target.side);
    const killerCfg = killerSide === "blue" ? state.blue : state.red;
    const victimCfg = target.side === "blue" ? state.blue : state.red;
    killerCfg.structuresDestroyed += 1;
    // Sem pagamento em Sov por estrutura: conquistar TERRITÓRIO é a única fonte de renda.
    pushLog(state, killerSide, "destruicao", `${victimCfg.countryName} perde ${target.name}.`);
    // Derrubar uma PRISÃO liberta o chanceler cativo (o resgate é o objetivo da campanha).
    if (target.kind === "prisao") liberatePrison(state, target, from);
    if (target.kind === "base-principal") {
      finish(
        state,
        killerSide === "blue" ? "vitoria" : "derrota",
        `Base principal ${victimCfg.countryName} destruída.`,
      );
    }
  }
}

function cleanup(state: BattleState): void {
  state.blue.units = state.blue.units.filter((u) => u.alive);
  state.red.units = state.red.units.filter((u) => u.alive);
  state.structures = state.structures.filter((s) => s.alive);
}

// ---------------------------------------------------------------------------
// Captura de pontos de controle e de territórios
// ---------------------------------------------------------------------------

function updateCapture(state: BattleState, dt: number): void {
  for (const p of state.config.arena.controlPoints) {
    const bluePower = capturePower(state, "blue", p.x, p.y, p.radius);
    const redPower = capturePower(state, "red", p.x, p.y, p.radius);
    const contested = bluePower > 0 && redPower > 0;
    if (contested) continue;
    if (bluePower > 0) {
      p.progress.blue = Math.min(100, p.progress.blue + bluePower * CAPTURE_RATE * dt);
      p.progress.red = Math.max(0, p.progress.red - CAPTURE_RATE * dt);
      if (p.progress.blue >= 100 && p.owner !== "blue") setPointOwner(state, p, "blue");
    } else if (redPower > 0) {
      p.progress.red = Math.min(100, p.progress.red + redPower * CAPTURE_RATE * dt);
      p.progress.blue = Math.max(0, p.progress.blue - CAPTURE_RATE * dt);
      if (p.progress.red >= 100 && p.owner !== "red") setPointOwner(state, p, "red");
    }
  }

  for (const t of state.territories) {
    const built = state.structures.find((s) => s.alive && s.territoryId === t.id);
    if (built) {
      if (t.owner !== built.side) {
        t.owner = built.side;
        t.progress = {
          blue: built.side === "blue" ? 100 : 0,
          red: built.side === "red" ? 100 : 0,
        };
      }
      continue;
    }
    const bluePower = capturePower(state, "blue", t.x, t.y, t.radius);
    const redPower = capturePower(state, "red", t.x, t.y, t.radius);
    const contested = bluePower > 0 && redPower > 0;
    if (contested) continue;
    if (bluePower > 0) {
      t.progress.blue = Math.min(100, t.progress.blue + bluePower * CAPTURE_RATE * dt);
      t.progress.red = Math.max(0, t.progress.red - CAPTURE_RATE * dt);
      if (t.progress.blue >= 100 && t.owner !== "blue") setTerritoryOwner(state, t, "blue");
    } else if (redPower > 0) {
      t.progress.red = Math.min(100, t.progress.red + redPower * CAPTURE_RATE * dt);
      t.progress.blue = Math.max(0, t.progress.blue - CAPTURE_RATE * dt);
      if (t.progress.red >= 100 && t.owner !== "red") setTerritoryOwner(state, t, "red");
    }
  }
}

function setPointOwner(state: BattleState, p: ControlPoint, side: Side): void {
  p.owner = side;
  p.progress = { blue: side === "blue" ? 100 : 0, red: side === "red" ? 100 : 0 };
  // O posto mudou de dono: quem estava destacado para tomá-lo libera o objetivo e
  // volta à formação. Sem isto o destacado ficava plantado no posto já conquistado.
  for (const s of ["blue", "red"] as Side[]) {
    const c = s === "blue" ? state.blue : state.red;
    for (const u of c.units) {
      if (u.objectiveId !== p.id) continue;
      delete u.objectiveId;
      delete u.navCpId;
      delete u.goalX;
      delete u.goalY;
      delete u.captureDetach;
    }
  }
  const cfg = side === "blue" ? state.blue : state.red;
  pushLog(state, side, "captura", `${cfg.countryName} toma ${p.name}.`);
}

function setTerritoryOwner(state: BattleState, t: Territory, side: Side): void {
  t.owner = side;
  t.progress = { blue: side === "blue" ? 100 : 0, red: side === "red" ? 100 : 0 };
  // A torre/bandeira hasteia no ato da conquista: o anel de obra marca o momento e o
  // desenho ergue a torre com a cor de quem tomou o território.
  addEffect(state, "build", t.x, t.y, t.radius * 0.9, { side });
  const cfg = side === "blue" ? state.blue : state.red;
  pushLog(state, side, "captura", `${cfg.countryName} conquista território ${t.name}.`);
  // Base NEUTRA tomada: vira uma base avançada OPERACIONAL de verdade (estrutura com
  // vida, alcance e defesa) — não é só uma troca de cor no marcador.
  if (t.base && !state.structures.some((s) => s.alive && s.territoryId === t.id)) {
    const spec: StructureSpec = {
      id: `nbase-${state.nextId++}`,
      kind: "base-avancada",
      side,
      name: t.name,
      x: t.x,
      y: t.y,
      radius: 6,
      hp: 2000,
      dmg: 70,
      range: 17,
      cooldown: 1.0,
      targets: "ambos",
    };
    const s = makeStructure(spec);
    s.territoryId = t.id;
    state.structures.push(s);
    pushLog(
      state,
      side,
      "construcao",
      `${cfg.countryName} assume ${t.name} como base operacional.`,
    );
  }
}

function capturePower(
  state: BattleState,
  side: Side,
  x: number,
  y: number,
  radius: number,
): number {
  const cfg = side === "blue" ? state.blue : state.red;
  const mod = doctrines[cfg.doctrine as keyof typeof doctrines];
  let power = 0;
  for (const u of cfg.units) {
    if (!u.alive) continue;
    // O carro-prisão não defende: ele conduz o cativo, não segura posição.
    if (u.prisonCar) continue;
    if (dist(u.x, u.y, x, y) > radius + u.radius) continue;
    let w = 0.6;
    if (u.category === "infantaria") w = 1.2;
    else if (u.builder) w = 1.4;
    else if (u.category === "reconhecimento") w = 0.9;
    else if (u.category === "apoio") w = 0.5;
    power += w;
  }
  const sideCapture = cfg.mods?.capture ?? 0;
  return power * (mod?.captureMultiplier ?? 1) * (1 + sideCapture);
}

// ---------------------------------------------------------------------------
// Fog of war
// ---------------------------------------------------------------------------

function updateVisibility(state: BattleState): void {
  for (const side of ["blue", "red"] as Side[]) {
    const cfg = side === "blue" ? state.blue : state.red;
    const enemy = other(side);
    const enemyCfg = enemy === "blue" ? state.blue : state.red;
    const sightMult = 1 + (cfg.mods?.sight ?? 0);
    const observers = cfg.units
      .filter((u) => u.alive)
      .map((u) => ({
        x: u.x,
        y: u.y,
        sight: (u.category === "reconhecimento" ? SIGHT_BASE * 1.6 : SIGHT_BASE) * sightMult,
      }));
    const zones = state.zones.filter(
      (z) => z.side === side && z.kind === "reconhecimento" && z.remaining > 0,
    );
    const ownedPoints = state.config.arena.controlPoints.filter((p) => p.owner === side);
    const ownedStructures = state.structures.filter((s) => s.side === side && s.alive);
    for (const e of enemyCfg.units) {
      if (!e.alive) {
        e.seen[side] = false;
        continue;
      }
      let seen = e.revealed > 0;
      if (!seen && e.smoke <= 0) {
        seen = observers.some((o) => dist(o.x, o.y, e.x, e.y) <= o.sight + e.radius);
      }
      if (!seen && e.smoke > 0) {
        seen = observers.some((o) => dist(o.x, o.y, e.x, e.y) <= CONTACT_RANGE);
      }
      if (!seen) seen = zones.some((z) => dist(z.x, z.y, e.x, e.y) <= z.radius);
      if (!seen) seen = ownedPoints.some((p) => dist(p.x, p.y, e.x, e.y) <= p.radius + 4);
      if (!seen) seen = ownedStructures.some((s) => dist(s.x, s.y, e.x, e.y) <= s.range);
      e.seen[side] = seen;
    }
  }
}

export function isVisibleTo(state: BattleState, unit: BattleUnit, viewer: Side): boolean {
  void state;
  return unit.seen[viewer];
}

// ---------------------------------------------------------------------------
// IA de movimento / objetivo
// ---------------------------------------------------------------------------

// Ponto da base principal inimiga (objetivo final de um avanço ofensivo).
function enemyBasePoint(state: BattleState, side: Side): { x: number; y: number } | null {
  const b = state.structures.find((s) => s.alive && s.side !== side && s.kind === "base-principal");
  return b ? { x: b.x, y: b.y } : null;
}

function goalFor(state: BattleState, u: BattleUnit): { x: number; y: number } | null {
  const cfg = state.config;
  const home = u.side === "blue" ? cfg.arena.deployZone.blue : cfg.arena.deployZone.red;
  const center = { x: home.x + home.w / 2, y: home.y + home.h / 2 };
  switch (u.order) {
    case "recuar":
      return center;
    case "manter":
      return null;
    case "defender": {
      const pt =
        stickyPoint(state, u, (p) => p.owner === u.side) ?? stickyPoint(state, u, () => true);
      return pt ? { x: pt.x, y: pt.y } : center;
    }
    case "avancar":
    default: {
      const obj = u.objectiveId
        ? state.config.arena.controlPoints.find((p) => p.id === u.objectiveId)
        : null;
      if (obj) return { x: obj.x, y: obj.y };
      const terr = stickyTerritory(state, u);
      const contest =
        stickyPoint(state, u, (p) => p.owner !== u.side) ?? stickyPoint(state, u, () => true);
      if (terr && contest) {
        return dist(u.x, u.y, terr.x, terr.y) < dist(u.x, u.y, contest.x, contest.y)
          ? { x: terr.x, y: terr.y }
          : { x: contest.x, y: contest.y };
      }
      if (contest) return { x: contest.x, y: contest.y };
      if (terr) return { x: terr.x, y: terr.y };
      const base = enemyBasePoint(state, u.side) ?? center;
      return base;
    }
  }
}

// O alvo de navegação fica FIXO enquanto for válido: sem isto, a unidade entre dois
// alvos quase equidistantes troca de rumo a cada quadro (a distância oscila enquanto
// ela anda) e "vibra" no lugar. A escolha só é revista quando o alvo deixa de valer.
function stickyTerritory(state: BattleState, u: BattleUnit): Territory | null {
  const list = state.territories.filter((t) => t.owner !== u.side);
  if (list.length === 0) return null;
  if (u.navTerrId) {
    const held = list.find((t) => t.id === u.navTerrId);
    if (held) return held;
  }
  const best = list.map((t) => ({ t, d: dist(u.x, u.y, t.x, t.y) })).sort((a, b) => a.d - b.d)[0]!
    .t;
  u.navTerrId = best.id;
  return best;
}

function stickyPoint(
  state: BattleState,
  u: BattleUnit,
  pred: (p: ControlPoint) => boolean,
): ControlPoint | null {
  const pts = state.config.arena.controlPoints.filter(pred);
  if (pts.length === 0) return null;
  if (u.navCpId) {
    const held = pts.find((p) => p.id === u.navCpId);
    if (held) return held;
  }
  const best = pts.map((p) => ({ p, d: dist(u.x, u.y, p.x, p.y) })).sort((a, b) => a.d - b.d)[0]!.p;
  u.navCpId = best.id;
  return best;
}

// Comando em tempo real do chanceler: converte o vetor (driveX, driveY) em deslocamento
// do passo. Reaproveita `moveToward`, então o herói contorna obstáculo e nunca sai do
// mundo. Um pequeno "ponto à frente" dá a direção; a velocidade é a da própria unidade,
// multiplicada pelo ganho de comando manual — nas mãos do jogador o chanceler responde
// rápido, enquanto a marcha automática segue o ritmo da tropa (e o equilíbrio do cenário).
export const HERO_DRIVE_GAIN = 1.9;

function applyDrive(state: BattleState, u: BattleUnit, dt: number, slow: number): void {
  const dx = u.driveX ?? 0;
  const dy = u.driveY ?? 0;
  const len = Math.hypot(dx, dy);
  if (len < 0.01) return;
  moveToward(state, u, u.x + (dx / len) * 12, u.y + (dy / len) * 12, dt, slow, HERO_DRIVE_GAIN);
}

// Vira a mira em direção a (tx, ty) a uma taxa LIMITADA. Evita o "giro no lugar":
// quando dois corpos estão quase sobrepostos, o ângulo desejado oscila a cada quadro;
// rodando devagar até o alvo, a unidade gira de forma suave e estável.
function turnAim(u: BattleUnit, tx: number, ty: number, dt: number): void {
  const desired = Math.atan2(ty - u.y, tx - u.x);
  let diff = desired - u.aim;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  const max = AIM_TURN_RATE * dt;
  u.aim += Math.max(-max, Math.min(max, diff));
}

/** Aplica deslocamento e memoriza o rumo real do casco (usado só pelo desenho). */
function advance(u: BattleUnit, dx: number, dy: number): void {
  const nx = clamp(u.x + dx, WORLD_X_MIN, WORLD_X_MAX);
  const ny = clamp(u.y + dy, WORLD_Y_MIN, WORLD_Y_MAX);
  if (Math.abs(nx - u.x) + Math.abs(ny - u.y) > 1e-4) {
    u.heading = Math.atan2(ny - u.y, nx - u.x);
  }
  u.x = nx;
  u.y = ny;
}

function pointInRect(
  x: number,
  y: number,
  r: { x: number; y: number; w: number; h: number },
): boolean {
  return x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
}

/** Passo de marcha que nunca ENTRA na água fora de uma ponte. Quem já está dentro
 *  (por exemplo, sobre o tabuleiro) continua livre para sair. */
function advanceGround(state: BattleState, u: BattleUnit, dx: number, dy: number): void {
  if (u.domain !== "terra") {
    advance(u, dx, dy);
    return;
  }
  const nx = clamp(u.x + dx, WORLD_X_MIN, WORLD_X_MAX);
  const ny = clamp(u.y + dy, WORLD_Y_MIN, WORLD_Y_MAX);
  const arena = state.config.arena;
  if (!inWater(arena, nx, ny) || inWater(arena, u.x, u.y)) {
    advance(u, dx, dy);
    return;
  }
  // Desliza pela margem: bloquear o passo inteiro fazia a unidade "tremer" contra a
  // água ao marchar em diagonal. Um eixo livre basta para contornar a curva do rio.
  if (!inWater(arena, nx, u.y)) advance(u, nx - u.x, 0);
  else if (!inWater(arena, u.x, ny)) advance(u, 0, ny - u.y);
}

function distToSegment(
  px: number,
  py: number,
  from: [number, number],
  to: [number, number],
): number {
  const [ax, ay] = from;
  const [bx, by] = to;
  const dx = bx - ax;
  const dy = by - ay;
  const len = dx * dx + dy * dy;
  const t = len === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** Água intransponível: fora das pontes, nenhuma tropa terrestre entra. */
function inWater(arena: Arena, x: number, y: number): boolean {
  for (const w of arena.water ?? []) if (bandBlocks(w, x, y)) return true;
  return false;
}

/** O ponto está dentro da lâmina d'água da faixa E fora de qualquer tabuleiro. */
function bandBlocks(
  w: { from: [number, number]; to: [number, number]; width: number; bridges: { x: number; y: number; w: number; h: number }[] },
  x: number,
  y: number,
): boolean {
  if (distToSegment(x, y, w.from, w.to) > w.width / 2) return false;
  return !w.bridges.some((b) => pointInRect(x, y, b));
}

/** Distância mínima entre dois segmentos (0 quando se cruzam). */
function segDist(
  ax: number, ay: number, bx: number, by: number,
  cx: number, cy: number, dx: number, dy: number,
): number {
  const rx = bx - ax, ry = by - ay;
  const sx = dx - cx, sy = dy - cy;
  const den = rx * sy - ry * sx;
  if (Math.abs(den) > 1e-9) {
    const t = ((cx - ax) * sy - (cy - ay) * sx) / den;
    const u = ((cx - ax) * ry - (cy - ay) * rx) / den;
    if (t >= 0 && t <= 1 && u >= 0 && u <= 1) return 0;
  }
  return Math.min(
    distToSegment(ax, ay, [cx, cy], [dx, dy]),
    distToSegment(bx, by, [cx, cy], [dx, dy]),
    distToSegment(cx, cy, [ax, ay], [bx, by]),
    distToSegment(dx, dy, [ax, ay], [bx, by]),
  );
}

/** Ponto de terra firme mais próximo: nenhuma tropa terrestre nasce dentro do rio.
 *  Procura em anéis crescentes até achar margem seca (fora de pontes também). */
function nearestLand(arena: Arena, x: number, y: number): { x: number; y: number } {
  if (!inWater(arena, x, y)) return { x, y };
  for (let r = 1; r <= 16; r += 1) {
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2;
      const nx = clamp(x + Math.cos(a) * r, WORLD_X_MIN, WORLD_X_MAX);
      const ny = clamp(y + Math.sin(a) * r, WORLD_Y_MIN, WORLD_Y_MAX);
      if (!inWater(arena, nx, ny)) return { x: nx, y: ny };
    }
  }
  return { x, y };
}

/** A linha reta até o destino corta água fora de uma ponte? Serve para a tropa
 *  esperar na margem em vez de insistir contra o rio quando não há travessia. */
function pathHitsWater(arena: Arena, ux: number, uy: number, tx: number, ty: number): boolean {
  // A amostragem antiga (8 pontos fixos) PULAVA rios estreitos em percursos
  // longos: a tropa atravessava a faixa de água entre duas amostras, o teste
  // dizia "não há água" e ela congelava contra a margem para sempre. Agora a
  // distância segmento-a-segmento decide QUAIS rios o caminho pode tocar e só
  // esses recebem amostragem fina o bastante para não escapar da lâmina.
  for (const w of arena.water ?? []) {
    if (segDist(ux, uy, tx, ty, w.from[0], w.from[1], w.to[0], w.to[1]) > w.width / 2) {
      continue;
    }
    const len = Math.hypot(tx - ux, ty - uy);
    const steps = Math.max(4, Math.ceil(len / Math.max(1, w.width / 2)));
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      if (bandBlocks(w, ux + (tx - ux) * t, uy + (ty - uy) * t)) return true;
    }
  }
  return false;
}

function bridgeAt(arena: Arena, x: number, y: number) {
  for (const w of arena.water ?? []) {
    for (const b of w.bridges) if (pointInRect(x, y, b)) return b;
  }
  return null;
}

function bridgeBandAt(
  arena: Arena,
  x: number,
  y: number,
): {
  bridge: { x: number; y: number; w: number; h: number };
  band: WaterBand;
  vertical: boolean;
} | null {
  for (const w of arena.water ?? []) {
    for (const b of w.bridges) {
      if (!pointInRect(x, y, b)) continue;
      const vertical = Math.abs(w.to[1] - w.from[1]) >= Math.abs(w.to[0] - w.from[0]);
      return { bridge: b, band: w, vertical };
    }
  }
  return null;
}

/**
 * Se a unidade e o objetivo estão em margens opostas, devolve a ponte de menor desvio.
 * A tropa terrestre marcha até o tabuleiro e só então atravessa — a água vira um
 * gargalo tático, não um atalho.
 */
function crossingBridge(
  arena: Arena,
  u: BattleUnit,
  tx: number,
  ty: number,
): {
  x: number;
  y: number;
  band: WaterBand;
  vertical: boolean;
  bridge: { x: number; y: number; w: number; h: number };
} | null {
  // O bloqueio é o rio MAIS PRÓXIMO do caminho, não o primeiro da lista: com
  // vários rios em série (os módulos), a tropa precisa cruzar um de cada vez.
  // Antes a função devolvia a ponte de qualquer faixa cruzada — a unidade
  // recebia o enlace de um rio distante e marchava em linha reta contra a água
  // do primeiro rio, presa na margem para sempre.
  let blocker: { band: WaterBand; vertical: boolean; d: number } | null = null;
  for (const w of arena.water ?? []) {
    const vertical = Math.abs(w.to[1] - w.from[1]) >= Math.abs(w.to[0] - w.from[0]);
    let crosses = false;
    if (vertical) {
      const cx = (w.from[0] + w.to[0]) / 2;
      const lo = Math.min(w.from[1], w.to[1]) - w.width / 2;
      const hi = Math.max(w.from[1], w.to[1]) + w.width / 2;
      crosses = (u.x - cx) * (tx - cx) < 0 && u.y >= lo && u.y <= hi && ty >= lo && ty <= hi;
    } else {
      const cy = (w.from[1] + w.to[1]) / 2;
      const lo = Math.min(w.from[0], w.to[0]) - w.width / 2;
      const hi = Math.max(w.from[0], w.to[0]) + w.width / 2;
      crosses = (u.y - cy) * (ty - cy) < 0 && u.x >= lo && u.x <= hi && tx >= lo && tx <= hi;
    }
    if (!crosses) continue;
    const d = distToSegment(u.x, u.y, w.from, w.to);
    if (!blocker || d < blocker.d) blocker = { band: w, vertical, d };
  }
  if (!blocker) {
    delete u.bridgeLock;
    return null;
  }
  const w = blocker.band;
  // HISTERESE: duas pontes quase equidistantes faziam o engenheiro trocar de
  // cabeceira a cada passo (vaivém norte/sul). A ponte já escolhida ganha um
  // desconto enquanto continuar válida para esta faixa.
  let lockedIndex = -1;
  if (u.bridgeLock) {
    const [bandId, rawIndex] = u.bridgeLock.split(":");
    const index = Number(rawIndex);
    if (bandId === w.id && Number.isInteger(index) && index >= 0 && index < w.bridges.length) {
      lockedIndex = index;
    }
  }
  let best: {
    x: number;
    y: number;
    band: WaterBand;
    vertical: boolean;
    bridge: { x: number; y: number; w: number; h: number };
    score: number;
    index: number;
  } | null = null;
  for (let index = 0; index < w.bridges.length; index += 1) {
    const b = w.bridges[index]!;
    const bx = b.x + b.w / 2;
    const by = b.y + b.h / 2;
    const bias = index === lockedIndex ? 14 : 0;
    const score = dist(u.x, u.y, bx, by) + dist(bx, by, tx, ty) - bias;
    if (!best || score < best.score)
      best = { x: bx, y: by, band: w, vertical: blocker.vertical, bridge: b, score, index };
  }
  if (best) u.bridgeLock = `${w.id}:${best.index}`;
  return best;
}

/** Slot determinístico da unidade ao longo da margem (-12..+12): espalha a
 *  fila de espera sem sorteio — o mesmo soldado sempre ocupa o mesmo posto. */
function bankSlot(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return (h % 25) - 12;
}

/** Ponto de espera na PRÓPRIA margem, alinhado a UM canteiro do rio que bloqueia
 *  o caminho. A tropa marcha até a cabeceira em vez de congelar na posição atual —
 *  é o "posto de pedágio" da travessia. Devolve null quando nenhum rio cruzado
 *  tem canteiro (espera no lugar). */
function bridgeWaitPoint(
  state: BattleState,
  u: BattleUnit,
  tx: number,
  ty: number,
): { x: number; y: number; vertical: boolean; ownSite: boolean } | null {
  const arena = state.config.arena;
  const bands = arena.water ?? [];
  let best: {
    x: number;
    y: number;
    score: number;
    vertical: boolean;
    bandIndex: number;
    ownSite: boolean;
  } | null = null;
  for (const [bandIndex, w] of bands.entries()) {
    const vertical = Math.abs(w.to[1] - w.from[1]) >= Math.abs(w.to[0] - w.from[0]);
    const cx = (w.from[0] + w.to[0]) / 2;
    const cy = (w.from[1] + w.to[1]) / 2;
    const half = w.width / 2;
    const lo = vertical
      ? Math.min(w.from[1], w.to[1]) - half
      : Math.min(w.from[0], w.to[0]) - half;
    const hi = vertical
      ? Math.max(w.from[1], w.to[1]) + half
      : Math.max(w.from[0], w.to[0]) + half;
    // BLOQUEIO REAL: o alvo está do outro lado da linha do rio dentro do trecho
    // dele (travessia de verdade) OU o próprio alvo cai dentro da lâmina d'água
    // (ex.: direção de marcha do chanceler apontando para o rio). Um simples
    // "roçar" na margem não justifica o desvio para a ponte.
    const crosses = vertical
      ? (u.x - cx) * (tx - cx) < 0 && u.y >= lo && u.y <= hi && ty >= lo && ty <= hi
      : (u.y - cy) * (ty - cy) < 0 && u.x >= lo && u.x <= hi && tx >= lo && tx <= hi;
    const targetInWater =
      distToSegment(tx, ty, w.from, w.to) <= half &&
      !w.bridges.some((b) => pointInRect(tx, ty, b));
    if (!crosses && !targetInWater) continue;
    // Lado da unidade em relação à linha do rio: a espera fica na margem DELE.
    const side = vertical ? Math.sign(u.x - cx) || 1 : Math.sign(u.y - cy) || 1;
    // PONTO DE ESPERA = a PROJEÇÃO da unidade na margem, na altura em que ela
    // chegou ao rio. Cada soldado segura o próprio trecho da barranca — a fila
    // se forma ao longo do rio inteiro em vez de empilhar em duas cabeceiras, o
    // que eliminava o vai-e-vem da separação. Exceção: o engenheiro com canteiro
    // vai ao posto EXATO da obra (o alcance de construção é curto).
    const ownSite = u.bridgeSiteId
      ? (state.bridges ?? []).find(
          (b) => !b.built && b.id === u.bridgeSiteId && b.bandIndex === bandIndex,
        )
      : undefined;
    let wx: number;
    let wy: number;
    if (ownSite) {
      wx = vertical ? cx + side * (half + 2.5) : ownSite.x;
      wy = vertical ? ownSite.y : cy + side * (half + 2.5);
    } else {
      // DISPERSÃO DO POSTO: quem chega pela mesma estrada (a rota norte passa
      // exatamente na altura da ponte) convergiria todo para o MESMO ponto da
      // margem e se atropelaria — a fila de espera virava um apinhamento que
      // empurrava o engenheiro para fora do posto de obra. Cada unidade recebe
      // um slot determinístico ao longo do trecho perto da cabeceira: a fila
      // se forma na vertical, como uma verdadeira fila de pedágio.
      // A BASE é a posição em que a unidade CHEGOU à margem (bankWaitY), não a
      // posição atual: com u.y o alvo recuava junto com ela e a tropa nunca
      // "chegava" — marchava na direção da margem indefinidamente.
      const base =
        u.bankWaitBand === bandIndex && u.bankWaitPos !== undefined
          ? u.bankWaitPos
          : vertical
            ? u.y
            : u.x;
      const slot = bankSlot(u.id);
      let along = Math.min(hi - 4, Math.max(lo + 4, base + slot));
      // ENGENHEIRO SEM TAREFA DE OBRA: a espera dele é na CABECEIRA da ponte —
      // ele é a vanguarda da travessia e precisa chegar alinhado ao vão. Na
      // projeção comum ele ficava rebatendo na barranca a 40 unidades da
      // cabeceira, sem nunca entrar no tabuleiro (centenas de reversões).
      if (u.builder && !ownSite) {
        const ref = vertical ? u.y : u.x;
        const heads: number[] = [];
        for (const b of w.bridges)
          heads.push(vertical ? b.y + b.h / 2 : b.x + b.w / 2);
        for (const s of state.bridges ?? [])
          if (s.bandIndex === bandIndex)
            heads.push(vertical ? s.y : s.x);
        if (heads.length > 0) {
          along = heads.reduce((a, b) =>
            Math.abs(a - ref) < Math.abs(b - ref) ? a : b,
          );
          along = Math.min(hi - 4, Math.max(lo + 4, along));
        }
      }
      // Os slots não podem invadir o posto do engenheiro: canteiro aberto na
      // mesma faixa reserva uma clareira em volta da coordenada da obra.
      for (const s of state.bridges ?? []) {
        if (s.built || s.bandIndex !== bandIndex) continue;
        const siteCoord = vertical ? s.y : s.x;
        if (Math.abs(along - siteCoord) < 5) {
          along = siteCoord + (along >= siteCoord ? 5 : -5);
          along = Math.min(hi - 4, Math.max(lo + 4, along));
        }
      }
      if (vertical) {
        wx = cx + side * (half + 2.5);
        wy = along;
      } else {
        wx = along;
        wy = cy + side * (half + 2.5);
      }
    }
    const score = dist(u.x, u.y, wx, wy);
    if (!best || score < best.score)
      best = { x: wx, y: wy, score, vertical, bandIndex, ownSite: Boolean(ownSite) };
  }
  if (best) {
    // Registra a margem de chegada para o slot ficar estável enquanto a unidade
    // espera; troca de rio zera a referência. bankWaitPos é a coordenada AO
    // LONGO da margem (y em rio vertical, x em horizontal).
    if (u.bankWaitBand !== best.bandIndex) {
      u.bankWaitBand = best.bandIndex;
      u.bankWaitPos = best.vertical ? u.y : u.x;
    }
    return {
      x: best.x,
      y: best.y,
      vertical: best.vertical,
      ownSite: best.ownSite,
    };
  }
  delete u.bankWaitBand;
  delete u.bankWaitPos;
  return null;
}

// ---------------------------------------------------------------------------
// ESTRADAS PROGRAMADAS: malha de caminhos fixos por módulo. Cada ordem de
// marcha longa escolhe o percurso conforme o DESTINO — a tropa entra na estrada
// mais próxima, segue os pontos programados (que passam pelas áreas de
// conquista) e sai dela rumo ao alvo. As cabeceiras das pontes costuram um
// módulo ao outro: sem ponte pronta a tropa espera na margem (waitingWater) e
// retoma o percurso quando a travessia abre.
// ---------------------------------------------------------------------------

interface RoadNode {
  x: number;
  y: number;
  adj: { to: number; w: number }[];
}

const ROAD_SAMPLE = 6; // espaçamento dos pontos amostrados em cada estrada
const ROAD_JOIN = 3.4; // distância para consumir o próximo ponto do percurso
const ROAD_MAX_LEAD = 48; // afastamento máximo do ponto esperado antes de replanejar
const ROAD_MIN_DIST = 22; // abaixo disso a marcha é tática: linha reta, sem estrada

const roadGraphs = new WeakMap<BattleState, RoadNode[]>();

function roadGraph(state: BattleState): RoadNode[] {
  const cached = roadGraphs.get(state);
  if (cached) return cached;
  const nodes: RoadNode[] = [];
  const index = new Map<string, number>();
  const nodeAt = (x: number, y: number): number => {
    const key = `${x.toFixed(2)},${y.toFixed(2)}`;
    const hit = index.get(key);
    if (hit !== undefined) return hit;
    const id = nodes.length;
    nodes.push({ x, y, adj: [] });
    index.set(key, id);
    return id;
  };
  const link = (a: number, b: number) => {
    if (a === b) return;
    const w = dist(nodes[a]!.x, nodes[a]!.y, nodes[b]!.x, nodes[b]!.y);
    if (w < 0.05) return;
    nodes[a]!.adj.push({ to: b, w });
    nodes[b]!.adj.push({ to: a, w });
  };

  // Amostra cada estrada em pontos a cada ~ROAD_SAMPLE e liga vizinhos. Os
  // vértices originais são emitidos exatamente, então o conector que termina
  // numa coordenada da rota norte/sul COSTURA os dois caminhos no grafo.
  for (const road of state.config.arena.roads ?? []) {
    let prev: number | null = null;
    for (let i = 0; i < road.points.length - 1; i++) {
      const [ax, ay] = road.points[i]!;
      const [bx, by] = road.points[i + 1]!;
      const len = dist(ax, ay, bx, by);
      const n = Math.max(1, Math.ceil(len / ROAD_SAMPLE));
      for (let s = prev === null ? 0 : 1; s <= n; s++) {
        const t = s / n;
        const id = nodeAt(ax + (bx - ax) * t, ay + (by - ay) * t);
        if (prev !== null) link(prev, id);
        prev = id;
      }
    }
  }

  // PONTES como arestas do grafo: cada travessia (canteiro ou tabuleiro pronto)
  // liga a cabeceira de uma margem à da outra. O nó já existe porque as estradas
  // nascem exatamente nas cabeceiras; se a arena não tem estradas, não há o que
  // costurar e a unidade cai no comportamento direto.
  const headPairs = new Set<string>();
  const bridgeEdge = (cx: number, cy: number, vertical: boolean, half: number) => {
    const off = half + 2.5;
    const h1 = vertical ? { x: cx - off, y: cy } : { x: cx, y: cy - off };
    const h2 = vertical ? { x: cx + off, y: cy } : { x: cx, y: cy + off };
    let bestA = -1;
    let bestB = -1;
    let dA = 6;
    let dB = 6;
    for (let i = 0; i < nodes.length; i++) {
      const nd = nodes[i]!;
      const da = dist(nd.x, nd.y, h1.x, h1.y);
      if (da < dA) {
        dA = da;
        bestA = i;
      }
      const db = dist(nd.x, nd.y, h2.x, h2.y);
      if (db < dB) {
        dB = db;
        bestB = i;
      }
    }
    if (bestA < 0 || bestB < 0 || bestA === bestB) return;
    const key = `${Math.min(bestA, bestB)}-${Math.max(bestA, bestB)}`;
    if (headPairs.has(key)) return;
    headPairs.add(key);
    link(bestA, bestB);
  };
  const arena = state.config.arena;
  (arena.water ?? []).forEach((w, bandIndex) => {
    const vertical = Math.abs(w.to[1] - w.from[1]) >= Math.abs(w.to[0] - w.from[0]);
    const cx = (w.from[0] + w.to[0]) / 2;
    const cy = (w.from[1] + w.to[1]) / 2;
    const rects: { x: number; y: number; w: number; h: number }[] = [...w.bridges];
    for (const site of state.bridges ?? []) {
      if (site.bandIndex === bandIndex && !site.built) {
        rects.push({ x: site.x - site.w / 2, y: site.y - site.h / 2, w: site.w, h: site.h });
      }
    }
    for (const b of rects) {
      bridgeEdge(cx, (b.y + b.h / 2), vertical, w.width / 2);
    }
  });

  roadGraphs.set(state, nodes);
  return nodes;
}

/** Menor caminho na malha viária entre a posição da unidade e o alvo. Devolve a
 *  fila de pontos (já com o alvo exato no fim) ou null quando não há estrada. */
function roadRoute(
  state: BattleState,
  ux: number,
  uy: number,
  tx: number,
  ty: number,
): { x: number; y: number }[] | null {
  const g = roadGraph(state);
  if (g.length < 2) return null;
  const nearest = (x: number, y: number): number => {
    let bi = 0;
    let bd = Infinity;
    for (let i = 0; i < g.length; i++) {
      const d = dist(g[i]!.x, g[i]!.y, x, y);
      if (d < bd) {
        bd = d;
        bi = i;
      }
    }
    return bi;
  };
  const s = nearest(ux, uy);
  const t = nearest(tx, ty);
  if (s === t) return [{ x: tx, y: ty }];
  // Dijkstra O(n²): o grafo tem ~centenas de nós e a rota só é calculada quando
  // a ordem muda — custo irrisório perto do tick de movimento.
  const n = g.length;
  const cost = new Float64Array(n).fill(Infinity);
  const prev = new Int32Array(n).fill(-1);
  const done = new Uint8Array(n);
  cost[s] = 0;
  for (;;) {
    let v = -1;
    let bd = Infinity;
    for (let i = 0; i < n; i++) {
      if (!done[i] && cost[i]! < bd) {
        bd = cost[i]!;
        v = i;
      }
    }
    if (v < 0 || v === t) break;
    done[v] = 1;
    for (const e of g[v]!.adj) {
      const nd = cost[v]! + e.w;
      if (nd < cost[e.to]!) {
        cost[e.to] = nd;
        prev[e.to] = v;
      }
    }
  }
  if (!Number.isFinite(cost[t]!)) return null;
  const rev: number[] = [t];
  while (prev[rev[rev.length - 1]!] !== -1) rev.push(prev[rev[rev.length - 1]!]!);
  rev.reverse();
  const pts = rev.map((i) => ({ x: g[i]!.x, y: g[i]!.y }));
  // O alvo exato fecha o percurso: a tropa sai da estrada na última hora.
  pts.push({ x: tx, y: ty });
  // Desenrola pontos quase colineares para a fila não inchar.
  const out: { x: number; y: number }[] = [];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]!;
    const last = out[out.length - 1];
    if (last && dist(last.x, last.y, p.x, p.y) < 2.5) continue;
    out.push(p);
  }
  return out;
}

/** Próximo ponto do percurso programado da unidade. Recalcula quando a ordem
 *  muda (roadGoal), quando a fila acaba ou quando a unidade é arrastada para
 *  longe do traçado (combate, separação). Devolve null sem malha viária. */
function roadWaypoint(
  state: BattleState,
  u: BattleUnit,
  tx: number,
  ty: number,
): { x: number; y: number } | null {
  if (u.roadGoalX !== tx || u.roadGoalY !== ty || !u.roadPath?.length) {
    const path = roadRoute(state, u.x, u.y, tx, ty);
    if (!path) {
      delete u.roadPath;
      delete u.roadGoalX;
      delete u.roadGoalY;
      return null;
    }
    u.roadPath = path;
    u.roadGoalX = tx;
    u.roadGoalY = ty;
  }
  // Consome os pontos já alcançados — sempre deixa o último (o alvo).
  while (
    u.roadPath!.length > 1 &&
    dist(u.x, u.y, u.roadPath![0]!.x, u.roadPath![0]!.y) < ROAD_JOIN
  ) {
    u.roadPath!.shift();
  }
  const wp = u.roadPath![0];
  if (!wp) return null;
  // Arrastada para longe do ponto esperado: recalcula a entrada na malha.
  if (dist(u.x, u.y, wp.x, wp.y) > ROAD_MAX_LEAD) {
    const path = roadRoute(state, u.x, u.y, tx, ty);
    if (path) u.roadPath = path;
  }
  return u.roadPath?.[0] ?? null;
}

// Velocidade do passo COM inércia: a unidade acelera ao partir e freia ao chegar,
// em vez de ligar e desligar instantaneamente. O herói (chanceler) responde mais
// rápido — é a peça que o jogador dirige diretamente.
function stepSpeed(u: BattleUnit, desired: number, dt: number, distLeft: number): number {
  const brake = distLeft < BRAKE_DIST ? Math.max(0.25, distLeft / BRAKE_DIST) : 1;
  const target = desired * brake * WORLD_MOVE_SCALE;
  const cur = u.speedCur ?? target;
  const rate = target > cur ? (u.hero ? ACCEL_HERO : ACCEL_RATE) : ACCEL_DECEL;
  u.speedCur = cur + Math.max(-rate * dt, Math.min(rate * dt, target - cur));
  // Devolve a DISTÂNCIA do tick (velocidade × dt), não a velocidade.
  return u.speedCur * dt;
}

function moveToward(
  state: BattleState,
  u: BattleUnit,
  tx: number,
  ty: number,
  dt: number,
  slow: number,
  gain = 1,
): void {
  // PONTES: se o objetivo está na outra margem, o caminho passa pelo tabuleiro. Na
  // ponte, a unidade atravessa alinhada ao centro do vão; fora dela, marcha até a
  // cabeceira. Sem isso a tropa atravessava o rio em qualquer ponto.
  let goalX = tx;
  let goalY = ty;
  if (u.domain === "terra") {
    const cross = crossingBridge(state.config.arena, u, tx, ty);
    // UNIDADE JÁ SOBRE O TABULEIRO não espera na margem: a linha reta até o alvo
    // pode "roçar" a lâmina fora do retângulo da ponte (a saída do vão é
    // inclinada) e o detector a congelava EM CIMA da ponte, para sempre. Sobre o
    // tabuleiro ela segue para a saída — o alinhamento ao centro do vão cuida do
    // resto logo abaixo.
    const onDeck = (state.config.arena.water ?? []).some((w) =>
      w.bridges.some((b) => pointInRect(u.x, u.y, b)),
    );
    // Sem ponte pronta, a margem é o fim da linha: a tropa NÃO congela onde está —
    // ela avança até a cabeceira do canteiro mais próximo e espera ali, pronta
    // para a travessia. Sem canteiro alcançável, espera no lugar.
    if (!cross && !onDeck && pathHitsWater(state.config.arena, u.x, u.y, tx, ty)) {
      u.waitingWater = true;
      const wait = bridgeWaitPoint(state, u, tx, ty);
      if (!wait) {
        delete u.bankHold;
        return;
      }
      // DISTÂNCIA PERPENDICULAR À MARGEM: a espera é "encostar na água", não
      // chegar num pixel exato — por isso a histerese (entra a 4.5, só retoma
      // se afastarem >7). Sem ela a tropa inteira vibrava no limite do raio.
      // O ALONG mede o quanto falta ao longo da margem: para a tropa comum o
      // posto de espera é a própria projeção (along≈0), mas o engenheiro com
      // canteiro tem posto EXATO — sem essa trava ele "chegava" na margem a
      // 20 unidades do canteiro e congelava sem nunca construir a ponte.
      const perp = wait.vertical ? Math.abs(u.x - wait.x) : Math.abs(u.y - wait.y);
      const along = wait.vertical ? Math.abs(u.y - wait.y) : Math.abs(u.x - wait.x);
      const holdRadius = u.bankHold ? 7 : 4.5;
      // O engenheiro no posto de obra tem que chegar AO POSTO (2D): a folga da
      // fila comum deixava ele "segurando" a 10+ unidades do canteiro, fora do
      // alcance de construção — e a multidão o empurrava para fora do posto
      // num ciclo de oscilar/soltar que gerava centenas de reversões.
      const arrived = wait.ownSite
        ? dist(u.x, u.y, wait.x, wait.y) <= (u.bankHold ? 3.5 : 2.2)
        : perp <= holdRadius && along <= 6;
      if (arrived) {
        u.bankHold = true;
        u.speedCur = 0;
        return;
      }
      delete u.bankHold;
      goalX = wait.x;
      goalY = wait.y;
    } else {
      u.waitingWater = false;
      delete u.bankHold;
      delete u.bankWaitBand;
      delete u.bankWaitPos;
    }
    if (cross) {
      const band = cross.band;
      const centerX = (band.from[0] + band.to[0]) / 2;
      const centerY = (band.from[1] + band.to[1]) / 2;
      const half = band.width / 2;
      // A saída fica no lado do DESTINO; usar o lado atual faria a tropa voltar
      // depois de cruzar o meio do vão.
      const dir = cross.vertical ? Math.sign(tx - centerX) || 1 : Math.sign(ty - centerY) || 1;
      const onBridge = pointInRect(u.x, u.y, cross.bridge);
      // Entrada do lado de ORIGEM e saída do lado do DESTINO: a linha entre as duas
      // fica sempre sobre a ponte, sem cortar a curva na margem.
      const entry = centerX - dir * Math.max(1.2, half - 1.2);
      const exit = centerX + dir * (half + 2);
      // FAIXA: o vão tem largura; alinhar todos no centro exato transformava a
      // cabeceira num funil e a separação empurrava a fila para fora (vaivém).
      // Cada unidade mantém uma faixa estável dentro do tabuleiro.
      if (cross.vertical) {
        goalX = onBridge ? exit : entry;
        goalY = clamp(cross.y + bankSlot(u.id) * 0.45, cross.bridge.y + 1, cross.bridge.y + cross.bridge.h - 1);
      } else {
        goalX = clamp(cross.x + bankSlot(u.id) * 0.45, cross.bridge.x + 1, cross.bridge.x + cross.bridge.w - 1);
        goalY = onBridge ? centerY + dir * (half + 2) : centerY - dir * Math.max(1.2, half - 1.2);
      }
    }
    // Já sobre o tabuleiro: continua alinhado ao centro do vão até sair da água. Sem
    // isto a tropa cortava a curva na saída e pisava na margem oposta fora da ponte.
    const deck = bridgeBandAt(state.config.arena, u.x, u.y);
    if (deck) {
      const onBand = deck.vertical
        ? Math.abs(u.x - (deck.band.from[0] + deck.band.to[0]) / 2) <= deck.band.width / 2 + 1
        : Math.abs(u.y - (deck.band.from[1] + deck.band.to[1]) / 2) <= deck.band.width / 2 + 1;
      if (onBand) {
        if (deck.vertical)
          goalY = clamp(
            deck.bridge.y + deck.bridge.h / 2 + bankSlot(u.id) * 0.45,
            deck.bridge.y + 1,
            deck.bridge.y + deck.bridge.h - 1,
          );
        else
          goalX = clamp(
            deck.bridge.x + deck.bridge.w / 2 + bankSlot(u.id) * 0.45,
            deck.bridge.x + 1,
            deck.bridge.x + deck.bridge.w - 1,
          );
      }
    }
  }
  const dx = goalX - u.x;
  const dy = goalY - u.y;
  const d = Math.hypot(dx, dy);
  if (d < 0.6) return;
  // MARCHA ESTRATÉGICA: deslocamentos longos são lentos (minutos), enquanto o
  // combate próximo mantém a velocidade tática. É o que dá tempo ao adversário
  // produzir enquanto a coluna avança.
  const marching = d > 8 && !u.engaged && !u.builder && !u.crewTargetId;
  const pace = marching ? (state.config.strategicMarchScale ?? 1) : 1;
  // Ritmo global constante: a troca MACRO/APROXIMAR muda só a câmera e o tamanho
  // desenhado, nunca a velocidade física no mundo.
  const desired = u.speed * gain * slow * pace * (state.config.unitSpeedScale ?? 1);
  // CONTORNO DE EMERGÊNCIA: quando o detector marca a unidade como travada, ela anda
  // em diagonal lateral por alguns instantes em vez de insistir na parede. É o que tira
  // a tropa do "canto" (obstáculo + separação + curva do rio) que a prendia.
  if (u.stallBypass !== undefined && u.stallBypass > 0 && u.domain === "terra") {
    const perp = { x: -dy / d, y: dx / d };
    const s = u.stallSign ?? 1;
    const nx = (dx / d) * 0.35 + perp.x * s;
    const ny = (dy / d) * 0.35 + perp.y * s;
    const nl = Math.hypot(nx, ny) || 1;
    const step = stepSpeed(u, desired, dt, d);
    advanceGround(state, u, (nx / nl) * step, (ny / nl) * step);
    return;
  }
  if (u.domain === "terra") {
    const blocked = state.config.arena.obstacles.find(
      (o) =>
        o.blocksGround && dist(u.x + (dx / d) * 3, u.y + (dy / d) * 3, o.x, o.y) <= o.radius * 0.8,
    );
    if (blocked) {
      const perp = { x: -dy / d, y: dx / d };
      // Sinal PERSISTENTE: sem memorizar o lado, o desvio trocava de sentido a cada
      // quadro perto da borda do obstáculo e a unidade oscilava no mesmo lugar.
      const s =
        u.stallSign ?? (Math.sign(perp.x * (blocked.x - u.x) + perp.y * (blocked.y - u.y)) || 1);
      u.stallSign = s;
      const step = stepSpeed(u, desired, dt, d);
      advanceGround(state, u, perp.x * step * s, perp.y * step * s);
      return;
    }
  }
  const step = stepSpeed(u, desired, dt, d);
  advanceGround(state, u, (dx / d) * step, (dy / d) * step);
}

function combinedArmsMultiplier(state: BattleState, u: BattleUnit): number {
  const cfg = u.side === "blue" ? state.blue : state.red;
  const mod = doctrines[cfg.doctrine as keyof typeof doctrines];
  const bonus = mod?.combinedArmsBonus ?? 0;
  if (bonus === 0) return 1;
  const cats = new Set(
    cfg.units.filter((x) => x.alive && dist(x.x, x.y, u.x, u.y) <= 16).map((x) => x.category),
  );
  return 1 + bonus * Math.max(0, cats.size - 1);
}

// ---------------------------------------------------------------------------
// Pontuação e vitória
// ---------------------------------------------------------------------------

function updateScore(state: BattleState): void {
  const totalPoints = state.config.arena.controlPoints.reduce((acc, p) => acc + p.value, 0);
  const totalTerr = state.territories.length;
  for (const side of ["blue", "red"] as Side[]) {
    const cfg = side === "blue" ? state.blue : state.red;
    const owned = state.config.arena.controlPoints
      .filter((p) => p.owner === side)
      .reduce((acc, p) => acc + p.value, 0);
    const ownedTerr = state.territories.filter((t) => t.owner === side).length;
    const pScore = totalPoints > 0 ? (owned / totalPoints) * 70 : 0;
    const tScore = totalTerr > 0 ? (ownedTerr / totalTerr) * 30 : 0;
    cfg.score = pScore + tScore;
  }
}

function checkVictory(state: BattleState, dt: number): void {
  if (!state.running) return;
  const { objectiveKind, duration, militaryThreshold } = state.config;
  const allPoints = state.config.arena.controlPoints;

  // Regra padrão: a partida SÓ termina quando a Base Principal adversária é destruída
  // (tratado em damageStructure). Objetivos alternativos só valem quando a MISSÃO os
  // define explicitamente — nunca por controle parcial, primeiro ponto ou metade do campo.

  // MODO CERCO/ILHAS: a partida só acaba quando a Base Principal cai (tratado em
  // damageStructure) ou um lado fica sem soldados. Relógio, objetivo territorial e
  // chanceler não encerram a partida: o jogador tem 50 soldados para distribuir e
  // precisa gastá-los para tomar a ilha adversária.
  if (state.config.victory === "annihilation") {
    if (state.t < MOBILIZACAO_SECONDS) return;
    const blueOut =
      aliveUnits(state, "blue") === 0 && state.blue.troops <= 0 && state.blue.deployed > 0;
    const redOut =
      aliveUnits(state, "red") === 0 && state.red.troops <= 0 && state.red.deployed > 0;
    if (blueOut && redOut) {
      finish(state, "empate", "Os dois lados ficaram sem soldados.");
    } else if (blueOut) {
      finish(state, "derrota", "Seu efetivo acabou antes de tomar a base adversária.");
    } else if (redOut) {
      finish(state, "vitoria", "O adversário ficou sem soldados — a base está exposta.");
    }
    return;
  }

  // CHANCELER DECISIVO: cada batalha tem UM único chanceler em campo — o nosso
  // ("defender") ou o adversário ("capturar"). Ele é o prêmio da guerra:
  //   · defender  — se o NOSSO chanceler cai, a batalha está perdida na hora.
  //   · capturar  — neutralizar (capturar ou abater) o chanceler adversário vence na hora.
  // Fora disso, a vitória/derrota segue as regras clássicas (base, objetivo, atrito)
  // logo abaixo: o chanceler decide o JOGO, não substitui o objetivo da missão.
  if (resolveChancellorOutcome(state)) return;

  // Objetivo "militar": neutralizar a capacidade de combate do adversário. Exige
  // EVIDÊNCIA de colapso real, não uma razão de baixas acumuladas — perder 70% de
  // tudo que já entrou em campo é o custo normal de uma ofensiva e não pode encerrar
  // a partida em 40 s. Vence quem tiver destruído a maior parte do exército adversário
  // E mantiver a própria força em campo, com o outro lado sem base de renda ativa.
  const th = militaryThreshold ?? 0;
  if (th > 0) {
    const blueInitial = initialCount(state, "blue");
    const redInitial = initialCount(state, "red");
    const blueAlive = aliveUnits(state, "blue");
    const redAlive = aliveUnits(state, "red");
    const redIncome = hasActiveBase(state, "red");
    const blueIncome = hasActiveBase(state, "blue");
    const redNeutralized =
      redInitial > 0 &&
      state.red.losses / redInitial >= th &&
      redAlive === 0 &&
      !redIncome &&
      sideIsBankrupt(state, "red");
    const blueNeutralized =
      blueInitial > 0 &&
      state.blue.losses / blueInitial >= th &&
      blueAlive === 0 &&
      !blueIncome &&
      sideIsBankrupt(state, "blue");
    if (redNeutralized && !blueNeutralized)
      return finish(
        state,
        "vitoria",
        "Superioridade militar: o dispositivo adversário foi neutralizado.",
      );
    if (blueNeutralized && !redNeutralized)
      return finish(state, "derrota", "Superioridade militar: seu dispositivo foi neutralizado.");
  }

  // Exaustão de recursos: com Sov FINITO, quem gasta tudo e não conquista nada fica
  // sem como agir. Um lado é declarado falido quando NÃO consegue mais jogar: sem Sov
  // para nenhuma carta da mão, sem tropas vivas em campo e sem base avançada pagando
  // renda. Se um lado faliu e o outro não, o que ainda joga vence a guerra de atrito.
  // A regra só vale depois da mobilização e para lados que já entraram em campo: no
  // instante zero os dois lados têm zero tropa, zero território e a mão ainda não foi
  // comprada, então a checagem declarava falência (e encerrava a partida) antes do
  // primeiro tiro. Quem ainda não jogou não pode ter perdido por não jogar.
  if (state.t >= MOBILIZACAO_SECONDS && state.blue.deployed > 0 && state.red.deployed > 0) {
    const blueStuck = sideIsBankrupt(state, "blue");
    const redStuck = sideIsBankrupt(state, "red");
    if (blueStuck && !redStuck)
      return finish(state, "derrota", "Recursos esgotados: sem Sov nem tropas, a operação parou.");
    if (redStuck && !blueStuck)
      return finish(state, "vitoria", "Recursos esgotados: o adversário ficou sem como reagir.");
    if (blueStuck && redStuck)
      return finish(state, "empate", "Recursos esgotados nos dois lados: a guerra travou.");
  }

  const op = state.config.operationalTarget;
  // O objetivo operacional não decide a guerra no primeiro minuto: ele só passa a
  // valer depois do piso de duração (15 min na campanha). O relógio de posse continua
  // correndo desde a captura; o piso muda apenas o momento em que ele encerra a partida.
  const opGate = state.config.operationalGateSeconds ?? 0;
  if (op) {
    const p = allPoints.find((x) => x.id === op.controlPointId);
    if (p) {
      // "Manter" só conta com posse REAL e sem contestação: enquanto houver força
      // adversária dentro do raio, o ponto está em disputa e o relógio do objetivo
      // para. Sem isso, o dono do ponto acumulava o objetivo mesmo sob ataque (a
      // missão virava um botão de vitória). O contador não zera por tempo: só
      // reinicia quando a posse é de fato perdida.
      const bluePower = capturePower(state, "blue", p.x, p.y, p.radius);
      const redPower = capturePower(state, "red", p.x, p.y, p.radius);
      const contested = bluePower > 0 && redPower > 0;
      const blueHeld =
        p.owner === "blue"
          ? hold(state, "blue-op", !contested, dt)
          : hold(state, "blue-op", false, dt);
      const redHeld =
        p.owner === "red"
          ? hold(state, "red-op", !contested, dt)
          : hold(state, "red-op", false, dt);
      if (state.t >= opGate && blueHeld >= op.seconds)
        return finish(state, "vitoria", `Objetivo operacional cumprido: ${p.name} mantido.`);
      if (state.t >= opGate && redHeld >= op.seconds)
        return finish(state, "derrota", `Objetivo operacional perdido: ${p.name} tomado.`);
    }
  }

  if (state.t >= duration) {
    // Fim da janela da operação sem destruição de base: decide quem está mais perto
    // do objetivo real — a vida restante da Base Principal.
    const blueBase = baseHpFraction(state, "blue");
    const redBase = baseHpFraction(state, "red");
    // Margem de 8%: com guerras mais longas, a base acumula dano incidental de
    // artilharia e ninhos — um arranhão de 3-4% não pode decidir uma batalha que o
    // campo já decidiu. Só um cerco REAL (uma base castigada de verdade) vence aqui.
    if (redBase < blueBase - 0.08)
      return finish(state, "vitoria", "Janela encerrada: a base adversária está mais castigada.");
    if (blueBase < redBase - 0.08)
      return finish(state, "derrota", "Janela encerrada: sua base ficou mais exposta.");
    if (objectiveKind === "territorial") {
      const blueHeld = allPoints.filter((p) => p.owner === "blue").reduce((a, p) => a + p.value, 0);
      const redHeld = allPoints.filter((p) => p.owner === "red").reduce((a, p) => a + p.value, 0);
      if (blueHeld > redHeld)
        return finish(state, "vitoria", "Janela encerrada: superioridade territorial.");
      if (redHeld > blueHeld)
        return finish(state, "derrota", "Janela encerrada: inferioridade territorial.");
    }
    // ÚLTIMO CRITÉRIO — o efetivo em campo: guerra que termina com um exército
    // dizimado e o outro inteiro não é empate, é vitória de quem resistiu. Sem
    // isto, combates longos e defensivos congelavam em 0x0 no relógio.
    const blueField = aliveUnits(state, "blue");
    const redField = aliveUnits(state, "red");
    if (blueField > redField + 1)
      return finish(state, "vitoria", "Janela encerrada: o adversário ficou sem efetivo.");
    if (redField > blueField + 1)
      return finish(state, "derrota", "Janela encerrada: seu efetivo foi dizimado.");
    return finish(state, "empate", "Janela encerrada: nenhuma base foi tomada.");
  }
}

// Um lado tem base de renda ativa quando possui ao menos uma base avançada operacional
// (não em construção) paga em Sov ao longo do tempo — sinal de que ainda pode reagir.
function hasActiveBase(state: BattleState, side: Side): boolean {
  return state.structures.some(
    (s) => s.alive && s.side === side && s.kind === "base-avancada" && !s.underConstruction,
  );
}

// Um lado está "falido" quando não tem Sov para NENHUMA carta da mão, não tem tropa
// viva em campo e não tem base avançada operacional gerando renda. Nesse estado ele não
// pode mais influenciar a partida — é a derrota por exaustão de recursos.
function sideIsBankrupt(state: BattleState, side: Side): boolean {
  // No teatro de soldados não existe Sov: a derrota é por aniquilação, não por caixa.
  if (state.config.troopRules) return false;
  const cfg = side === "blue" ? state.blue : state.red;
  const cheapest = cfg.deck.hand.reduce(
    (min, h) => Math.min(min, effectiveCost(cardById(h.cardId), cfg.doctrine)),
    Infinity,
  );
  if (cfg.command >= cheapest) return false;
  if (cfg.units.some((u) => u.alive)) return false;
  // Com o Sov finito, a ÚNICA renda é territorial: um território sob controle devolve
  // recurso a cada minuto, então o lado ainda tem como reagir.
  const hasIncome = state.territories.some((t) => t.owner === side);
  if (hasIncome) return false;
  return true;
}

// Fração de vida restante da Base Principal de um lado (1 = intacta).
function baseHpFraction(state: BattleState, side: Side): number {
  const base = state.structures.find((s) => s.side === side && s.kind === "base-principal");
  if (!base) return 0;
  return base.alive ? Math.max(0, base.hp / base.maxHp) : 0;
}

function hold(state: BattleState, key: string, active: boolean, dt: number): number {
  if (!active) {
    state.holds[key] = 0;
    return 0;
  }
  state.holds[key] = (state.holds[key] ?? 0) + dt;
  return state.holds[key];
}

function initialCount(state: BattleState, side: Side): number {
  const cfg = side === "blue" ? state.blue : state.red;
  return Math.max(1, cfg.deployed);
}

function finish(state: BattleState, outcome: BattleResult["outcome"], reason: string): void {
  state.running = false;
  state.phase = "resultado";
  state.outcome = outcome;
  state.reason = reason;
  pushLog(state, "sistema", "evento", reason);
}

// ---------------------------------------------------------------------------
// Utilitários
// ---------------------------------------------------------------------------

export function dist(ax: number, ay: number, bx: number, by: number): number {
  return Math.hypot(ax - bx, ay - by);
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function obstacleAt(arena: Arena, x: number, y: number): Obstacle | null {
  for (const o of arena.obstacles) if (dist(x, y, o.x, o.y) <= o.radius) return o;
  return null;
}

function findUnit(state: BattleState, id: string): BattleUnit | undefined {
  return state.blue.units.find((u) => u.id === id) ?? state.red.units.find((u) => u.id === id);
}

function findStructure(state: BattleState, id: string): Structure | undefined {
  return state.structures.find((s) => s.id === id);
}

function pushLog(
  state: BattleState,
  side: Side | "sistema",
  kind: BattleLogEntry["kind"],
  text: string,
): void {
  state.log.unshift({ t: state.t, side, kind, text });
  if (state.log.length > 120) state.log.length = 120;
}

// ---------------------------------------------------------------------------
// Ações externas
// ---------------------------------------------------------------------------

export interface ActionResult {
  ok: boolean;
  error?: string;
}

export function applyAction(state: BattleState, action: BattleAction): ActionResult {
  if (!state.running) return { ok: false, error: "A partida terminou." };
  if (action.type === "deploy" || action.type === "apoio") {
    const order: DeployOrder = { x: action.x, y: action.y };
    if (action.type === "deploy") {
      if (action.targetUnitId) order.targetUnitId = action.targetUnitId;
      if (action.targetStructureId) order.targetStructureId = action.targetStructureId;
      if (action.targetTerritoryId) order.targetTerritoryId = action.targetTerritoryId;
    }
    const ok = deploy(state, action.side, action.cardId, action.x, action.y, order);
    return ok ? { ok: true } : { ok: false, error: "Energia insuficiente." };
  }
  if (action.type === "reposicionar") {
    const order: DeployOrder = { x: action.x, y: action.y };
    if (action.targetUnitId) order.targetUnitId = action.targetUnitId;
    if (action.targetStructureId) order.targetStructureId = action.targetStructureId;
    if (action.targetTerritoryId) order.targetTerritoryId = action.targetTerritoryId;
    const sel: { groupId?: string; unitId?: string } = {};
    if (action.groupId) sel.groupId = action.groupId;
    if (action.unitId) sel.unitId = action.unitId;
    const opts: { holdAtArrival?: boolean } = {};
    if (action.holdAtArrival !== undefined) opts.holdAtArrival = action.holdAtArrival;
    const ok = reposition(state, action.side, sel, order, opts);
    return ok ? { ok: true } : { ok: false, error: "Nenhuma força selecionada." };
  }
  if (action.type === "separar") {
    const n = separate(state, action.side, action.groupId);
    return n > 0 ? { ok: true } : { ok: false, error: "Nenhuma tropa para separar." };
  }
  if (action.type === "lote") {
    const order: DeployOrder = { x: action.x, y: action.y };
    if (action.holdAtArrival !== undefined) order.holdAtArrival = action.holdAtArrival;
    if (action.originStructureId) order.originStructureId = action.originStructureId;
    if (action.targetUnitId) order.targetUnitId = action.targetUnitId;
    if (action.targetStructureId) order.targetStructureId = action.targetStructureId;
    if (action.targetTerritoryId) order.targetTerritoryId = action.targetTerritoryId;
    if (action.escortId) order.escortId = action.escortId;
    const res = deployBatch(state, action.side, action.requests, order);
    return res.ok ? { ok: true } : { ok: false, error: res.error ?? "Envio recusado." };
  }
  if (action.type === "dirigir") {
    const cfg = action.side === "blue" ? state.blue : state.red;
    const u = cfg.units.find((x) => x.id === action.unitId);
    if (!u) return { ok: false, error: "Unidade não encontrada." };
    u.driveX = action.dx;
    u.driveY = action.dy;
    return { ok: true };
  }
  if (action.type === "arma-chanceler") {
    const ok = equipChancellorWeapon(state, action.side, action.unitId, action.weaponId);
    return ok ? { ok: true } : { ok: false, error: "Chanceler fora de campo." };
  }
  if (action.type === "granada-chanceler") {
    return throwHeroGrenade(state, action.side, action.unitId, action.x, action.y);
  }
  if (action.type === "capturar") {
    const cfg = action.side === "blue" ? state.blue : state.red;
    const ids = action.groupId
      ? cfg.units.filter((u) => u.alive && u.groupId === action.groupId).map((u) => u.id)
      : action.unitId
        ? [action.unitId]
        : [];
    const ok = startCapture(state, action.side, ids, action.targetUnitId);
    return ok
      ? { ok: true }
      : { ok: false, error: "Alvo de captura inválido ou sem tropa designada." };
  }
  const ok = issueOrder(
    state,
    action.side,
    action.order,
    action.unitId,
    action.objectiveId,
    action.groupId ? { groupId: action.groupId } : {},
  );
  return ok ? { ok: true } : { ok: false, error: "Nenhuma unidade para receber a ordem." };
}

export function pushCommanderLog(state: BattleState, side: Side, text: string): void {
  pushLog(state, side, "ia", text);
}

export function computeResult(state: BattleState): BattleResult {
  const points = state.config.arena.controlPoints.map((p) => ({
    id: p.id,
    name: p.name,
    sector: p.sector,
    owner: p.owner,
  }));
  return {
    configId: state.config.id,
    missionName: state.config.missionName,
    outcome: state.outcome ?? "empate",
    reason: state.reason,
    duration: state.t,
    territorialScore: { blue: state.blue.score, red: state.red.score },
    controlPoints: {
      blue: points.filter((p) => p.owner === "blue").length,
      red: points.filter((p) => p.owner === "red").length,
    },
    territories: {
      blue: state.territories.filter((t) => t.owner === "blue").length,
      red: state.territories.filter((t) => t.owner === "red").length,
    },
    structuresDestroyed: {
      blue: state.blue.structuresDestroyed,
      red: state.red.structuresDestroyed,
    },
    kills: { blue: state.blue.kills, red: state.red.kills },
    losses: { blue: state.blue.losses, red: state.red.losses },
    remainingCommand: { blue: state.blue.command, red: state.red.command },
    coins: { blue: state.blue.coins, red: state.red.coins },
    income: { blue: state.blue.income, red: state.red.income },
    pointsHeld: points,
    prizeCardWon: state.prize?.extracted ? state.prize.cardId : null,
    chancellorCaptured:
      state.prisonCars?.some((c) => c.captiveKind === "chanceler" && c.captured) ?? false,
    prisoners: { blue: state.blue.prisonersTaken, red: state.red.prisonersTaken },
    capturedCards: [...state.blue.capturedCards],
  };
}

// Executa a partida até o fim, em passos fixos — usado em testes e no modo espectador.
export function runToCompletion(
  config: BattleConfig,
  aiTick?: (state: BattleState, dt: number) => void,
  dt = 0.1,
): BattleState {
  const state = createBattle(config);
  let guard = 0;
  const maxSteps = Math.ceil((config.duration + 30) / dt);
  while (state.running && guard < maxSteps) {
    if (aiTick) aiTick(state, dt);
    stepBattle(state, dt);
    guard++;
  }
  if (state.running) finish(state, "empate", "Limite de simulação atingido.");
  return state;
}
