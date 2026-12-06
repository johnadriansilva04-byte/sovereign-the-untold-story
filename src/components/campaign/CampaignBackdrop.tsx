import heroSovereign from "@/assets/hero-sovereign.jpg";
import { AmbientFX } from "@/components/fx/AmbientFX";

// Atmosfera única da campanha: a arte fica fixa atrás de todas as telas do fluxo
// (mapa, decisão, briefing, história) para o jogador não cair em preto chapado.
export function CampaignBackdrop() {
  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 z-0 overflow-hidden">
      <img
        src={heroSovereign}
        alt=""
        className="h-full w-full scale-105 object-cover opacity-60"
      />
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_50%_38%,oklch(0.16_0.012_120/0.02)_0%,oklch(0.13_0.012_120/0.55)_68%,oklch(0.1_0.01_120/0.88)_100%)]" />
      <div className="absolute inset-0 bg-[linear-gradient(180deg,oklch(0.1_0.01_120/0.5)_0%,transparent_18%,transparent_78%,oklch(0.1_0.01_120/0.78)_100%)]" />
      <AmbientFX embers={26} vignette={false} />
      <div className="scanlines absolute inset-0 opacity-25" />
    </div>
  );
}
