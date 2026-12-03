import { cn } from "@/lib/utils";
import { cardById } from "@/game/battle/catalog";

export interface ForceReport {
  score: number;
  grade: "Crítica" | "Ajustada" | "Equilibrada" | "Elite";
  strengths: string[];
  missing: string[];
  tip: string;
}

const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n)));

/**
 * Leitura da força montada para a tela de seleção. Não é uma regra de combate: é o
 * "briefing de bolso" que mostra buracos na composição antes de o jogador entrar.
 */
export function analyzeForce(deck: string[], terrain = "", enemyDoctrine = ""): ForceReport {
  const cards = deck.map((id) => cardById(id)).filter((c) => c?.kind === "militar");
  const cats = new Set(cards.map((c) => c.category));
  const has = (id: string) => deck.includes(id);
  const hasCat = (cat: string) => cards.some((c) => c.category === cat);

  const antiTank = has("inf-antitanque");
  const capture = has("inf-fuzileiros") || has("inf-assalto");
  const artillery = hasCat("artilharia");
  const armor = hasCat("blindado");
  const defense = hasCat("defesa");
  const recon = hasCat("reconhecimento");
  const engineer = has("inf-engenheiro");
  const support = hasCat("apoio");

  let score = (deck.length / 8) * 30 + (cats.size / 6) * 25;
  if (antiTank) score += 12;
  if (capture) score += 10;
  if (artillery) score += 8;
  if (armor) score += 7;
  if (defense) score += 5;
  if (recon) score += 4;
  if (engineer) score += 4;
  if (support) score += 3;
  score = clamp(score);

  const grade: ForceReport["grade"] =
    score >= 85 ? "Elite" : score >= 70 ? "Equilibrada" : score >= 50 ? "Ajustada" : "Crítica";

  const strengths: string[] = [];
  if (antiTank) strengths.push("antitanque");
  if (capture) strengths.push("captura");
  if (artillery) strengths.push("fogo indireto");
  if (armor) strengths.push("blindado");
  if (recon) strengths.push("reconhecimento");
  if (engineer) strengths.push("engenharia");

  const missing: string[] = [];
  if (!antiTank) missing.push("sem antitanque");
  if (!capture) missing.push("sem infantaria de captura");
  if (!artillery) missing.push("sem artilharia");
  if (!armor) missing.push("sem blindado");
  if (!defense) missing.push("sem defesa AA");
  if (!recon) missing.push("sem reconhecimento");

  const doctrine = enemyDoctrine.toLowerCase();
  let tip = "Força pronta para cumprir o objetivo.";
  if (terrain === "Travessia de rio") {
    tip = "Pontes estreitas: infantaria rápida e reconhecimento chegam antes da coluna pesada.";
  } else if (/blindad|mecaniz|carro/.test(doctrine)) {
    tip = "Ameaça blindada: antitanque e artilharia valem mais que fuzileiro puro.";
  } else if (/defesa|fortific|trincheir/.test(doctrine)) {
    tip = "Defesa entrincheirada: artilharia de longo alcance e engenheiro para abrir caminho.";
  } else if (terrain === "Cidade") {
    tip = "Cidade: infantaria e engenheiro dominam; blindado pesado sofre nas ruas.";
  } else if (terrain === "Floresta") {
    tip = "Floresta: reconhecimento e infantaria leve leem o terreno antes do contato.";
  } else if (terrain === "Campo aberto") {
    tip = "Campo aberto: artilharia e blindado castigam de longe; proteja a linha.";
  } else if (terrain === "Montanha") {
    tip = "Montanha: infantaria e apoio sobem; veículo pesado fica preso.";
  } else if (terrain === "Região fortificada") {
    tip = "Fortificação: artilharia e engenheiro quebram a linha; infantaria segura o terreno.";
  }

  return { score, grade, strengths, missing, tip };
}

/** Sugestão determinística: cobre funções, respeita o que o jogador possui. */
export function suggestForce(owned: string[], terrain = "", enemyDoctrine = ""): string[] {
  const pool = owned.filter((id) => cardById(id));
  const has = (id: string) => pool.includes(id);
  const doctrine = enemyDoctrine.toLowerCase();
  const priorities: string[] = [];
  if (terrain === "Travessia de rio" || terrain === "Floresta") {
    priorities.push("rec-drone", "inf-fuzileiros", "inf-assalto");
  } else if (terrain === "Cidade") {
    priorities.push("inf-fuzileiros", "inf-assalto", "inf-engenheiro");
  } else {
    priorities.push("inf-fuzileiros", "inf-antitanque", "art-canhao");
  }
  if (/blindad|mecaniz|carro/.test(doctrine)) priorities.unshift("inf-antitanque", "art-obus");
  if (/defesa|fortific|trincheir/.test(doctrine)) priorities.push("art-obus", "inf-engenheiro");
  priorities.push(
    "inf-fuzileiros",
    "inf-antitanque",
    "art-canhao",
    "bld-vbld",
    "def-aa",
    "rec-drone",
    "inf-engenheiro",
    "inf-assalto",
    "art-obus",
    "inf-sniper",
    "inf-morteiro",
    "apo-posto",
    "sup-gas",
  );

  const picked: string[] = [];
  for (const id of priorities) {
    if (picked.length >= 8) break;
    if (has(id) && !picked.includes(id)) picked.push(id);
  }
  // Completa com as cartas mais baratas que sobraram, sem repetir.
  const rest = pool
    .filter((id) => !picked.includes(id))
    .sort((a, b) => (cardById(a)?.cost ?? 99) - (cardById(b)?.cost ?? 99));
  for (const id of rest) {
    if (picked.length >= 8) break;
    picked.push(id);
  }
  return picked.slice(0, 8);
}

export function ForceReadiness({
  deck,
  owned = [],
  terrain = "",
  enemyDoctrine = "",
  onSuggest,
  compact = false,
}: {
  deck: string[];
  owned?: string[];
  terrain?: string;
  enemyDoctrine?: string;
  onSuggest?: ((cards: string[]) => void) | undefined;
  compact?: boolean;
}) {
  const report = analyzeForce(deck, terrain, enemyDoctrine);
  const tone =
    report.score >= 70 ? "text-fact" : report.score >= 50 ? "text-primary" : "text-destructive";
  const bar = report.score >= 70 ? "bg-fact" : report.score >= 50 ? "bg-primary" : "bg-destructive";

  return (
    <div className={cn("border border-border/80 bg-background/35 p-2.5", compact && "p-2")}>
      <div className="flex items-center justify-between gap-2">
        <p className="label-mono text-[9px]">Prontidão da força</p>
        <span className={cn("font-mono text-[10px] font-bold uppercase", tone)}>
          {report.score}/100 · {report.grade}
        </span>
      </div>
      <div className="mt-1 h-1.5 w-full overflow-hidden bg-muted">
        <div className={cn("h-full transition-all", bar)} style={{ width: `${report.score}%` }} />
      </div>
      <p className="mt-1.5 text-[10px] leading-snug text-muted-foreground">{report.tip}</p>
      {(report.strengths.length > 0 || report.missing.length > 0) && (
        <div className="mt-1.5 flex flex-wrap gap-1">
          {report.strengths.slice(0, 3).map((s) => (
            <span
              key={s}
              className="border border-fact/50 px-1 py-0.5 font-mono text-[8px] uppercase tracking-wider text-fact"
            >
              ✓ {s}
            </span>
          ))}
          {report.missing.slice(0, 3).map((s) => (
            <span
              key={s}
              className="border border-destructive/50 px-1 py-0.5 font-mono text-[8px] uppercase tracking-wider text-destructive"
            >
              ! {s}
            </span>
          ))}
        </div>
      )}
      {onSuggest && (
        <button
          onClick={() =>
            onSuggest(suggestForce(owned.length > 0 ? owned : deck, terrain, enemyDoctrine))
          }
          className="mt-2 w-full border border-primary/60 px-2 py-1 font-mono text-[9px] uppercase tracking-[0.16em] text-primary transition hover:bg-accent"
        >
          Sugerir força para esta missão
        </button>
      )}
    </div>
  );
}
