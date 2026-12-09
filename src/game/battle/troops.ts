// EFETIVO E CONTRAPESOS — a guerra passa a ser medida em SOLDADOS, não em Sov.
//
// Regras (a mesma para os dois chanceleres, sem vantagem de partida):
//  1. Cada lado entra com o MESMO efetivo (200 soldados por padrão). Nada de economia
//     assimétrica na largada: quem decide é a escolha das cartas, não o recurso.
//  2. Enviar uma carta CUSTA soldados: a força da carta (squad) vezes o tamanho do
//     homem por categoria. Canhão custa mais gente que fuzileiro? Não — custa menos
//     HOMENS e mais material; o fuzileiro custa 10 homens por unidade.
//  3. CICLO DE CONTRAPESOS de seis pontas: cada categoria vence UMA e perde para UMA.
//     Canhão contra fuzileiro é vitória do canhão; canhão contra reconhecimento é
//     derrota. Nenhuma categoria é imbatível.
//  4. Território é POSIÇÃO, não direito: ele decide de onde você atira. As FÁBRICAS
//     territoriais (vilarejos e engenheiros) produzem tropa nova além da reserva
//     inicial — por isso o efetivo de campo pode passar dos 200 iniciais.
//  5. ASSINATURA: toda carta tem uma habilidade própria e um NEMESIS — a única carta
//     do ciclo capaz de derrubá-la com vantagem. Sem exceção, sem imunidade.

import type { Card, UnitCategory } from "./types";

// Efetivo inicial igual para os dois lados: 200 soldados, distribuídos entre as cartas.
// As fábricas produzem tropa adicional no campo sem gastar esta reserva.
export const TROOP_POOL = 200;

// Homens por unidade gerada. Infantaria é gente; blindado é tripulação pequena e
// material caro — por isso um tanque custa menos SOLDADOS e mais Sov.
// Cada soldado é um homem. O pelotão de fuzileiros tem 9 praças; o tanque custa a
// tripulação (2); apoio custa 1. O total do teatro é 50 soldados.
export const MEN_PER_UNIT: Record<UnitCategory, number> = {
  infantaria: 1,
  blindado: 2,
  artilharia: 2,
  defesa: 2,
  reconhecimento: 1,
  apoio: 1,
};

// O ciclo, em ordem de "quem vence quem": cada categoria bate na próxima da lista e
// perde para a anterior. Com seis pontas, o ciclo fecha.
//   artilharia ▶ infantaria ▶ apoio ▶ defesa ▶ reconhecimento ▶ blindado ▶ artilharia
// O canhão arrasa o pelotão a céu aberto; o reconhecimento acha e mata a artilharia;
// o blindado atropela o apoio; e assim por diante, sem ponta solta.
export const COUNTER_RING: UnitCategory[] = [
  "artilharia",
  "infantaria",
  "apoio",
  "defesa",
  "reconhecimento",
  "blindado",
];

export const COUNTER_BONUS = 1.5;
export const COUNTER_PENALTY = 0.7;

// A categoria que esta vence (a seguinte no anel).
export function preyOf(category: UnitCategory): UnitCategory {
  const i = COUNTER_RING.indexOf(category);
  return COUNTER_RING[(i + 1) % COUNTER_RING.length]!;
}

// A categoria que vence esta (a anterior no anel). É o "predador" — o nemesis.
export function predatorOf(category: UnitCategory): UnitCategory {
  const i = COUNTER_RING.indexOf(category);
  return COUNTER_RING[(i + COUNTER_RING.length - 1) % COUNTER_RING.length]!;
}

// CONTRAPESO REAL DA CARTA: o anel genérico é só a regra de categoria; cada carta tem
// seus próprios multiplicadores em `dmgVs`. A ficha precisa mostrar o que o motor
// aplica de fato (fuzileiro vence reconhecimento, não apoio; caça-tanques vence
// blindado, não artilharia), senão o jogador escolhe a carta pelo texto errado.
export interface Matchup {
  prey: UnitCategory[];
  predator: UnitCategory[];
}

export function matchupOf(card: Card): Matchup | null {
  if (card.kind !== "militar" || card.builder) return null;
  const entries = Object.entries(card.dmgVs ?? {}) as [UnitCategory, number][];
  if (entries.length === 0) return null;
  const prey = entries
    .filter(([, value]) => value >= 1.2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 2)
    .map(([category]) => category);
  const predator = entries
    .filter(([, value]) => value <= 0.9)
    .sort((a, b) => a[1] - b[1])
    .slice(0, 2)
    .map(([category]) => category);
  return { prey, predator };
}

// Multiplicador de dano do atirador contra a categoria do alvo.
export function counterMultiplier(
  attacker: UnitCategory | undefined,
  defender: UnitCategory | undefined,
): number {
  if (!attacker || !defender) return 1;
  if (attacker === defender) return 1;
  if (preyOf(attacker) === defender) return COUNTER_BONUS;
  if (predatorOf(attacker) === defender) return COUNTER_PENALTY;
  return 1;
}

// Homens que a carta coloca em campo (uma unidade gerada × tamanho do squad).
export function menFor(card: Card, units = 1): number {
  if (card.kind !== "militar") return 0;
  const per = MEN_PER_UNIT[card.category] ?? 10;
  return per * Math.max(1, units);
}

export interface Signature {
  // Nome da habilidade própria da carta.
  name: string;
  // O que ela faz, em uma linha (mostrado na ficha da carta).
  text: string;
  // Categoria que a derruba com vantagem — nunca ela mesma.
  weakTo: UnitCategory;
  // Habilidade ATIVA (efeito no motor), quando a carta tem uma.
  active?: ActiveSignature;
}

// Assinatura de cada carta: a habilidade que SÓ ela tem. Quando o catálogo já declara
// `ability`, ela é a assinatura; senão, a doutrina da carta (role) é a assinatura.
export function signatureOf(card: Card): Signature {
  const weakTo = predatorOf(card.category);
  const active = card.kind === "militar" ? activeSignature(card.id) : null;
  const name = (card.ability ?? card.role).split(/[.;]/)[0]!.trim();
  const matchup = matchupOf(card);
  const role = card.role.replace(/[.;]\s*$/, "");
  const prey = matchup?.prey.length ? `vence ${matchup.prey.join(" / ")}` : "";
  const predator = matchup?.predator.length ? `teme ${matchup.predator.join(" / ")}` : "";
  const contrast = [prey, predator].filter(Boolean).join(", ");
  const text =
    card.kind === "militar"
      ? `${role}${contrast ? ` — ${contrast}` : ""}.`
      : `${role} — apoio tático; não segura linha sozinho.`;
  return { name, text, weakTo, ...(active ? { active } : {}) };
}

// Efetivo é finito e igual para os dois: o que sobra de um lado é a conta que ele
// precisa fazer antes de enviar a próxima tropa.
export function troopFraction(troops: number, cap: number): number {
  if (!Number.isFinite(troops)) return 1;
  if (cap <= 0) return 0;
  return Math.max(0, Math.min(1, troops / cap));
}

// ---------------------------------------------------------------------------
// HABILIDADE ATIVA: o que a carta FAZ além do multiplicador do ciclo
// ---------------------------------------------------------------------------
// Cada carta de combate tem uma única habilidade que só ela executa no motor. As que
// estão aqui têm efeito mecânico real (não são só texto de ficha): rajada, explosão em
// área, marca de alvo, demolição, emboscada, perfuração de blindagem e cadência de
// supressão. As demais cartas não têm efeito ativo — combatem pelo ciclo e pela arma.
export type ActiveSignatureId =
  "supressao" | "granada" | "rajada" | "marca" | "demolicao" | "emboscada" | "perfuracao";

export interface ActiveSignature {
  id: ActiveSignatureId;
  name: string;
  text: string;
}

export const ACTIVE_SIGNATURES: Record<string, ActiveSignature> = {
  "inf-fuzileiros": {
    id: "supressao",
    name: "Fogo de supressão",
    text: "Parado e engajado, a cadência sobe 40% sem perder alcance.",
  },
  "inf-assalto": {
    id: "granada",
    name: "Granada de assalto",
    text: "A cada 4º disparo, uma explosão atinge o grupo inimigo ao redor do alvo.",
  },
  "inf-antitanque": {
    id: "perfuracao",
    name: "Perfuração de blindagem",
    text: "Ignora metade da blindagem do alvo — o foguete não para na chapa.",
  },
  "inf-engenheiro": {
    id: "demolicao",
    name: "Demolição",
    text: "Dano dobrado em estruturas: obra parada cai na metade do tempo.",
  },
  "bld-caca-tanques": {
    id: "emboscada",
    name: "Emboscada",
    text: "O primeiro disparo contra um blindado causa o dobro do dano.",
  },
  "art-canhao": {
    id: "rajada",
    name: "Rajada de três",
    text: "A cada 5º disparo, três granadas em leque.",
  },
  "rec-drone-combate": {
    id: "marca",
    name: "Marca alvo",
    text: "O alvo marcado recebe +25% de dano de toda a sua força por 6 s.",
  },
};

/** Habilidade ativa da carta, se ela tiver uma. */
export function activeSignature(cardId: string): ActiveSignature | null {
  return ACTIVE_SIGNATURES[cardId] ?? null;
}

// ---------------------------------------------------------------------------
// PERFIL TÁTICO POR CARTA — como a peça se comporta no campo, além do dano.
// ---------------------------------------------------------------------------
// `standoff` é a fração do alcance em que a unidade PARA para atirar: fuzileiro
// segura a linha, assalto encosta, artilharia fica no limite máximo. `flanker`
// procura o lado/rear do alvo, `focus` prefere o alvo já castigado e `cover` busca
// terreno coberto quando está sob fogo. São diferenças que o jogador vê no movimento,
// não só números na ficha.
export interface TacticalProfile {
  standoff: number;
  flanker?: boolean;
  focus?: boolean;
}

const DEFAULT_TACTICS: TacticalProfile = { standoff: 0.8 };

export const TACTICAL_PROFILES: Record<string, TacticalProfile> = {
  "inf-fuzileiros": { standoff: 0.95, focus: true },
  "inf-assalto": { standoff: 0.45, flanker: true },
  "inf-antitanque": { standoff: 1.0, focus: true },
  "inf-sniper": { standoff: 1.0, focus: true },
  "art-morteiro": { standoff: 1.0 },
  "art-canhao": { standoff: 1.0 },
  "art-obus": { standoff: 1.0 },
  "bld-tanque": { standoff: 0.55 },
  "bld-vbld": { standoff: 0.55 },
  "bld-caca-tanques": { standoff: 0.9, focus: true },
  "rec-drone": { standoff: 0.8, flanker: true },
  "rec-drone-combate": { standoff: 0.7, flanker: true, focus: true },
};

export function tacticsFor(cardId: string): TacticalProfile {
  return TACTICAL_PROFILES[cardId] ?? DEFAULT_TACTICS;
}
