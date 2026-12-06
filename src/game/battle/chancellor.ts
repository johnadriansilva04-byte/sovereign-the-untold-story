// IDENTIDADE DO CHANCELER: o chefe de Estado em campo é a peça que decide a batalha, e
// um nome próprio com um tempero claro faz o jogador tratá-lo como personagem — não como
// mais um ícone. A persona é derivada do país da facção; forças irregulares têm a sua.

import type { BattleState, ChancellorWeaponId, Side, WeaponSpec } from "./types";

export interface ChancellorPersona {
  name: string;
  title: string;
  /** Maneira de comandar, em uma palavra — aparece no cartão do herói. */
  trait: string;
  bio: string;
}

const PERSONAS: Record<string, ChancellorPersona> = {
  br: {
    name: "Davi Moraes",
    title: "Chanceler do Brasil",
    trait: "Metódico",
    bio: "27 anos, analista de dados. Comanda o campo como lê um grafo: cada peça tem de justificar a posição.",
  },
  us: {
    name: "O Curador",
    title: "Chancelaria irregular",
    trait: "Paciente",
    bio: "Não é uma pessoa: é a soma de interesses que preferem que você não lembre. Fala pouco e não recua.",
  },
  de: {
    name: "Cel. Adler",
    title: "Chancelaria estrangeira",
    trait: "Obstinado",
    bio: "Veterano de doutrina de choque. Não negocia posição conquistada e cobra do subordinado a mesma teimosia.",
  },
};

export function chancellorPersona(countryId?: string, countryName?: string): ChancellorPersona {
  const known = countryId ? PERSONAS[countryId] : undefined;
  if (known) return known;
  return {
    name: "Chanceler",
    title: countryName ? `Chancelaria · ${countryName}` : "Chanceler",
    trait: "Imprevisível",
    bio: "Chefe de Estado em campo. Proteja o seu e elimine o adversário.",
  };
}

// ---------------------------------------------------------------------------
// O NOSSO chanceler é criado pelo jogador no começo da campanha: nome, uniforme e
// estilo de comando. A persona acima vale para o ADVERSÁRIO (o jogo precisa de um nome
// pronto para quem entra em campo contra você).
// ---------------------------------------------------------------------------

export interface ChancellorIdentity {
  name: string;
  /** Estilo de comando (ver `CHANCELLOR_TRAITS`). */
  traitId: string;
  /** Uniforme (ver `CHANCELLOR_UNIFORMS`) — vira a cor do retrato e do marcador em campo. */
  uniformId: string;
  bio: string;
}

/** Bônus numéricos dos equipamentos. Somam sobre os atributos da carta de herói. */
export interface ChancellorMods {
  speed?: number;
  hp?: number;
  dmg?: number;
  range?: number;
  /** Segundos somados ao intervalo entre disparos (use negativo para atirar mais rápido). */
  cooldown?: number;
  projectileSpeed?: number;
}

/** O que a batalha recebe: identidade + arma equipada + bônus somados. */
export interface ChancellorLoadout extends ChancellorIdentity {
  weaponName?: string;
  gearIds: string[];
  mods: ChancellorMods;
}

// ARSENAL DE CAMPO: o chanceler não é um fuzileiro com mais vida. Ele troca de arma
// conforme a distância do inimigo e tem uma granada de mão com recarga própria. Os
// perfis abaixo são a fonte única dos números — o motor equipa, a interface lê.
export interface ChancellorWeapon {
  id: ChancellorWeaponId;
  name: string;
  short: string;
  role: string;
  dmg: number;
  range: number;
  cooldown: number;
  weapon: WeaponSpec;
}

export const CHANCELLOR_WEAPONS: ChancellorWeapon[] = [
  {
    id: "fuzil",
    name: "Fuzil de assalto",
    short: "FUZ",
    role: "Equilíbrio entre cadência, alcance e dano. A arma de todos os dias.",
    dmg: 34,
    range: 7,
    cooldown: 0.7,
    weapon: {
      kind: "fuzil",
      projectileSpeed: 130,
      splash: 0,
      arc: false,
      homing: false,
      muzzle: 1.6,
      tracer: true,
      burst: 2,
      dispersion: 0.8,
    },
  },
  {
    id: "escopeta",
    name: "Escopeta de brecha",
    short: "ESC",
    role: "Devastadora de perto: abre a linha e derruba quem tenta cercar o chanceler.",
    dmg: 64,
    range: 4.2,
    cooldown: 1.05,
    weapon: {
      kind: "fuzil",
      projectileSpeed: 110,
      splash: 0,
      arc: false,
      homing: false,
      muzzle: 1.2,
      tracer: true,
      burst: 4,
      dispersion: 3.6,
    },
  },
  {
    id: "precisao",
    name: "Rifle de precisão",
    short: "PRE",
    role: "Longo alcance e tiro pesado. Paga com cadência lenta e pouca mobilidade de mira.",
    dmg: 92,
    range: 12,
    cooldown: 1.6,
    weapon: {
      kind: "fuzil",
      projectileSpeed: 240,
      splash: 0,
      arc: false,
      homing: false,
      muzzle: 1.8,
      tracer: true,
      burst: 1,
      dispersion: 0.12,
    },
  },
];

export function chancellorWeaponById(id?: string): ChancellorWeapon {
  return CHANCELLOR_WEAPONS.find((w) => w.id === id) ?? CHANCELLOR_WEAPONS[0]!;
}

/** Granada de mão do chanceler: dano em área, recarga longa e alcance curto. */
export const HERO_GRENADE = {
  cooldown: 9,
  range: 18,
  radius: 5,
  damage: 85,
} as const;

export interface ChancellorTrait {
  id: string;
  name: string;
  bio: string;
  /** Bônus reais do estilo, somados aos do equipamento no chanceler em campo. */
  mods: ChancellorMods;
}

// Estilos de comando: cada um troca atributos REAIS do chanceler em campo. São bônus
// pequenos e assimétricos (alcance, mobilidade, vida, cadência) para a escolha aparecer
// no relatório e no combate — não só na bio.
export const CHANCELLOR_TRAITS: ChancellorTrait[] = [
  {
    id: "metodico",
    name: "Metódico",
    bio: "Lê o campo como um grafo: cada peça tem de justificar a posição antes de se mover.",
    mods: { range: 2 },
  },
  {
    id: "impetuoso",
    name: "Impetuoso",
    bio: "Abre caminho no primeiro sinal de brecha e cobra da tropa a mesma pressa que tem.",
    mods: { speed: 0.6, dmg: 2, hp: -120 },
  },
  {
    id: "prudente",
    name: "Prudente",
    bio: "Ganha terreno devagar e não devolve: prefere a posição boa ao abate bonito.",
    mods: { hp: 180, speed: -0.2 },
  },
  {
    id: "tecnico",
    name: "Técnico",
    bio: "Confia em rádio, mapa e número. Improvisa só quando o plano quebra de vez.",
    mods: { cooldown: -0.2, range: 1 },
  },
  {
    id: "insurgente",
    name: "Insurgente",
    bio: "Comanda de dentro da linha, sem cerimônia: o exemplo vale mais que a ordem escrita.",
    mods: { speed: 0.3, hp: 60, dmg: 1 },
  },
];

export interface ChancellorUniform {
  id: string;
  name: string;
  /** Cor do uniforme no retrato e no marcador do chanceler em campo. */
  color: string;
}

export const CHANCELLOR_UNIFORMS: ChancellorUniform[] = [
  { id: "oliva", name: "Verde-oliva", color: "oklch(0.52 0.06 130)" },
  { id: "areia", name: "Areia", color: "oklch(0.66 0.05 85)" },
  { id: "grafite", name: "Grafite", color: "oklch(0.42 0.012 260)" },
  { id: "noturno", name: "Azul-noturno", color: "oklch(0.44 0.05 250)" },
  { id: "cacau", name: "Cacau", color: "oklch(0.48 0.05 55)" },
];

export function traitById(id?: string): ChancellorTrait {
  return CHANCELLOR_TRAITS.find((t) => t.id === id) ?? CHANCELLOR_TRAITS[0]!;
}

export function uniformById(id?: string): ChancellorUniform {
  return CHANCELLOR_UNIFORMS.find((u) => u.id === id) ?? CHANCELLOR_UNIFORMS[0]!;
}

/** Identidade padrão (Davi, o chanceler do Brasil) — usada antes da criação e como base. */
export function defaultIdentity(): ChancellorIdentity {
  return {
    name: PERSONAS["br"]!.name,
    traitId: "metodico",
    uniformId: "oliva",
    bio: PERSONAS["br"]!.bio,
  };
}

/**
 * Lado cujo chanceler o HUD local acompanha. Com os DOIS chanceleres em campo, cada
 * cliente acompanha o SEU (azul no host, vermelho no convidado). Cenários antigos com
 * um único herói continuam funcionando: se o lado local não tem chanceler, o HUD mostra
 * o único que existe. Sem cenário, o modo decide.
 */
export function trackedChancellorSide(state: BattleState, localSide: Side): Side {
  const setups = state.config.heroSetup ?? [];
  if (setups.some((s) => s.side === localSide)) return localSide;
  const setup = setups[0]?.side;
  if (setup) return setup;
  const mode = state.config.chancellorMode ?? "defender";
  if (mode === "defender") return localSide;
  return localSide === "blue" ? "red" : "blue";
}
