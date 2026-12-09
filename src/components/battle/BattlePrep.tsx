import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Layers, Map, Medal } from "lucide-react";

import heroSovereign from "@/assets/hero-sovereign.jpg";

import { cn } from "@/lib/utils";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { analyzeForce, ForceReadiness, suggestForce } from "@/components/battle/ForceReadiness";
import {
  CARD_ICON,
  cardById,
  commanders,
  doctrineList,
  doctrines,
} from "@/game/battle/catalog";
import { forceFromStats, formatForce } from "@/game/battle/force";
import { MEN_PER_UNIT, matchupOf, signatureOf } from "@/game/battle/troops";
import { TERRAIN_LABEL } from "@/game/battle/labels";
import {
  chapterNumberForMission,
  commandCapacity,
  economyBonus,
  enemyScalingForChapter,
  missions,
  regenRate,
  type MissionDef,
} from "@/game/battle/missions";
import type { Commander, Doctrine } from "@/game/battle/types";
import {
  difficultyForChapter,
  modsFromAccessories,
  type Difficulty,
} from "@/game/progress/catalog";
import {
  activeAccessories,
  effectiveDeck,
  ownedCardIds,
  type ProfileState,
} from "@/game/progress/profile";

interface Props {
  profile: ProfileState;
  onStart: (opts: {
    mission: MissionDef;
    deck: string[];
    commander: Commander;
    doctrine: Doctrine;
    difficulty: Difficulty;
  }) => void;
  initialMissionId?: string | undefined;
  initialDifficulty?: Difficulty | undefined;
  onExit?: (() => void) | undefined;
}

const CATEGORY_TONE: Record<string, string> = {
  infantaria: "border-fact text-fact",
  blindado: "border-primary text-primary",
  artilharia: "border-doc text-doc",
  defesa: "border-ally text-ally",
  reconhecimento: "border-ai text-ai",
  apoio: "border-fiction text-fiction",
};

// O celular tem uma mobilização própria: abas, baralho deslizável e ação fixa.
// Detectamos por JS (e não só por CSS) para não duplicar botões no DOM — os testes
// de desktop continuam encontrando um único "Iniciar operação".
function useIsMobile(): boolean {
  const query = "(max-width: 1023px)";
  const [mobile, setMobile] = useState(
    () => typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia(query).matches
      : false,
  );
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia(query);
    const onChange = () => setMobile(mq.matches);
    onChange();
    mq.addEventListener?.("change", onChange);
    return () => mq.removeEventListener?.("change", onChange);
  }, []);
  return mobile;
}

export function BattlePrep({
  profile,
  onStart,
  initialMissionId,
  initialDifficulty,
  onExit,
}: Props) {
  const nation = profile.nation;
  const available = useMemo(() => ownedCardIds(profile), [profile]);
  const equipped = useMemo(() => activeAccessories(profile), [profile]);
  const mods = useMemo(() => modsFromAccessories(equipped), [equipped]);

  const [missionId, setMissionId] = useState(initialMissionId ?? missions[0]!.id);
  const mission = missions.find((m) => m.id === missionId) ?? missions[0]!;
  const [deck, setDeck] = useState<string[]>(() => effectiveDeck(profile));
  const [commanderId, setCommanderId] = useState(
    profile.decks[0]?.commanderId ?? commanders[0]!.id,
  );
  const commander = commanders.find((c) => c.id === commanderId) ?? commanders[0]!;
  const [doctrine, setDoctrine] = useState<Doctrine>(
    profile.decks[0]?.doctrine ?? commander.doctrine,
  );
  // Dificuldade AUTOMÁTICA: derivada do capítulo da missão (sem seletor manual).
  const chapterNumber = useMemo(() => chapterNumberForMission(mission.id) ?? 1, [mission.id]);
  const difficulty = useMemo<Difficulty>(
    () => initialDifficulty ?? difficultyForChapter(chapterNumber),
    [initialDifficulty, chapterNumber],
  );
  const scale = useMemo(() => enemyScalingForChapter(chapterNumber), [chapterNumber]);
  const [showMissions, setShowMissions] = useState(false);
  const [mobileTab, setMobileTab] = useState<"tropas" | "comando" | "missao">("tropas");
  const isMobile = useIsMobile();
  const cardRailRef = useRef<HTMLDivElement>(null);
  const readiness = useMemo(
    () => analyzeForce(deck, mission.terrain, mission.enemyCountry.doctrine),
    [deck, mission.terrain, mission.enemyCountry.doctrine],
  );
  const [missionPage, setMissionPage] = useState(0);
  const MISSION_PAGE = 8;
  const missionPages = Math.max(1, Math.ceil(missions.length / MISSION_PAGE));
  const missionSlice = missions.slice(
    missionPage * MISSION_PAGE,
    missionPage * MISSION_PAGE + MISSION_PAGE,
  );

  const locked = deck.length !== 8;

  const toggleCard = (id: string) => {
    setDeck((d) => {
      if (d.includes(id)) return d.filter((x) => x !== id);
      if (d.length >= 8) return d;
      return [...d, id];
    });
  };

  const pickCommander = (c: Commander) => {
    setCommanderId(c.id);
    setDoctrine(c.doctrine);
  };

  return (
    <>
      {/* ATMOSFERA: a arte da campanha ao fundo, apagada e sob vinheta. Preenche o
          espaço vazio da mobilização com o teatro da guerra em vez de preto chapado. */}
      <div aria-hidden className="pointer-events-none fixed inset-0 z-0">
        <img src={heroSovereign} alt="" className="h-full w-full object-cover opacity-25" />
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,oklch(0.16_0.012_120/0.25)_0%,oklch(0.16_0.012_120/0.94)_72%)]" />
        <div className="scanlines absolute inset-0 opacity-40" />
      </div>
      <div className="relative z-10 mx-auto flex h-full min-h-0 w-full max-w-7xl flex-col overflow-hidden px-4 py-3 [@media(max-height:560px)]:py-1.5">
        {isMobile ? (
          <div className="flex h-full min-h-0 flex-col gap-2" data-testid="mobile-mobilization">
            <header className="shrink-0 border-b border-border pb-2">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="label-mono text-primary">Mobilização</p>
                  <h2 className="font-display text-xl font-black uppercase leading-none">
                    Monte sua tropa
                  </h2>
                </div>
                <button
                  onClick={() => setMobileTab("missao")}
                  className="max-w-[48%] border border-border px-2 py-1 text-right transition active:border-primary"
                >
                  <span className="block font-mono text-[8px] uppercase tracking-wider text-muted-foreground">
                    Missão
                  </span>
                  <span className="block truncate font-display text-[11px] font-bold uppercase text-primary">
                    {mission.name}
                  </span>
                  <span className="block font-mono text-[8px] text-muted-foreground">
                    {mission.terrain} · Nv {scale.cardLevel}
                  </span>
                </button>
              </div>
              <div className="mt-1.5 flex items-center gap-2">
                <div className="h-1.5 min-w-0 flex-1 overflow-hidden bg-muted">
                  <div
                    className={cn(
                      "h-full transition-all",
                      readiness.score >= 70
                        ? "bg-fact"
                        : readiness.score >= 50
                          ? "bg-primary"
                          : "bg-destructive",
                    )}
                    style={{ width: `${readiness.score}%` }}
                  />
                </div>
                <span className="font-mono text-[9px] font-bold text-foreground">
                  {readiness.score}/100
                </span>
                <span
                  className={cn(
                    "font-mono text-[9px] font-bold",
                    locked ? "text-destructive" : "text-fact",
                  )}
                >
                  {deck.length}/8
                </span>
              </div>
            </header>

            <nav className="grid shrink-0 grid-cols-3 gap-1">
              {(
                [
                  ["tropas", "Tropas", Layers],
                  ["comando", "Comando", Medal],
                  ["missao", "Missão", Map],
                ] as const
              ).map(([id, label, Icon]) => (
                <button
                  key={id}
                  onClick={() => setMobileTab(id)}
                  className={cn(
                    "flex min-h-10 items-center justify-center gap-1.5 border font-mono text-[10px] uppercase tracking-wider transition",
                    mobileTab === id
                      ? "border-primary bg-accent text-primary"
                      : "border-border text-muted-foreground",
                  )}
                >
                  <Icon className="h-3.5 w-3.5" aria-hidden />
                  {label}
                </button>
              ))}
            </nav>

            <div className="min-h-0 flex-1">
              {mobileTab === "tropas" && (
                <div className="flex h-full min-h-0 flex-col">
                  <div className="flex shrink-0 items-center justify-between">
                    <p className="label-mono text-muted-foreground">Baralho · arraste ↔</p>
                    <div className="flex gap-1">
                      <button
                        aria-label="Carta anterior"
                        onClick={() =>
                          cardRailRef.current?.scrollBy({ left: -260, behavior: "smooth" })
                        }
                        className="flex h-8 w-8 items-center justify-center border border-border text-muted-foreground active:border-primary active:text-primary"
                      >
                        <ChevronLeft className="h-4 w-4" />
                      </button>
                      <button
                        aria-label="Próxima carta"
                        onClick={() =>
                          cardRailRef.current?.scrollBy({ left: 260, behavior: "smooth" })
                        }
                        className="flex h-8 w-8 items-center justify-center border border-border text-muted-foreground active:border-primary active:text-primary"
                      >
                        <ChevronRight className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  <div className="relative mt-1 min-h-0 flex-1">
                    <div
                      ref={cardRailRef}
                      className="flex h-full snap-x snap-mandatory gap-2 overflow-x-auto pb-1 pr-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
                    >
                      {available.map((id) => {
                        const card = cardById(id);
                        const on = deck.includes(id);
                        const military = card.kind === "militar" ? card : null;
                        const support = card.kind === "apoio" ? card : null;
                        const signature = military ? signatureOf(military) : null;
                        const matchup = military ? matchupOf(military) : null;
                        return (
                          <button
                            key={id}
                            onClick={() => toggleCard(id)}
                            className={cn(
                              "relative flex h-full w-[78vw] max-w-[300px] shrink-0 snap-center flex-col gap-3 overflow-hidden border p-3 text-left transition",
                              on
                                ? "border-primary bg-accent shadow-[0_0_0_1px_var(--primary)]"
                                : "border-border bg-background/70 active:border-primary/70",
                            )}
                          >
                            <span
                              className="pointer-events-none absolute inset-0 flex items-center justify-center text-[7rem] leading-none opacity-10"
                              aria-hidden
                            >
                              {CARD_ICON[card.id] ?? "★"}
                            </span>
                            {on && (
                              <span className="absolute right-0 top-0 bg-primary px-2 py-0.5 font-mono text-[8px] uppercase tracking-wider text-primary-foreground">
                                na mão
                              </span>
                            )}
                            <div className="relative flex items-start justify-between gap-2 pr-10">
                              <span
                                className={cn(
                                  "border px-1.5 py-0.5 font-mono text-[9px] uppercase",
                                  CATEGORY_TONE[card.category],
                                )}
                              >
                                {card.category}
                              </span>
                              <span className="border border-border px-1.5 py-0.5 font-mono text-[9px] text-foreground">
                                {card.cost} SOV
                              </span>
                            </div>
                            <div className="relative min-w-0 pt-1">
                              <p className="font-display text-2xl font-black uppercase leading-none">
                                {card.name}
                              </p>
                              <p className="mt-1.5 font-mono text-[10px] text-muted-foreground">
                                {military
                                  ? military.builder
                                    ? `${(MEN_PER_UNIT[military.category] ?? 10) * Math.max(1, military.squad?.base ?? 1)} homens · engenharia`
                                    : `${(MEN_PER_UNIT[military.category] ?? 10) * Math.max(1, military.squad?.base ?? 1)} homens · força ${formatForce(forceFromStats(military.hp, military.dmg, military.range))}`
                                  : "Apoio tático · efeito imediato"}
                              </p>
                            </div>
                            <div className="relative grid flex-1 grid-cols-2 content-center gap-1.5">
                              {(military
                                ? military.builder
                                  ? [
                                      ["Vida", Math.round(military.hp)],
                                      ["Pelotão", `${military.squad?.base ?? 1}–${military.squad?.max ?? 1}`],
                                      ["Função", "Engenharia"],
                                      ["Alcance", military.range],
                                    ]
                                  : [
                                      ["Vida", Math.round(military.hp)],
                                      ["Dano", military.dmg],
                                      ["Alcance", military.range],
                                      ["Passos", military.speed],
                                    ]
                                : [
                                    ["Raio", support?.radius ?? "—"],
                                    ["Duração", support?.duration ? `${support.duration}s` : "—"],
                                    ["Efeito", support?.magnitude ?? "—"],
                                    ["Tipo", support?.ability ?? "—"],
                                  ]
                              ).map(([label, value]) => (
                                <div
                                  key={String(label)}
                                  className="border border-border/70 bg-background/40 px-2 py-1.5"
                                >
                                  <p className="font-mono text-[8px] uppercase tracking-wider text-muted-foreground">
                                    {label}
                                  </p>
                                  <p className="font-display text-sm font-bold uppercase text-foreground">
                                    {value}
                                  </p>
                                </div>
                              ))}
                            </div>
                            <div className="relative space-y-2">
                              {signature && (
                                <div>
                                  <p className="font-mono text-[8px] uppercase tracking-wider text-muted-foreground">
                                    Assinatura
                                  </p>
                                  <p
                                    className="font-mono text-[10px] uppercase leading-tight text-primary"
                                    title={signature.text}
                                  >
                                    {signature.active?.name ?? signature.name}
                                  </p>
                                </div>
                              )}
                              {military && matchup && (matchup.prey.length > 0 || matchup.predator.length > 0) && (
                                <p className="font-mono text-[9px] leading-tight text-muted-foreground">
                                  {matchup.prey.length > 0 && (
                                    <span className="text-fact">vence {matchup.prey.join(" · ")}</span>
                                  )}
                                  {matchup.prey.length > 0 && matchup.predator.length > 0 && " · "}
                                  {matchup.predator.length > 0 && (
                                    <span className="text-destructive">
                                      teme {matchup.predator.join(" · ")}
                                    </span>
                                  )}
                                </p>
                              )}
                              <p className="text-[10px] leading-snug text-muted-foreground">
                                {card.role}
                              </p>
                            </div>
                            <span
                              className={cn(
                                "absolute inset-x-0 bottom-0 h-1",
                                on ? "bg-primary" : "bg-transparent",
                              )}
                            />
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="shrink-0 pt-1.5">
                    <div className="flex items-center justify-between">
                      <span className="label-mono text-muted-foreground">Sua mão</span>
                      <button
                        onClick={() => setDeck([])}
                        className="font-mono text-[9px] uppercase tracking-wider text-muted-foreground underline-offset-2 active:text-primary"
                      >
                        limpar
                      </button>
                    </div>
                    <div className="mt-1 grid grid-cols-8 gap-1">
                      {Array.from({ length: 8 }).map((_, i) => {
                        const id = deck[i];
                        return (
                          <button
                            key={`slot-${i}`}
                            onClick={() => id && toggleCard(id)}
                            className={cn(
                              "flex min-h-12 flex-col items-center justify-center border px-0.5 py-1 transition",
                              id
                                ? "border-primary/70 bg-accent text-primary"
                                : "border-dashed border-border text-muted-foreground/40",
                            )}
                          >
                            <span className="text-sm leading-none" aria-hidden>
                              {id ? (CARD_ICON[id] ?? "★") : "+"}
                            </span>
                            <span className="mt-0.5 w-full truncate text-center font-mono text-[7px] uppercase">
                              {id ? cardById(id).short : "—"}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}

              {mobileTab === "comando" && (
                <div className="flex h-full min-h-0 flex-col gap-2 overflow-y-auto pr-1">
                  <section className="hud-panel hud-corners shrink-0 p-2.5">
                    <p className="label-mono mb-1.5">Comandante</p>
                    <div className="grid grid-cols-1 gap-1.5">
                      {commanders.map((c) => (
                        <button
                          key={c.id}
                          onClick={() => pickCommander(c)}
                          className={cn(
                            "flex items-center justify-between gap-2 border px-2.5 py-2 text-left transition",
                            c.id === commanderId
                              ? "border-primary bg-accent"
                              : "border-border active:border-primary/60",
                          )}
                        >
                          <span>
                            <span className="block font-display text-xs font-bold uppercase">
                              {c.name}
                            </span>
                            <span className="block font-mono text-[9px] text-ai">
                              {c.personality}
                            </span>
                          </span>
                          <span className="font-mono text-[9px] text-muted-foreground">
                            {c.doctrine}
                          </span>
                        </button>
                      ))}
                    </div>
                  </section>
                  <section className="hud-panel hud-corners shrink-0 p-2.5">
                    <p className="label-mono mb-1.5">Doutrina militar</p>
                    <div className="grid grid-cols-1 gap-1.5">
                      {doctrineList.map((d) => (
                        <button
                          key={d}
                          onClick={() => setDoctrine(d)}
                          className={cn(
                            "border p-2 text-left transition",
                            d === doctrine
                              ? "border-primary bg-accent"
                              : "border-border active:border-primary/60",
                          )}
                        >
                          <p className="font-display text-xs font-bold uppercase">{d}</p>
                          <p className="mt-0.5 text-[10px] text-muted-foreground">
                            {doctrines[d].summary}
                          </p>
                        </button>
                      ))}
                    </div>
                  </section>
                </div>
              )}

              {mobileTab === "missao" && (
                <div className="flex h-full min-h-0 flex-col gap-2 overflow-y-auto pr-1">
                  <section className="hud-panel hud-corners shrink-0 p-3">
                    <p className="label-mono text-primary">{mission.act}</p>
                    <h3 className="font-display text-lg font-black uppercase leading-none">
                      {mission.name}
                    </h3>
                    <p className="mt-1 text-[11px] leading-snug text-muted-foreground">
                      {mission.brief}
                    </p>
                    <p className="mt-2 font-mono text-[10px] text-primary">
                      Objetivo: {mission.objectiveText}
                    </p>
                    <p className="mt-1 font-mono text-[10px] text-muted-foreground">
                      Adversário: {mission.enemyCountry.flag} {mission.enemyCountry.name} ·{" "}
                      {mission.enemyCountry.doctrine}
                    </p>
                    <button
                      onClick={() => setShowMissions(true)}
                      className="mt-2 min-h-10 w-full border border-primary/60 font-mono text-[10px] uppercase tracking-wider text-primary active:bg-accent"
                    >
                      Escolher outra missão ›
                    </button>
                  </section>
                  <ForceReadiness
                    deck={deck}
                    owned={available}
                    terrain={mission.terrain}
                    enemyDoctrine={mission.enemyCountry.doctrine}
                    onSuggest={setDeck}
                    compact
                  />
                </div>
              )}
            </div>

            <div className="shrink-0 border-t border-border pt-2">
              <div className="flex items-stretch gap-2">
                <button
                  disabled={locked}
                  onClick={() => onStart({ mission, deck, commander, doctrine, difficulty })}
                  className={cn(
                    "min-h-12 flex-1 px-3 font-mono text-xs uppercase tracking-[0.16em] transition",
                    locked
                      ? "cursor-not-allowed border border-border text-muted-foreground"
                      : "bg-primary text-primary-foreground shadow-brass active:brightness-110",
                  )}
                >
                  {locked ? `Faltam ${8 - deck.length} carta(s)` : "Iniciar operação"}
                </button>
                <button
                  onClick={() =>
                    setDeck(suggestForce(available, mission.terrain, mission.enemyCountry.doctrine))
                  }
                  className="min-h-12 border border-primary/60 px-3 font-mono text-[10px] uppercase tracking-wider text-primary active:bg-accent"
                >
                  Auto
                </button>
                {onExit && (
                  <button
                    onClick={onExit}
                    className="min-h-12 border border-border px-3 font-mono text-[10px] uppercase tracking-wider text-muted-foreground"
                  >
                    Sair
                  </button>
                )}
              </div>
            </div>
          </div>
        ) : (
          <>
        <div className="flex shrink-0 flex-wrap items-center gap-x-5 gap-y-2 border-b border-border pb-2.5 [@media(max-height:560px)]:gap-y-1 [@media(max-height:560px)]:pb-1.5">
          <div>
            <p className="label-mono text-primary">Preparação para a batalha</p>
            <h2 className="font-display text-2xl font-black uppercase leading-none [@media(max-height:560px)]:text-xl">
              Mobilização
            </h2>
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-1 font-mono text-[10px] text-muted-foreground">
            <span>
              COMANDO MÁX.{" "}
              <b className="text-foreground">{commandCapacity(nation) + (mods.commandMax ?? 0)}</b>
            </span>
            <span>
              REGEN <b className="text-foreground">+{regenRate(nation).toFixed(2)}/s</b>
            </span>
            <span>
              ECONOMIA{" "}
              <b className="text-foreground">+{(economyBonus(nation) * 100).toFixed(1)}%</b>
            </span>
          </div>
          <button
            onClick={() => setShowMissions(true)}
            className="ml-auto border border-border px-3 py-1.5 text-left font-mono text-[10px] uppercase tracking-wider text-muted-foreground transition hover:border-primary hover:text-primary"
          >
            Missão · {mission.terrain} · {mission.name} ›
          </button>
        </div>

        <div className="mt-2.5 grid min-h-0 flex-1 content-center items-start gap-2.5 [@media(max-height:560px)]:mt-1.5 [@media(max-height:560px)]:gap-1.5 lg:grid-cols-[1.5fr_1fr]">
          <section className="hud-panel hud-corners flex min-h-0 flex-col p-3 [@media(max-height:560px)]:p-2">
            <div className="flex items-center justify-between">
              <p className="label-mono">Baralho de composição militar</p>
              <span
                className={cn("font-mono text-[11px]", locked ? "text-destructive" : "text-fact")}
              >
                {deck.length}/8
              </span>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-1">
              <span className="label-mono text-muted-foreground">Mão</span>
              {Array.from({ length: 4 }).map((_, i) => {
                const id = deck[i];
                return (
                  <span
                    key={`h${i}`}
                    className={cn(
                      "border px-1.5 py-0.5 font-mono text-[9px] uppercase",
                      id
                        ? "border-primary text-primary"
                        : "border-dashed border-border text-muted-foreground/50",
                    )}
                  >
                    {id ? cardById(id).short : "—"}
                  </span>
                );
              })}
              <span className="mx-0.5 text-muted-foreground">|</span>
              <span className="label-mono text-muted-foreground">Fila</span>
              {Array.from({ length: 4 }).map((_, i) => {
                const id = deck[i + 4];
                return (
                  <span
                    key={`q${i}`}
                    className={cn(
                      "border px-1.5 py-0.5 font-mono text-[9px] uppercase",
                      id
                        ? "border-border text-muted-foreground"
                        : "border-dashed border-border text-muted-foreground/50",
                    )}
                  >
                    {id ? cardById(id).short : "—"}
                  </span>
                );
              })}
            </div>
            <div className="mt-2 grid max-h-[52vh] min-h-0 flex-1 grid-cols-2 content-start gap-1.5 overflow-y-auto pr-1 sm:grid-cols-3 xl:grid-cols-4">
              {available.map((id) => {
                const card = cardById(id);
                const on = deck.includes(id);
                return (
                  <button
                    key={id}
                    onClick={() => toggleCard(id)}
                    className={cn(
                      "border p-1.5 text-left transition",
                      on ? "border-primary bg-accent" : "border-border hover:border-primary/50",
                    )}
                  >
                    <span
                      className={cn(
                        "border px-1 font-mono text-[8px] uppercase",
                        CATEGORY_TONE[card.category],
                      )}
                    >
                      {card.short}
                    </span>
                    <p className="mt-0.5 font-display text-[10px] font-bold uppercase leading-tight">
                      {card.name}
                    </p>
                    <p className="font-mono text-[9px] text-muted-foreground">
                      {card.cost} Sov
                      {card.kind === "militar" && (
                        <>
                          {" · "}
                          {(MEN_PER_UNIT[card.category] ?? 10) * Math.max(1, card.squad?.base ?? 1)}
                          {card.builder
                            ? "h · engenharia"
                            : `h · força ${formatForce(forceFromStats(card.hp, card.dmg, card.range))}`}
                        </>
                      )}
                    </p>
                    {card.kind === "militar" && (
                      <p
                        className="font-mono text-[8px] uppercase leading-tight text-primary/80"
                        title={signatureOf(card).text}
                      >
                        {signatureOf(card).active?.name ?? signatureOf(card).name}
                      </p>
                    )}
                    {card.kind === "militar" && (() => {
                      const matchup = matchupOf(card);
                      if (!matchup || (matchup.prey.length === 0 && matchup.predator.length === 0)) {
                        return null;
                      }
                      return (
                        <p className="font-mono text-[8px] leading-tight text-muted-foreground">
                          {matchup.prey.length > 0 && (
                            <span className="text-fact">vence {matchup.prey.join(" · ")}</span>
                          )}
                          {matchup.prey.length > 0 && matchup.predator.length > 0 && " · "}
                          {matchup.predator.length > 0 && (
                            <span className="text-destructive">
                              teme {matchup.predator.join(" · ")}
                            </span>
                          )}
                        </p>
                      );
                    })()}
                  </button>
                );
              })}
            </div>
          </section>

          <div className="grid min-h-0 grid-rows-[auto_auto_minmax(0,1fr)] gap-2.5">
            <ForceReadiness
              deck={deck}
              owned={available}
              terrain={mission.terrain}
              enemyDoctrine={mission.enemyCountry.doctrine}
              onSuggest={setDeck}
              compact
            />
            <section className="hud-panel hud-corners shrink-0 p-3">
              <p className="label-mono mb-1.5">Comandante</p>
              <div className="flex flex-wrap gap-1.5">
                {commanders.map((c) => (
                  <button
                    key={c.id}
                    onClick={() => pickCommander(c)}
                    className={cn(
                      "border px-2 py-1 font-mono text-[10px] uppercase tracking-wider transition",
                      c.id === commanderId
                        ? "border-primary bg-accent text-primary"
                        : "border-border text-muted-foreground hover:border-primary/60 hover:text-foreground",
                    )}
                  >
                    {c.name} <span className="text-ai">{c.personality}</span>
                  </button>
                ))}
              </div>
            </section>

            <section className="hud-panel hud-corners flex min-h-0 flex-col p-3 [@media(max-height:560px)]:p-2">
              <p className="label-mono mb-1.5">Doutrina militar</p>
              <div className="grid max-h-[42vh] min-h-0 flex-1 grid-cols-2 content-start gap-1.5 overflow-y-auto pr-1">
                {doctrineList.map((d) => (
                  <button
                    key={d}
                    onClick={() => setDoctrine(d)}
                    className={cn(
                      "border p-2 text-left transition",
                      d === doctrine
                        ? "border-primary bg-accent"
                        : "border-border hover:border-primary/50",
                    )}
                  >
                    <p className="font-display text-xs font-bold uppercase">{d}</p>
                    <p className="mt-0.5 text-[10px] text-muted-foreground">
                      {doctrines[d].summary}
                    </p>
                  </button>
                ))}
              </div>
            </section>
          </div>
        </div>

        <div className="mt-2.5 flex shrink-0 flex-wrap items-center gap-3 border-t border-border pt-2.5 [@media(max-height:560px)]:mt-1.5 [@media(max-height:560px)]:gap-2 [@media(max-height:560px)]:pt-1.5">
          <button
            disabled={locked}
            onClick={() => onStart({ mission, deck, commander, doctrine, difficulty })}
            className={cn(
              "px-6 py-2.5 font-mono text-sm uppercase tracking-[0.2em] transition [@media(max-height:560px)]:py-1.5 [@media(max-height:560px)]:text-xs",
              locked
                ? "cursor-not-allowed border border-border text-muted-foreground"
                : "bg-primary text-primary-foreground shadow-brass hover:brightness-110",
            )}
          >
            {locked ? `Selecione ${8 - deck.length} carta(s)` : "Iniciar operação"}
          </button>
          <p className="font-mono text-[11px] text-muted-foreground">
            {mission.name} · {TERRAIN_LABEL[mission.terrain] ?? mission.terrain} · Nível IA{" "}
            {scale.cardLevel}
          </p>
          {onExit && (
            <button
              onClick={onExit}
              className="ml-auto border border-border px-4 py-2 font-mono text-xs uppercase tracking-[0.18em] text-muted-foreground transition hover:text-foreground"
            >
              Voltar
            </button>
          )}
        </div>
          </>
        )}

        {showMissions && (
          <Dialog open onOpenChange={(v) => !v && setShowMissions(false)}>
            <DialogContent className="max-h-[86vh] max-w-4xl overflow-hidden border-primary/40 bg-background">
              <DialogHeader>
                <DialogTitle className="text-left">
                  <span className="label-mono text-primary">
                    Teatro de operações · {missions.length} missões
                  </span>
                  <span className="mt-1 block font-display text-2xl font-black uppercase leading-none">
                    Selecionar missão
                  </span>
                </DialogTitle>
              </DialogHeader>
              <div className="min-h-0 flex-1 overflow-y-auto pr-1">
                <div className="grid gap-2 sm:grid-cols-2">
                  {missionSlice.map((m) => {
                    const n = chapterNumberForMission(m.id) ?? 1;
                    const d = enemyScalingForChapter(n);
                    const active = m.id === missionId;
                    return (
                      <button
                        key={m.id}
                        onClick={() => {
                          setMissionId(m.id);
                          setShowMissions(false);
                        }}
                        className={cn(
                          "border p-2.5 text-left transition",
                          active
                            ? "border-primary bg-accent"
                            : "border-border hover:border-primary/60",
                        )}
                      >
                        <span className="font-mono text-[9px] uppercase tracking-wider text-muted-foreground">
                          {m.act}
                        </span>
                        <p className="font-display text-sm font-bold uppercase">{m.name}</p>
                        <p className="font-mono text-[10px] text-muted-foreground">
                          {m.terrain} · {Math.round(m.duration / 60)} min · Nível {d.cardLevel}
                        </p>
                      </button>
                    );
                  })}
                </div>
                <div className="mt-3 flex items-center justify-between border-t border-border/60 pt-3">
                  <button
                    onClick={() => setMissionPage((p) => Math.max(0, p - 1))}
                    disabled={missionPage === 0}
                    className="border border-border px-3 py-1 font-mono text-[11px] uppercase tracking-wider text-muted-foreground transition hover:border-primary hover:text-primary disabled:opacity-30"
                  >
                    ← Anterior
                  </button>
                  <span className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
                    {missionPage + 1} / {missionPages}
                  </span>
                  <button
                    onClick={() => setMissionPage((p) => (p + 1 < missionPages ? p + 1 : p))}
                    disabled={missionPage + 1 >= missionPages}
                    className="border border-border px-3 py-1 font-mono text-[11px] uppercase tracking-wider text-muted-foreground transition hover:border-primary hover:text-primary disabled:opacity-30"
                  >
                    Próximo →
                  </button>
                </div>
              </div>
              <div className="space-y-1 border-t border-border pt-3">
                <p className="font-display text-base font-bold uppercase">{mission.name}</p>
                <p className="text-sm text-muted-foreground">{mission.brief}</p>
                <p className="font-mono text-[11px] text-primary">
                  Objetivo: {mission.objectiveText}
                </p>
                <p className="font-mono text-[11px] text-muted-foreground">
                  Adversário: {mission.enemyCountry.flag} {mission.enemyCountry.name} · doutrina{" "}
                  {mission.enemyCountry.doctrine}
                </p>
              </div>
            </DialogContent>
          </Dialog>
        )}
      </div>
    </>
  );
}
