import { useEffect, useRef } from "react";

import { cn } from "@/lib/utils";

type Ember = {
  x: number;
  y: number;
  r: number;
  vy: number;
  vx: number;
  a: number;
  hue: "ember" | "signal" | "ash";
  phase: number;
};

const PALETTE: Record<Ember["hue"], string> = {
  ember: "226, 166, 74",
  signal: "132, 200, 172",
  ash: "208, 199, 180",
};

function makeEmber(): Ember {
  const roll = Math.random();
  return {
    x: Math.random(),
    y: Math.random(),
    r: 0.5 + Math.random() * 1.9,
    vy: 0.012 + Math.random() * 0.032,
    vx: (Math.random() - 0.5) * 0.012,
    a: 0.16 + Math.random() * 0.5,
    hue: roll > 0.86 ? "signal" : roll > 0.55 ? "ash" : "ember",
    phase: Math.random() * Math.PI * 2,
  };
}

/**
 * Atmosfera viva do teatro: brasas subindo, aurora em deriva, grade tática e grão
 * de filme. Puramente decorativa — nunca intercepta clique e respeita
 * `prefers-reduced-motion` (aí fica só o fundo estático).
 */
export function AmbientFX({
  className,
  embers = 34,
  aurora = true,
  grid = true,
  vignette = true,
}: {
  className?: string;
  embers?: number;
  aurora?: boolean;
  grid?: boolean;
  vignette?: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce || embers <= 0) return;

    let width = 0;
    let height = 0;
    let dpr = 1;
    const particles = Array.from({ length: embers }, makeEmber);

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      dpr = Math.min(2, window.devicePixelRatio || 1);
      width = rect.width;
      height = rect.height;
      canvas.width = Math.max(1, Math.floor(width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);

    let raf = 0;
    let last = performance.now();
    const frame = (now: number) => {
      const dt = Math.min(64, now - last);
      last = now;
      ctx.clearRect(0, 0, width, height);
      for (const p of particles) {
        p.y -= (p.vy * dt) / 1000;
        p.x += (p.vx * dt) / 1000 + Math.sin(now / 2600 + p.phase) * 0.00006;
        if (p.y < -0.06) {
          p.y = 1.06;
          p.x = Math.random();
        }
        if (p.x < -0.06) p.x = 1.06;
        if (p.x > 1.06) p.x = -0.06;
        const flicker = 0.72 + Math.sin(now / 380 + p.phase) * 0.28;
        const rgb = PALETTE[p.hue];
        ctx.beginPath();
        ctx.fillStyle = `rgba(${rgb}, ${p.a * flicker})`;
        ctx.shadowBlur = p.r * 5;
        ctx.shadowColor = `rgba(${rgb}, ${p.a * 0.8})`;
        ctx.arc(p.x * width, p.y * height, p.r, 0, Math.PI * 2);
        ctx.fill();
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);

    const onVisibility = () => {
      cancelAnimationFrame(raf);
      if (!document.hidden) {
        last = performance.now();
        raf = requestAnimationFrame(frame);
      }
    };
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [embers]);

  return (
    <div
      aria-hidden
      className={cn("pointer-events-none absolute inset-0 overflow-hidden", className)}
    >
      {aurora && <div className="bg-aurora absolute inset-0 opacity-80" />}
      {grid && <div className="bg-grid-tactical absolute inset-0 opacity-[0.22]" />}
      <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />
      <div className="grain absolute inset-0 opacity-[0.14]" />
      {vignette && (
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_35%,oklch(0.1_0.01_120/0.75)_100%)]" />
      )}
    </div>
  );
}
