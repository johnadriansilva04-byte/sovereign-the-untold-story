import { useState } from "react";

import { cn } from "@/lib/utils";

// Cartão de abertura de ato: barras cinematográficas, título entrando em foco e
// número da operação. Não bloqueia clique (pointer-events-none) e roda uma vez
// por sessão para não atrapalhar a ida e volta entre batalhas.
let introPlayed = false;

export function CampaignIntro({
  act,
  number,
  title,
}: {
  act: string;
  number: number;
  title: string;
}) {
  const [show] = useState(() => {
    if (introPlayed) return false;
    introPlayed = true;
    return true;
  });
  if (!show) return null;

  return (
    <div
      aria-hidden
      className="pointer-events-none fixed inset-0 z-40 flex flex-col items-center justify-center overflow-hidden"
    >
      <div className="animate-letterbox-top absolute inset-x-0 top-0 h-[15vh] bg-black" />
      <div className="animate-letterbox-bottom absolute inset-x-0 bottom-0 h-[15vh] bg-black" />
      <div className="absolute inset-0 bg-black/30" />
      <div className="relative flex flex-col items-center px-6 text-center">
        <p className="animate-intro-sub label-mono text-primary">{act}</p>
        <p
          className={cn(
            "animate-intro-title mt-2 font-display text-[clamp(2.2rem,7vw,5.5rem)] font-black uppercase leading-none tracking-[0.18em] text-brass",
          )}
        >
          Operação {String(number).padStart(2, "0")}
        </p>
        <p className="animate-intro-sub mt-2 max-w-xl font-serif text-lg italic text-foreground/85">
          {title}
        </p>
      </div>
    </div>
  );
}
