import { useId } from "react";

import { cn } from "@/lib/utils";

/**
 * Selo de latão do teatro: anel de texto girando devagar em volta de uma estrela
 * de campanha. Usado como assinatura visual nas telas de entrada e de operações.
 */
export function Seal({
  className,
  label = "SOVEREIGN · FORÇA EXPEDICIONÁRIA BRASILEIRA · A HISTÓRIA NÃO CONTADA",
  center = "FEB",
}: {
  className?: string;
  label?: string;
  center?: string;
}) {
  const id = useId().replace(/:/g, "");
  const ring = `${id}-ring`;
  return (
    <div className={cn("relative aspect-square select-none", className)} aria-hidden>
      <svg viewBox="0 0 200 200" className="h-full w-full overflow-visible text-primary">
        <defs>
          <path id={ring} d="M100,100 m-78,0 a78,78 0 1,1 156,0 a78,78 0 1,1 -156,0" />
          <radialGradient id={`${id}-fill`} cx="50%" cy="42%" r="60%">
            <stop offset="0%" stopColor="currentColor" stopOpacity="0.16" />
            <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
          </radialGradient>
        </defs>

        <circle cx="100" cy="100" r="96" fill="none" stroke="currentColor" strokeOpacity="0.28" />
        <circle
          cx="100"
          cy="100"
          r="92"
          fill="none"
          stroke="currentColor"
          strokeOpacity="0.55"
          strokeDasharray="1 5"
          strokeWidth="1.5"
        />
        <circle cx="100" cy="100" r="84" fill={`url(#${id}-fill)`} />

        <g className="animate-spin-slow" style={{ transformOrigin: "100px 100px" }}>
          <text
            fill="currentColor"
            fontSize="10.5"
            fontFamily="var(--font-mono)"
            letterSpacing="2.4"
            opacity="0.9"
          >
            <textPath href={`#${ring}`} startOffset="0%">
              {label}
            </textPath>
          </text>
        </g>

        <g stroke="currentColor" strokeOpacity="0.7">
          <circle cx="100" cy="100" r="66" fill="none" strokeWidth="1" />
          <path d="M100 30v10M100 160v10M30 100h10M160 100h10" strokeWidth="1.5" />
        </g>

        <path
          d="M100 58 L110.5 88.5 L143 89 L117 108 L127 140 L100 121 L73 140 L83 108 L57 89 L89.5 88.5 Z"
          fill="currentColor"
          fillOpacity="0.9"
        />
        <text
          x="100"
          y="103"
          textAnchor="middle"
          fill="var(--background)"
          fontSize="13"
          fontWeight="800"
          fontFamily="var(--font-display)"
          letterSpacing="1"
        >
          {center}
        </text>
      </svg>
    </div>
  );
}
