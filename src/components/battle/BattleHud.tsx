import { useEffect, useState } from "react";

import { cn } from "@/lib/utils";
import { NationFlag } from "./NationFlag";
import { cardById, cardIcon } from "@/game/battle/catalog";
import { formatForce, unitForce } from "@/game/battle/force";
import { MEN_PER_UNIT, matchupOf, signatureOf } from "@/game/battle/troops";
import type { BattleUnit, Card, Order, SideState, Structure } from "@/game/battle/types";

const CATEGORY_TONE: Record<string, string> = {
  infantaria: "border-fact text-fact",
  blindado: "border-primary text-primary",
  artilharia: "border-doc text-doc",
  defesa: "border-ally text-ally",
  reconhecimento: "border-ai text-ai",
  apoio: "border-fiction text-fiction",
};

const CATEGORY_LABEL: Record<string, string> = {
  infantaria: "Infantaria",
  blindado: "Blindado",
  artilharia: "Artilharia",
  defesa: "Defesa",
  reconhecimento: "Reconhecimento",
  apoio: "Apoio",
};

// Ícone por categoria: fallback quando a carta não tem ícone próprio (ver cardIcon).
const CATEGORY_ICON_FALLBACK: Record<string, string> = {
  infantaria: "🪖",
  blindado: "🛡️",
  artilharia: "🎯",
  defesa: "🏰",
  reconhecimento: "🛰️",
  apoio: "✈️",
};

// Cores por categoria para o fundo da carta (identidade visual).
const CATEGORY_BG: Record<string, string> = {
  infantaria: "from-fact/25",
  blindado: "from-primary/25",
  artilharia: "from-doc/25",
  defesa: "from-ally/25",
  reconhecimento: "from-ai/25",
  apoio: "from-fiction/25",
};

// Faixa inferior da carta: a cor da categoria fica visível mesmo com a carta apagada.
const CATEGORY_BAR: Record<string, string> = {
  infantaria: "bg-fact",
  blindado: "bg-primary",
  artilharia: "bg-doc",
  defesa: "bg-ally",
  reconhecimento: "bg-ai",
  apoio: "bg-fiction",
};

// Barra de Sov: recurso FINITO de guerra. Sem renda passiva — só bases avançadas
// pagam (lote a cada 45 s) e abates devolvem o valor do alvo + 50%. Quando zera e o
// lado não tem mais tropas nem renda, ele quebra e a guerra acaba.
// Homens que a carta tira do efetivo (mesma conta do motor: homens por categoria ×
// tamanho do pelotão).
function menForCard(card: Card): number {
  if (card.kind !== "militar") return 0;
  return (MEN_PER_UNIT[card.category] ?? 10) * Math.max(1, card.squad?.base ?? 1);
}

export function CommandBar({
  side,
  compact = false,
  align = "left",
  force,
}: {
  side: SideState;
  compact?: boolean;
  align?: "left" | "right";
  force?: number;
}) {
  const troopMode = side.troopCap > 0;
  const pct = (side.command / side.commandMax) * 100;
  const low = pct <= 20;
  // Efetivo em soldados: é o limite real da guerra. Território dá posição, nunca gente.
  const troops = Number.isFinite(side.troops) ? Math.floor(side.troops) : null;
  const troopPct =
    Number.isFinite(side.troops) && side.troopCap > 0 ? (side.troops / side.troopCap) * 100 : 100;
  const right = align === "right";
  return (
    <div className={cn("flex items-center gap-3", right && "flex-row-reverse")}>
      <div className={compact ? "w-36 sm:w-52" : "w-40"}>
        {!troopMode && (
          <>
            <div className="mb-1 flex justify-between font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
              <span className="flex items-center gap-1">
                <NationFlag flag={side.flag} />
                Sov
              </span>
              <span className={cn("tabular-nums", low ? "text-destructive" : "text-primary")}>
                {Math.floor(side.command)} / {side.commandMax}
              </span>
            </div>
            <div className="h-2.5 w-full border border-border bg-muted">
              <div
                className={cn(
                  "h-full transition-[width] duration-100",
                  low ? "bg-destructive" : "bg-primary",
                )}
                style={{ width: `${Math.min(100, pct)}%` }}
              />
            </div>
          </>
        )}
        {troops !== null && (
          <div className="mt-1">
            <div className="flex justify-between font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
              <span>Efetivo</span>
              <span
                className={cn(
                  "tabular-nums",
                  troopPct <= 20 ? "text-destructive" : "text-foreground",
                )}
              >
                {troops} / {side.troopCap}
              </span>
            </div>
            <div className="h-1 w-full border border-border bg-muted">
              <div
                className={cn("h-full", troopPct <= 20 ? "bg-destructive" : "bg-foreground/70")}
                style={{ width: `${Math.min(100, troopPct)}%` }}
              />
            </div>
          </div>
        )}
        {force !== undefined && (
          <div className="mt-1 flex justify-between font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
            <span>Força</span>
            <span className="tabular-nums text-primary">{formatForce(force)}</span>
          </div>
        )}
      </div>
      {!troopMode && side.income > 0 && (
        <span className="hidden font-mono text-[10px] text-primary sm:inline">
          +{Math.round(side.income * 45)}/45s
        </span>
      )}
    </div>
  );
}

interface HandBarProps {
  side: SideState;
  /** Quantidade selecionada por carta (o "1 clique = +1 unidade" da operação). */
  counts: Record<string, number>;
  /** Sov já comprometido pela seleção atual (para o saldo restante). */
  spent: number;
  costOf: (cardId: string) => number;
  cardMeta: (cardId: string) => Card;
  onAdd: (cardId: string) => void;
  onRemove: (cardId: string) => void;
  onHover: (card: Card | null) => void;
  troopMode?: boolean;
}

// Teclas de atalho das cartas equipadas (PC). A carta na posição i usa KEYS[i]; a
// associação é FIXA na partida (o baralho não rotaciona), então a tecla nunca troca
// de carta no meio do combate.
export const CARD_KEYS = ["Z", "X", "C", "V", "B", "N", "M", "L"] as const;

// FICHA DA CARTA: o painel que abre ao passar o mouse/tocar. Mostra o que a peça É
// (ícone, categoria, composição), o que ela FAZ (papel, habilidade, contra-ataque) e o
// que ela CUSTA (Sov + homens). Sem isso o jogador só via um nome curto no baralho.
export function CardDetail({
  card,
  cost,
  troopMode = false,
}: {
  card: Card;
  cost: number;
  troopMode?: boolean;
}) {
  const men = menForCard(card);
  const military = card.kind === "militar";
  const squad = military ? card.squad : undefined;
  const producerNames =
    military && card.producer
      ? card.producer.map((p) => {
          const c = cardById(p.cardId);
          return `${c.name} (${p.buildTime}s)`;
        })
      : [];
  const signature = signatureOf(card);
  const matchup = matchupOf(card);
  return (
    <div
      data-testid="card-detail"
      className="flex items-stretch gap-2 border border-primary/45 bg-gradient-to-r from-primary/15 via-background to-background p-1.5 shadow-brass"
    >
      <div className="flex w-11 shrink-0 flex-col items-center justify-center gap-0.5 border border-primary/35 bg-primary/10">
        <span className="text-xl leading-none" aria-hidden>
          {cardIcon(card)}
        </span>
        <span className="font-mono text-[8px] font-black uppercase tracking-wider text-primary">
          {card.short}
        </span>
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1">
          <span className="font-display text-xs font-bold uppercase leading-none">{card.name}</span>
          <span
            className={cn(
              "border px-1 font-mono text-[8px] uppercase tracking-wider",
              CATEGORY_TONE[card.category] ?? "border-border",
            )}
          >
            {CATEGORY_LABEL[card.category] ?? card.category}
          </span>
          {squad && (
            <span className="border border-border px-1 font-mono text-[8px] uppercase text-muted-foreground">
              pelotão ×{squad.base}–{squad.max}
            </span>
          )}
          {military && card.builder && (
            <span className="border border-fact/60 px-1 font-mono text-[8px] uppercase text-fact">
              engenheiro · constrói
            </span>
          )}
          {military && !card.builder && (
            <span className="border border-fact/60 px-1 font-mono text-[8px] uppercase text-fact">
              + engenheiro líder
            </span>
          )}
          {military && card.producer && (
            <span className="border border-doc/60 px-1 font-mono text-[8px] uppercase text-doc">
              canteiro · fabrica
            </span>
          )}
          {military && card.hero && (
            <span className="border border-destructive/60 px-1 font-mono text-[8px] uppercase text-destructive">
              chanceler
            </span>
          )}
        </div>
        <p className="line-clamp-1 text-[10px] leading-tight text-muted-foreground">{card.role}</p>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[9px] uppercase tracking-wide">
          {military ? (
            <>
              <span className="text-foreground">HP {card.hp}</span>
              {card.builder ? (
                <span className="text-fact">engenharia · não combate</span>
              ) : (
                <>
                  <span className="text-foreground">DANO {card.dmg}</span>
                  <span className="text-muted-foreground">ALC {card.range}</span>
                  {matchup?.prey.length ? (
                    <span className="text-fact">vence {matchup.prey.join(" · ")}</span>
                  ) : null}
                  {matchup?.predator.length ? (
                    <span className="text-destructive">teme {matchup.predator.join(" · ")}</span>
                  ) : null}
                </>
              )}
            </>
          ) : (
            <span className="text-doc">
              {card.ability.replace(/_/g, " ")}
              {card.duration ? ` · ${card.duration}s` : ""}
            </span>
          )}
          {signature.active && (
            <span className="text-primary">assinatura: {signature.active.name}</span>
          )}
        </div>
        {producerNames.length > 0 && (
          <div className="line-clamp-1 font-mono text-[8px] uppercase tracking-wide text-muted-foreground">
            produz: {producerNames.join(" · ")}
          </div>
        )}
      </div>
      <div className="flex shrink-0 flex-col items-end justify-between">
        {!troopMode && (
          <span className="bg-primary px-1.5 py-0.5 font-mono text-sm font-black leading-none text-primary-foreground">
            {cost}
          </span>
        )}
        <span className="font-mono text-[9px] uppercase text-muted-foreground">{men}h</span>
      </div>
    </div>
  );
}

export function HandBar({
  side,
  counts,
  spent,
  costOf,
  cardMeta,
  onAdd,
  onRemove,
  onHover,
  troopMode = false,
}: HandBarProps) {
  const remaining = side.command - spent;
  const readyCount = side.deck.hand.filter((h) => h.ready !== false).length;
  const cooling = side.deck.hand.filter((h) => h.ready === false);
  const nextReady = cooling.length ? Math.min(...cooling.map((h) => h.readyIn ?? 0)) : 0;
  return (
    <div className="flex flex-col gap-1">
      {/* LIMITE DA MÃO: quantas cartas estão prontas agora e quando a próxima libera. */}
      <div
        data-testid="hand-status"
        className="flex items-center justify-between gap-2 font-mono text-[8px] uppercase tracking-wider text-muted-foreground"
      >
        <span>
          Mão{" "}
          <span className="font-bold text-primary">
            {readyCount}/{side.deck.hand.length}
          </span>{" "}
          prontas
        </span>
        <span className={cooling.length ? "text-muted-foreground" : "text-fact"}>
          {cooling.length ? `Próxima em ${Math.ceil(nextReady)}s` : "Todas prontas"}
        </span>
      </div>
      <div className="flex items-stretch gap-2">
        <div className="flex flex-1 gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {side.deck.hand.map((h, slot) => {
            const card = cardMeta(h.cardId);
            const cost = costOf(h.cardId);
            const count = counts[h.cardId] ?? 0;
            const affordable = troopMode || remaining >= cost;
            const ready = h.ready !== false;
            const readyIn = h.readyIn ?? 0;
            const key = CARD_KEYS[slot];
            return (
              <button
                // Posição FIXA por slot: o baralho é equipado antes da partida e NÃO
                // rotaciona — a carta nunca troca de lugar nem de tecla no combate.
                key={slot}
                disabled={!ready}
                draggable={ready}
                onDragStart={(e) => {
                  e.dataTransfer.setData("text/card-id", h.cardId);
                  e.dataTransfer.effectAllowed = "copy";
                }}
                title={`${card.name} · ${menForCard(card)}h${troopMode ? "" : ` · ${cost} Sov`} — ${card.role} · arraste para o mapa ou clique para somar`}
                aria-label={`${card.name}: ${card.role}`}
                aria-pressed={count > 0}
                onClick={() => onAdd(h.cardId)}
                onFocus={() => onHover(card)}
                onPointerEnter={() => onHover(card)}
                onPointerLeave={() => onHover(null)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  onRemove(h.cardId);
                }}
                className={cn(
                  "group relative flex min-w-[84px] flex-1 flex-col items-start justify-between gap-0.5 overflow-hidden border bg-gradient-to-b to-transparent px-1.5 py-1 text-left transition",
                  ready && "cursor-grab active:cursor-grabbing",
                  CATEGORY_BG[card.category] ?? "from-card",
                  count > 0
                    ? "-translate-y-0.5 border-primary shadow-brass ring-1 ring-primary/50"
                    : "border-border hover:border-primary/60",
                  (!affordable && count === 0) || !ready ? "opacity-45" : undefined,
                )}
              >
                {!ready && (
                  // Recarga: a carta usada some por alguns segundos. A barra desce de
                  // baixo para cima até liberar a carta de novo (posição nunca muda).
                  <span
                    className="absolute inset-x-0 bottom-0 bg-foreground/25"
                    style={{ height: `${Math.min(100, readyIn * 12)}%` }}
                    aria-hidden
                  />
                )}
                <span className="flex w-full items-center justify-between gap-1">
                  <span className="flex items-center gap-1">
                    <span className="hidden h-4 min-w-4 items-center justify-center border border-border px-0.5 font-mono text-[9px] font-bold text-muted-foreground sm:flex">
                      {key}
                    </span>
                    {count > 0 && (
                      <span className="flex h-5 min-w-5 items-center justify-center bg-primary px-1 font-mono text-[11px] font-black text-primary-foreground">
                        {count}
                      </span>
                    )}
                  </span>
                  <span className="flex items-center gap-1">
                    {/* Homens que a carta consome: o limite real é o efetivo, não o Sov. */}
                    <span
                      className="border border-border px-1 font-mono text-[9px] font-bold text-muted-foreground"
                      title={`${menForCard(card)} soldados de efetivo`}
                    >
                      {menForCard(card)}h
                    </span>
                    {!troopMode && (
                      <span
                        className={cn(
                          "flex h-5 w-5 items-center justify-center font-mono text-[11px] font-bold",
                          affordable && ready
                            ? "bg-primary text-primary-foreground"
                            : "bg-muted text-muted-foreground",
                        )}
                      >
                        {cost}
                      </span>
                    )}
                  </span>
                </span>
                <span className="flex w-full items-center gap-1">
                  <span className="text-sm leading-none" aria-hidden>
                    {cardIcon(card)}
                  </span>
                  <span className="line-clamp-1 font-display text-[11px] font-bold uppercase leading-tight">
                    {card.name}
                  </span>
                </span>
                <span
                  className={cn(
                    "border px-1 font-mono text-[8px] uppercase tracking-wider",
                    CATEGORY_TONE[card.category] ?? "border-border",
                  )}
                >
                  {!ready
                    ? `recarga ${readyIn.toFixed(0)}s`
                    : `${CATEGORY_LABEL[card.category] ?? card.category}${
                        card.kind === "militar" && !card.builder ? " · +ENG" : ""
                      }`}
                </span>
                <span
                  className={cn(
                    "absolute inset-x-0 bottom-0 h-0.5",
                    CATEGORY_BAR[card.category] ?? "bg-border",
                  )}
                  aria-hidden
                />
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

interface DeckCarouselProps {
  side: SideState;
  counts: Record<string, number>;
  spent: number;
  costOf: (cardId: string) => number;
  cardMeta: (cardId: string) => Card;
  onAdd: (cardId: string) => void;
  onRemove: (cardId: string) => void;
  onClose: () => void;
  troopMode?: boolean;
}

// VITRINE DO BARALHO: uma carta por vez, no canto do campo. O dock não cresce nem
// empurra o teatro; o jogador toca na carta (ou nas setas) para passar e usa o botão
// Selecionar para somar a unidade. A ficha usa o contrapeso REAL da carta (dmgVs), não
// o anel genérico de categoria.
export function DeckCarousel({
  side,
  counts,
  spent,
  costOf,
  cardMeta,
  onAdd,
  onRemove,
  onClose,
  troopMode = false,
}: DeckCarouselProps) {
  const hand = side.deck.hand;
  const [index, setIndex] = useState(0);
  useEffect(() => {
    setIndex((current) => Math.min(current, Math.max(0, hand.length - 1)));
  }, [hand.length]);

  if (hand.length === 0) {
    return (
      <div
        data-testid="deck-carousel"
        className="pointer-events-auto w-[min(92vw,360px)] border border-border bg-background/95 p-3 shadow-2xl backdrop-blur-md"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="font-mono text-[9px] uppercase tracking-[0.2em] text-primary">
            Baralho vazio
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar baralho"
            className="px-1 font-mono text-sm text-muted-foreground hover:text-primary"
          >
            ×
          </button>
        </div>
      </div>
    );
  }

  const current = Math.min(index, hand.length - 1);
  const slot = hand[current]!;
  const card = cardMeta(slot.cardId);
  const cost = costOf(slot.cardId);
  const count = counts[slot.cardId] ?? 0;
  const ready = slot.ready !== false;
  const readyCount = hand.filter((entry) => entry.ready !== false).length;
  const readyIn = slot.readyIn ?? 0;
  const affordable = troopMode || side.command - spent >= cost;
  const key = CARD_KEYS[current];
  const matchup = matchupOf(card);
  const signature = signatureOf(card);
  const men = menForCard(card);
  const military = card.kind === "militar" ? card : null;
  const support = card.kind === "apoio" ? card : null;
  const producerNames = military?.producer
    ? military.producer.slice(0, 4).map((entry) => cardById(entry.cardId).name)
    : [];
  const step = (delta: number) =>
    setIndex((currentIndex) => (currentIndex + delta + hand.length) % hand.length);

  const stats = military
    ? military.builder
      ? [
          ["HP", military.hp],
          ["Pelotão", `${military.squad?.base ?? 1}–${military.squad?.max ?? 1}`],
          ["Função", "Engenharia"],
          ["Produz", military.producer?.length ?? 0],
        ]
      : [
          ["HP", military.hp],
          ["Dano", military.dmg],
          ["Alcance", military.range],
          ["Pelotão", `${military.squad?.base ?? 1}–${military.squad?.max ?? 1}`],
        ]
    : [
        ["Efeito", support?.ability.replace(/_/g, " ") ?? "—"],
        ["Raio", support?.radius ?? "—"],
        ["Duração", support?.duration ? `${support.duration}s` : "—"],
        ["Força", support?.magnitude ?? "—"],
      ];

  return (
    <div
      data-testid="deck-carousel"
      className="pointer-events-auto w-[min(92vw,360px)] border border-primary/50 bg-background/95 shadow-2xl backdrop-blur-md"
    >
      <div className="flex items-start justify-between gap-2 border-b border-border/70 px-2 py-1.5">
        <div className="min-w-0">
          <p className="font-mono text-[8px] uppercase tracking-[0.22em] text-primary">Baralho</p>
          <p className="truncate font-mono text-[8px] uppercase tracking-wider text-muted-foreground">
            carta {current + 1}/{hand.length} · {readyCount} prontas · {side.command - spent} Sov
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Fechar baralho"
          className="shrink-0 px-1 font-mono text-sm leading-none text-muted-foreground transition hover:text-primary"
        >
          ×
        </button>
      </div>

      <div className="flex items-stretch gap-1 p-1.5">
        <button
          type="button"
          onClick={() => step(-1)}
          aria-label="Carta anterior"
          className="flex w-6 shrink-0 items-center justify-center border border-border/70 font-mono text-base text-muted-foreground transition hover:border-primary hover:text-primary"
        >
          ‹
        </button>
        <div
          role="button"
          tabIndex={0}
          onClick={() => step(1)}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              step(1);
            }
          }}
          draggable={ready}
          onDragStart={(event) => {
            event.dataTransfer.setData("text/card-id", slot.cardId);
            event.dataTransfer.effectAllowed = "copy";
          }}
          aria-label="Ver próxima carta"
          title="Toque para ver a próxima carta · arraste para o mapa"
          className={cn(
            "relative min-w-0 flex-1 cursor-pointer overflow-hidden border bg-gradient-to-b to-transparent p-2 text-left transition",
            ready ? "border-border hover:border-primary/70" : "border-border/60",
            CATEGORY_BG[card.category] ?? "from-card",
          )}
        >
          {!ready && (
            <span className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-1 bg-background/75">
              <span className="font-mono text-[9px] uppercase tracking-[0.18em] text-muted-foreground">
                recarga
              </span>
              <span className="font-display text-xl font-black text-primary">
                {Math.ceil(readyIn)}s
              </span>
            </span>
          )}
          <div className="relative flex items-start justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-3xl leading-none" aria-hidden>
                {cardIcon(card)}
              </span>
              <div className="min-w-0">
                <p className="font-mono text-[9px] font-bold uppercase tracking-[0.16em] text-primary">
                  {card.short}
                </p>
                <p className="font-mono text-[8px] uppercase tracking-wider text-muted-foreground">
                  {CATEGORY_LABEL[card.category] ?? card.category}
                </p>
              </div>
            </div>
            <div className="flex shrink-0 flex-col items-end gap-1">
              {key && (
                <span className="border border-border px-1 font-mono text-[8px] font-bold text-muted-foreground">
                  {key}
                </span>
              )}
              <span className="flex items-center gap-1 font-mono text-[9px] font-bold">
                {!troopMode && (
                  <span
                    className={cn(
                      "px-1",
                      affordable ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground",
                    )}
                  >
                    {cost}
                  </span>
                )}
                <span className="border border-border px-1 text-muted-foreground">{men}h</span>
              </span>
              {count > 0 && (
                <span className="bg-primary px-1 font-mono text-[10px] font-black text-primary-foreground">
                  ×{count}
                </span>
              )}
            </div>
          </div>
          <p className="relative mt-2 font-display text-lg font-black uppercase leading-none">
            {card.name}
          </p>
          <p className="relative mt-1 line-clamp-3 text-[10px] leading-tight text-muted-foreground">
            {card.role}
          </p>
          <div className="relative mt-2 grid grid-cols-2 gap-1">
            {stats.map(([label, value]) => (
              <span key={String(label)} className="border border-border/70 bg-background/45 px-1 py-0.5">
                <span className="block font-mono text-[7px] uppercase tracking-wider text-muted-foreground">
                  {label}
                </span>
                <span className="block truncate font-mono text-[9px] font-bold uppercase text-foreground">
                  {value}
                </span>
              </span>
            ))}
          </div>
          {matchup && (matchup.prey.length > 0 || matchup.predator.length > 0) && (
            <p className="relative mt-1.5 flex flex-wrap gap-x-2 font-mono text-[8px] uppercase leading-tight">
              {matchup.prey.length > 0 && (
                <span className="text-fact">vence {matchup.prey.join(" · ")}</span>
              )}
              {matchup.predator.length > 0 && (
                <span className="text-destructive">teme {matchup.predator.join(" · ")}</span>
              )}
            </p>
          )}
          {signature.active && (
            <p
              className="relative mt-1 font-mono text-[8px] uppercase leading-tight text-primary"
              title={signature.active.text}
            >
              assinatura · {signature.active.name}
            </p>
          )}
          {producerNames.length > 0 && (
            <p className="relative mt-1 line-clamp-2 font-mono text-[8px] uppercase leading-tight text-muted-foreground">
              produz · {producerNames.join(" · ")}
            </p>
          )}
          <span
            className={cn(
              "absolute inset-x-0 bottom-0 h-0.5",
              CATEGORY_BAR[card.category] ?? "bg-border",
            )}
            aria-hidden
          />
        </div>
        <button
          type="button"
          onClick={() => step(1)}
          aria-label="Próxima carta"
          className="flex w-6 shrink-0 items-center justify-center border border-border/70 font-mono text-base text-muted-foreground transition hover:border-primary hover:text-primary"
        >
          ›
        </button>
      </div>

      <div className="flex items-center justify-center gap-1 border-t border-border/50 px-2 py-1">
        {hand.map((entry, dot) => (
          <button
            key={`${entry.cardId}-${dot}`}
            type="button"
            onClick={() => setIndex(dot)}
            aria-label={`Ir para carta ${dot + 1}`}
            aria-current={dot === current ? "true" : undefined}
            className={cn(
              "h-1.5 w-4 transition",
              dot === current ? "bg-primary" : "bg-border hover:bg-primary/50",
            )}
          />
        ))}
      </div>

      <div className="flex items-center gap-1 border-t border-border/70 px-1.5 py-1.5">
        <button
          type="button"
          onClick={() => onAdd(slot.cardId)}
          disabled={!ready}
          aria-label={`Selecionar ${card.name}`}
          className={cn(
            "flex-1 border px-2 py-1 font-mono text-[9px] font-bold uppercase tracking-[0.14em] transition",
            ready
              ? "border-primary bg-primary text-primary-foreground hover:brightness-110"
              : "cursor-not-allowed border-border text-muted-foreground opacity-50",
          )}
        >
          {count > 0 ? `+1 ${card.short}` : "Selecionar"}
        </button>
        {count > 0 && (
          <button
            type="button"
            onClick={() => onRemove(slot.cardId)}
            aria-label={`Remover ${card.name}`}
            className="border border-border px-2 py-1 font-mono text-[9px] font-bold uppercase text-muted-foreground transition hover:border-destructive hover:text-destructive"
          >
            −1
          </button>
        )}
      </div>
      <p className="border-t border-border/50 px-2 py-1 font-mono text-[7px] uppercase tracking-wider text-muted-foreground/70">
        toque na carta para passar · ‹ › navegam · arraste para o mapa
      </p>
    </div>
  );
}

export function OrderBar({
  onOrder,
  hasSelection,
  selectionLabel,
  activeOrder,
  captureTarget,
  onCapture,
  canBuild,
  onBuild,
  hasTanks,
  onPostTanks,
}: {
  onOrder: (o: Order) => void;
  hasSelection: boolean;
  /** Rótulo da seleção atual (ex.: "Tropa A · 3" ou o nome da unidade). */
  selectionLabel?: string | null;
  /** Ordem atual da seleção — destacada para o jogador ver o que a tropa obedece. */
  activeOrder?: Order | null;
  /** Alvo de captura disponível em campo (chanceler adversário ou a unidade da carta
   *  nova). Quando existe, o botão CAPTURAR aparece e manda a tropa selecionada prender. */
  captureTarget?: { id: string; name: string } | null;
  onCapture?: (targetUnitId: string) => void;
  /** Engenheiro selecionado: mostra o comando de erguer base no canteiro mais próximo. */
  canBuild?: boolean;
  onBuild?: () => void;
  /** Blindados na seleção: manda cada um guarnecer o ponto de controle mais próximo. */
  hasTanks?: boolean;
  onPostTanks?: () => void;
}) {
  const orders: { o: Order; label: string; icon: string; hint: string }[] = [
    { o: "avancar", label: "Avançar", icon: "▲", hint: "Marcha para o objetivo e ataca" },
    { o: "defender", label: "Defender", icon: "◆", hint: "Guarda o ponto de controle" },
    { o: "manter", label: "Manter", icon: "■", hint: "Firma posição onde está" },
    { o: "recuar", label: "Recuar", icon: "▼", hint: "Volta para a base" },
  ];
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="label-mono shrink-0">
        {hasSelection ? (selectionLabel ?? "Ordens da tropa") : "Ordens gerais"}
      </span>
      <div className="flex flex-wrap gap-1">
        {orders.map((x) => {
          const active = hasSelection && activeOrder === x.o;
          return (
            <button
              key={x.o}
              type="button"
              onClick={() => onOrder(x.o)}
              title={x.hint}
              aria-pressed={active}
              className={cn(
                "flex min-h-9 items-center gap-1.5 border px-3 py-1.5 font-mono text-[11px] uppercase tracking-wider transition active:scale-95",
                active
                  ? "border-primary bg-primary text-primary-foreground shadow-brass"
                  : "border-border text-muted-foreground hover:border-primary hover:text-primary",
              )}
            >
              <span aria-hidden className="text-[10px] leading-none">
                {x.icon}
              </span>
              {x.label}
            </button>
          );
        })}
        {canBuild && onBuild && (
          <button
            type="button"
            data-testid="order-build"
            onClick={onBuild}
            title="Engenheiro ergue uma base avançada no canteiro aliado mais próximo"
            className="flex min-h-9 items-center gap-1.5 border border-fact px-3 py-1.5 font-mono text-[11px] uppercase tracking-wider text-fact transition hover:bg-fact/15 active:scale-95"
          >
            <span aria-hidden className="text-[10px] leading-none">
              ⛏
            </span>
            Construir base
          </button>
        )}
        {hasTanks && onPostTanks && (
          <button
            type="button"
            data-testid="order-post-tanks"
            onClick={onPostTanks}
            title="Blindados avançam para o ponto de controle mais próximo"
            className="flex min-h-9 items-center gap-1.5 border border-primary px-3 py-1.5 font-mono text-[11px] uppercase tracking-wider text-primary transition hover:bg-primary/15 active:scale-95"
          >
            <span aria-hidden className="text-[10px] leading-none">
              ▣
            </span>
            Blindados ao ponto
          </button>
        )}
        {captureTarget && onCapture && (
          <button
            type="button"
            data-testid="order-capture"
            onClick={() => onCapture(captureTarget.id)}
            className={cn(
              "flex min-h-9 items-center gap-1.5 border border-destructive px-3 py-1.5 font-mono text-[11px] uppercase tracking-wider text-destructive transition hover:bg-destructive/15 active:scale-95",
              hasSelection && "animate-pulse",
            )}
          >
            <span aria-hidden className="text-[10px] leading-none">
              ⛓
            </span>
            Capturar {captureTarget.name}
          </button>
        )}
      </div>
    </div>
  );
}

interface OperationBarProps {
  bases: Structure[];
  baseLabels: Record<string, number>;
  originId: string | null;
  onPickOrigin: (id: string) => void;
  totalUnits: number;
  spent: number;
  command: number;
  onClear: () => void;
  troopMode?: boolean;
}

// Barra de comando da OPERAÇÃO (mobile e PC): mostra a base de origem (toque ou tecla
// 1-6), o total de unidades selecionadas e o Sov comprometido. O ENVIO é automático:
// basta tocar no mapa, que a força marcha na hora — sem botão de confirmação.
export function OperationBar({
  bases,
  baseLabels,
  originId,
  onPickOrigin,
  totalUnits,
  spent,
  command,
  onClear,
  troopMode = false,
}: OperationBarProps) {
  const active = totalUnits > 0;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="label-mono shrink-0">Origem</span>
      <div className="flex flex-wrap gap-1">
        {bases.map((b) => {
          const n = baseLabels[b.id];
          const chosen = b.id === originId;
          return (
            <button
              key={b.id}
              onClick={() => onPickOrigin(b.id)}
              title={b.name}
              className={cn(
                "flex items-center gap-1 border px-1.5 py-0.5 font-mono text-[10px] uppercase transition",
                chosen
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-border text-muted-foreground hover:border-primary hover:text-primary",
              )}
            >
              <span className="font-bold">{n}</span>
              <span className="hidden max-w-24 truncate sm:inline">{b.name}</span>
            </button>
          );
        })}
      </div>

      <span className="ml-auto flex items-center gap-2">
        {active ? (
          <span className="animate-pulse border border-primary bg-primary/10 px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider text-primary">
            Toque no mapa para enviar · {totalUnits} un
            {troopMode ? "" : ` · ${spent}/${Math.round(command)} sov`}
          </span>
        ) : (
          <span className="border border-border px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
            Escolha uma carta para montar a força
          </span>
        )}
        <button
          disabled={!active}
          onClick={onClear}
          className="border border-border px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider text-muted-foreground transition hover:text-foreground disabled:opacity-40"
        >
          Limpar
        </button>
      </span>
    </div>
  );
}

export function UnitInspector({ unit }: { unit: BattleUnit | null }) {
  if (!unit) {
    return (
      <div className="hud-panel hud-corners p-3">
        <p className="label-mono">Informações da unidade</p>
        <p className="mt-2 text-xs text-muted-foreground">
          Selecione uma unidade no teatro para ver vida, alcance, velocidade e função.
        </p>
      </div>
    );
  }
  return (
    <div className="hud-panel hud-corners p-3">
      <div className="flex items-center justify-between">
        <p className="font-display text-sm font-bold uppercase">{unit.name}</p>
        <span
          className={cn("border px-1 font-mono text-[9px] uppercase", CATEGORY_TONE[unit.category])}
        >
          {CATEGORY_LABEL[unit.category]}
        </span>
      </div>
      <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 font-mono text-[10px]">
        <Row label="Vida" value={`${Math.round(unit.hp)} / ${unit.maxHp}`} />
        <Row label="Dano" value={Math.round(unit.dmg)} />
        <Row label="Alcance" value={unit.range} />
        <Row label="Velocidade" value={unit.speed.toFixed(1)} />
        <Row label="Alvos" value={unit.targets === "ambos" ? "Terra/Aéreo" : unit.targets} />
        <Row label="Ordem" value={unit.order} />
      </dl>
      <div className="mt-2 flex flex-wrap gap-1">
        {unit.smoke > 0 && <Tag>Fumaça</Tag>}
        {unit.jammed > 0 && <Tag tone="ai">Interferido</Tag>}
        {unit.revealed > 0 && <Tag tone="doc">Revelado</Tag>}
        {unit.engaged && <Tag tone="enemy">Em combate</Tag>}
      </div>
    </div>
  );
}

// Faixa compacta da unidade selecionada: cabe no dock (uma linha, sem rolagem) e
// NÃO cobre o teatro de operações. Substitui o antigo painel sobreposto à esquerda.
export function SelectedUnitStrip({
  unit,
  groupLabel,
  troopSize = 1,
  force,
  onDeselect,
}: {
  unit: BattleUnit | null;
  /** Rótulo do pelotão (ex.: "Tropa A") quando a seleção é uma tropa. */
  groupLabel?: string | null;
  /** Quantos sobreviventes tem a tropa selecionada. */
  troopSize?: number;
  /** Força somada da tropa selecionada (para comparar com a bandeira do território). */
  force?: number;
  /** Solta a seleção (deselect) — o jogador volta a clicar no campo para escolher outra. */
  onDeselect?: () => void;
}) {
  if (!unit) return null;
  const hpPct = Math.max(0, Math.min(100, (unit.hp / unit.maxHp) * 100));
  // O rótulo identifica a TROPA a que a unidade pertence (mesmo grupo de lançamento). Vale
  // até para uma unidade só: o jogador vê de qual pelotão ela é e comanda o bloco inteiro.
  const troop = Boolean(groupLabel);
  return (
    <div
      data-testid="selected-unit"
      className="flex items-center gap-2 border border-primary/50 bg-card/70 px-2 py-1 font-mono text-[10px] text-muted-foreground"
    >
      {troop && (
        <span className="border border-primary bg-primary/15 px-1.5 py-0.5 font-bold uppercase tracking-wider text-primary">
          {groupLabel}
          {troopSize > 1 && <span className="ml-1 text-foreground/70">· {troopSize}</span>}
        </span>
      )}
      <span className="font-display text-xs font-bold uppercase text-foreground">{unit.name}</span>
      <span className="flex items-center gap-1">
        <span className="h-1.5 w-16 border border-border bg-muted">
          <span
            className={cn(
              "block h-full",
              hpPct > 50 ? "bg-fact" : hpPct > 20 ? "bg-primary" : "bg-destructive",
            )}
            style={{ width: `${hpPct}%` }}
          />
        </span>
        <span className="tabular-nums">
          {Math.round(unit.hp)}/{unit.maxHp}
        </span>
      </span>
      <span className="border border-primary/40 px-1 text-primary">
        força {formatForce(force ?? unitForce(unit))}
      </span>
      <span className="hidden sm:inline">dano {Math.round(unit.dmg)}</span>
      <span className="hidden sm:inline">alc {unit.range}</span>
      <span className="uppercase">{unit.order}</span>
      {unit.engaged && <span className="text-enemy">em combate</span>}
      {onDeselect && (
        <button
          type="button"
          onClick={onDeselect}
          title="Soltar a tropa (Esc)"
          className="ml-1 border border-border px-1.5 py-0.5 uppercase tracking-wider text-muted-foreground transition hover:border-destructive hover:text-destructive"
        >
          Soltar ✕
        </button>
      )}
    </div>
  );
}

function Row({ label, value }: { label: string; value: string | number }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right text-foreground">{value}</dd>
    </>
  );
}

function Tag({
  children,
  tone = "fact",
}: {
  children: React.ReactNode;
  tone?: "fact" | "ai" | "doc" | "enemy";
}) {
  const cls = {
    fact: "border-fact text-fact",
    ai: "border-ai text-ai",
    doc: "border-doc text-doc",
    enemy: "border-enemy text-enemy",
  }[tone];
  return (
    <span className={cn("border px-1 font-mono text-[9px] uppercase tracking-wider", cls)}>
      {children}
    </span>
  );
}
