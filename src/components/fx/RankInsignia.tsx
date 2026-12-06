import { cn } from "@/lib/utils";

/** Insígnia de posto: divisas em chevron + estrela no topo da carreira. */
export function RankInsignia({ tier, className }: { tier: number; className?: string }) {
  const count = Math.max(1, Math.min(5, tier));
  const star = tier >= 6;
  return (
    <svg viewBox="0 0 48 46" className={cn("h-8 w-8", className)} aria-hidden>
      {Array.from({ length: count }).map((_, i) => {
        const y = 40 - i * 7;
        return (
          <path
            key={i}
            d={`M9 ${y} L24 ${y - 8} L39 ${y}`}
            fill="none"
            stroke="currentColor"
            strokeWidth="2.6"
            strokeLinecap="square"
            strokeLinejoin="miter"
            opacity={0.55 + i * 0.09}
          />
        );
      })}
      {star ? (
        <path
          d="M24 3 L26.2 9 L32.5 9.4 L27.7 13.2 L29.3 19.2 L24 15.9 L18.7 19.2 L20.3 13.2 L15.5 9.4 L21.8 9 Z"
          fill="currentColor"
        />
      ) : (
        <path d="M18 4h12v2.4H18z" fill="currentColor" opacity="0.8" />
      )}
    </svg>
  );
}
