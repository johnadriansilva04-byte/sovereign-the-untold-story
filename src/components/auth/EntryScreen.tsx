import { useEffect, useState } from "react";
import { useNavigate } from "@tanstack/react-router";

import heroSovereign from "@/assets/hero-sovereign.jpg";
import { AmbientFX } from "@/components/fx/AmbientFX";
import { Frame } from "@/components/fx/Frame";
import { Seal } from "@/components/fx/Seal";
import { cn } from "@/lib/utils";
import { useProfile } from "@/game/progress/store";

type Mode = "entrar" | "criar";

// Tela de entrada: uma só, sem rolagem. O jogador entra na conta ou cria uma —
// o perfil e o progresso ficam salvos na conta dele.
export function EntryScreen() {
  const navigate = useNavigate();
  const { session, signInAccount, signUpAccount, playAsGuest } = useProfile();
  const [mode, setMode] = useState<Mode>("entrar");
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Quem já tem sessão não precisa passar por aqui.
  useEffect(() => {
    if (session) void navigate({ to: "/" });
  }, [session, navigate]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError(null);
    setBusy(true);
    try {
      const res =
        mode === "criar"
          ? await signUpAccount({ username, email, password, confirm })
          : await signInAccount(email, password);
      if (!res.ok) {
        setError(res.error ?? "Não foi possível concluir.");
        return;
      }
      void navigate({ to: "/" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="relative flex min-h-[100dvh] w-full items-stretch overflow-hidden bg-background">
      <img
        src={heroSovereign}
        alt=""
        aria-hidden
        className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-55"
      />
      <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(100deg,oklch(0.1_0.01_120/0.92)_0%,oklch(0.1_0.01_120/0.55)_46%,oklch(0.1_0.01_120/0.9)_100%)]" />
      <AmbientFX embers={28} />

      <div className="relative z-10 mx-auto grid h-full min-h-[100dvh] w-full max-w-7xl items-center gap-10 px-5 py-8 sm:px-8 lg:grid-cols-[minmax(0,1.05fr)_minmax(380px,430px)] lg:gap-14">
        <section className="relative hidden min-w-0 flex-col justify-center lg:flex">
          <p className="label-mono flex items-center gap-2 text-primary">
            <span className="h-px w-8 bg-primary/70" />
            Um jogo Variant · homenagem à FEB
          </p>
          <h1 className="text-brass-shine mt-2 font-display text-[clamp(4.5rem,9vw,8.5rem)] font-black uppercase leading-[0.8] tracking-[0.01em]">
            Sovereign
          </h1>
          <p className="mt-4 max-w-xl font-serif text-2xl italic leading-snug text-foreground/90">
            A história que não te contaram.
          </p>
          <p className="mt-3 max-w-lg text-sm leading-relaxed text-foreground/70">
            Da guerra híbrida de hoje aos pracinhas dos Apeninos: uma campanha em oito atos,
            batalhas em tempo real e um legado que atravessa do modo solo ao 1v1.
          </p>

          <div className="mt-6 flex max-w-lg flex-wrap gap-2 font-mono text-[9px] uppercase tracking-[0.18em]">
            {[
              "50 operações · 8 atos",
              "Combate territorial em tempo real",
              "Legado permanente no 1v1",
            ].map((tag) => (
              <span
                key={tag}
                className="flex items-center gap-1.5 border border-border/70 bg-background/40 px-2 py-1 text-muted-foreground backdrop-blur"
              >
                <span className="h-1 w-1 rotate-45 bg-primary" />
                {tag}
              </span>
            ))}
          </div>

          <div className="mt-10 flex items-center gap-4 border-t border-border/50 pt-4 font-mono text-[9px] uppercase tracking-[0.22em] text-muted-foreground/70">
            <span className="text-primary">Campanha</span>
            <span>→</span>
            <span>Legado</span>
            <span>→</span>
            <span>1v1</span>
            <span className="ml-auto text-muted-foreground/40">Ficha 1944–2026</span>
          </div>

          <Seal className="pointer-events-none absolute -right-4 -top-10 w-44 animate-float opacity-80 xl:-right-10 xl:w-52" />
        </section>

        <div className="relative mx-auto w-full max-w-md lg:mx-0">
          <div className="absolute -inset-3 -z-10 bg-primary/5 blur-2xl" aria-hidden />
          <div className="hud-panel hud-corners surface-command relative overflow-hidden p-6 sm:p-7">
            <Frame className="text-primary/70" />
            <span
              aria-hidden
              className="absolute inset-x-0 top-0 h-0.5 bg-gradient-to-r from-transparent via-primary to-transparent"
            />
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="font-display text-3xl font-black tracking-[0.2em]">
                  SOVEREIGN<span className="text-primary">.</span>
                </p>
                <p className="mt-1 font-mono text-[10px] uppercase tracking-[0.22em] text-muted-foreground">
                  {mode === "entrar" ? "Entrar na conta" : "Criar conta de comandante"}
                </p>
              </div>
              <span className="mt-1 border border-fact/40 px-2 py-0.5 font-mono text-[8px] uppercase tracking-[0.18em] text-fact">
                <span className="mr-1 inline-block h-1 w-1 animate-blink rounded-full bg-fact" />
                seguro
              </span>
            </div>

            <div className="mt-5 grid grid-cols-2 border border-border">
              {(["entrar", "criar"] as Mode[]).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => {
                    setMode(m);
                    setError(null);
                  }}
                  className={cn(
                    "py-2 font-mono text-[11px] uppercase tracking-[0.18em] transition",
                    mode === m
                      ? "btn-shine bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:bg-accent hover:text-foreground",
                  )}
                >
                  {m === "entrar" ? "Entrar" : "Criar conta"}
                </button>
              ))}
            </div>

            <form onSubmit={submit} className="mt-4 space-y-3">
              {mode === "criar" && (
                <Field label="Nome de usuário">
                  <input
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    autoComplete="username"
                    className="input-line"
                    placeholder="Ex.: Comandante Varela"
                  />
                </Field>
              )}
              <Field label="E-mail">
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  autoComplete="email"
                  className="input-line"
                  placeholder="voce@exemplo.com"
                />
              </Field>
              <Field label="Senha">
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete={mode === "criar" ? "new-password" : "current-password"}
                  className="input-line"
                  placeholder="••••••"
                />
              </Field>
              {mode === "criar" && (
                <Field label="Confirmar senha">
                  <input
                    type="password"
                    value={confirm}
                    onChange={(e) => setConfirm(e.target.value)}
                    autoComplete="new-password"
                    className="input-line"
                    placeholder="••••••"
                  />
                </Field>
              )}

              {error && (
                <p className="border border-destructive px-3 py-2 font-mono text-[11px] text-destructive">
                  {error}
                </p>
              )}

              <button
                type="submit"
                disabled={busy}
                className="btn-shine w-full bg-primary py-3 font-mono text-sm uppercase tracking-[0.2em] text-primary-foreground shadow-brass transition hover:brightness-110 disabled:opacity-50"
              >
                {busy ? "Processando…" : mode === "entrar" ? "Entrar" : "Criar e entrar"}
              </button>
            </form>

            <div className="mt-4 flex items-center gap-2">
              <span className="h-px flex-1 bg-border" />
              <span className="font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground">
                ou
              </span>
              <span className="h-px flex-1 bg-border" />
            </div>

            <button
              type="button"
              onClick={() => {
                playAsGuest();
                void navigate({ to: "/" });
              }}
              className="mt-3 w-full border border-border py-2.5 font-mono text-[11px] uppercase tracking-[0.2em] text-foreground transition hover:border-primary/60 hover:bg-primary/5 hover:text-primary"
            >
              Jogar agora, sem conta
            </button>

            <p className="mt-3 text-center font-mono text-[10px] leading-relaxed text-muted-foreground">
              Sem conta o progresso fica só neste dispositivo. A conta guarda campanha, baralho e
              conquistas.
            </p>
          </div>
          <p className="mt-3 text-center font-mono text-[9px] uppercase tracking-[0.2em] text-muted-foreground/50 lg:hidden">
            A história que não te contaram
          </p>
        </div>
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="label-mono">{label}</span>
      <span className="mt-1 block">{children}</span>
    </label>
  );
}
