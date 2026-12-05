// LEGADO DE GUERRA: a ponte permanente entre a campanha e o 1v1.
//
// Tudo o que o jogador vence na campanha vira uma coisa que ele leva para o online:
// cartas, níveis, peças do chanceler, doutrina e tecnologia. O legado também define a
// FORÇA INICIAL do lado no PvP — um bônus pequeno e limitado, para que progresso importe
// sem transformar a partida em uma corrida de números.

import { commanderById } from "@/game/battle/catalog";
import { gearById } from "@/game/battle/chancellorGear";
import type { Doctrine } from "@/game/battle/types";
import { chapters } from "@/game/campaign";
import { defaultNation } from "@/game/battle/missions";
import { chapterMeta } from "./campaign";
import { effectiveDeck, effectiveDoctrine, type ProfileState } from "./profile";

export interface LegacyRank {
  id: string;
  name: string;
  tier: number;
  min: number;
  nextAt: number | null;
  progress: number;
  motto: string;
}

export interface LegacyHonor {
  id: string;
  label: string;
  detail: string;
}

export interface CampaignLegacy {
  points: number;
  campaignWins: number;
  chaptersWon: number;
  totalChapters: number;
  cardsOwned: number;
  cardLevels: number;
  gearOwned: number;
  techs: number;
  rank: LegacyRank;
  /** Base do motor; o bônus conquistado aparece em `startSovBonus`. */
  initialForce: number;
  startSovBonus: number;
  economyBonus: number;
  carriedCards: string[];
  carriedGear: { id: string; name: string; slot: string }[];
  doctrine: Doctrine;
  commanderName: string;
  chancellorName: string;
  honors: LegacyHonor[];
  pvpReady: boolean;
}

const RANKS: Omit<LegacyRank, "nextAt" | "progress">[] = [
  { id: "reserva", name: "Reserva", tier: 1, min: 0, motto: "A guerra ainda não tem seu nome." },
  {
    id: "expedicionario",
    name: "Expedicionário",
    tier: 2,
    min: 250,
    motto: "Você já pisou no teatro — e voltou.",
  },
  {
    id: "veterano",
    name: "Veterano",
    tier: 3,
    min: 700,
    motto: "Seu baralho tem história; suas cartas têm cicatriz.",
  },
  {
    id: "comandante",
    name: "Comandante",
    tier: 4,
    min: 1400,
    motto: "Suas decisões abrem frentes antes de o inimigo reagir.",
  },
  {
    id: "estrategista",
    name: "Estrategista",
    tier: 5,
    min: 2400,
    motto: "Você lê o padrão do inimigo antes do primeiro tiro.",
  },
  {
    id: "soberano",
    name: "Soberano",
    tier: 6,
    min: 3600,
    motto: "A campanha inteira é o seu legado.",
  },
];

export function legacyRankFor(points: number): LegacyRank {
  const safe = Math.max(0, Math.round(points));
  let current = RANKS[0]!;
  for (const rank of RANKS) if (safe >= rank.min) current = rank;
  const next = RANKS.find((rank) => rank.min > safe) ?? null;
  const span = next ? next.min - current.min : 1;
  const progress = next
    ? Math.max(0, Math.min(100, Math.round(((safe - current.min) / span) * 100)))
    : 100;
  return { ...current, nextAt: next?.min ?? null, progress };
}

/** O legado é derivado do perfil: nada de estado paralelo que possa dessincronizar. */
export function campaignLegacy(profile: ProfileState): CampaignLegacy {
  const wonMeta = chapterMeta.filter((meta) => profile.chapters[meta.id]?.status === "concluido");
  const chaptersWon = wonMeta.length;
  const campaignWins = Math.max(
    chaptersWon,
    profile.records.filter((r) => r.mode === "campanha" && r.outcome === "vitoria").length,
  );
  const cardsOwned = Object.values(profile.inventory.cards).filter((n) => n > 0).length;
  const cardLevels = Object.values(profile.cardLevels).reduce((sum, level) => sum + level, 0);
  const gearOwned = profile.chancellor?.ownedGear.length ?? 0;
  const techs = profile.nation.techs.length;
  // Tecnologias de dotação do país não são "conquista": só o que passou da base conta.
  const earnedTechs = Math.max(0, techs - defaultNation.techs.length);
  const points = Math.round(
    chaptersWon * 120 +
      campaignWins * 15 +
      cardLevels * 8 +
      gearOwned * 25 +
      earnedTechs * 18 +
      profile.xp / 10,
  );
  const rank = legacyRankFor(points);

  const activeDeck =
    profile.decks.find((deck) => deck.id === profile.activeDeckId) ?? profile.decks[0];
  const lastWon = [...wonMeta].sort((a, b) => b.number - a.number)[0];
  const doctrine = effectiveDoctrine(
    profile,
    lastWon?.id ?? "c1",
    activeDeck?.doctrine ?? "Operações combinadas",
  );
  const commander = commanderById(activeDeck?.commanderId ?? "cmd-varela");
  const carriedGear = (profile.chancellor?.equipped ?? [])
    .map((id) => gearById(id))
    .filter((gear): gear is NonNullable<typeof gear> => Boolean(gear))
    .map((gear) => ({ id: gear.id, name: gear.name, slot: gear.slot }));

  const honors: LegacyHonor[] = [];
  if (chaptersWon >= 1) {
    honors.push({
      id: "primeira-vitoria",
      label: "Primeira vitória",
      detail: "A campanha começou. O teatro aprendeu o seu nome.",
    });
  }
  if (chaptersWon >= 6) {
    honors.push({
      id: "cobra-fumou",
      label: "A cobra fumou",
      detail: "Monte Castello caiu: terreno lido, posição tomada.",
    });
  }
  if (chaptersWon >= 9) {
    honors.push({
      id: "fornovo",
      label: "Rendição de Fornovo",
      detail: "Você cercou sem destruir — e dois generais entregaram as armas.",
    });
  }
  if (chaptersWon >= 11) {
    honors.push({
      id: "memoria",
      label: "Guardião da memória",
      detail: "O acervo dos pracinhas ganhou um cofre e um vigia.",
    });
  }
  if (chaptersWon >= 25) {
    honors.push({
      id: "meia-campanha",
      label: "Meia campanha",
      detail: "Metade das frentes: o mapa já fala o seu idioma.",
    });
  }
  if (chaptersWon >= chapterMeta.length) {
    honors.push({
      id: "soberano",
      label: "Soberano",
      detail: "A campanha inteira foi cumprida. O legado está completo.",
    });
  }
  const acts = Array.from(new Set(chapters.map((chapter) => chapter.act)));
  for (const act of acts) {
    const all = chapters.filter((chapter) => chapter.act === act);
    if (all.every((chapter) => profile.chapters[chapter.id]?.status === "concluido")) {
      honors.push({
        id: `act-${act}`,
        label: `${act} concluído`,
        detail: "Todas as operações deste ato foram cumpridas.",
      });
    }
  }

  return {
    points,
    campaignWins,
    chaptersWon,
    totalChapters: chapterMeta.length,
    cardsOwned,
    cardLevels,
    gearOwned,
    techs,
    rank,
    // Base real do motor; o bônus de legado entra em `startSovBonus`.
    initialForce: 500,
    startSovBonus: Math.min(120, Math.floor(points / 20)),
    economyBonus: Math.min(0.15, points / 10000),
    carriedCards: effectiveDeck(profile),
    carriedGear,
    doctrine,
    commanderName: commander.name,
    chancellorName: profile.chancellor?.identity.name ?? "Davi Moraes",
    honors,
    pvpReady: chaptersWon > 0 || cardsOwned >= 8,
  };
}
