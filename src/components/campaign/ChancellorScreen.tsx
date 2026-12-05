import { useMemo, useState } from "react";

import { cn } from "@/lib/utils";
import { CampaignBackdrop } from "@/components/campaign/CampaignBackdrop";
import { ChancellorBust } from "@/components/battle/HeroCard";
import {
  CHANCELLOR_TRAITS,
  CHANCELLOR_UNIFORMS,
  defaultIdentity,
  traitById,
  uniformById,
  type ChancellorIdentity,
} from "@/game/battle/chancellor";
import {
  CHANCELLOR_GEAR,
  GEAR_SLOTS,
  TIER_NAME,
  chancellorLoadout,
  describeMods,
  equippedBySlot,
  nextGearDrop,
  type GearSlot,
} from "@/game/battle/chancellorGear";
import { militaryById } from "@/game/battle/catalog";
import { chapterMeta } from "@/game/progress/campaign";
import { chancellorIdentity } from "@/game/progress/profile";
import { useProfile } from "@/game/progress/store";

// TELA DO CHANCELER: duas funções no mesmo lugar — CRIAR o personagem (na entrada da
// campanha, antes da primeira operação) e equipá-lo depois. O retrato, o nome e o estilo
// ficam sempre visíveis à esquerda: é o rosto do jogador no campo.
export function ChancellorScreen({
  mode,
  onExit,
}: {
  mode: "create" | "armory";
  onExit: () => void;
}) {
  const { profile, setChancellor, toggleChancellorGear, buyChancellorGear } = useProfile();
  const initial = useMemo(() => chancellorIdentity(profile), [profile]);
  const [draft, setDraft] = useState<ChancellorIdentity>(() => ({
    ...initial,
    bio: profile.chancellor?.created ? initial.bio : "",
  }));
  const [slot, setSlot] = useState<GearSlot>("arma");
  // Na armaria o formulário começa recolhido: o foco é o equipamento; a identidade
  // continua a um clique ("Editar identidade").
  const [editing, setEditing] = useState(mode === "create");

  const created = Boolean(profile.chancellor?.created);
  const ownedGear = profile.chancellor?.ownedGear ?? [];
  const equipped = profile.chancellor?.equipped ?? [];
  const loadout = chancellorLoadout(draft, equipped);
  const uniform = uniformById(draft.uniformId);
  const trait = traitById(draft.traitId);
  const base = militaryById("hero-chanceler");
  const speed = base.speed + (loadout.mods.speed ?? 0);
  const hp = base.hp + (loadout.mods.hp ?? 0);
  const { speed: _speed, hp: _hp, ...otherMods } = loadout.mods;
  const extras = describeMods(otherMods);
  // Prêmio da próxima vitória: o jogador vê o que vai ganhar antes de entrar em campo.
  const reachedChapter = chapterMeta.reduce(
    (max, c) => (profile.chapters[c.id]?.status === "bloqueado" ? max : Math.max(max, c.number)),
    1,
  );
  const nextPrize = nextGearDrop(ownedGear, reachedChapter);

  const save = () => {
    setChancellor(draft);
    if (mode === "create" || created) onExit();
  };

  return (
    <div
      className={cn(
        "relative h-full w-full",
        mode === "armory" ? "overflow-y-auto" : "overflow-y-auto lg:overflow-hidden",
      )}
    >
      <CampaignBackdrop />
      <div className="relative z-10 mx-auto flex h-full min-h-0 w-full max-w-6xl flex-col px-4 py-4">
        <header className="flex shrink-0 flex-wrap items-end justify-between gap-3 border-b border-border/60 pb-2.5">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <p className="label-mono text-primary">
              {mode === "create" ? "Formação de comando" : "Chanceler em campo"}
            </p>
            <h1 className="font-display text-2xl font-black uppercase leading-none sm:text-3xl">
              {mode === "create" ? "Quem comanda" : "Seu chanceler"}
            </h1>
          </div>
          <p className="hidden max-w-md text-[11px] leading-snug text-muted-foreground md:block">
            {mode === "create"
              ? "O chanceler decide a guerra. O estilo muda os atributos dele em campo."
              : "Case o equipamento com o seu jeito de jogar."}
          </p>
          {mode === "armory" && (
            <button
              onClick={onExit}
              className="border border-border px-4 py-2 font-mono text-[11px] uppercase tracking-[0.18em] text-muted-foreground transition hover:border-primary hover:text-primary"
            >
              Voltar ao mapa
            </button>
          )}
        </header>

        <div className="mt-3 grid min-h-0 flex-1 gap-3 lg:grid-cols-[16.5rem_minmax(0,1fr)]">
          {/* RETRATO / FICHA */}
          <aside className="hud-panel hud-corners flex flex-col gap-2.5 self-start p-3">
            <div className="flex items-start gap-3">
              <div className="shrink-0 border border-border/80">
                <ChancellorBust uniform={uniform.color} className="h-24 w-24" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="font-mono text-[9px] uppercase tracking-[0.22em] text-primary">
                  Seu chanceler
                </p>
                <p className="truncate font-display text-xl font-bold uppercase leading-tight">
                  {draft.name.trim() || "Sem nome"}
                </p>
                <p className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                  {trait.name} · {uniform.name}
                </p>
                <div className="mt-2 flex flex-wrap gap-1">
                  <StatChip label="Passo" value={decimal(speed)} />
                  <StatChip label="Vida" value={Math.round(hp).toLocaleString("pt-BR")} />
                  <StatChip
                    label="Alcance"
                    value={decimal(base.range + (loadout.mods.range ?? 0))}
                  />
                </div>
              </div>
            </div>

            <div className="border-t border-border/60 pt-2">
              <p className="font-mono text-[9px] uppercase tracking-[0.2em] text-muted-foreground">
                Estilo · {trait.name}
              </p>
              <p className="mt-0.5 font-mono text-[10px] uppercase leading-snug text-fact">
                {describeMods(trait.mods).join(" · ")}
              </p>
              <p className="mt-1 line-clamp-2 text-[11px] leading-snug text-muted-foreground">
                {trait.bio}
              </p>
            </div>

            <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-2 font-mono text-[9px] uppercase tracking-wider text-muted-foreground">
              <span className="truncate">{loadout.weaponName ?? "Fuzil de dotação"}</span>
              {extras.length > 0 && <span className="text-fact">{extras.join(" · ")}</span>}
            </div>
          </aside>

          {/* FORMULÁRIO / ACERVO */}
          <div className="flex min-h-0 flex-col gap-3">
            {!editing && (
              <section className="hud-panel hud-corners flex flex-wrap items-center justify-between gap-2 p-2.5">
                <p className="text-[11px] leading-snug text-muted-foreground">
                  {trait.name} · {uniform.name} · {loadout.weaponName ?? "Fuzil de dotação"}
                </p>
                <button
                  onClick={() => setEditing(true)}
                  className="border border-border px-4 py-1.5 font-mono text-[10px] uppercase tracking-[0.18em] text-muted-foreground transition hover:border-primary hover:text-primary"
                >
                  Editar identidade
                </button>
              </section>
            )}

            {editing && (
              <section className="hud-panel hud-corners flex min-h-0 flex-col gap-2.5 p-3">
                <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
                  <label className="min-w-0">
                    <span className="font-mono text-[9px] uppercase tracking-[0.2em] text-muted-foreground">
                      Nome de guerra
                    </span>
                    <input
                      value={draft.name}
                      onChange={(e) => setDraft({ ...draft, name: e.target.value.slice(0, 22) })}
                      maxLength={22}
                      placeholder="Como a tropa vai te chamar"
                      className="mt-1 w-full border border-border bg-background/70 px-2.5 py-1.5 font-display text-base uppercase tracking-wide text-foreground outline-none focus:border-primary"
                    />
                  </label>
                  <div>
                    <span className="font-mono text-[9px] uppercase tracking-[0.2em] text-muted-foreground">
                      Uniforme
                    </span>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {CHANCELLOR_UNIFORMS.map((u) => (
                        <button
                          key={u.id}
                          onClick={() => setDraft({ ...draft, uniformId: u.id })}
                          className={cn(
                            "flex items-center gap-1 border px-1.5 py-1 font-mono text-[9px] uppercase tracking-wider transition",
                            draft.uniformId === u.id
                              ? "border-primary text-foreground"
                              : "border-border text-muted-foreground hover:border-primary/60",
                          )}
                        >
                          <span
                            className="inline-block h-2.5 w-2.5 border border-black/40"
                            style={{ background: u.color }}
                          />
                          {u.name}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {mode === "create" && (
                  <div className="border-t border-border/60 pt-2">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="font-mono text-[9px] uppercase tracking-[0.2em] text-muted-foreground">
                        Estilo de comando
                      </span>
                      <span className="font-mono text-[9px] uppercase tracking-wider text-primary/80">
                        muda os atributos em campo
                      </span>
                    </div>
                    <div className="mt-1.5 grid gap-1.5 sm:grid-cols-2 xl:grid-cols-3">
                      {CHANCELLOR_TRAITS.map((t) => {
                        const active = draft.traitId === t.id;
                        return (
                          <button
                            key={t.id}
                            onClick={() =>
                              setDraft({
                                ...draft,
                                traitId: t.id,
                                bio: t.id === draft.traitId ? draft.bio : t.bio,
                              })
                            }
                            className={cn(
                              "border p-2 text-left transition",
                              active
                                ? "border-primary bg-primary/10"
                                : "border-border hover:border-primary/60",
                            )}
                          >
                            <span className="flex items-center justify-between gap-2">
                              <span className="font-display text-xs font-bold uppercase leading-none">
                                {t.name}
                              </span>
                              <span
                                className={cn("h-1.5 w-1.5", active ? "bg-primary" : "bg-border")}
                              />
                            </span>
                            <span className="mt-1 block font-mono text-[9px] uppercase leading-snug text-fact">
                              {describeMods(t.mods).join(" · ")}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                    <p className="mt-1.5 line-clamp-2 text-[11px] leading-snug text-muted-foreground">
                      {trait.bio}
                    </p>
                  </div>
                )}

                <div className="mt-auto flex flex-wrap items-center gap-2 border-t border-border/60 pt-2">
                  <button
                    onClick={save}
                    disabled={!draft.name.trim()}
                    className="border border-primary bg-primary/15 px-5 py-2 font-mono text-[11px] uppercase tracking-[0.2em] text-primary transition hover:bg-primary/25 disabled:opacity-40"
                  >
                    {mode === "create" ? "Assumir o comando" : "Salvar chanceler"}
                  </button>
                  {mode === "create" && (
                    <button
                      onClick={() => {
                        setDraft(defaultIdentity());
                      }}
                      className="border border-border px-4 py-2 font-mono text-[10px] uppercase tracking-wider text-muted-foreground transition hover:text-foreground"
                    >
                      Padrão
                    </button>
                  )}
                  {mode === "armory" && (
                    <button
                      onClick={() => {
                        setDraft(initial);
                        setEditing(false);
                      }}
                      className="border border-border px-4 py-2 font-mono text-[10px] uppercase tracking-wider text-muted-foreground transition hover:text-foreground"
                    >
                      Cancelar
                    </button>
                  )}
                </div>
              </section>
            )}

            {created && (
              <GearSection
                slot={slot}
                onSlot={setSlot}
                owned={ownedGear}
                equipped={equipped}
                sovereigns={profile.sovereigns}
                nextPrize={
                  nextPrize
                    ? {
                        name: nextPrize.name,
                        bonuses: describeMods(nextPrize.mods).join(" · "),
                      }
                    : null
                }
                onToggle={toggleChancellorGear}
                onBuy={buyChancellorGear}
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function StatChip({ label, value }: { label: string; value: string }) {
  return (
    <span className="border border-border/70 bg-background/40 px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-wider">
      <span className="text-muted-foreground">{label}</span>{" "}
      <b className="text-foreground">{value}</b>
    </span>
  );
}

function decimal(value: number): string {
  return value.toFixed(1).replace(".", ",");
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <li className="flex items-baseline justify-between gap-2 font-mono text-[10px] uppercase tracking-wider">
      <span className="text-muted-foreground">{label}</span>
      <span className="truncate text-foreground">{value}</span>
    </li>
  );
}

function GearSection({
  slot,
  onSlot,
  owned,
  equipped,
  sovereigns,
  nextPrize,
  onToggle,
  onBuy,
}: {
  slot: GearSlot;
  onSlot: (slot: GearSlot) => void;
  owned: string[];
  equipped: string[];
  sovereigns: number;
  nextPrize: { name: string; bonuses: string } | null;
  onToggle: (gearId: string) => void;
  onBuy: (gearId: string) => void;
}) {
  const current = equippedBySlot(equipped);
  const items = CHANCELLOR_GEAR.filter((g) => g.slot === slot);
  const slotInfo = GEAR_SLOTS.find((s) => s.id === slot)!;

  return (
    <section className="hud-panel hud-corners flex flex-col gap-3 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-primary">
            Armaria do chanceler
          </p>
          <p className="text-[11px] text-muted-foreground">{slotInfo.hint}</p>
        </div>
        <span className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
          Sovereigns <b className="text-foreground">{sovereigns}</b>
        </span>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {GEAR_SLOTS.map((s) => (
          <button
            key={s.id}
            onClick={() => onSlot(s.id)}
            className={cn(
              "border px-2.5 py-1 font-mono text-[10px] uppercase tracking-wider transition",
              slot === s.id
                ? "border-primary bg-primary/10 text-foreground"
                : "border-border text-muted-foreground hover:border-primary/60",
            )}
          >
            {s.name}
            {current[s.id] && <span className="ml-1 text-primary">●</span>}
          </button>
        ))}
      </div>

      <ul className="flex flex-col gap-1.5">
        {items.map((gear) => {
          const has = owned.includes(gear.id);
          const isOn = equipped.includes(gear.id);
          return (
            <li
              key={gear.id}
              className={cn(
                "flex flex-wrap items-center gap-x-3 gap-y-1 border p-2",
                isOn ? "border-primary/70 bg-primary/10" : "border-border",
              )}
            >
              <div className="min-w-0 flex-1">
                <p className="font-display text-sm font-bold uppercase leading-none">
                  {gear.name}
                  <span className="ml-2 font-mono text-[9px] uppercase tracking-wider text-muted-foreground">
                    {TIER_NAME[gear.tier]}
                  </span>
                </p>
                <p className="mt-1 text-[11px] leading-snug text-muted-foreground">{gear.desc}</p>
                <p className="mt-0.5 font-mono text-[10px] uppercase text-fact">
                  {describeMods(gear.mods).join(" · ")}
                </p>
              </div>
              <button
                onClick={() => (has ? onToggle(gear.id) : onBuy(gear.id))}
                disabled={!has && sovereigns < gear.cost}
                title={
                  !has && sovereigns < gear.cost
                    ? `Faltam ${gear.cost - sovereigns} Sovereigns`
                    : (gear.desc ?? undefined)
                }
                className={cn(
                  "shrink-0 border px-3 py-1.5 font-mono text-[10px] uppercase tracking-wider transition",
                  isOn
                    ? "border-primary text-primary hover:bg-primary/10"
                    : has
                      ? "border-border text-foreground hover:border-primary"
                      : "border-border text-muted-foreground hover:border-primary hover:text-primary disabled:opacity-40",
                )}
              >
                {isOn ? "Equipado" : has ? "Equipar" : `Requisitar · ${gear.cost}`}
              </button>
            </li>
          );
        })}
      </ul>

      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1 border-t border-border/60 pt-2">
        <span className="font-mono text-[9px] uppercase tracking-[0.2em] text-primary">
          Próxima vitória
        </span>
        {nextPrize ? (
          <span className="font-mono text-[10px] uppercase tracking-wider text-foreground">
            {nextPrize.name}
            <span className="ml-2 text-fact">{nextPrize.bonuses}</span>
          </span>
        ) : (
          <span className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
            Acervo completo — todas as peças liberadas já caíram
          </span>
        )}
      </div>
      <p className="font-mono text-[9px] uppercase tracking-wider text-muted-foreground">
        Peças caem como prêmio de vitória; as que faltam podem ser requisitadas com Sovereigns
        ganhos nas operações.
      </p>
    </section>
  );
}
