import { useMemo, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";

import {
  AlertTriangle,
  ArrowLeft,
  Check,
  ChevronRight,
  Clock,
  Crosshair,
  Flag,
  Gift,
  Lock,
  MapPin,
  Shield,
  Swords,
  Target,
  Wrench,
} from "lucide-react";

import { cn } from "@/lib/utils";
import { GameShell } from "@/components/game/shell";
import { CampaignBackdrop } from "@/components/campaign/CampaignBackdrop";
import { CampaignIntro } from "@/components/campaign/CampaignIntro";
import { StoryBook, type StoryPage } from "@/components/campaign/StoryBook";
import { CardFace } from "@/components/campaign/CardFace";
import { CardArt } from "@/components/battle/CardArt";
import { DecisionCard } from "@/components/campaign/DecisionCard";
import { ChancellorScreen } from "@/components/campaign/ChancellorScreen";
import { BattleScreen } from "@/components/battle/BattleScreen";
import { analyzeForce, suggestForce } from "@/components/battle/ForceReadiness";
import { CollectionScreen } from "@/components/progress/CollectionScreen";
import { CountUp } from "@/components/fx/CountUp";
import { Frame } from "@/components/fx/Frame";
import { VictoryBurst } from "@/components/fx/VictoryBurst";
import { chapters } from "@/game/campaign";
import { commanders } from "@/game/battle/catalog";
import { buildBattleConfig, enemyScalingForChapter, missionById } from "@/game/battle/missions";
import {
  chapterMeta,
  chapterMetaById,
  chapterOutro,
  prizeCardFor,
  totalChapters,
} from "@/game/progress/campaign";
import { decisionFor, decisionOption } from "@/game/progress/decisions";
import { campaignLegacy } from "@/game/progress/legacy";
import { enemyDoctrineForChapter } from "@/game/battle/doctrines";
import { accessoryById, difficultyById, techById } from "@/game/progress/catalog";
import type { Reward } from "@/game/progress/catalog";
import { allCards, cardById } from "@/game/battle/catalog";
import {
  chancellorIdentity,
  chancellorLoadoutFor,
  effectiveDeck,
  effectiveDoctrine,
  effectiveMods,
  ownedCardIds,
  type LevelUpInfo,
} from "@/game/progress/profile";
import { gearById } from "@/game/battle/chancellorGear";
import { useProfile } from "@/game/progress/store";
import type { BattleResult } from "@/game/battle/types";

// Nome de carta tolerante a id desconhecido (recompensas vêm de dados que podem evoluir).
const cardName = (id: string): string => allCards.find((c) => c.id === id)?.name ?? id;

const CATEGORY_TONE: Record<string, string> = {
  infantaria: "border-fact text-fact",
  blindado: "border-primary text-primary",
  artilharia: "border-doc text-doc",
  defesa: "border-ally text-ally",
  reconhecimento: "border-ai text-ai",
  apoio: "border-fiction text-fiction",
};

const CATEGORY_BAR: Record<string, string> = {
  infantaria: "bg-fact",
  blindado: "bg-primary",
  artilharia: "bg-doc",
  defesa: "bg-ally",
  reconhecimento: "bg-ai",
  apoio: "bg-fiction",
};

const CATEGORY_TEXT: Record<string, string> = {
  infantaria: "text-fact",
  blindado: "text-primary",
  artilharia: "text-doc",
  defesa: "text-ally",
  reconhecimento: "text-ai",
  apoio: "text-fiction",
};

type View =
  | { kind: "overview" }
  | { kind: "collection" }
  | { kind: "chanceler" }
  | { kind: "dilemma"; chapterId: string }
  | { kind: "briefing"; chapterId: string }
  | { kind: "battle"; chapterId: string }
  | { kind: "reward"; chapterId: string; result: BattleResult; reward: Reward }
  | { kind: "cardUnlock"; chapterId: string; result: BattleResult; reward: Reward }
  | { kind: "levelUp"; chapterId: string; result: BattleResult; reward: Reward }
  | { kind: "story"; chapterId: string; result: BattleResult };

export function CampaignScreen() {
  const { profile, completeChapter, chooseDecision, saveDeck } = useProfile();
  const legacy = campaignLegacy(profile);
  const [view, setView] = useState<View>({ kind: "overview" });
  // Baralho desta operação: começa do baralho ativo e pode ser recomposto no briefing
  // SEM alterar o baralho salvo até o jogador confirmar ("Salvar como meu baralho").
  const [pendingDeck, setPendingDeck] = useState<string[]>([]);
  // Recompensas da batalha atual (carta ganha + níveis subidos), guardadas para as
  // telas de coleta/promoção que vêm logo depois do veredito.
  const [loot, setLoot] = useState<{ reward: Reward; levelUps: LevelUpInfo[]; gearId?: string }>({
    reward: {},
    levelUps: [],
  });

  // Missão atual: o próximo capítulo ainda não concluído. Vencidos somem da trilha.
  const currentMeta = useMemo(
    () => chapterMeta.find((m) => profile.chapters[m.id]?.status !== "concluido"),
    [profile.chapters],
  );

  const autoConfig = useMemo(() => {
    if (view.kind !== "battle") return undefined;
    const meta = chapterMetaById(view.chapterId);
    if (!meta) return undefined;
    const mission = missionById(meta.missionId);
    const deck = profile.decks.find((d) => d.id === profile.activeDeckId) ?? profile.decks[0];
    const commander = commanders.find((c) => c.id === deck?.commanderId) ?? commanders[0]!;
    // O baralho escolhido no briefing manda na batalha (se válido); senão, o ativo.
    const battleDeck = pendingDeck.length === 8 ? pendingDeck : effectiveDeck(profile);
    const scale = enemyScalingForChapter(meta.number);
    return buildBattleConfig({
      nation: profile.nation,
      mission,
      chapterNumber: meta.number,
      prizeCardId: prizeCardFor(view.chapterId),
      // Espólio de guerra: cartas que o inimigo traz e o jogador ainda não possui.
      ownedCardIds: ownedCardIds(profile),
      deck: battleDeck,
      commander,
      // A escolha do capítulo define a doutrina e soma modificadores reais de combate.
      doctrine: effectiveDoctrine(profile, view.chapterId, deck?.doctrine ?? commander.doctrine),
      mods: effectiveMods(profile, view.chapterId),
      // Chanceler do jogador: identidade criada na campanha + equipamento equipado.
      hero: chancellorLoadoutFor(profile),
      // Dificuldade automática: um só número (o capítulo) define IA, nível e baralho.
      aiDifficulty: scale.aiDifficulty,
      seed: seedOf(`${mission.id}:${meta.number}:${battleDeck.join(",")}`),
      // Efetivo: os dois chanceleres entram com 500 soldados; cada envio gasta homens.
      troopRules: true,
    });
  }, [view, profile, pendingDeck]);

  // Abre o briefing com o baralho ativo como ponto de partida.
  const openBriefing = (chapterId: string) => {
    setPendingDeck(effectiveDeck(profile));
    setView({ kind: "briefing", chapterId });
  };

  // Caminho ÚNICO para começar um capítulo: se ele tem dilema ainda não resolvido,
  // passa pela decisão; caso contrário (sem dilema ou já decidido) vai direto ao
  // briefing. Todos os botões que iniciam uma missão passam por aqui, então a tela
  // de escolha de cartas nunca aparece duas vezes na mesma ida ao capítulo.
  const enterChapter = (chapterId: string) => {
    if (decisionFor(chapterId) && !profile.decisions[chapterId]) {
      setView({ kind: "dilemma", chapterId });
      return;
    }
    openBriefing(chapterId);
  };

  // CollectionScreen e ChancellorScreen já montam o próprio GameShell: embrulhar de
  // novo duplicava a barra de navegação e o rodapé na mesma tela.
  if (view.kind === "collection") {
    return <CollectionScreen onExit={() => setView({ kind: "overview" })} />;
  }

  if (view.kind === "chanceler") {
    return <ChancellorScreen mode="armory" onExit={() => setView({ kind: "overview" })} />;
  }

  if (view.kind === "dilemma") {
    const meta = chapterMetaById(view.chapterId)!;
    const chapter = chapters.find((c) => c.id === meta.id);
    const decision = decisionFor(view.chapterId);
    if (decision) {
      return (
        <GameShell full>
          <CampaignBackdrop />
          <DecisionCard
            chapterNumber={meta.number}
            act={chapter?.act ?? ""}
            title={chapter?.title ?? ""}
            decision={decision}
            selected={profile.decisions[view.chapterId]}
            onChoose={(optionId) => {
              chooseDecision(view.chapterId, optionId);
              openBriefing(view.chapterId);
            }}
            onCancel={() => setView({ kind: "overview" })}
          />
        </GameShell>
      );
    }
  }

  if (view.kind === "briefing") {
    const meta = chapterMetaById(view.chapterId)!;
    const chapter = chapters.find((c) => c.id === meta.id);
    const mission = missionById(meta.missionId);
    const behavior = enemyDoctrineForChapter(meta.number);
    const deck = profile.decks.find((d) => d.id === profile.activeDeckId) ?? profile.decks[0];
    const activeDeck = deck ? [...deck.cards] : effectiveDeck(profile);
    return (
      <GameShell full>
        <CampaignBriefing
          chapterTitle={chapter?.title ?? ""}
          act={chapter?.act ?? ""}
          number={meta.number}
          terrain={mission?.terrain ?? "Cidade"}
          durationMin={Math.round((mission?.duration ?? 0) / 60)}
          difficulty={difficultyById(meta.difficulty).name}
          intro={meta.intro}
          objective={mission?.objectiveText ?? ""}
          enemyDoctrine={[behavior?.name, mission?.enemyCountry.doctrine]
            .filter(Boolean)
            .join(" · ")}
          owned={ownedCardIds(profile)}
          deck={pendingDeck}
          onChangeDeck={setPendingDeck}
          onOpenCollection={() => setView({ kind: "collection" })}
          onSaveDeck={() => {
            if (deck) saveDeck({ ...deck, cards: pendingDeck });
          }}
          savedDeck={activeDeck}
          onStart={() => setView({ kind: "battle", chapterId: view.chapterId })}
          onBack={() => setView({ kind: "overview" })}
        />
      </GameShell>
    );
  }

  if (view.kind === "battle" && autoConfig) {
    const meta = chapterMetaById(view.chapterId)!;
    return (
      <GameShell full bare>
        <BattleScreen
          modeLabel={`Campanha · Cap. ${meta.number}`}
          presetConfig={autoConfig}
          onExit={() => setView({ kind: "overview" })}
          onComplete={(result) => {
            const { reward, levelUps, gearId } = completeChapter({
              chapterId: view.chapterId,
              result,
              difficulty: meta.difficulty,
            });
            setLoot({ reward, levelUps, ...(gearId ? { gearId } : {}) });
            setView({ kind: "reward", chapterId: view.chapterId, result, reward });
          }}
        />
      </GameShell>
    );
  }

  // CICLO PÓS-BATALHA: veredito → carta ganha (se houver) → promoção (se houver) →
  // história (livro) → próxima fase. Cada tela é única, sem rolagem.
  if (view.kind === "reward" || view.kind === "cardUnlock" || view.kind === "levelUp") {
    const meta = chapterMetaById(view.chapterId)!;
    const chapter = chapters.find((c) => c.id === meta.id);
    const mission = missionById(meta.missionId);
    const won = view.result.outcome === "vitoria";
    const newCards = won
      ? (view.reward.cards ?? []).filter((id) => (profile.inventory.cards[id] ?? 0) > 0)
      : [];
    const levelUps = won ? loot.levelUps : [];

    // Avança para o próximo passo do ciclo, pulando telas vazias.
    const toStory = () =>
      setView({ kind: "story", chapterId: view.chapterId, result: view.result });
    const afterCards = () =>
      levelUps.length > 0
        ? setView({
            kind: "levelUp",
            chapterId: view.chapterId,
            result: view.result,
            reward: view.reward,
          })
        : toStory();
    const afterVerdict = () =>
      newCards.length > 0
        ? setView({
            kind: "cardUnlock",
            chapterId: view.chapterId,
            result: view.result,
            reward: view.reward,
          })
        : afterCards();

    if (view.kind === "cardUnlock") {
      return (
        <GameShell full>
          <CampaignBackdrop />
          <div className="relative z-10 h-full">
            <CardUnlockScreen
              cards={newCards}
              chapterLabel={`${chapter?.act ?? ""} · Capítulo ${meta.number}`}
              onNext={afterCards}
            />
          </div>
        </GameShell>
      );
    }

    if (view.kind === "levelUp") {
      return (
        <GameShell full>
          <CampaignBackdrop />
          <div className="relative z-10 h-full">
            <LevelUpScreen levelUps={levelUps} onNext={toStory} />
          </div>
        </GameShell>
      );
    }

    return (
      <GameShell full>
        <CampaignBackdrop />
        <div className="relative z-10 h-full">
          <VerdictScreen
            won={won}
            draw={view.result.outcome === "empate"}
            chapterTitle={chapter?.title ?? ""}
            chapterLabel={`${chapter?.act ?? ""} · Capítulo ${meta.number}`}
            terrain={mission?.terrain ?? "Cidade"}
            result={view.result}
            decisionLabel={
              decisionOption(view.chapterId, profile.decisions[view.chapterId] ?? "")?.label
            }
            reward={view.reward}
            gearName={gearById(loot.gearId)?.name}
            onNext={afterVerdict}
            onRetry={() => enterChapter(view.chapterId)}
            onMap={() => setView({ kind: "overview" })}
            onArmory={() => setView({ kind: "chanceler" })}
          />
        </div>
      </GameShell>
    );
  }

  // HISTÓRIA: o livro com a escrita ao vivo. O botão de escolher cartas fica AQUI e
  // só abre se o jogador clicar — a seleção nunca aparece sozinha.
  if (view.kind === "story") {
    const meta = chapterMetaById(view.chapterId)!;
    const chapter = chapters.find((c) => c.id === meta.id);
    const mission = missionById(meta.missionId);
    const won = view.result.outcome === "vitoria";
    const nextMeta = chapterMeta.find((m) => profile.chapters[m.id]?.status !== "concluido");
    const nextChapter = nextMeta ? chapters.find((c) => c.id === nextMeta.id) : null;

    // Páginas do relato: abertura (introdução do capítulo), falas e desfecho.
    const pages: StoryPage[] = [
      { speaker: "Narrador", text: meta.intro },
      ...(chapter?.dialogue ?? []).map((d) => ({ speaker: d.speaker, text: d.text })),
      { speaker: "Narrador", text: chapterOutro(meta, view.result.outcome) },
    ];

    return (
      <GameShell full>
        <CampaignBackdrop />
        <div className="relative z-10 h-full">
          <StoryBook
            chapterLabel={`${chapter?.act ?? ""} · Capítulo ${meta.number}`}
            title={chapter?.title ?? ""}
            place={mission?.terrain}
            era={chapter?.era}
            pages={pages}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={() => setView({ kind: "overview" })}
                  className="border border-border px-5 py-2 font-mono text-xs uppercase tracking-[0.2em] text-muted-foreground transition hover:text-foreground"
                >
                  Voltar ao mapa
                </button>
                {won && (
                  <Link
                    to="/multiplayer"
                    className="border border-primary px-5 py-2 font-mono text-xs uppercase tracking-[0.2em] text-primary transition hover:bg-primary/10"
                  >
                    Levar legado ao 1v1 · {legacy.rank.name}
                  </Link>
                )}
                {nextMeta && (
                  <button
                    onClick={() => enterChapter(nextMeta.id)}
                    className="border border-primary px-5 py-2 font-mono text-xs uppercase tracking-[0.2em] text-primary transition hover:bg-primary/10"
                  >
                    Escolher cartas
                  </button>
                )}
              </div>
              <button
                onClick={() =>
                  nextMeta ? enterChapter(nextMeta.id) : setView({ kind: "overview" })
                }
                className="btn-shine bg-primary px-8 py-3 font-mono text-sm uppercase tracking-[0.2em] text-primary-foreground shadow-brass transition hover:brightness-110"
              >
                {won
                  ? nextChapter
                    ? `Próxima missão · ${nextChapter.title}`
                    : "Concluir campanha"
                  : "Tentar de novo"}
              </button>
            </div>
          </StoryBook>
        </div>
      </GameShell>
    );
  }

  return (
    <GameShell full>
      <CampaignOverview
        profile={profile}
        currentMeta={currentMeta}
        onLaunch={() => currentMeta && enterChapter(currentMeta.id)}
        onOpenCollection={() => setView({ kind: "collection" })}
        onOpenChancellor={() => setView({ kind: "chanceler" })}
      />
    </GameShell>
  );
}
function seedOf(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

// ---------------------------------------------------------------------------
// Veredito — tela animada de vitória (alegre) ou derrota (triste). Sem rolagem:
// o título explode na tela e o resumo fica contido.
// ---------------------------------------------------------------------------
function VerdictScreen({
  won,
  draw,
  chapterTitle,
  chapterLabel,
  terrain,
  result,
  decisionLabel,
  reward,
  gearName,
  onNext,
  onRetry,
  onMap,
  onArmory,
}: {
  won: boolean;
  draw: boolean;
  chapterTitle: string;
  chapterLabel: string;
  terrain: string;
  result: BattleResult;
  decisionLabel?: string | undefined;
  reward: Reward;
  gearName?: string | undefined;
  onNext: () => void;
  onRetry: () => void;
  onMap: () => void;
  onArmory: () => void;
}) {
  const headline = won ? "Vitória" : draw ? "Empate" : "Derrota";
  const tone = won
    ? "text-fact drop-shadow-[0_0_24px_oklch(0.64_0.06_145/0.55)]"
    : draw
      ? "text-muted-foreground"
      : "text-destructive drop-shadow-[0_0_24px_oklch(0.58_0.19_28/0.55)]";
  const loot = [
    ...(reward.cards ?? []).map((c) => `Carta · ${cardName(c)}`),
    ...(reward.accessories ?? []).map((a) => `Acessório · ${accessoryById(a)?.name ?? a}`),
    ...(reward.techs ?? []).map((t) => `Tecnologia · ${techById(t)?.name ?? t}`),
    ...(reward.research ? [`+${reward.research} pesquisa`] : []),
    ...(reward.sovereigns ? [`+${reward.sovereigns} Sovereigns`] : []),
  ];

  return (
    <div className="relative mx-auto flex h-full w-full max-w-3xl flex-col items-center justify-center gap-4 px-4 py-4 text-center [@media(max-height:560px)]:gap-2 [@media(max-height:560px)]:py-1">
      {won && <VictoryBurst />}
      <div
        aria-hidden
        className={cn(
          "pointer-events-none absolute left-1/2 top-1/2 -z-10 h-[520px] w-[520px] -translate-x-1/2 -translate-y-1/2 rounded-full blur-3xl",
          won ? "bg-fact/15" : draw ? "bg-primary/10" : "bg-destructive/15",
        )}
      />
      <p className="label-mono flex items-center gap-2 text-primary">
        <span className="h-px w-8 bg-primary/60" />
        {chapterLabel}
        <span className="h-px w-8 bg-primary/60" />
      </p>

      <div
        className={cn(
          "animate-verdict relative flex flex-col items-center gap-2",
          !won && !draw && "animate-verdict-shake",
        )}
      >
        <div className="relative">
          <span
            aria-hidden
            className="pointer-events-none absolute inset-0 flex items-center justify-center font-display text-7xl font-black uppercase leading-none text-transparent sm:text-8xl [@media(max-height:560px)]:text-5xl"
            style={{ WebkitTextStroke: "1px oklch(0.82 0.14 82 / 0.22)" }}
          >
            {headline}
          </span>
          <h1
            className={cn(
              "relative font-display text-7xl font-black uppercase leading-none sm:text-8xl [@media(max-height:560px)]:text-5xl",
              tone,
            )}
          >
            {headline}
          </h1>
        </div>
        <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-muted-foreground">
          {chapterTitle} · {terrain} · {Math.round(result.duration)}s
        </p>
      </div>

      <div className="grid w-full max-w-lg grid-cols-3 gap-2 border-y border-border py-3 font-mono text-[11px] [@media(max-height:560px)]:py-1.5">
        <Stat label="Território" value={`${result.territorialScore.blue}`} />
        <Stat label="Abates" value={`${result.kills.blue}`} />
        <Stat label="Baixas" value={`${result.losses.blue}`} />
      </div>

      {decisionLabel && (
        <p className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
          Decisão de comando: <span className="text-primary">{decisionLabel}</span>
        </p>
      )}

      {result.prizeCardWon && (
        <p className="font-mono text-[11px] uppercase text-ai">
          Carta-prêmio capturada:{" "}
          <span className="text-foreground">{cardName(result.prizeCardWon)}</span>
        </p>
      )}
      {won && (result.capturedCards?.length ?? 0) > 0 && (
        <p className="font-mono text-[10px] uppercase text-ai">
          Espólio de guerra:{" "}
          <span className="text-foreground">{result.capturedCards!.map(cardName).join(" · ")}</span>
        </p>
      )}

      {won && gearName && (
        <button
          onClick={onArmory}
          className="group flex max-w-md flex-wrap items-center justify-center gap-x-3 gap-y-1 border border-primary/60 bg-primary/10 px-4 py-2 transition hover:border-primary hover:bg-primary/15"
        >
          <span className="font-mono text-[9px] uppercase tracking-[0.22em] text-primary">
            Equipamento novo
          </span>
          <span className="font-display text-sm font-bold uppercase leading-none">{gearName}</span>
          <span className="font-mono text-[9px] uppercase tracking-[0.18em] text-muted-foreground transition group-hover:text-foreground">
            Equipar ›
          </span>
        </button>
      )}

      {won && loot.length > 0 && (
        <div className="flex flex-wrap justify-center gap-x-3 gap-y-1">
          {loot.map((l) => (
            <span key={l} className="font-mono text-[11px] uppercase text-fact">
              {l.startsWith("+") ? l : `+ ${l}`}
            </span>
          ))}
        </div>
      )}

      <div className="flex w-full max-w-md flex-col items-stretch gap-2">
        <button
          onClick={won ? onNext : onRetry}
          className="bg-primary px-8 py-4 font-mono text-sm uppercase tracking-[0.2em] text-primary-foreground shadow-brass transition hover:brightness-110 [@media(max-height:560px)]:py-2"
        >
          {won ? "Continuar" : draw ? "Nova tentativa" : "Tentar de novo"}
        </button>
        <button
          onClick={onMap}
          className="border border-border px-8 py-3 font-mono text-xs uppercase tracking-[0.2em] text-muted-foreground transition hover:text-foreground [@media(max-height:560px)]:py-1.5"
        >
          Voltar ao mapa
        </button>
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-muted-foreground">{label}</p>
      <p className="font-display text-2xl font-black text-foreground [@media(max-height:560px)]:text-lg">
        {value}
      </p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Carta desbloqueada — tela exclusiva para ver e coletar a carta ganha.
// ---------------------------------------------------------------------------
function CardUnlockScreen({
  cards,
  chapterLabel,
  onNext,
}: {
  cards: string[];
  chapterLabel: string;
  onNext: () => void;
}) {
  return (
    <div className="relative mx-auto flex h-full w-full max-w-3xl flex-col items-center justify-center gap-5 px-4 py-4 text-center [@media(max-height:560px)]:gap-2">
      <div
        aria-hidden
        className="pointer-events-none absolute left-1/2 top-1/2 -z-10 h-[420px] w-[420px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-ai/15 blur-3xl"
      />
      <div className="animate-rise">
        <p className="label-mono flex items-center justify-center gap-2 text-primary">
          <span className="h-px w-6 bg-primary/60" />
          {chapterLabel}
          <span className="h-px w-6 bg-primary/60" />
        </p>
        <p className="text-brass mt-1 font-display text-4xl font-black uppercase leading-none [@media(max-height:560px)]:text-2xl">
          {cards.length > 1 ? "Cartas desbloqueadas" : "Carta desbloqueada"}
        </p>
        <p className="mt-1 font-serif text-sm italic text-foreground/80">
          Reforço incorporado ao seu arsenal.
        </p>
      </div>

      <div className="flex flex-wrap items-start justify-center gap-4">
        {cards.map((id) => (
          <div key={id} className="animate-card-flip drop-shadow-[0_0_24px_oklch(0.64_0.055_200/0.35)]">
            <CardFace cardId={id} level={1} />
          </div>
        ))}
      </div>

      <button
        onClick={onNext}
        className="btn-shine bg-primary px-8 py-3 font-mono text-sm uppercase tracking-[0.2em] text-primary-foreground shadow-brass transition hover:brightness-110 [@media(max-height:560px)]:py-2"
      >
        Coletar
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Promoção — tela exclusiva de subida de nível, com os atributos antes × depois.
// ---------------------------------------------------------------------------
function LevelUpScreen({ levelUps, onNext }: { levelUps: LevelUpInfo[]; onNext: () => void }) {
  return (
    <div className="relative mx-auto flex h-full w-full max-w-3xl flex-col items-center justify-center gap-5 px-4 py-4 text-center [@media(max-height:560px)]:gap-2">
      <div
        aria-hidden
        className="pointer-events-none absolute left-1/2 top-1/2 -z-10 h-[420px] w-[420px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary/15 blur-3xl"
      />
      <div className="animate-level-burst">
        <p className="label-mono text-primary">Promoção de campo</p>
        <p className="text-brass mt-1 font-display text-4xl font-black uppercase leading-none [@media(max-height:560px)]:text-2xl">
          Nível aumentado
        </p>
      </div>

      <div className="flex flex-wrap items-start justify-center gap-4">
        {levelUps.map((u) => (
          <div key={u.cardId} className="animate-card-flip flex flex-col items-center gap-2">
            <CardFace cardId={u.cardId} level={u.to} />
            <p className="font-mono text-xs uppercase tracking-wider text-primary">
              nv {u.from} → <b className="text-fact">nv {u.to}</b>
            </p>
          </div>
        ))}
      </div>

      <button
        onClick={onNext}
        className="btn-shine bg-primary px-8 py-3 font-mono text-sm uppercase tracking-[0.2em] text-primary-foreground shadow-brass transition hover:brightness-110 [@media(max-height:560px)]:py-2"
      >
        Continuar
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Visão geral — UMA tela, sem rolagem e sem texto longo: progresso da guerra,
// a MISSÃO ATUAL em destaque e um botão para entrar na guerra. As fases não
// aparecem todas de uma vez; o jogo avança missão a missão.
// ---------------------------------------------------------------------------

type Profile = ReturnType<typeof useProfile>["profile"];

function CampaignOverview({
  profile,
  currentMeta,
  onLaunch,
  onOpenCollection,
  onOpenChancellor,
}: {
  profile: Profile;
  currentMeta: (typeof chapterMeta)[number] | undefined;
  onLaunch: () => void;
  onOpenCollection: () => void;
  onOpenChancellor: () => void;
}) {
  const [tab, setTab] = useState<"missao" | "intel" | "doutrina" | "premios">("missao");
  const completed = chapterMeta.filter(
    (m) => profile.chapters[m.id]?.status === "concluido",
  ).length;
  const won = completed === totalChapters;

  const currentChapter = currentMeta ? chapters.find((c) => c.id === currentMeta.id) : null;
  const mission = currentMeta ? missionById(currentMeta.missionId) : null;
  const decision = currentMeta ? decisionFor(currentMeta.id) : undefined;
  const chosen = currentMeta
    ? decisionOption(currentMeta.id, profile.decisions[currentMeta.id] ?? "")
    : undefined;
  const activeDeck = profile.decks.find((d) => d.id === profile.activeDeckId) ?? profile.decks[0];
  const deckSize = activeDeck?.cards.length ?? 8;
  const chancellor = chancellorIdentity(profile);
  const legacy = campaignLegacy(profile);
  const enemyDoctrine = enemyDoctrineForChapter(currentMeta?.number);
  const doctrineDiscovered = (profile.chapters[currentMeta?.id ?? ""]?.attempts ?? 0) > 0;
  const force = analyzeForce(
    activeDeck?.cards ?? [],
    mission?.terrain ?? "",
    enemyDoctrine?.name ?? mission?.enemyCountry.doctrine ?? "",
  );

  const rewardBits = currentMeta
    ? [
        ...(currentMeta.reward.cards ?? []).map((id) => `Carta · ${cardName(id)}`),
        ...(currentMeta.reward.accessories ?? []).map(
          (id) => `Acessório · ${accessoryById(id)?.name ?? id}`,
        ),
        ...(currentMeta.reward.techs ?? []).map((id) => `Tecnologia · ${techById(id)?.name ?? id}`),
        ...(currentMeta.reward.research ? [`+${currentMeta.reward.research} pesquisa`] : []),
        ...(currentMeta.reward.sovereigns ? [`+${currentMeta.reward.sovereigns} Sovereigns`] : []),
      ]
    : [];

  const acts = Array.from(new Set(chapters.map((c) => c.act))).map((act) => {
    const all = chapters.filter((c) => c.act === act);
    const done = all.filter((c) => profile.chapters[c.id]?.status === "concluido").length;
    return { act, done, total: all.length };
  });
  const currentAct = currentChapter?.act;
  const tabs = [
    { id: "missao", label: "Missão" },
    { id: "intel", label: "Inteligência" },
    { id: "doutrina", label: "Doutrina" },
    { id: "premios", label: "Recompensa" },
  ] as const;

  return (
    <>
      <CampaignBackdrop />
      {currentChapter && currentMeta && (
        <CampaignIntro
          act={currentChapter.act}
          number={currentMeta.number}
          title={currentChapter.title}
        />
      )}

      <div className="relative z-10 mx-auto flex h-full min-h-0 w-full max-w-6xl flex-col gap-2 overflow-hidden px-3 py-2 sm:gap-3 sm:px-4 sm:py-3 [@media(max-height:560px)]:gap-1.5 [@media(max-height:560px)]:py-1.5">
        <header className="flex shrink-0 items-start justify-between gap-2 sm:items-end sm:gap-x-4">
          <div className="min-w-0">
            <p className="label-mono flex items-center gap-2 text-primary [@media(max-width:360px)]:hidden">
              <span className="h-px w-6 bg-primary/70" />
              Campanha · mesa de operações
            </p>
            <h1 className="text-brass-shine mt-0.5 font-display text-3xl font-black uppercase leading-none sm:text-4xl lg:text-5xl [@media(max-height:600px)]:text-2xl [@media(max-height:560px)]:text-2xl">
              A guerra continua
            </h1>
            <p className="mt-1 hidden max-w-2xl text-xs leading-snug text-muted-foreground sm:block sm:text-sm [@media(max-height:500px)]:hidden">
              A próxima frente já está na mesa. Leia o briefing, ajuste o baralho e parta — sem
              menus paralelos.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider">
            <span className="hud-panel hidden px-2.5 py-1.5 text-muted-foreground sm:inline-block [@media(max-height:500px)]:hidden">
              Sovereigns <b className="text-foreground tabular-nums">
                <CountUp value={profile.sovereigns} />
              </b>
            </span>
            <span className="hud-panel hidden px-2.5 py-1.5 text-muted-foreground sm:inline-block [@media(max-height:500px)]:hidden">
              Pesquisa <b className="text-foreground tabular-nums">
                <CountUp value={profile.research} />
              </b>
            </span>
            <button
              onClick={onOpenCollection}
              aria-label="Abrir baralho"
              title="Abrir baralho"
              className="flex items-center gap-1.5 border border-border bg-background/40 px-2 py-1.5 text-muted-foreground transition hover:border-primary hover:text-primary sm:px-2.5"
            >
              <Shield className="h-3 w-3" />
              <span className="hidden sm:inline">Baralho</span>
            </button>
            <button
              onClick={onOpenChancellor}
              aria-label="Abrir arsenal"
              title="Abrir arsenal"
              className="flex items-center gap-1.5 border border-border bg-background/40 px-2 py-1.5 text-muted-foreground transition hover:border-primary hover:text-primary sm:px-2.5"
            >
              <Wrench className="h-3 w-3" />
              <span className="hidden sm:inline">Arsenal</span>
            </button>
          </div>
        </header>

        <section className="hud-panel hud-corners shrink-0 p-2 sm:p-3 [@media(max-height:600px)]:hidden [@media(max-height:560px)]:p-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="label-mono">Frente de operações</p>
            <p className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
              <b className="text-foreground">{completed}</b> de {totalChapters} concluídas
            </p>
          </div>
          <div className="mt-1.5 flex gap-[2px] sm:mt-2" aria-hidden>
            {chapterMeta.map((m) => {
              const status = profile.chapters[m.id]?.status;
              const isCurrent = m.id === currentMeta?.id;
              return (
                <span
                  key={m.id}
                  title={`Capítulo ${m.number}`}
                  className={cn(
                    "h-2 flex-1 transition-colors",
                    status === "concluido"
                      ? "bg-primary"
                      : isCurrent
                        ? "animate-pulse bg-primary/80"
                        : "bg-border/60",
                  )}
                />
              );
            })}
          </div>
          <div className="mt-1.5 hidden justify-between font-mono text-[8px] uppercase tracking-wider text-muted-foreground sm:flex">
            <span>{chapters[0]?.act}</span>
            <span className="text-primary">{currentAct ?? "Campanha concluída"}</span>
            <span>{chapters[chapters.length - 1]?.act}</span>
          </div>
        </section>

        {won || !currentMeta || !currentChapter ? (
          <section className="hud-panel hud-corners flex min-h-0 flex-1 flex-col items-center justify-center gap-2 p-8 text-center">
            <Flag className="h-8 w-8 text-primary" />
            <p className="label-mono text-primary">Campanha concluída</p>
            <h2 className="font-display text-4xl font-black uppercase leading-none">
              A guerra foi vencida
            </h2>
            <p className="max-w-md text-sm leading-relaxed text-muted-foreground">
              Todas as operações foram cumpridas. O teatro segue disponível no Multiplayer.
            </p>
            <button
              onClick={onOpenCollection}
              className="mt-2 border border-primary px-5 py-2 font-mono text-[11px] uppercase tracking-[0.18em] text-primary transition hover:bg-primary/10"
            >
              Revisar baralho
            </button>
          </section>
        ) : (
          <div className="grid h-full min-h-0 gap-2 sm:gap-3 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
            <section className="hud-panel hud-corners animate-rise group relative flex min-h-0 flex-col overflow-hidden border-primary/50 p-3 sm:p-4 [@media(max-height:560px)]:p-2.5">
              <Frame className="text-primary/50" />
              <span
                aria-hidden
                className="animate-scanline pointer-events-none absolute inset-x-0 top-0 z-0 h-24 bg-[linear-gradient(180deg,transparent,oklch(0.82_0.14_82/0.07),transparent)]"
              />
              <div className="pointer-events-none absolute -right-16 -top-16 h-48 w-48 rounded-full bg-primary/10 blur-3xl" />
              <span
                aria-hidden
                className="pointer-events-none absolute right-2 top-8 select-none font-display text-[7rem] font-black leading-none text-primary/[0.07] sm:text-[9rem]"
              >
                {String(currentMeta.number).padStart(2, "0")}
              </span>

              <div className="relative flex flex-wrap items-center justify-between gap-2">
                <span className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.22em] text-primary">
                  <span className="h-1.5 w-1.5 animate-pulse bg-primary" />
                  Operação {String(currentMeta.number).padStart(2, "0")} / {totalChapters}
                </span>
                <span className="border border-border px-2 py-0.5 font-mono text-[9px] uppercase tracking-wider text-muted-foreground">
                  {difficultyById(currentMeta.difficulty).name}
                </span>
              </div>

              <p className="relative mt-1 font-mono text-[10px] uppercase tracking-[0.18em] text-muted-foreground [@media(max-height:500px)]:hidden">
                {currentChapter.act} · Capítulo {currentMeta.number}
              </p>
              <h2 className="text-brass-shine relative mt-0.5 font-display text-3xl font-black uppercase leading-[0.9] sm:text-4xl lg:text-5xl [@media(max-height:560px)]:text-2xl">
                {currentChapter.title}
              </h2>

              <div className="relative mt-2 flex flex-wrap gap-1.5">
                <InfoChip icon={<MapPin className="h-3 w-3" />}>
                  {mission?.terrain ?? "Teatro"}
                </InfoChip>
                <InfoChip icon={<Clock className="h-3 w-3" />}>
                  {Math.round((mission?.duration ?? 0) / 60)} min
                </InfoChip>
                <InfoChip icon={<Swords className="h-3 w-3" />}>
                  {mission?.enemyCountry.name ?? "Adversário"}
                </InfoChip>
              </div>

              <div className="relative mt-2 grid min-h-0 flex-1 gap-3 sm:mt-3 md:grid-cols-[minmax(0,1fr)_minmax(0,0.85fr)]">
                <div className="flex min-h-0 flex-col">
                  <div
                    className="flex flex-wrap border-b border-border/60"
                    role="tablist"
                    aria-label="Detalhes da operação"
                  >
                    {tabs.map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        role="tab"
                        aria-selected={tab === t.id}
                        onClick={() => setTab(t.id)}
                        className={cn(
                          "-mb-px shrink-0 whitespace-nowrap border-b-2 px-1.5 py-1.5 font-mono text-[9px] uppercase tracking-[0.12em] transition sm:px-2",
                          tab === t.id
                            ? "border-primary text-primary"
                            : "border-transparent text-muted-foreground hover:text-foreground",
                        )}
                      >
                        {t.label}
                      </button>
                    ))}
                  </div>

                  <div className="relative mt-2 min-h-[72px] flex-1 overflow-y-auto pr-1 sm:min-h-[96px]">
                    {tab === "missao" && (
                      <div className="flex h-full flex-col gap-2">
                        <p className="line-clamp-2 max-w-2xl font-serif text-sm italic leading-relaxed text-foreground/85 sm:line-clamp-3 [@media(max-height:500px)]:hidden">
                          {currentMeta.intro}
                        </p>
                        <p className="flex items-start gap-1.5 border-l-2 border-fact/70 pl-2 font-mono text-[10px] uppercase leading-snug tracking-wider text-fact">
                          <Target className="mt-0.5 h-3 w-3 shrink-0" />
                          {mission?.objectiveText ?? "Cumpra a operação."}
                        </p>
                        {mission?.brief && (
                          <p className="hidden line-clamp-2 text-[11px] leading-snug text-muted-foreground sm:block">
                            {mission.brief}
                          </p>
                        )}
                      </div>
                    )}

                    {tab === "intel" && (
                      <div className="flex h-full flex-col gap-2">
                        <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 font-mono text-[10px] uppercase tracking-wider">
                          <div>
                            <dt className="text-muted-foreground">Adversário</dt>
                            <dd className="mt-0.5 text-foreground">
                              {mission?.enemyCountry.name ?? "—"}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-muted-foreground">Doutrina</dt>
                            <dd className="mt-0.5 text-foreground">
                              {mission?.enemyCountry.doctrine ?? "—"}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-muted-foreground">Terreno</dt>
                            <dd className="mt-0.5 text-foreground">{mission?.terrain ?? "—"}</dd>
                          </div>
                          <div>
                            <dt className="text-muted-foreground">Janela</dt>
                            <dd className="mt-0.5 text-foreground">
                              {Math.round((mission?.duration ?? 0) / 60)} min
                            </dd>
                          </div>
                        </dl>
                        {mission?.missionNote && (
                          <p className="line-clamp-2 border-l-2 border-primary/70 pl-2 font-serif text-[12px] italic leading-snug text-muted-foreground">
                            “{mission.missionNote}”
                          </p>
                        )}
                      </div>
                    )}

                    {tab === "doutrina" && (
                      <div className="flex h-full flex-col gap-2">
                        <p className="font-mono text-[10px] uppercase tracking-wider text-primary">
                          {enemyDoctrine?.name ?? "Doutrina não identificada"}
                        </p>
                        <p className="text-[11px] leading-snug text-muted-foreground">
                          {enemyDoctrine?.telltale ??
                            "O adversário ainda não revelou um padrão reconhecível."}
                        </p>
                        <p className="border-l-2 border-primary/70 pl-2 text-[11px] leading-snug text-primary">
                          <b className="font-mono text-[9px] uppercase tracking-wider">
                            Contra-jogo:
                          </b>{" "}
                          {doctrineDiscovered
                            ? (enemyDoctrine?.counter ??
                              "Reconhecimento e posição superior resolvem a fase.")
                            : "Entre em campo e observe o padrão. O contra-jogo é revelado após o primeiro contato."}
                        </p>
                      </div>
                    )}

                    {tab === "premios" && (
                      <div className="flex h-full flex-col gap-2">
                        <div className="flex flex-wrap gap-1">
                          {rewardBits.length > 0 ? (
                            rewardBits.map((r) => (
                              <span
                                key={r}
                                className="flex items-center gap-1 border border-primary/40 px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-wider text-primary"
                              >
                                <Gift className="h-2.5 w-2.5" /> {r}
                              </span>
                            ))
                          ) : (
                            <span className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                              Recompensa registrada ao vencer.
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] leading-snug text-muted-foreground">
                          Vencer esta operação libera a próxima frente e credita o espólio no seu
                          arsenal.
                        </p>
                      </div>
                    )}
                  </div>

                  {decision && (
                    <div className="relative mt-2 hidden flex-wrap items-center gap-2 border-t border-border/60 pt-2 font-mono text-[10px] uppercase tracking-wider sm:flex">
                      <span className="text-muted-foreground">Decisão de comando:</span>
                      {chosen ? (
                        <span className="text-primary">{chosen.label}</span>
                      ) : (
                        <span className="animate-pulse text-destructive">
                          pendente — escolha antes de partir
                        </span>
                      )}
                    </div>
                  )}
                </div>

                <OperationMap
                  terrain={mission?.terrain ?? "Teatro"}
                  objective={mission?.objectiveText ?? "Cumpra a operação."}
                />
              </div>

              <div className="relative mt-2 hidden items-center gap-2 border-t border-border/60 pt-2 [@media(min-height:601px)_and_(max-width:1023px)]:flex">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="label-mono">Leitura da força</span>
                    <span
                      className={cn(
                        "font-mono text-[9px] font-bold tabular-nums",
                        force.score >= 70
                          ? "text-fact"
                          : force.score >= 50
                            ? "text-primary"
                            : "text-destructive",
                      )}
                    >
                      {force.score}/100 · {force.grade}
                    </span>
                  </div>
                  <div className="mt-1 h-1 overflow-hidden bg-muted">
                    <div
                      className={cn(
                        "h-full",
                        force.score >= 70
                          ? "bg-fact"
                          : force.score >= 50
                            ? "bg-primary"
                            : "bg-destructive",
                      )}
                      style={{ width: `${force.score}%` }}
                    />
                  </div>
                </div>
                <div className="shrink-0 border-l border-border/60 pl-2 text-right font-mono text-[9px] uppercase tracking-wider">
                  <p className="max-w-[110px] truncate text-muted-foreground">{chancellor.name}</p>
                  <p className="text-foreground">{deckSize}/8 cartas</p>
                  <Link to="/multiplayer" className="text-primary hover:underline">
                    1v1 · força {legacy.initialForce + legacy.startSovBonus}
                  </Link>
                </div>
              </div>
            </section>

            <aside className="hud-panel hud-corners hidden min-h-0 flex-col p-4 lg:flex [@media(max-height:560px)]:p-2.5">
              <div className="flex items-center justify-between gap-2">
                <p className="label-mono text-primary">Trilha da campanha</p>
                <span className="font-mono text-[10px] tabular-nums text-muted-foreground">
                  {completed}/{totalChapters}
                </span>
              </div>

              <ol className="mt-2 flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto pr-1">
                {acts.map((a) => {
                  const done = a.done === a.total;
                  const active = a.act === currentAct;
                  return (
                    <li key={a.act} className={cn("flex gap-2", !active && !done && "opacity-55")}>
                      <span
                        className={cn(
                          "mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center border",
                          done
                            ? "border-primary bg-primary text-primary-foreground"
                            : active
                              ? "border-primary text-primary"
                              : "border-border text-muted-foreground",
                        )}
                      >
                        {done ? (
                          <Check className="h-3 w-3" />
                        ) : active ? (
                          <Crosshair className="h-3 w-3" />
                        ) : (
                          <Lock className="h-2.5 w-2.5" />
                        )}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline justify-between gap-2">
                          <span
                            className={cn(
                              "truncate font-mono text-[10px] uppercase tracking-wider",
                              active ? "text-foreground" : "text-muted-foreground",
                            )}
                          >
                            {a.act}
                          </span>
                          <span className="shrink-0 font-mono text-[9px] tabular-nums text-muted-foreground">
                            {a.done}/{a.total}
                          </span>
                        </div>
                        <div className="mt-1 h-1 overflow-hidden bg-muted">
                          <div
                            className={cn(
                              "h-full transition-all",
                              done ? "bg-primary" : "bg-primary/60",
                            )}
                            style={{ width: `${(a.done / a.total) * 100}%` }}
                          />
                        </div>
                        {active && (
                          <p className="mt-0.5 font-mono text-[8px] uppercase tracking-wider text-primary">
                            Frente atual
                          </p>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ol>

              <div className="mt-2 border border-border/60 bg-background/30 p-2">
                <div className="flex items-center justify-between gap-2">
                  <p className="label-mono">Leitura da força</p>
                  <span
                    className={cn(
                      "font-mono text-[10px] font-bold tabular-nums",
                      force.score >= 70
                        ? "text-fact"
                        : force.score >= 50
                          ? "text-primary"
                          : "text-destructive",
                    )}
                  >
                    {force.score}/100 · {force.grade}
                  </span>
                </div>
                <div className="mt-1 h-1 overflow-hidden bg-muted">
                  <div
                    className={cn(
                      "h-full",
                      force.score >= 70
                        ? "bg-fact"
                        : force.score >= 50
                          ? "bg-primary"
                          : "bg-destructive",
                    )}
                    style={{ width: `${force.score}%` }}
                  />
                </div>
                <p className="mt-1 line-clamp-2 text-[10px] leading-snug text-muted-foreground">
                  {force.tip}
                </p>
              </div>

              <div className="mt-2 border-t border-border/60 pt-2">
                <p className="label-mono">Seu dispositivo</p>
                <div className="mt-1 flex items-center justify-between gap-2 font-mono text-[10px] uppercase tracking-wider">
                  <span className="truncate text-muted-foreground">{chancellor.name}</span>
                  <span className="shrink-0 text-foreground">{deckSize}/8 cartas</span>
                </div>
              </div>

              <div className="mt-2 border border-primary/40 bg-primary/5 p-2">
                <div className="flex items-center justify-between gap-2">
                  <p className="label-mono text-primary">Legado de guerra</p>
                  <span className="font-mono text-[9px] uppercase tracking-wider text-primary">
                    {legacy.rank.name}
                  </span>
                </div>
                <div className="mt-1 flex items-center justify-between font-mono text-[10px] uppercase tracking-wider">
                  <span className="text-muted-foreground">Força inicial</span>
                  <b className="text-foreground">{legacy.initialForce}</b>
                </div>
                <p className="text-right font-mono text-[9px] text-muted-foreground">
                  +{legacy.startSovBonus} Sov no 1v1
                </p>
                <div className="mt-1 h-1 overflow-hidden bg-muted">
                  <div
                    className="h-full bg-primary"
                    style={{ width: `${legacy.rank.progress}%` }}
                  />
                </div>
                <Link
                  to="/multiplayer"
                  className="mt-1.5 flex items-center justify-between gap-2 border border-primary/50 px-2 py-1 font-mono text-[9px] uppercase tracking-wider text-primary transition hover:bg-primary/10"
                >
                  Levar ao 1v1
                  <ChevronRight className="h-3 w-3" />
                </Link>
              </div>
            </aside>
          </div>
        )}

        {!(won || !currentMeta || !currentChapter) && (
          <div className="relative z-10 flex shrink-0 flex-col gap-1 border-t border-border/60 bg-background/75 px-1 py-2 backdrop-blur sm:flex-row sm:items-center sm:justify-between sm:px-0">
            <p className="hidden font-mono text-[9px] uppercase tracking-wider text-muted-foreground sm:block">
              Briefing e baralho na próxima tela
            </p>
            <button
              onClick={onLaunch}
              className="btn-shine group/cta flex w-full items-center justify-center gap-2 bg-primary px-6 py-2.5 font-mono text-[11px] font-bold uppercase tracking-[0.2em] text-primary-foreground shadow-brass transition hover:brightness-110 sm:w-auto [@media(max-height:560px)]:py-1.5"
            >
              {decision && !chosen ? "Tomar a decisão" : "Iniciar operação"}
              <ChevronRight className="h-4 w-4 transition group-hover/cta:translate-x-0.5" />
            </button>
          </div>
        )}

        <p className="hidden shrink-0 text-center font-mono text-[9px] uppercase tracking-[0.18em] text-muted-foreground sm:block [@media(max-height:420px)]:hidden">
          Cada vitória libera a próxima operação. A derrota mantém a frente atual.
        </p>
      </div>
    </>
  );
}

function OperationMap({ terrain, objective }: { terrain: string; objective: string }) {
  return (
    <div className="relative block min-h-[150px] overflow-hidden border border-border/60 bg-[radial-gradient(ellipse_at_60%_40%,oklch(0.24_0.02_120/0.55),oklch(0.13_0.012_120/0.8))] [@media(max-height:560px)]:hidden md:h-full">
      <svg viewBox="0 0 400 180" className="absolute inset-0 h-full w-full" aria-hidden>
        <defs>
          <pattern id="op-grid" width="20" height="20" patternUnits="userSpaceOnUse">
            <path d="M20 0H0V20" fill="none" stroke="oklch(1 0 0 / 0.06)" strokeWidth="0.5" />
          </pattern>
          <radialGradient id="op-glow" cx="0.88" cy="0.22" r="0.45">
            <stop offset="0%" stopColor="var(--primary)" stopOpacity="0.32" />
            <stop offset="100%" stopColor="var(--primary)" stopOpacity="0" />
          </radialGradient>
        </defs>
        <rect width="400" height="180" fill="url(#op-grid)" />
        <rect width="400" height="180" fill="url(#op-glow)" />
        <g opacity="0.5">
          <circle cx="358" cy="42" r="42" fill="none" stroke="var(--primary)" strokeOpacity="0.18" />
          <circle cx="358" cy="42" r="26" fill="none" stroke="var(--primary)" strokeOpacity="0.14" />
          <g className="animate-radar" style={{ transformOrigin: "358px 42px" }}>
            <path d="M358 42 L358 4 A38 38 0 0 1 392 22 Z" fill="var(--primary)" fillOpacity="0.12" />
          </g>
        </g>
        <path
          d="M-10 142 Q70 120 120 132 T240 118 T410 100"
          fill="none"
          stroke="oklch(1 0 0 / 0.08)"
          strokeWidth="1"
        />
        <path
          d="M-10 96 Q80 82 150 92 T300 72 T410 80"
          fill="none"
          stroke="oklch(1 0 0 / 0.06)"
          strokeWidth="1"
        />
        <path
          d="M40 138 C110 128 128 78 210 82 S310 100 358 42"
          fill="none"
          stroke="var(--primary)"
          strokeWidth="1.6"
          strokeDasharray="5 5"
          opacity="0.85"
          className="animate-dash"
        />
        <rect
          x="28"
          y="128"
          width="26"
          height="20"
          fill="oklch(0.2 0.01 120)"
          stroke="var(--primary)"
          strokeWidth="1"
        />
        <path d="M28 128 L41 118 L54 128" fill="none" stroke="var(--primary)" strokeWidth="1" />
        <circle cx="210" cy="82" r="3" fill="var(--fact)" />
        <circle
          cx="210"
          cy="82"
          r="7"
          fill="none"
          stroke="var(--fact)"
          strokeWidth="0.8"
          opacity="0.5"
        />
        <circle
          cx="358"
          cy="42"
          r="15"
          fill="none"
          stroke="var(--primary)"
          strokeWidth="1.2"
          opacity="0.7"
        />
        <circle cx="358" cy="42" r="6" fill="var(--primary)" className="animate-pulse" />
        <text
          x="28"
          y="164"
          fill="oklch(1 0 0 / 0.55)"
          fontSize="7"
          fontFamily="monospace"
          letterSpacing="1"
        >
          BASE
        </text>
        <text
          x="320"
          y="22"
          fill="var(--primary)"
          fontSize="7"
          fontFamily="monospace"
          letterSpacing="1"
        >
          OBJETIVO
        </text>
      </svg>
      <div className="absolute left-2 top-2 border border-border/60 bg-background/70 px-1.5 py-0.5 font-mono text-[8px] uppercase tracking-[0.18em] text-muted-foreground">
        Setor · {terrain}
      </div>
      <div className="absolute inset-x-2 bottom-2 flex items-end justify-between gap-2">
        <p
          title={objective}
          className="border-l-2 border-primary/70 pl-2 font-mono text-[9px] uppercase leading-snug tracking-wider text-foreground/80"
        >
          Rota de avanço · alvo prioritário
        </p>
        <span className="shrink-0 font-mono text-[8px] uppercase tracking-[0.18em] text-primary">
          Esquema tático
        </span>
      </div>
      <div className="scanlines pointer-events-none absolute inset-0 opacity-20" />
    </div>
  );
}

function InfoChip({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <span className="flex items-center gap-1 border border-border/70 bg-background/30 px-2 py-1 font-mono text-[9px] uppercase tracking-wider text-muted-foreground">
      {icon}
      {children}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Briefing de operação — a tela onde o jogador vê o capítulo, escolhe as 8 cartas
// daquela batalha e (opcionalmente) abre a Coleção. Tudo numa tela só, sem rolagem:
// o texto fica limitado em altura e a grade de cartas rola dentro do próprio painel.
// ---------------------------------------------------------------------------
function CampaignBriefing({
  chapterTitle,
  act,
  number,
  terrain,
  durationMin,
  difficulty,
  intro,
  objective,
  enemyDoctrine,
  owned,
  deck,
  onChangeDeck,
  onOpenCollection,
  onSaveDeck,
  savedDeck,
  onStart,
  onBack,
}: {
  chapterTitle: string;
  act: string;
  number: number;
  terrain: string;
  durationMin: number;
  difficulty: string;
  intro: string;
  objective: string;
  enemyDoctrine: string;
  owned: string[];
  deck: string[];
  onChangeDeck: (cards: string[]) => void;
  onOpenCollection: () => void;
  onSaveDeck: () => void;
  savedDeck: string[];
  onStart: () => void;
  onBack: () => void;
}) {
  const full = deck.length === 8;
  const remaining = 8 - deck.length;
  const toggle = (id: string) => {
    if (deck.includes(id)) onChangeDeck(deck.filter((c) => c !== id));
    else if (deck.length < 8) onChangeDeck([...deck, id]);
  };
  const removeAt = (index: number) => onChangeDeck(deck.filter((_, i) => i !== index));
  const dirty = deck.length !== savedDeck.length || deck.some((c, i) => savedDeck[i] !== c);
  const deckCost = deck.reduce((sum, id) => sum + cardById(id).cost, 0);
  const composition = deck.reduce<Record<string, number>>((acc, id) => {
    const cat = cardById(id).category;
    acc[cat] = (acc[cat] ?? 0) + 1;
    return acc;
  }, {});
  const report = analyzeForce(deck, terrain, enemyDoctrine);
  const readinessTone =
    report.score >= 70 ? "text-fact" : report.score >= 50 ? "text-primary" : "text-destructive";
  const readinessBar =
    report.score >= 70 ? "bg-fact" : report.score >= 50 ? "bg-primary" : "bg-destructive";
  const facts = [
    { label: "Terreno", value: terrain },
    { label: "Duração", value: `${durationMin} min` },
    { label: "Dificuldade", value: difficulty },
  ];

  return (
    <>
      <CampaignBackdrop />
      <div className="relative z-10 h-full overflow-y-auto overflow-x-hidden">
        <div className="mx-auto flex min-h-full w-full max-w-7xl flex-col gap-4 px-4 pb-32 pt-4 sm:px-6 lg:gap-5 lg:px-8 lg:pb-28">
          <header className="flex flex-nowrap items-center justify-between gap-3 border-b border-border/70 pb-3">
            <button
              onClick={onBack}
              className="group inline-flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground transition hover:text-primary"
            >
              <ArrowLeft className="h-3.5 w-3.5 transition group-hover:-translate-x-0.5" />
              Mesa de operações
            </button>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[9px] uppercase tracking-[0.18em] text-muted-foreground">
              <span className="hidden sm:inline">{act}</span>
              <span className="text-primary max-sm:hidden">Capítulo {number}</span>
              <span
                className={cn(
                  "flex items-center gap-1.5 border px-2 py-1",
                  full ? "border-fact/50 text-fact" : "border-destructive/50 text-destructive",
                )}
              >
                <span
                  className={cn("h-1.5 w-1.5 rounded-full", full ? "bg-fact" : "bg-destructive")}
                />
                {full ? "força pronta" : `faltam ${remaining}`}
              </span>
            </div>
          </header>

          <div className="grid gap-4 lg:grid-cols-[minmax(0,1.35fr)_minmax(340px,0.65fr)] lg:items-start lg:gap-5">
            <section className="animate-page relative order-1 overflow-hidden border border-[#1c1a14] bg-[#d8cfb8] text-[#1c1a14] shadow-[10px_10px_0_rgba(0,0,0,0.28)] lg:col-start-1 lg:row-start-1 lg:flex lg:flex-col lg:-rotate-[0.35deg]">
              <div
                aria-hidden
                className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_20%_0%,rgba(255,255,255,0.5),transparent_55%)]"
              />
              <div
                aria-hidden
                className="pointer-events-none absolute inset-0 bg-[repeating-linear-gradient(0deg,rgba(28,26,20,0.045)_0_1px,transparent_1px_4px)]"
              />
              <div className="absolute right-5 top-14 hidden rotate-[-7deg] border-4 border-double border-[#6b1f1f]/60 px-3 py-1 font-mono text-[10px] font-bold uppercase tracking-[0.3em] text-[#6b1f1f]/60 sm:block">
                Confidencial
              </div>
              <div
                aria-hidden
                className="pointer-events-none absolute bottom-6 right-6 hidden h-16 w-16 rotate-[-9deg] items-center justify-center rounded-full border-2 border-[#6b1f1f]/45 bg-[#6b1f1f]/10 text-center font-mono text-[7px] font-bold uppercase leading-tight tracking-[0.14em] text-[#6b1f1f]/60 sm:flex"
              >
                <span className="absolute inset-1 rounded-full border border-[#6b1f1f]/35" />
                Arquivo
                <br />
                FEB
              </div>

              <div className="relative flex flex-1 flex-col p-4 sm:p-7 lg:p-8">
                <div className="flex items-center justify-between gap-3 border-b border-[#1c1a14]/30 pb-2.5 font-mono text-[9px] uppercase tracking-[0.22em]">
                  <span>Ficha de operação</span>
                  <span>
                    {String(number).padStart(2, "0")} / {totalChapters}
                  </span>
                </div>

                <div className="mt-4 grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start">
                  <div>
                    <p className="font-mono text-[9px] uppercase tracking-[0.24em] text-[#6b1f1f]">
                      {act}
                    </p>
                    <h2 className="mt-1 max-w-[11ch] font-display text-[clamp(3.6rem,8.5vw,7.5rem)] font-black uppercase leading-[0.76] tracking-[-0.03em]">
                      {chapterTitle}
                    </h2>
                  </div>
                  <div className="hidden select-none font-display text-[7rem] font-black leading-none text-[#1c1a14]/10 sm:block">
                    {String(number).padStart(2, "0")}
                  </div>
                </div>

                <p className="mt-4 max-w-2xl border-l-2 border-[#6b1f1f]/50 pl-3 font-serif text-[15px] italic leading-relaxed text-[#2b271d] first-letter:float-left first-letter:mr-2 first-letter:font-display first-letter:text-5xl first-letter:leading-[0.8] first-letter:text-[#6b1f1f] sm:text-base">
                  {intro}
                </p>

                {objective && (
                  <div className="mt-4 flex items-start gap-2 border-y border-[#1c1a14]/25 py-2.5">
                    <Target className="mt-0.5 h-4 w-4 shrink-0 text-[#6b1f1f]" />
                    <div>
                      <p className="font-mono text-[8px] uppercase tracking-[0.22em] text-[#6b1f1f]">
                        Objetivo
                      </p>
                      <p className="mt-0.5 font-mono text-[11px] uppercase leading-snug tracking-wider">
                        {objective}
                      </p>
                    </div>
                  </div>
                )}

                <div className="mt-4 grid grid-cols-3 gap-px border border-[#1c1a14]/25 bg-[#1c1a14]/25">
                  {facts.map((fact) => (
                    <div key={fact.label} className="bg-[#d8cfb8] px-2.5 py-2">
                      <p className="font-mono text-[7px] uppercase tracking-[0.22em] text-[#6b1f1f]">
                        {fact.label}
                      </p>
                      <p className="mt-0.5 truncate font-mono text-[10px] uppercase tracking-wider">
                        {fact.value}
                      </p>
                    </div>
                  ))}
                </div>

                <div className="mt-4 flex items-start gap-2 border-l-2 border-[#6b1f1f] pl-3">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#6b1f1f]" />
                  <div>
                    <p className="font-mono text-[8px] uppercase tracking-[0.22em] text-[#6b1f1f]">
                      Doutrina inimiga
                    </p>
                    <p className="mt-0.5 font-display text-xl font-bold uppercase leading-tight">
                      {enemyDoctrine}
                    </p>
                  </div>
                </div>

                <div className="mt-auto pt-5 [@media(max-height:960px)]:hidden">
                  <p className="font-mono text-[8px] uppercase tracking-[0.22em] text-[#6b1f1f]">
                    Como funciona
                  </p>
                  <div className="mt-2 grid grid-cols-3 gap-2 border-t border-[#1c1a14]/25 pt-2">
                    {["Escolha 8 cartas", "Monte a base no mapa", "Cumpra o objetivo"].map(
                      (step, i) => (
                        <div
                          key={step}
                          className="border-l border-[#1c1a14]/20 pl-2 first:border-l-0 first:pl-0"
                        >
                          <span className="font-display text-xl font-black leading-none text-[#6b1f1f]/70">
                            0{i + 1}
                          </span>
                          <p className="mt-0.5 font-mono text-[8px] uppercase leading-snug tracking-wider">
                            {step}
                          </p>
                        </div>
                      ),
                    )}
                  </div>
                  <p className="mt-3 font-mono text-[8px] uppercase tracking-[0.24em] text-[#1c1a14]/40">
                    Sovereign · dossiê de campo · operação {String(number).padStart(2, "0")}
                  </p>
                </div>
              </div>
            </section>

            <section className="order-2 min-w-0 lg:order-3 lg:col-span-2 lg:col-start-1 lg:row-start-2">
              <div className="flex flex-wrap items-end justify-between gap-2 border-b border-border/70 pb-2">
                <div>
                  <p className="label-mono text-primary">Arsenal disponível</p>
                  <h3 className="font-display text-2xl font-black uppercase leading-none">
                    Cartas desta operação
                  </h3>
                </div>
                <div className="flex items-center gap-3 font-mono text-[9px] uppercase tracking-wider text-muted-foreground">
                  <span>{owned.length} disponíveis</span>
                  <span
                    className={cn("flex items-center gap-1.5", full ? "text-fact" : "text-primary")}
                  >
                    <span
                      className={cn("h-1.5 w-1.5 rounded-full", full ? "bg-fact" : "bg-primary")}
                    />
                    {deck.length}/8 selecionadas
                  </span>
                </div>
              </div>

              <div className="-mx-4 mt-3 flex snap-x gap-2 overflow-x-auto px-4 pb-2 sm:mx-0 sm:grid sm:grid-cols-3 sm:overflow-visible sm:px-0 md:grid-cols-4 lg:grid-cols-6 xl:grid-cols-11">
                {owned.map((id) => {
                  const card = cardById(id);
                  const on = deck.includes(id);
                  const order = deck.indexOf(id) + 1;
                  return (
                    <button
                      key={id}
                      onClick={() => toggle(id)}
                      aria-pressed={on}
                      aria-label={`${card.name}${on ? `, posição ${order}` : ""}`}
                      className={cn(
                        "group relative flex min-h-[132px] w-[104px] shrink-0 snap-start flex-col overflow-hidden border text-left transition duration-200 sm:w-auto",
                        on
                          ? "border-primary bg-card shadow-brass"
                          : "border-border/80 bg-card/70 hover:-translate-y-0.5 hover:border-primary/60",
                        !on && full && "opacity-45 saturate-50",
                      )}
                    >
                      <span
                        aria-hidden
                        className={cn("h-[3px] w-full", CATEGORY_BAR[card.category] ?? "bg-border")}
                      />
                      <span className="flex items-center justify-between gap-1 px-2 pt-1.5">
                        <span className="flex min-w-0 items-center gap-1">
                          {on && (
                            <span className="bg-primary px-1 font-mono text-[8px] font-bold text-primary-foreground">
                              {String(order).padStart(2, "0")}
                            </span>
                          )}
                          <span className="truncate font-mono text-[8px] uppercase tracking-wider text-muted-foreground">
                            {card.short}
                          </span>
                        </span>
                        <span
                          className={cn(
                            "flex h-5 min-w-5 items-center justify-center px-1 font-mono text-[9px] font-bold",
                            on
                              ? "bg-primary text-primary-foreground"
                              : "bg-muted text-muted-foreground",
                          )}
                        >
                          {card.cost}
                        </span>
                      </span>
                      <span className="relative flex flex-1 items-center justify-center py-1">
                        <CardArt
                          category={card.category}
                          className={cn(
                            "h-11 w-11 transition duration-200 group-hover:scale-110",
                            CATEGORY_TEXT[card.category] ?? "text-foreground",
                          )}
                        />
                      </span>
                      <span className="px-2 pb-2">
                        <span className="line-clamp-2 block font-display text-[11px] font-bold uppercase leading-[1.1]">
                          {card.name}
                        </span>
                        <span className="mt-0.5 block truncate font-mono text-[7px] uppercase tracking-[0.16em] text-muted-foreground">
                          {card.category}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
              <p className="mt-1 font-mono text-[8px] uppercase tracking-[0.18em] text-muted-foreground sm:hidden">
                Deslize para ver o arsenal · toque para selecionar
              </p>
            </section>

            <aside className="order-3 flex flex-col border border-border/80 bg-background/85 backdrop-blur lg:order-2 lg:col-start-2 lg:row-start-1">
              <div className="flex items-start justify-between gap-3 border-b border-border/70 px-4 py-3">
                <div>
                  <p className="font-mono text-[8px] uppercase tracking-[0.22em] text-primary">
                    Quadro de força
                  </p>
                  <p className="mt-0.5 font-display text-2xl font-black uppercase leading-none">
                    {full ? "Pronta para lançar" : "Monte a força"}
                  </p>
                </div>
                <p
                  className={cn(
                    "font-display text-4xl font-black leading-none",
                    full ? "text-fact" : "text-primary",
                  )}
                >
                  {deck.length}
                  <span className="text-sm text-muted-foreground">/8</span>
                </p>
              </div>

              <div className="border-b border-border/70 p-4 [@media(max-height:960px)]:hidden">
                <div className="flex items-center justify-between gap-2">
                  <p className="label-mono text-[9px]">Sequência de lançamento</p>
                  <span className="font-mono text-[9px] uppercase tracking-wider text-muted-foreground">
                    custo {deckCost}
                  </span>
                </div>
                <div className="mt-2 grid grid-cols-4 gap-1.5">
                  {Array.from({ length: 8 }).map((_, i) => {
                    const id = deck[i];
                    const card = id ? cardById(id) : null;
                    return (
                      <button
                        key={i}
                        type="button"
                        disabled={!card}
                        onClick={() => removeAt(i)}
                        aria-label={
                          card
                            ? `Remover ${card.name} da posição ${i + 1}`
                            : `Posição ${i + 1} vazia`
                        }
                        className={cn(
                          "group relative flex min-h-[58px] flex-col items-center justify-center gap-0.5 border px-1 py-1 text-center transition",
                          card
                            ? "border-primary/50 bg-primary/5 hover:border-primary hover:bg-primary/10"
                            : "border-dashed border-border/60 text-muted-foreground/40",
                        )}
                      >
                        <span className="font-mono text-[8px] text-muted-foreground">
                          {String(i + 1).padStart(2, "0")}
                        </span>
                        {card ? (
                          <>
                            <CardArt
                              category={card.category}
                              className={cn(
                                "h-4 w-4",
                                CATEGORY_TEXT[card.category] ?? "text-primary",
                              )}
                            />
                            <span className="w-full truncate font-mono text-[8px] uppercase tracking-wider text-foreground">
                              {card.short}
                            </span>
                          </>
                        ) : (
                          <span className="font-mono text-[14px] leading-none">·</span>
                        )}
                      </button>
                    );
                  })}
                </div>
                <p className="mt-1.5 font-mono text-[8px] uppercase tracking-[0.16em] text-muted-foreground">
                  {deck.length > 0
                    ? "Clique em um slot para remover"
                    : "Toque no arsenal para montar"}
                </p>
              </div>

              <div className="border-b border-border/70 p-4">
                <div className="flex items-end justify-between gap-2">
                  <div>
                    <p className="label-mono text-[9px]">Prontidão da força</p>
                    <p
                      className={cn("font-display text-4xl font-black leading-none", readinessTone)}
                    >
                      {report.score}
                      <span className="text-sm text-muted-foreground">/100</span>
                    </p>
                  </div>
                  <span
                    className={cn(
                      "border px-2 py-1 font-mono text-[9px] uppercase tracking-wider",
                      report.score >= 70
                        ? "border-fact/60 text-fact"
                        : report.score >= 50
                          ? "border-primary/60 text-primary"
                          : "border-destructive/60 text-destructive",
                    )}
                  >
                    {report.grade}
                  </span>
                </div>
                <div className="mt-2 flex gap-1">
                  {Array.from({ length: 10 }).map((_, i) => (
                    <span
                      key={i}
                      className={cn(
                        "h-1.5 flex-1",
                        i < Math.round(report.score / 10) ? readinessBar : "bg-muted",
                      )}
                    />
                  ))}
                </div>
                <p className="mt-2 font-serif text-[12px] italic leading-snug text-muted-foreground">
                  {report.tip}
                </p>
                <div className="mt-2 flex flex-wrap gap-1">
                  {report.strengths.slice(0, 3).map((s) => (
                    <span
                      key={s}
                      className="inline-flex items-center gap-1 border border-fact/50 px-1.5 py-0.5 font-mono text-[8px] uppercase tracking-wider text-fact"
                    >
                      <Check className="h-2.5 w-2.5" />
                      {s}
                    </span>
                  ))}
                  {report.missing.slice(0, 3).map((s) => (
                    <span
                      key={s}
                      className="inline-flex items-center gap-1 border border-destructive/50 px-1.5 py-0.5 font-mono text-[8px] uppercase tracking-wider text-destructive"
                    >
                      <AlertTriangle className="h-2.5 w-2.5" />
                      {s}
                    </span>
                  ))}
                </div>
                <button
                  onClick={() =>
                    onChangeDeck(
                      suggestForce(owned.length > 0 ? owned : deck, terrain, enemyDoctrine),
                    )
                  }
                  className="mt-2 w-full border border-primary/60 px-2 py-1.5 font-mono text-[9px] uppercase tracking-[0.16em] text-primary transition hover:bg-accent"
                >
                  Sugerir força para esta missão
                </button>
              </div>

              <div className="p-4">
                <div className="flex items-center justify-between gap-2">
                  <p className="label-mono text-[9px]">Composição</p>
                  <span className="font-mono text-[9px] uppercase tracking-wider text-muted-foreground">
                    custo {deckCost}
                  </span>
                </div>
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {Object.entries(composition).map(([cat, n]) => (
                    <span
                      key={cat}
                      className={cn(
                        "border px-1.5 py-0.5 font-mono text-[8px] uppercase tracking-wider",
                        CATEGORY_TONE[cat] ?? "border-border text-muted-foreground",
                      )}
                    >
                      {n}× {cat}
                    </span>
                  ))}
                  {deck.length === 0 && (
                    <span className="font-mono text-[10px] text-muted-foreground">
                      Nenhuma carta selecionada.
                    </span>
                  )}
                </div>
                <div className="mt-3 grid grid-cols-2 gap-2">
                  <button
                    onClick={onOpenCollection}
                    className="border border-border px-2 py-2 font-mono text-[9px] uppercase tracking-[0.16em] text-muted-foreground transition hover:border-primary hover:text-primary"
                  >
                    Coleção ›
                  </button>
                  <button
                    disabled={!dirty || !full}
                    onClick={onSaveDeck}
                    className={cn(
                      "border px-2 py-2 font-mono text-[9px] uppercase tracking-[0.16em] transition",
                      dirty && full
                        ? "border-primary text-primary hover:bg-accent"
                        : "cursor-not-allowed border-border text-muted-foreground/50",
                    )}
                  >
                    Salvar baralho
                  </button>
                </div>
              </div>
            </aside>
          </div>
        </div>

        <div className="fixed inset-x-0 bottom-0 z-40 border-t border-primary/30 bg-background/95 backdrop-blur">
          <div className="mx-auto flex w-full max-w-7xl items-center gap-3 px-4 py-3 sm:px-6 lg:px-8">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <p className="font-mono text-[8px] uppercase tracking-[0.22em] text-muted-foreground">
                  <span className="sm:hidden">Força</span>
                  <span className="hidden sm:inline">Força de lançamento</span>
                </p>
                {dirty && full && (
                  <span className="hidden font-mono text-[8px] uppercase tracking-wider text-primary sm:inline">
                    não salva
                  </span>
                )}
              </div>
              <div className="mt-0.5 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                <p
                  className={cn(
                    "font-display text-2xl font-black leading-none",
                    full ? "text-fact" : "text-primary",
                  )}
                >
                  {deck.length}
                  <span className="text-sm text-muted-foreground">/8</span>
                </p>
                <p className="truncate font-mono text-[9px] uppercase tracking-wider text-muted-foreground">
                  custo {deckCost}
                  <span className="hidden sm:inline">
                    {" · "}
                    {Object.entries(composition)
                      .map(([cat, n]) => `${n}× ${cat}`)
                      .join(" · ") || "sem cartas"}
                  </span>
                </p>
              </div>
            </div>
            <button
              onClick={onBack}
              className="hidden border border-border px-3 py-2 font-mono text-[9px] uppercase tracking-[0.18em] text-muted-foreground transition hover:text-foreground sm:inline-flex"
            >
              Voltar
            </button>
            <button
              disabled={!full}
              onClick={onStart}
              className={cn(
                "inline-flex items-center gap-2 px-5 py-3 font-mono text-xs uppercase tracking-[0.2em] transition sm:px-6",
                full
                  ? "btn-shine bg-primary text-primary-foreground shadow-brass hover:brightness-110"
                  : "cursor-not-allowed border border-border text-muted-foreground",
              )}
            >
              Iniciar operação
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>
    </>
  );
}
