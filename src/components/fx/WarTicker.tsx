import { cn } from "@/lib/utils";

/** Fio de guerra: manchetes passando em loop, pausadas no hover. */
export function WarTicker({ items, className }: { items: string[]; className?: string }) {
  if (items.length === 0) return null;
  const line = [...items, ...items];
  return (
    <div
      className={cn(
        "relative flex items-stretch overflow-hidden border-y border-border/60 bg-background/55 backdrop-blur",
        className,
      )}
    >
      <span className="z-10 flex shrink-0 items-center gap-1.5 border-r border-border/60 bg-background/90 px-2.5 font-mono text-[9px] uppercase tracking-[0.2em] text-primary">
        <span className="h-1.5 w-1.5 animate-blink rounded-full bg-destructive" />
        Ao vivo
      </span>
      <div className="pointer-events-none absolute inset-y-0 left-20 z-10 w-12 bg-gradient-to-r from-background/90 to-transparent" />
      <div className="pointer-events-none absolute inset-y-0 right-0 z-10 w-16 bg-gradient-to-l from-background/90 to-transparent" />
      <div className="flex w-max animate-marquee items-center gap-7 py-1.5 pl-24 hover:[animation-play-state:paused]">
        {line.map((item, i) => (
          <span
            key={`${item}-${i}`}
            className="flex shrink-0 items-center gap-2 font-mono text-[9px] uppercase tracking-[0.18em] text-muted-foreground"
          >
            <span className="h-1 w-1 shrink-0 rotate-45 bg-primary/80" />
            {item}
          </span>
        ))}
      </div>
    </div>
  );
}
