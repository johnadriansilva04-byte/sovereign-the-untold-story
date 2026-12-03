import { useMemo, useState } from "react";

import { cn } from "@/lib/utils";
import { GameShell } from "@/components/game/shell";
import { CampaignBackdrop } from "@/components/campaign/CampaignBackdrop";
import { StoryBook, type StoryPage } from "@/components/campaign/StoryBook";
import { CardFace } from "@/components/campaign/CardFace";
import { CardArt } from "@/components/battle/CardArt";
import { DecisionCard } from "@/components/campaign/DecisionCard";
import { ChancellorScreen } from "@/components/campaign/ChancellorScreen";
import { BattleScreen } from "@/components/battle/BattleScreen";
import { ForceReadiness } from "@/components/battle/ForceReadiness";
import { CollectionScreen } from "@/components/progress/CollectionScreen";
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
import { accessoryById, difficultyById, techById } from "@/game/progress/catalog";
import type { Reward } from "@/game/progress/catalog";
import { allCards, cardById } from "@/game/battle/catalog";
import {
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

  // PRIMEIRA ENTRADA NA CAMPANHA: o jogador monta o próprio chanceler antes de comandar.
  if (!profile.chancellor?.created && view.kind !== "chanceler") {
    return <ChancellorScreen mode="create" onExit={() => setView({ kind: "overview" })} />;
  }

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
          enemyDoctrine={mission?.enemyCountry.doctrine ?? ""}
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
          <CardUnlockScreen
            cards={newCards}
            chapterLabel={`${chapter?.act ?? ""} · Capítulo ${meta.number}`}
            onNext={afterCards}
          />
        </GameShell>
      );
    }

    if (view.kind === "levelUp") {
      return (
        <GameShell full>
          <LevelUpScreen levelUps={levelUps} onNext={toStory} />
        </GameShell>
      );
    }

    return (
      <GameShell full>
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
              onClick={() => (nextMeta ? enterChapter(nextMeta.id) : setView({ kind: "overview" }))}
              className="bg-primary px-8 py-3 font-mono text-sm uppercase tracking-[0.2em] text-primary-foreground shadow-brass transition hover:brightness-110"
            >
              {won
                ? nextChapter
                  ? `Próxima missão · ${nextChapter.title}`
                  : "Concluir campanha"
                : "Tentar de novo"}
            </button>
          </div>
        </StoryBook>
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
    <div className="mx-auto flex h-full w-full max-w-3xl flex-col items-center justify-center gap-4 px-4 py-4 text-center [@media(max-height:560px)]:gap-2 [@media(max-height:560px)]:py-1">
      <p className="label-mono text-primary">{chapterLabel}</p>

      <div
        className={cn(
          "animate-verdict flex flex-col items-center gap-2",
          !won && !draw && "animate-verdict-shake",
        )}
      >
        <h1
          className={cn(
            "font-display text-7xl font-black uppercase leading-none sm:text-8xl [@media(max-height:560px)]:text-5xl",
            tone,
          )}
        >
          {headline}
        </h1>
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
    <div className="mx-auto flex h-full w-full max-w-3xl flex-col items-center justify-center gap-5 px-4 py-4 text-center [@media(max-height:560px)]:gap-2">
      <div className="animate-rise">
        <p className="label-mono text-primary">{chapterLabel}</p>
        <p className="mt-1 font-display text-4xl font-black uppercase leading-none text-fact [@media(max-height:560px)]:text-2xl">
          {cards.length > 1 ? "Cartas desbloqueadas" : "Carta desbloqueada"}
        </p>
        <p className="mt-1 font-serif text-sm italic text-foreground/80">
          Reforço incorporado ao seu arsenal.
        </p>
      </div>

      <div className="flex flex-wrap items-start justify-center gap-4">
        {cards.map((id) => (
          <CardFace key={id} cardId={id} level={1} />
        ))}
      </div>

      <button
        onClick={onNext}
        className="bg-primary px-8 py-3 font-mono text-sm uppercase tracking-[0.2em] text-primary-foreground shadow-brass transition hover:brightness-110 [@media(max-height:560px)]:py-2"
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
    <div className="mx-auto flex h-full w-full max-w-3xl flex-col items-center justify-center gap-5 px-4 py-4 text-center [@media(max-height:560px)]:gap-2">
      <div className="animate-level-burst">
        <p className="label-mono text-primary">Promoção de campo</p>
        <p className="mt-1 font-display text-4xl font-black uppercase leading-none [@media(max-height:560px)]:text-2xl">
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
        className="bg-primary px-8 py-3 font-mono text-sm uppercase tracking-[0.2em] text-primary-foreground shadow-brass transition hover:brightness-110 [@media(max-height:560px)]:py-2"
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
  const completed = chapterMeta.filter(
    (m) => profile.chapters[m.id]?.status === "concluido",
  ).length;
  const pct = Math.round((completed / totalChapters) * 100);

  const currentChapter = currentMeta ? chapters.find((c) => c.id === currentMeta.id) : null;
  const mission = currentMeta ? missionById(currentMeta.missionId) : null;
  const won = completed === totalChapters;
  const decision = currentMeta ? decisionFor(currentMeta.id) : undefined;
  const chosen = currentMeta
    ? decisionOption(currentMeta.id, profile.decisions[currentMeta.id] ?? "")
    : undefined;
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

  return (
    <>
      <CampaignBackdrop />

      <div className="relative z-10 mx-auto flex h-full w-full max-w-6xl flex-col justify-center gap-4 px-4 py-4 [@media(max-height:560px)]:gap-1.5 [@media(max-height:560px)]:py-1">
        {/* Progresso da guerra */}
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
          <div className="flex items-baseline gap-3">
            <span className="font-display text-4xl font-black leading-none [@media(max-height:560px)]:text-2xl">
              {completed}
              <span className="text-muted-foreground">/{totalChapters}</span>
            </span>
            <div className="h-3 w-52 overflow-hidden border border-border bg-muted [@media(max-height:560px)]:w-40">
              <div className="h-full bg-primary transition-all" style={{ width: `${pct}%` }} />
            </div>
            <span className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
              operações cumpridas
            </span>
          </div>
          <div className="ml-auto flex flex-wrap items-center gap-x-5 gap-y-1 font-mono text-[11px] text-muted-foreground">
            <span>
              SOVEREIGNS <b className="text-foreground">{profile.sovereigns}</b>
            </span>
            <span>
              PESQUISA <b className="text-foreground">{profile.research}</b>
            </span>
            <button
              onClick={onOpenChancellor}
              className="border border-border px-3 py-1 font-mono text-[10px] uppercase tracking-[0.18em] text-muted-foreground transition hover:border-primary hover:text-primary"
            >
              Chanceler ›
            </button>
            <button
              onClick={onOpenCollection}
              className="border border-border px-3 py-1 font-mono text-[10px] uppercase tracking-[0.18em] text-muted-foreground transition hover:border-primary hover:text-primary"
            >
              Coleção & baralho ›
            </button>
          </div>
        </div>

        {won || !currentMeta || !currentChapter ? (
          <div className="hud-panel hud-corners p-8 text-center">
            <p className="label-mono text-primary">Campanha concluída</p>
            <p className="mt-2 font-display text-4xl font-black uppercase">A guerra foi vencida</p>
            <p className="mt-2 text-sm text-muted-foreground">
              Todas as operações foram cumpridas. O teatro segue disponível no Multiplayer.
            </p>
          </div>
        ) : (
          <div className="grid items-stretch gap-3 lg:grid-cols-[1.45fr_1fr]">
            <button
              onClick={onLaunch}
              className="hud-panel hud-corners group flex flex-col items-start gap-3 border-primary/60 p-6 text-left transition hover:border-primary [@media(max-height:560px)]:gap-1 [@media(max-height:560px)]:p-2.5"
            >
              <div className="flex w-full items-center justify-between">
                <span className="label-mono text-primary">
                  {currentChapter.act} · Capítulo {currentMeta.number}
                </span>
                <span className="border border-border px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                  {difficultyById(currentMeta.difficulty).name}
                </span>
              </div>
              <span className="font-display text-5xl font-black uppercase leading-[0.9] sm:text-6xl [@media(max-height:560px)]:text-2xl">
                {currentChapter.title}
              </span>
              <span className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
                {mission?.terrain} · {Math.round((mission?.duration ?? 0) / 60)} min
              </span>
              <span className="line-clamp-3 max-w-2xl shrink-0 font-serif text-sm italic leading-relaxed text-foreground/85">
                {currentMeta.intro}
              </span>
              <span className="w-full border-t border-border/60 pt-3">
                <span className="label-mono">Briefing</span>
                <span className="mt-1 block max-w-2xl text-sm leading-relaxed text-foreground/80">
                  {mission?.brief ?? "Cumpra a operação para abrir o próximo capítulo."}
                </span>
              </span>
              {decision && (
                <span className="flex flex-wrap items-center gap-2 border-t border-border/60 pt-3 font-mono text-[10px] uppercase tracking-wider">
                  <span className="text-muted-foreground">Decisão de comando:</span>
                  {chosen ? (
                    <span className="text-primary">{chosen.label}</span>
                  ) : (
                    <span className="text-destructive">pendente — escolha antes de partir</span>
                  )}
                </span>
              )}
              <span className="mt-auto bg-primary px-8 py-3 font-mono text-sm uppercase tracking-[0.2em] text-primary-foreground shadow-brass transition group-hover:brightness-110">
                {decision && !chosen ? "Tomar a decisão" : "Iniciar operação"}
              </span>
            </button>

            {/* DOSSIÊ: o que esperar da operação, sem abrir outra tela. */}
            <aside className="hud-panel hud-corners flex flex-col gap-3 p-5 [@media(max-height:560px)]:gap-1.5 [@media(max-height:560px)]:p-2.5">
              <div className="flex items-center justify-between">
                <p className="label-mono text-primary">Dossiê da operação</p>
                <span className="font-mono text-[10px] text-muted-foreground">
                  #{String(currentMeta.number).padStart(2, "0")}
                </span>
              </div>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-2 border-y border-border/60 py-3 font-mono text-[10px] uppercase tracking-wider">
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
                <div>
                  <dt className="text-muted-foreground">Adversário</dt>
                  <dd className="mt-0.5 text-foreground">{mission?.enemyCountry.name ?? "—"}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Doutrina</dt>
                  <dd className="mt-0.5 text-foreground">
                    {mission?.enemyCountry.doctrine ?? "—"}
                  </dd>
                </div>
              </dl>
              <div>
                <p className="label-mono">Objetivo tático</p>
                <p className="mt-1 text-sm leading-snug text-foreground/85">
                  {mission?.objectiveText ?? "Cumpra a missão."}
                </p>
              </div>
              {mission?.missionNote && (
                <p className="border-l-2 border-primary/70 pl-3 font-serif text-[13px] italic leading-snug text-muted-foreground">
                  “{mission.missionNote}”
                </p>
              )}
              {rewardBits.length > 0 && (
                <div className="border-t border-border/60 pt-3">
                  <p className="label-mono">Recompensa da operação</p>
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {rewardBits.map((r) => (
                      <span
                        key={r}
                        className="border border-primary/40 px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-wider text-primary"
                      >
                        + {r}
                      </span>
                    ))}
                  </div>
                </div>
              )}
              <div className="mt-auto border-t border-border/60 pt-3">
                <p className="label-mono">Frente de operações</p>
                <ul className="mt-2 space-y-1.5">
                  {acts.map((a) => (
                    <li
                      key={a.act}
                      className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-wider"
                    >
                      <span
                        className={cn(
                          "h-1.5 w-1.5 shrink-0",
                          a.done === a.total
                            ? "bg-primary"
                            : a.done > 0
                              ? "bg-primary/50"
                              : "bg-border",
                        )}
                      />
                      <span className="flex-1 truncate text-muted-foreground">{a.act}</span>
                      <span className="tabular-nums text-foreground/80">
                        {a.done}/{a.total}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            </aside>
          </div>
        )}

        <p className="text-center font-mono text-[10px] uppercase tracking-[0.18em] text-muted-foreground [@media(max-height:420px)]:hidden">
          Missão a missão — cada vitória libera a próxima operação.
        </p>
      </div>
    </>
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
  const toggle = (id: string) => {
    if (deck.includes(id)) onChangeDeck(deck.filter((c) => c !== id));
    else if (deck.length < 8) onChangeDeck([...deck, id]);
  };
  const dirty = deck.length !== savedDeck.length || deck.some((c, i) => savedDeck[i] !== c);
  const deckCost = deck.reduce((sum, id) => sum + cardById(id).cost, 0);
  const composition = deck.reduce<Record<string, number>>((acc, id) => {
    const cat = cardById(id).category;
    acc[cat] = (acc[cat] ?? 0) + 1;
    return acc;
  }, {});

  return (
    <>
      <CampaignBackdrop />
      <div className="relative z-10 mx-auto flex h-full min-h-0 w-full max-w-6xl flex-col justify-center gap-2 overflow-hidden px-4 py-3 [@media(max-height:560px)]:gap-1.5 [@media(max-height:560px)]:py-1.5">
        <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 border-b border-border pb-2 [@media(max-height:560px)]:pb-1.5">
          <div className="min-w-0">
            <p className="label-mono text-primary">
              {act} · Capítulo {number}
            </p>
            <h2 className="truncate font-display text-2xl font-black uppercase leading-none [@media(max-height:560px)]:text-xl">
              {chapterTitle}
            </h2>
          </div>
          <div className="ml-auto flex flex-wrap gap-x-4 gap-y-1 font-mono text-[10px] text-muted-foreground">
            <span>{terrain}</span>
            <span>{durationMin} min</span>
            <span>{difficulty}</span>
          </div>
        </div>

        {/* Texto do briefing — limitado em altura para nunca empurrar a tela */}
        <p className="line-clamp-2 max-w-3xl shrink-0 font-serif text-sm italic leading-snug text-foreground/85 [@media(max-height:560px)]:text-xs">
          {intro}
        </p>
        {objective && (
          <p className="shrink-0 border-l-2 border-fact/70 pl-2 font-mono text-[10px] uppercase tracking-wider text-fact">
            Objetivo · {objective}
          </p>
        )}

        <div className="flex min-h-0 flex-col gap-2 lg:flex-row lg:gap-3 [@media(max-height:560px)]:gap-1.5">
          <section className="hud-panel hud-corners flex min-h-0 shrink-0 flex-col p-3 lg:self-start [@media(max-height:560px)]:p-2">
            <div className="flex shrink-0 items-center justify-between">
              <p className="label-mono">Cartas desta operação</p>
              <span
                className={cn("font-mono text-[11px]", full ? "text-fact" : "text-destructive")}
              >
                {deck.length}/8
              </span>
            </div>
            <div className="mt-2 grid min-h-0 grid-cols-3 content-start gap-2 sm:grid-cols-4 xl:grid-cols-5">
              {owned.map((id) => {
                const card = cardById(id);
                const on = deck.includes(id);
                return (
                  <button
                    key={id}
                    onClick={() => toggle(id)}
                    aria-pressed={on}
                    className={cn(
                      "group relative flex h-[126px] flex-col justify-between overflow-hidden border bg-card/70 p-1.5 text-left transition",
                      on
                        ? "border-primary shadow-brass"
                        : "border-border hover:border-primary/60 hover:bg-card",
                      !on && full && "opacity-45",
                    )}
                  >
                    {/* Marcador de categoria na base: a cor da função da carta. */}
                    <span
                      aria-hidden
                      className={cn(
                        "absolute inset-x-0 bottom-0 h-[3px] opacity-80",
                        CATEGORY_BAR[card.category] ?? "bg-border",
                      )}
                    />
                    {/* Silhueta da função: o cartão lê como unidade, não como texto. */}
                    <span
                      aria-hidden
                      className={cn(
                        "pointer-events-none absolute -right-1 bottom-1 opacity-55",
                        CATEGORY_TONE[card.category] ?? "text-foreground",
                      )}
                    >
                      <CardArt category={card.category} className="h-[62px] w-[62px]" />
                    </span>
                    <span className="relative flex items-center justify-between gap-1">
                      <span
                        className={cn(
                          "border px-1 font-mono text-[8px] uppercase tracking-wider",
                          CATEGORY_TONE[card.category],
                        )}
                      >
                        {card.short}
                      </span>
                      <span
                        className={cn(
                          "flex h-[15px] min-w-[15px] items-center justify-center px-1 font-mono text-[9px] font-bold",
                          on
                            ? "bg-primary text-primary-foreground"
                            : "bg-muted text-muted-foreground",
                        )}
                      >
                        {card.cost}
                      </span>
                    </span>
                    <span className="relative z-10 mt-auto block">
                      <span className="line-clamp-2 block font-display text-[11px] font-bold uppercase leading-[1.15]">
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
            {/* Leitura rápida da força montada: composição e custo total de lançamento. */}
            <div className="mt-2 shrink-0 border-t border-border/60 pt-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="label-mono">Composição da força</p>
                <span className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                  Custo de lançamento <b className="text-foreground">{deckCost}</b>
                </span>
              </div>
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                {Object.entries(composition).map(([cat, n]) => (
                  <span
                    key={cat}
                    className={cn(
                      "border px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-wider",
                      CATEGORY_TONE[cat] ?? "border-border text-muted-foreground",
                    )}
                  >
                    {n}× {cat}
                  </span>
                ))}
                {deck.length === 0 && (
                  <span className="font-mono text-[10px] text-muted-foreground">
                    Toque nas cartas para montar a força.
                  </span>
                )}
              </div>
            </div>
          </section>

          <aside className="flex min-h-0 w-full shrink-0 flex-col gap-1.5 lg:w-[300px] lg:self-start lg:gap-2">
            <div className="hud-panel hud-corners shrink-0 p-2.5 [@media(max-height:560px)]:p-2">
              <p className="label-mono mb-1.5">Sequência de lançamento</p>
              <div className="flex flex-wrap gap-1">
                {deck.map((id, i) => (
                  <span
                    key={`${id}-${i}`}
                    className="border border-primary/60 px-1.5 py-0.5 font-mono text-[9px] uppercase text-primary"
                  >
                    {i + 1}·{cardById(id).short}
                  </span>
                ))}
                {Array.from({ length: 8 - deck.length }).map((_, i) => (
                  <span
                    key={`e${i}`}
                    className="border border-dashed border-border px-1.5 py-0.5 font-mono text-[9px] uppercase text-muted-foreground/50"
                  >
                    —
                  </span>
                ))}
              </div>
            </div>

            <ForceReadiness
              deck={deck}
              owned={owned}
              terrain={terrain}
              enemyDoctrine={enemyDoctrine}
              onSuggest={onChangeDeck}
            />

            <div className="flex shrink-0 gap-1.5">
              <button
                onClick={onOpenCollection}
                className="flex-1 border border-border px-3 py-2 font-mono text-[10px] uppercase tracking-[0.16em] text-muted-foreground transition hover:border-primary hover:text-primary [@media(max-height:560px)]:py-1.5"
              >
                Coleção ›
              </button>
              <button
                disabled={!dirty || !full}
                onClick={onSaveDeck}
                className={cn(
                  "flex-1 border px-3 py-2 font-mono text-[10px] uppercase tracking-[0.16em] transition [@media(max-height:560px)]:py-1.5",
                  dirty && full
                    ? "border-primary text-primary hover:bg-accent"
                    : "cursor-not-allowed border-border text-muted-foreground/50",
                )}
              >
                Salvar baralho
              </button>
            </div>

            {number === 1 && (
              <div className="border border-dashed border-border/70 p-2.5">
                <p className="label-mono text-primary">Como funciona</p>
                <ol className="mt-1.5 space-y-1 text-[10px] leading-snug text-muted-foreground">
                  <li>
                    <b className="text-foreground">1.</b> Até 8 cartas por operação — a ordem vira a
                    sequência de lançamento.
                  </li>
                  <li>
                    <b className="text-foreground">2.</b> No mapa, escolha a base, monte a força e
                    envie ao destino.
                  </li>
                  <li>
                    <b className="text-foreground">3.</b> Cumpra o objetivo no prazo para liberar o
                    próximo capítulo.
                  </li>
                </ol>
              </div>
            )}

            <div className="flex shrink-0 flex-col gap-1.5 lg:gap-2">
              <button
                disabled={!full}
                onClick={onStart}
                className={cn(
                  "px-6 py-3 font-mono text-sm uppercase tracking-[0.2em] transition [@media(max-height:560px)]:py-2",
                  full
                    ? "bg-primary text-primary-foreground shadow-brass hover:brightness-110"
                    : "cursor-not-allowed border border-border text-muted-foreground",
                )}
              >
                Iniciar operação
              </button>
              <button
                onClick={onBack}
                className="border border-border px-6 py-2 font-mono text-xs uppercase tracking-[0.2em] text-muted-foreground transition hover:text-foreground [@media(max-height:560px)]:py-1.5"
              >
                Voltar
              </button>
            </div>
          </aside>
        </div>
      </div>
    </>
  );
}
