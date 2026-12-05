import { HERO_GRENADE, CHANCELLOR_WEAPONS, chancellorWeaponById } from "@/game/battle/chancellor";
import { formatForce, unitForce } from "@/game/battle/force";
import type { BattleUnit, ChancellorWeaponId } from "@/game/battle/types";
import { cn } from "@/lib/utils";

/** PAINEL DO CHANCELER: a segunda mesa de comando. Aqui o jogador cuida do herói —
 *  troca de arma, arma a granada e vê a recarga — sem disputar espaço com as cartas
 *  e os mandatos das tropas. */
export function ChancellorPanel({
  hero,
  onWeapon,
  onGrenade,
  grenadeArmed,
}: {
  hero: BattleUnit;
  onWeapon: (weaponId: ChancellorWeaponId) => void;
  onGrenade: () => void;
  grenadeArmed: boolean;
}) {
  const current = chancellorWeaponById(hero.heroWeaponId);
  const hpPct = Math.max(0, Math.min(1, hero.hp / hero.maxHp));
  const grenadeCd = hero.heroGrenadeCd ?? 0;
  const grenadeReady = grenadeCd <= 0;
  const grenadePct = grenadeReady ? 1 : 1 - grenadeCd / HERO_GRENADE.cooldown;

  return (
    <div
      data-testid="chancellor-panel"
      className="flex flex-col gap-2 border border-primary/35 bg-[linear-gradient(135deg,oklch(0.16_0.018_80),oklch(0.1_0.01_80))] p-2"
    >
      <div className="flex flex-wrap items-end justify-between gap-x-3 gap-y-1">
        <div className="min-w-0">
          <p className="font-mono text-[8px] uppercase tracking-[0.26em] text-primary">
            Comando direto · Chanceler
          </p>
          <p className="truncate font-display text-lg leading-tight text-foreground">{hero.name}</p>
          <p className="font-mono text-[9px] uppercase tracking-wider text-muted-foreground">
            {current.name} · força {formatForce(unitForce(hero))}
          </p>
        </div>
        <div className="min-w-[112px] flex-1 sm:max-w-[180px]">
          <div className="flex justify-between font-mono text-[8px] uppercase tracking-wider text-muted-foreground">
            <span>Vida</span>
            <span className="tabular-nums">
              {Math.round(hero.hp)} / {Math.round(hero.maxHp)}
            </span>
          </div>
          <div className="mt-0.5 h-1.5 border border-border/70 bg-background/70">
            <div
              className={cn("h-full transition-all", hpPct > 0.35 ? "bg-ally" : "bg-enemy")}
              style={{ width: `${hpPct * 100}%` }}
            />
          </div>
        </div>
      </div>

      <div className="flex gap-1 overflow-x-auto pb-0.5 sm:grid sm:grid-cols-3 sm:overflow-visible">
        {CHANCELLOR_WEAPONS.map((w) => {
          const active = w.id === current.id;
          return (
            <button
              key={w.id}
              type="button"
              data-testid={`hero-weapon-${w.id}`}
              aria-pressed={active}
              onClick={() => onWeapon(w.id)}
              title={w.role}
              className={cn(
                "flex min-w-[150px] shrink-0 items-center justify-between gap-2 border px-2 py-1 text-left transition sm:min-w-0 sm:shrink",
                active
                  ? "border-primary bg-primary/15 text-primary"
                  : "border-border/70 bg-background/50 text-muted-foreground hover:border-primary/70 hover:text-primary",
              )}
            >
              <span className="flex min-w-0 flex-col">
                <span className="font-mono text-[10px] font-bold uppercase tracking-wider">
                  {w.short} · {w.name}
                </span>
                <span className="truncate font-mono text-[8px] uppercase tracking-wider opacity-70">
                  {w.dmg} dano · {w.range} alc · {w.cooldown.toFixed(2)}s
                </span>
              </span>
              <span className="font-mono text-[8px] uppercase tracking-wider">
                {active ? "EM USO" : "TROCAR"}
              </span>
            </button>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          data-testid="hero-grenade"
          aria-pressed={grenadeArmed}
          disabled={!grenadeReady}
          onClick={onGrenade}
          title={
            grenadeReady
              ? "Armar granada e tocar no mapa para lançar"
              : `Recarregando: ${Math.ceil(grenadeCd)}s`
          }
          className={cn(
            "flex min-w-[164px] items-center justify-between gap-3 border px-2 py-1 transition disabled:cursor-not-allowed disabled:opacity-50",
            grenadeArmed
              ? "border-primary bg-primary/20 text-primary"
              : "border-border/70 bg-background/50 text-muted-foreground hover:border-primary/70 hover:text-primary",
          )}
        >
          <span className="flex flex-col">
            <span className="font-mono text-[10px] font-bold uppercase tracking-wider">
              Granada de mão
            </span>
            <span className="font-mono text-[8px] uppercase tracking-wider opacity-70">
              {grenadeReady
                ? grenadeArmed
                  ? "Toque no mapa para lançar"
                  : "Dano em área · alcance curto"
                : `Recarregando · ${grenadeCd.toFixed(1)}s`}
            </span>
          </span>
          <span className="font-mono text-[9px] font-bold uppercase tracking-wider">
            {grenadeReady ? (grenadeArmed ? "MIRANDO" : "ARMAR") : "—"}
          </span>
        </button>
        <div className="min-w-[120px] flex-1">
          <div className="h-1.5 border border-border/70 bg-background/70">
            <div
              className={cn(
                "h-full transition-all",
                grenadeReady ? "bg-primary" : "bg-muted-foreground/60",
              )}
              style={{ width: `${Math.max(0, Math.min(1, grenadePct)) * 100}%` }}
            />
          </div>
          <p className="mt-0.5 font-mono text-[8px] uppercase tracking-wider text-muted-foreground">
            {grenadeReady ? "Granada pronta" : `${Math.ceil(grenadeCd)}s para a próxima granada`}
          </p>
        </div>
        <p className="font-mono text-[8px] uppercase tracking-wider text-muted-foreground">
          Q/E troca arma · G granada · setas movem
        </p>
      </div>
    </div>
  );
}
