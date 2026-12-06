import { Link } from "@tanstack/react-router";
import { useId, useState } from "react";
import {
  ArrowRight,
  BookOpen,
  Crosshair,
  Flag,
  Shield,
  Star,
  Swords,
  Trophy,
  Users,
  Wrench,
} from "lucide-react";
import type { ReactNode } from "react";

import hero from "@/assets/hero-sovereign.jpg";
import { AmbientFX } from "@/components/fx/AmbientFX";
import { CountUp } from "@/components/fx/CountUp";
import { Frame } from "@/components/fx/Frame";
import { RankInsignia } from "@/components/fx/RankInsignia";
import { WarTicker } from "@/components/fx/WarTicker";
import { Footer, Panel } from "@/components/game/shell";
import { cn } from "@/lib/utils";
import { chapters } from "@/game/campaign";
import { missionById } from "@/game/battle/missions";
import { enemyDoctrineForChapter } from "@/game/battle/doctrines";
import { chapterMeta, totalChapters } from "@/game/progress/campaign";
import { campaignLegacy } from "@/game/progress/legacy";
import { useProfile } from "@/game/progress/store";

const menu = [
  {
    to: "/campanha",
    label: "Campanha",
    sub: "50 operações",
    desc: "A história que não te contaram, missão por missão.",
    icon: Crosshair,
  },
  {
    to: "/multiplayer",
    label: "Multiplayer",
    sub: "1v1 e salas",
    desc: "Leve cartas, peças e doutrina para o teatro online.",
    icon: Users,
  },
  {
    to: "/colecao",
    label: "Coleção",
    sub: "Cartas e baralhos",
    desc: "Monte a força que vai representar o seu legado.",
    icon: BookOpen,
  },
  {
    to: "/perfil",
    label: "Perfil",
    sub: "Progresso e conta",
    desc: "Veja rank, conquistas e o que já é permanente.",
    icon: Shield,
  },
] as const;

export function HomeScreen() {
  const [archiveOpen, setArchiveOpen] = useState(false);
  const { profile } = useProfile();
  const legacy = campaignLegacy(profile);
  const completed = chapterMeta.filter(
    (meta) => profile.chapters[meta.id]?.status === "concluido",
  ).length;
  const currentMeta =
    chapterMeta.find((meta) => profile.chapters[meta.id]?.status !== "concluido") ??
    chapterMeta[0]!;
  const currentChapter = chapters.find((chapter) => chapter.id === currentMeta.id);
  const mission = missionById(currentMeta.missionId);
  const doctrine = enemyDoctrineForChapter(currentMeta.number);
  const doctrineDiscovered = (profile.chapters[currentMeta.id]?.attempts ?? 0) > 0;
  const recent = profile.records.slice(0, 4);
  const campaignDone = completed === totalChapters;

  const acts = Array.from(new Set(chapters.map((chapter) => chapter.act))).map((act) => {
    const all = chapters.filter((chapter) => chapter.act === act);
    const done = all.filter(
      (chapter) => profile.chapters[chapter.id]?.status === "concluido",
    ).length;
    return { act, done, total: all.length, current: all.some((c) => c.id === currentMeta.id) };
  });

  const wires = chapters
    .slice(Math.max(0, currentMeta.number - 1), Math.max(0, currentMeta.number - 1) + 9)
    .map((chapter) => `${chapter.act} · ${chapter.title}`);

  return (
    <div className="relative h-[100dvh] overflow-hidden">
      <section className="relative flex h-full flex-col overflow-hidden">
        <img
          src={hero}
          alt="Pracinha da FEB nos Apeninos diante de uma cidade moderna"
          width={1920}
          height={1088}
          className="absolute inset-0 h-full w-full scale-105 object-cover opacity-70"
        />
        <div className="absolute inset-0 bg-[linear-gradient(90deg,oklch(0.1_0.01_120/0.92)_0%,oklch(0.1_0.01_120/0.55)_42%,oklch(0.1_0.01_120/0.28)_70%,oklch(0.1_0.01_120/0.72)_100%)]" />
        <div className="absolute inset-0 bg-vignette" />
        <AmbientFX embers={42} />

        <div className="relative z-10 flex flex-1 flex-col px-5 py-4 md:px-16 md:py-7">
          <div className="flex flex-wrap items-center justify-between gap-2 label-mono">
            <span className="flex items-center gap-2">
              <span className="h-px w-6 bg-primary/70" />
              Sovereign · mesa de operações
            </span>
            <span className="flex items-center gap-2 text-primary">
              <span className="h-1.5 w-1.5 animate-blink rounded-full bg-primary" />
              {profile.displayName || "Comandante"} · {legacy.rank.name}
              <button
                type="button"
                onClick={() => setArchiveOpen(true)}
                className="border border-primary/40 px-1.5 py-0.5 text-[8px] uppercase tracking-wider text-primary transition hover:bg-primary/10"
              >
                Arquivo
              </button>
            </span>
          </div>

          <div className="mt-6 grid flex-1 items-center gap-8 lg:grid-cols-[1.12fr_0.88fr] lg:gap-12">
            <div className="animate-rise">
              <p className="label-mono flex items-center gap-2 text-primary">
                <span className="h-px w-8 bg-primary/70" />
                Estratégia geopolítica · combate em tempo real
              </p>
              <div className="relative mt-1 w-fit">
                <span
                  aria-hidden
                  className="pointer-events-none absolute left-2 top-2 select-none font-display text-[clamp(3.4rem,11vw,8.6rem)] font-black uppercase leading-[0.8] text-transparent"
                  style={{ WebkitTextStroke: "1px oklch(0.82 0.14 82 / 0.28)" }}
                >
                  Sovereign
                </span>
                <h1 className="text-brass-shine relative font-display text-[clamp(3.4rem,11vw,8.6rem)] font-black uppercase leading-[0.8] tracking-[-0.01em]">
                  Sovereign
                </h1>
              </div>
              <p className="mt-3 max-w-xl border-l-2 border-primary/60 pl-3 font-serif text-xl italic leading-snug text-foreground/90 md:text-3xl">
                Conquiste território. Construa bases. Domine o campo.
              </p>
              <p className="mt-3 max-w-xl text-sm leading-relaxed text-foreground/75">
                Uma campanha, um legado. Cada vitória vira carta, nível, peça do chanceler e força
                inicial para o 1v1 — o que você constrói aqui continua valendo no online.
              </p>

              <div className="mt-5 flex flex-wrap gap-2">
                <Link
                  to="/campanha"
                  className="btn-shine inline-flex items-center gap-2 bg-primary px-7 py-3 font-mono text-sm uppercase tracking-[0.22em] text-primary-foreground shadow-brass transition hover:brightness-110"
                >
                  {campaignDone ? "Rever campanha" : "Continuar campanha"}
                  <ArrowRight className="h-4 w-4" />
                </Link>
                <Link
                  to="/multiplayer"
                  className="inline-flex items-center gap-2 border border-primary/70 bg-background/20 px-7 py-3 font-mono text-sm uppercase tracking-[0.22em] text-primary backdrop-blur transition hover:bg-primary/10"
                >
                  Levar legado ao 1v1
                  <Swords className="h-4 w-4" />
                </Link>
              </div>

              <div className="mt-5 grid max-w-xl grid-cols-3 gap-2">
                <HeroStat
                  label="Operações"
                  value={
                    <span>
                      {completed}
                      <span className="text-muted-foreground">/{totalChapters}</span>
                    </span>
                  }
                />
                <HeroStat label="Legado" value={<CountUp value={legacy.points} />} suffix="pts" />
                <HeroStat label="Força inicial" value={legacy.initialForce} accent />
              </div>
            </div>

            <div
              className="hud-panel hud-corners surface-command animate-rise relative overflow-hidden p-4 md:p-5"
              style={{ animationDelay: "0.15s" }}
            >
              <Frame className="text-primary/50" />
              <span
                aria-hidden
                className="pointer-events-none absolute -right-10 -top-10 h-40 w-40 rounded-full bg-primary/15 blur-3xl"
              />
              <Radar className="pointer-events-none absolute -right-8 -top-8 h-40 w-40 text-primary/25" />
              <div className="relative flex items-center justify-between gap-2">
                <p className="label-mono flex items-center gap-2 text-primary">
                  <span className="h-1 w-1 rotate-45 bg-primary" />
                  {campaignDone ? "Campanha concluída" : "Teatro agora"}
                </p>
                <span className="border border-border px-2 py-0.5 font-mono text-[9px] uppercase tracking-wider text-muted-foreground">
                  {currentMeta.difficulty}
                </span>
              </div>
              <p className="relative mt-1 font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground">
                Operação {String(currentMeta.number).padStart(2, "0")} / {totalChapters}
              </p>
              <h2 className="text-brass-shine relative mt-1 font-display text-4xl font-black uppercase leading-[0.9] md:text-5xl">
                {currentChapter?.title ?? "A guerra continua"}
              </h2>
              <p className="relative mt-2 line-clamp-3 font-serif text-sm italic leading-relaxed text-foreground/80 max-sm:hidden">
                {currentMeta.intro}
              </p>

              <div className="relative mt-3 flex flex-wrap gap-1.5 font-mono text-[9px] uppercase tracking-wider max-sm:hidden">
                <HeroTag icon={<Flag className="h-3 w-3" />}>
                  {mission?.terrain ?? "Teatro"}
                </HeroTag>
                <HeroTag icon={<Crosshair className="h-3 w-3" />}>
                  {mission?.enemyCountry.name ?? "Adversário"}
                </HeroTag>
                <HeroTag icon={<Wrench className="h-3 w-3" />}>
                  {mission?.enemyCountry.doctrine ?? "Doutrina"}
                </HeroTag>
              </div>

              <div className="relative mt-3">
                <div className="flex items-center justify-between font-mono text-[9px] uppercase tracking-wider text-muted-foreground">
                  <span>Progresso da guerra</span>
                  <span className="text-foreground tabular-nums">
                    {completed}/{totalChapters}
                  </span>
                </div>
                <div className="mt-1 flex gap-[2px]">
                  {chapterMeta.map((m) => {
                    const status = profile.chapters[m.id]?.status;
                    return (
                      <span
                        key={m.id}
                        className={cn(
                          "h-1.5 flex-1",
                          status === "concluido"
                            ? "bg-primary"
                            : m.id === currentMeta.id
                              ? "animate-blink bg-primary/70"
                              : "bg-muted",
                        )}
                      />
                    );
                  })}
                </div>
              </div>

              <div className="relative mt-3 border-t border-border/60 pt-2 max-sm:hidden">
                <p className="label-mono text-[9px]">Padrão do inimigo</p>
                <p className="font-mono text-[10px] uppercase tracking-wider text-primary">
                  {doctrine?.name ?? "Não identificado"}
                </p>
                <p className="mt-1 line-clamp-2 text-[11px] leading-snug text-muted-foreground">
                  {doctrine?.telltale ?? "A fase ainda não revelou o comportamento do adversário."}
                </p>
              </div>

              <Link
                to="/campanha"
                className="btn-shine relative mt-3 flex items-center justify-between gap-2 bg-primary px-4 py-2.5 font-mono text-[10px] font-bold uppercase tracking-[0.2em] text-primary-foreground transition hover:brightness-110"
              >
                {campaignDone ? "Rever operações" : "Entrar na operação"}
                <ArrowRight className="h-4 w-4" />
              </Link>
            </div>
          </div>

          <WarTicker items={wires} className="-mx-5 mt-5 md:-mx-16" />

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 font-mono text-[9px] uppercase tracking-[0.18em] text-muted-foreground/70">
            <span>Um jogo Variant · em homenagem à Força Expedicionária Brasileira</span>
            <span className="flex items-center gap-2 text-primary">
              <Star className="h-2.5 w-2.5" fill="currentColor" />
              Campanha → legado → 1v1
            </span>
          </div>
        </div>
      </section>

      <section
        className={cn(
          "relative border-t border-border bg-background/95 px-5 py-8 md:px-16",
          archiveOpen ? "fixed inset-0 z-50 overflow-y-auto" : "hidden",
        )}
        aria-hidden={!archiveOpen}
      >
        {archiveOpen && (
          <button
            type="button"
            onClick={() => setArchiveOpen(false)}
            className="fixed right-4 top-4 z-[60] border border-border bg-background px-3 py-1.5 font-mono text-[10px] uppercase tracking-wider text-muted-foreground shadow-lg transition hover:border-primary hover:text-primary"
          >
            Fechar arquivo ✕
          </button>
        )}
        <div className="mx-auto max-w-7xl">
          <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
            <div>
              <p className="label-mono flex items-center gap-2 text-primary">
                <span className="h-px w-6 bg-primary/70" />
                Arquivo de guerra
              </p>
              <h2 className="text-brass mt-1 font-display text-3xl font-black uppercase leading-none">
                Seu legado em números
              </h2>
            </div>
            <div className="flex items-center gap-3 font-mono text-[9px] uppercase tracking-[0.18em] text-muted-foreground">
              <span className="flex items-center gap-1.5">
                <RankInsignia tier={legacy.rank.tier} className="h-5 w-5 text-primary" />
                {legacy.rank.name}
              </span>
              <span className="text-border">|</span>
              <span>tier {legacy.rank.tier}/6</span>
            </div>
          </div>

          <div className="grid gap-4 lg:grid-cols-3">
            <Panel
              title="Legado de guerra"
              action={<span className="label-mono text-primary">{legacy.rank.name}</span>}
            >
              <div className="flex items-end justify-between gap-3">
                <div className="flex items-center gap-3">
                  <span className="flex h-12 w-12 items-center justify-center border border-primary/40 bg-primary/5">
                    <RankInsignia tier={legacy.rank.tier} className="h-7 w-7 text-primary" />
                  </span>
                  <div>
                    <p className="font-display text-4xl font-black uppercase leading-none">
                      <CountUp value={legacy.points} />
                      <span className="ml-1 font-mono text-xs font-normal text-muted-foreground">
                        pts
                      </span>
                    </p>
                    <p className="mt-1 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                      {legacy.chaptersWon}/{legacy.totalChapters} frentes · {legacy.campaignWins}{" "}
                      vitórias
                    </p>
                  </div>
                </div>
                <div className="text-right">
                  <p className="label-mono text-[9px]">Força inicial</p>
                  <p className="font-display text-3xl font-black text-primary">
                    <CountUp value={legacy.initialForce} />
                  </p>
                  <p className="font-mono text-[9px] text-muted-foreground">
                    +{legacy.startSovBonus} Sov no 1v1
                  </p>
                </div>
              </div>
              <div className="mt-3 h-1.5 overflow-hidden bg-muted">
                <div
                  className="animate-bar h-full bg-gradient-to-r from-primary/50 to-primary shadow-[0_0_12px_-2px_var(--primary)]"
                  style={{ width: `${legacy.rank.progress}%` }}
                />
              </div>
              <div className="mt-1 flex justify-between font-mono text-[8px] uppercase tracking-wider text-muted-foreground">
                <span>{legacy.rank.progress}% até o próximo posto</span>
                <span>{legacy.rank.nextAt ? `${legacy.rank.nextAt} pts` : "máximo"}</span>
              </div>
              <p className="mt-2 text-[11px] leading-snug text-muted-foreground">
                {legacy.rank.motto}
              </p>
              <div className="mt-3 grid grid-cols-2 gap-1.5 font-mono text-[9px] uppercase tracking-wider">
                <LegacyTag>{legacy.carriedCards.length}/8 cartas</LegacyTag>
                <LegacyTag>{legacy.carriedGear.length} peças equipadas</LegacyTag>
                <LegacyTag>{legacy.doctrine}</LegacyTag>
                <LegacyTag>{legacy.techs} tecnologias</LegacyTag>
              </div>
              {legacy.honors.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-1">
                  {legacy.honors.slice(0, 4).map((honor) => (
                    <span
                      key={honor.id}
                      title={honor.detail}
                      className="flex items-center gap-1 border border-primary/40 bg-primary/5 px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-wider text-primary"
                    >
                      <Star className="h-2 w-2" fill="currentColor" />
                      {honor.label}
                    </span>
                  ))}
                </div>
              )}
              <Link
                to="/multiplayer"
                className="group mt-3 flex items-center justify-between gap-2 border border-primary/50 px-3 py-2 font-mono text-[10px] uppercase tracking-[0.18em] text-primary transition hover:bg-primary/10"
              >
                Levar para o 1v1
                <ArrowRight className="h-3.5 w-3.5 transition group-hover:translate-x-0.5" />
              </Link>
            </Panel>

            <Panel
              title="Saga em oito atos"
              action={
                <span className="font-mono text-[10px] text-muted-foreground">
                  {completed}/{totalChapters}
                </span>
              }
            >
              <ol className="space-y-2">
                {acts.map((act, index) => (
                  <li key={act.act}>
                    <div className="flex items-baseline justify-between gap-2">
                      <span
                        className={cn(
                          "flex min-w-0 items-center gap-1.5 truncate font-mono text-[10px] uppercase tracking-wider",
                          act.current ? "text-foreground" : "text-muted-foreground",
                        )}
                      >
                        <span className="text-[8px] text-primary/60">
                          {String(index + 1).padStart(2, "0")}
                        </span>
                        {act.act}
                      </span>
                      <span className="shrink-0 font-mono text-[9px] tabular-nums text-muted-foreground">
                        {act.done}/{act.total}
                      </span>
                    </div>
                    <div className="mt-1 h-1 overflow-hidden bg-muted">
                      <div
                        className={cn(
                          "animate-bar h-full",
                          act.done === act.total
                            ? "bg-fact"
                            : act.current
                              ? "bg-gradient-to-r from-primary/50 to-primary"
                              : "bg-primary/40",
                        )}
                        style={{ width: `${(act.done / act.total) * 100}%` }}
                      />
                    </div>
                    <p
                      className={cn(
                        "mt-0.5 font-mono text-[8px] uppercase tracking-wider",
                        act.current ? "text-primary" : "text-muted-foreground/70",
                      )}
                    >
                      {act.done === act.total
                        ? "Concluído"
                        : act.current
                          ? "Frente atual"
                          : "Aguardando"}
                    </p>
                  </li>
                ))}
              </ol>
            </Panel>

            <Panel
              title="Arquivo de guerra"
              action={<span className="label-mono animate-blink text-primary">AO VIVO</span>}
            >
              <div className="grid grid-cols-2 gap-2">
                <ArchiveStat label="Cartas" value={legacy.cardsOwned} />
                <ArchiveStat label="Peças" value={legacy.gearOwned} />
                <ArchiveStat label="Tecnologias" value={legacy.techs} />
                <ArchiveStat label="Batalhas" value={profile.records.length} />
              </div>
              <div className="mt-3 border-t border-border/60 pt-2">
                <p className="label-mono text-[9px]">Últimos combates</p>
                {recent.length === 0 ? (
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    O arquivo está vazio. A primeira operação escreve a primeira linha.
                  </p>
                ) : (
                  <ul className="mt-1 space-y-1">
                    {recent.map((record) => (
                      <li
                        key={record.id}
                        className="flex items-center justify-between gap-2 font-mono text-[9px] uppercase tracking-wider"
                      >
                        <span className="truncate text-muted-foreground">{record.missionName}</span>
                        <span
                          className={cn(
                            "shrink-0",
                            record.outcome === "vitoria"
                              ? "text-fact"
                              : record.outcome === "derrota"
                                ? "text-destructive"
                                : "text-muted-foreground",
                          )}
                        >
                          {record.outcome}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </Panel>
          </div>

          <div className="mt-4 grid gap-4 lg:grid-cols-[1.3fr_1fr]">
            <Panel
              title="Doutrina do inimigo"
              action={<span className="label-mono">CAP. {currentMeta.number}</span>}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-brass font-display text-2xl font-black uppercase leading-none">
                  {doctrine?.name ?? "Não identificado"}
                </h3>
                <span className="border border-border px-2 py-0.5 font-mono text-[9px] uppercase tracking-wider text-muted-foreground">
                  {currentChapter?.era ?? "Teatro"}
                </span>
              </div>
              <p className="mt-2 text-[12px] leading-relaxed text-muted-foreground">
                {doctrine?.telltale ??
                  "O adversário ainda não revelou um comportamento reconhecível."}
              </p>
              <p className="mt-2 border-l-2 border-primary/70 pl-2 text-[12px] leading-relaxed text-primary">
                <b className="font-mono text-[9px] uppercase tracking-wider">Contra-jogo:</b>{" "}
                {doctrineDiscovered
                  ? (doctrine?.counter ?? "Reconhecimento e posição superior resolvem a fase.")
                  : "Entre em campo e observe o padrão. O contra-jogo é revelado após o primeiro contato."}
              </p>
              <p className="mt-3 font-mono text-[9px] uppercase tracking-[0.18em] text-muted-foreground/70">
                O inimigo não escala só número: ele repete um padrão. Aprenda o padrão e a fase
                abre.
              </p>
            </Panel>

            <Panel title="Próximos passos">
              <div className="grid gap-2 sm:grid-cols-2">
                {menu.map((item, index) => {
                  const Icon = item.icon;
                  return (
                    <Link
                      key={item.to}
                      to={item.to}
                      className="group relative flex items-start gap-2 border border-border/70 p-2.5 transition hover:border-primary/60 hover:bg-accent"
                    >
                      <Icon className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                      <span className="min-w-0">
                        <span className="flex items-baseline justify-between gap-1">
                          <span className="font-display text-sm font-bold uppercase tracking-wide group-hover:text-primary">
                            {item.label}
                          </span>
                          <span className="font-mono text-[8px] text-muted-foreground">
                            0{index + 1}
                          </span>
                        </span>
                        <span className="mt-0.5 block font-mono text-[8px] uppercase tracking-wider text-muted-foreground">
                          {item.sub}
                        </span>
                        <span className="mt-0.5 block text-[10px] leading-snug text-muted-foreground">
                          {item.desc}
                        </span>
                      </span>
                    </Link>
                  );
                })}
              </div>
              <div className="mt-3 flex items-center gap-2 border-t border-border/60 pt-2 font-mono text-[9px] uppercase tracking-wider text-muted-foreground">
                <Trophy className="h-3 w-3 text-primary" />
                Progressão universal: o que você venceu na campanha é o seu ponto de partida no 1v1.
              </div>
            </Panel>
          </div>

          <Footer />
        </div>
      </section>
    </div>
  );
}

function Radar({ className }: { className?: string }) {
  const id = useId().replace(/:/g, "");
  return (
    <svg viewBox="0 0 200 200" className={className} aria-hidden>
      <defs>
        <linearGradient id={`${id}-sweep`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="currentColor" stopOpacity="0" />
          <stop offset="100%" stopColor="currentColor" stopOpacity="0.6" />
        </linearGradient>
      </defs>
      <circle cx="100" cy="100" r="92" fill="none" stroke="currentColor" strokeOpacity="0.35" />
      <circle cx="100" cy="100" r="62" fill="none" stroke="currentColor" strokeOpacity="0.2" />
      <circle cx="100" cy="100" r="32" fill="none" stroke="currentColor" strokeOpacity="0.2" />
      <path
        d="M100 8v184M8 100h184"
        stroke="currentColor"
        strokeOpacity="0.16"
        strokeDasharray="3 6"
      />
      <g className="animate-radar" style={{ transformOrigin: "100px 100px" }}>
        <path d="M100 100 L100 14 A86 86 0 0 1 174 62 Z" fill={`url(#${id}-sweep)`} />
      </g>
      <circle cx="146" cy="72" r="3" fill="currentColor" className="animate-blink" />
      <circle cx="74" cy="128" r="2" fill="currentColor" opacity="0.7" />
    </svg>
  );
}

function HeroStat({
  label,
  value,
  suffix,
  accent,
}: {
  label: string;
  value: ReactNode;
  suffix?: string;
  accent?: boolean;
}) {
  return (
    <div className="relative border border-border/70 bg-background/40 px-2.5 py-1.5 backdrop-blur">
      <Frame className="text-primary/30" size="h-1.5 w-1.5" />
      <p className="label-mono text-[8px]">{label}</p>
      <p
        className={cn(
          "font-display text-lg font-bold leading-none tabular-nums",
          accent ? "text-primary" : "text-foreground",
        )}
      >
        {value}
        {suffix && (
          <span className="ml-1 font-mono text-[9px] text-muted-foreground">{suffix}</span>
        )}
      </p>
    </div>
  );
}

function HeroTag({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <span className="flex items-center gap-1 border border-border/70 bg-background/40 px-1.5 py-0.5 text-muted-foreground">
      {icon}
      {children}
    </span>
  );
}

function LegacyTag({ children }: { children: ReactNode }) {
  return (
    <span className="border border-border/60 px-2 py-1 text-muted-foreground">{children}</span>
  );
}

function ArchiveStat({ label, value }: { label: string; value: number }) {
  return (
    <div className="relative border border-border/60 px-2 py-1.5">
      <p className="label-mono text-[8px]">{label}</p>
      <p className="font-display text-xl font-bold leading-none">
        <CountUp value={value} />
      </p>
    </div>
  );
}
