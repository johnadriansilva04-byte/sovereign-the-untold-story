import { Link } from "@tanstack/react-router";
import { Star } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import type { EvidenceKind } from "@/game/types";
import { Frame } from "@/components/fx/Frame";
import { useProfile } from "@/game/progress/store";

// Navegação principal: só o essencial de guerra. O resto fica no menu secundário.
const primaryNav = [
  { to: "/campanha", label: "Campanha" },
  { to: "/multiplayer", label: "Multiplayer" },
  { to: "/colecao", label: "Coleção" },
  { to: "/perfil", label: "Perfil" },
] as const;

const secondaryNav = [
  { to: "/mapa", label: "Mapa" },
  { to: "/nacao", label: "Nação" },
  { to: "/ia", label: "Agentes IA" },
] as const;

export function pageHead(title: string, description: string) {
  return {
    meta: [
      { title: `${title} · SOVEREIGN` },
      { name: "description", content: description },
      { property: "og:title", content: `${title} · SOVEREIGN` },
      { property: "og:description", content: description },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  };
}

export function Logo({ className }: { className?: string }) {
  return (
    <Link
      to="/"
      className={cn(
        "group flex items-center gap-2 font-display text-xl font-black tracking-[0.25em] text-foreground",
        className,
      )}
    >
      <span className="relative flex h-7 w-7 items-center justify-center border border-primary/60 bg-primary/5">
        <span className="absolute inset-0 animate-glow bg-primary/25" aria-hidden />
        <Star className="relative h-3.5 w-3.5 text-primary" fill="currentColor" strokeWidth={1} />
      </span>
      <span className="text-engrave">
        SOVEREIGN<span className="text-primary">.</span>
      </span>
    </Link>
  );
}

function ShellStatus() {
  const { profile } = useProfile();
  return (
    <div className="hidden items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.14em] lg:flex">
      <span
        title="Sovereigns"
        className="flex items-center gap-1 border border-primary/30 bg-primary/5 px-2 py-1 text-primary"
      >
        <span className="text-[8px] opacity-70">SOV</span>
        <b className="tabular-nums">{profile.sovereigns}</b>
      </span>
      <span
        title="Pesquisa"
        className="flex items-center gap-1 border border-border/80 px-2 py-1 text-muted-foreground"
      >
        <span className="text-[8px] opacity-70">PESQ</span>
        <b className="tabular-nums text-foreground">{profile.research}</b>
      </span>
      <span className="flex items-center gap-1.5 border border-fact/40 px-2 py-1 text-fact">
        <span className="h-1.5 w-1.5 animate-blink rounded-full bg-fact" />
        online
      </span>
      <Link
        to="/perfil"
        className="max-w-[140px] truncate px-1 text-muted-foreground transition hover:text-primary"
      >
        {profile.displayName || "Comandante"}
      </Link>
      <Link
        to="/configuracoes"
        aria-label="Configurações"
        className="border border-border/80 px-2 py-1 text-muted-foreground transition hover:border-primary hover:text-primary"
      >
        ⚙
      </Link>
    </div>
  );
}

export function GameShell({
  children,
  full,
  bare,
}: {
  children: ReactNode;
  full?: boolean;
  bare?: boolean;
}) {
  return (
    <div className="relative flex h-[100dvh] flex-col overflow-hidden">
      <div aria-hidden className="pointer-events-none fixed inset-0 -z-10">
        <div className="bg-aurora absolute inset-0 opacity-40" />
        <div className="bg-grid-tactical absolute inset-0 opacity-[0.14]" />
        <div className="grain absolute inset-0 opacity-[0.07]" />
      </div>
      {!bare && (
        <header className="sticky top-0 z-40 shrink-0 border-b border-border/80 bg-background/85 backdrop-blur-md">
          <span
            aria-hidden
            className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-primary/70 to-transparent"
          />
          <div className="flex h-14 items-center gap-4 px-4 md:px-5">
            <Logo />
            <nav className="flex flex-1 items-center gap-0.5 overflow-x-auto">
              {primaryNav.map((n) => (
                <Link
                  key={n.to}
                  to={n.to}
                  className={`group relative whitespace-nowrap px-2 py-1.5 font-mono text-[10px] uppercase tracking-[0.16em] text-muted-foreground transition-colors hover:text-foreground sm:px-3 sm:text-[11px] sm:tracking-[0.18em] ${
                    n.label === "Coleção" || n.label === "Perfil" || n.label === "Multiplayer"
                      ? "max-sm:hidden"
                      : ""
                  }`}
                  activeProps={{ className: "!text-primary [&>span]:scale-x-100" }}
                >
                  {n.label}
                  <span
                    aria-hidden
                    className="absolute inset-x-2 -bottom-1 h-0.5 scale-x-0 bg-primary transition-transform duration-300 group-hover:scale-x-100 group-[.active]:scale-x-100"
                  />
                </Link>
              ))}
              <details className="relative">
                <summary className="cursor-pointer list-none whitespace-nowrap px-2 py-1.5 font-mono text-[10px] uppercase tracking-[0.16em] text-muted-foreground transition-colors hover:text-foreground sm:px-3 sm:text-[11px] sm:tracking-[0.18em]">
                  Mais ▾
                </summary>
                <div className="absolute left-0 top-full z-50 mt-1 min-w-40 border border-border bg-popover p-1 shadow-lg">
                  <div className="sm:hidden">
                    {[
                      { to: "/multiplayer", label: "Multiplayer" },
                      { to: "/colecao", label: "Coleção" },
                      { to: "/perfil", label: "Perfil" },
                    ].map((n) => (
                      <Link
                        key={n.to}
                        to={n.to}
                        className="block px-3 py-1.5 font-mono text-[11px] uppercase tracking-[0.18em] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                        activeProps={{ className: "!text-primary" }}
                      >
                        {n.label}
                      </Link>
                    ))}
                    <div className="my-1 h-px bg-border" />
                  </div>
                  {secondaryNav.map((n) => (
                    <Link
                      key={n.to}
                      to={n.to}
                      className="block px-3 py-1.5 font-mono text-[11px] uppercase tracking-[0.18em] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                      activeProps={{ className: "!text-primary" }}
                    >
                      {n.label}
                    </Link>
                  ))}
                </div>
              </details>
            </nav>
            <ShellStatus />
          </div>
        </header>
      )}
      <main
        className={cn(
          "min-h-0 flex-1",
          full ? "overflow-hidden" : "overflow-y-auto",
          !full && "mx-auto w-full max-w-7xl px-5 py-6",
        )}
      >
        <div className="animate-page h-full">{children}</div>
      </main>
      {!full && !bare && <Footer />}
    </div>
  );
}

export function Footer() {
  return (
    <footer className="relative border-t border-border/70 bg-background/70 px-5 py-4">
      <span
        aria-hidden
        className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-primary/40 to-transparent"
      />
      <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-2 sm:flex-row">
        <p className="flex items-center gap-2 font-mono text-[9px] uppercase tracking-[0.2em] text-muted-foreground/70">
          <span className="flex h-4 w-4 items-center justify-center border border-primary/40">
            <Star className="h-2 w-2 text-primary" fill="currentColor" />
          </span>
          Um jogo Variant · em homenagem à Força Expedicionária Brasileira
        </p>
        <div className="flex items-center gap-3 font-mono text-[9px] uppercase tracking-[0.2em]">
          <Link to="/dossie" className="text-muted-foreground transition hover:text-primary">
            Dossiê do projeto
          </Link>
          <span className="text-border">|</span>
          <Link to="/creditos" className="text-muted-foreground transition hover:text-primary">
            Créditos
          </Link>
          <span className="hidden font-mono text-[8px] tracking-[0.35em] text-muted-foreground/40 sm:inline">
            ||| | |||| | ||| |
          </span>
        </div>
      </div>
    </footer>
  );
}

export function Panel({
  title,
  children,
  className,
  action,
}: {
  title?: string;
  children: ReactNode;
  className?: string;
  action?: ReactNode;
}) {
  return (
    <section className={cn("hud-panel hud-corners relative p-5", className)}>
      <Frame className="text-primary/40" size="h-2.5 w-2.5" />
      {title && (
        <div className="mb-4 flex items-center justify-between gap-3 border-b border-border/60 pb-2">
          <h3 className="label-mono flex items-center gap-2 text-primary/90">
            <span className="h-1 w-1 rotate-45 bg-primary" />
            {title}
          </h3>
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

export function PageTitle({
  kicker,
  title,
  children,
  compact,
}: {
  kicker: string;
  title: string;
  children?: ReactNode;
  compact?: boolean;
}) {
  return (
    <div className={cn("shrink-0 animate-rise", compact ? "mb-3" : "mb-6")}>
      <p className="label-mono flex items-center gap-2 text-primary">
        <span className="h-px w-6 bg-primary/70" />
        {kicker}
      </p>
      <h1
        className={cn(
          "text-brass-shine mt-1 font-black uppercase leading-none",
          compact ? "text-2xl" : "text-4xl",
        )}
      >
        {title}
      </h1>
      {children && <p className="mt-1 max-w-2xl text-sm text-muted-foreground">{children}</p>}
    </div>
  );
}

export function Meter({
  value,
  tone = "primary",
  label,
}: {
  value: number;
  tone?: "primary" | "feb" | "enemy" | "ai" | "ally";
  label?: string;
}) {
  const bg = {
    primary: "bg-gradient-to-r from-primary/60 to-primary",
    feb: "bg-gradient-to-r from-feb/60 to-feb",
    enemy: "bg-gradient-to-r from-enemy/60 to-enemy",
    ai: "bg-gradient-to-r from-ai/60 to-ai",
    ally: "bg-gradient-to-r from-ally/60 to-ally",
  }[tone];
  return (
    <div>
      {label && (
        <div className="mb-1 flex justify-between font-mono text-[11px] text-muted-foreground">
          <span>{label}</span>
          <span className="text-foreground tabular-nums">{Math.round(value)}</span>
        </div>
      )}
      <div className="h-1.5 w-full bg-muted">
        <div
          className={cn("animate-bar h-full shadow-[0_0_12px_-2px_currentColor]", bg)}
          style={{ width: `${Math.min(100, value)}%` }}
        />
      </div>
    </div>
  );
}

export function Stat({ label, value, sub }: { label: string; value: ReactNode; sub?: string }) {
  return (
    <div>
      <p className="label-mono">{label}</p>
      <p className="font-display text-3xl font-bold">{value}</p>
      {sub && <p className="font-mono text-[11px] text-muted-foreground">{sub}</p>}
    </div>
  );
}

const evidence: Record<EvidenceKind, { label: string; cls: string }> = {
  fato: { label: "Fato documentado", cls: "border-fact text-fact" },
  documento: { label: "Documento / citação", cls: "border-doc text-doc" },
  ficcao: { label: "Ficção · tese do jogo", cls: "border-fiction text-fiction" },
};
export function EvidenceBadge({ kind }: { kind: EvidenceKind }) {
  const e = evidence[kind];
  return (
    <span
      className={cn(
        "inline-block border px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wider",
        e.cls,
      )}
    >
      {e.label}
    </span>
  );
}

export function GameButton({
  children,
  variant = "primary",
  className,
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "ghost" | "danger" }) {
  const v = {
    primary: "btn-shine bg-primary text-primary-foreground hover:brightness-110 shadow-brass",
    ghost: "border border-border text-foreground hover:border-primary hover:text-primary",
    danger:
      "border border-destructive text-destructive hover:bg-destructive hover:text-destructive-foreground",
  }[variant];
  return (
    <button
      {...rest}
      className={cn(
        "px-4 py-2 font-mono text-xs uppercase tracking-[0.18em] transition disabled:opacity-40",
        v,
        className,
      )}
    >
      {children}
    </button>
  );
}
