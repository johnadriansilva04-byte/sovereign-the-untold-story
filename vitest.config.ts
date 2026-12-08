import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import path from "node:path";

export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/test/setup.ts"],
    include: ["src/**/*.{test,spec}.{ts,tsx}"],
    // As simulações de partida completa (auto-treino, curva de dificuldade e as
    // 50 missões da regressão de movimento) rodam centenas de batalhas de ~250 s
    // de jogo cada; sob a carga paralela da suíte inteira, um teste isolado que
    // leva 9 s pode passar de 30 s. O teto generoso evita falso negativo por
    // contenção de CPU — travamentos reais ainda aparecem, só mais tarde.
    testTimeout: 120000,
  },
  resolve: {
    alias: { "@": path.resolve(__dirname, "./src") },
  },
});
