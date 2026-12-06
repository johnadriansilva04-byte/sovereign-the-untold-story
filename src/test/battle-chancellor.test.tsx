import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { BattleScreen } from "@/components/battle/BattleScreen";
import { commanders, startingDeck } from "@/game/battle/catalog";
import { createBattle, equipChancellorWeapon, throwHeroGrenade } from "@/game/battle/engine";
import { buildBattleConfig, defaultNation, missionById } from "@/game/battle/missions";
import { ProfileProvider } from "@/game/progress/store";

function battleState() {
  const config = buildBattleConfig({
    nation: defaultNation,
    mission: missionById("m-apagao"),
    deck: startingDeck,
    commander: commanders[0]!,
    doctrine: commanders[0]!.doctrine,
    seed: 41,
  });
  return createBattle(config);
}

describe("arsenal do chanceler", () => {
  it("troca de arma e muda os atributos reais da unidade", () => {
    const state = battleState();
    const hero = state.blue.units.find((u) => u.hero)!;
    const baseRange = hero.range;

    expect(equipChancellorWeapon(state, "blue", hero.id, "precisao")).toBe(true);
    expect(hero.heroWeaponId).toBe("precisao");
    expect(hero.range).toBeGreaterThan(baseRange);
    expect(hero.dmg).toBeGreaterThan(34);

    expect(equipChancellorWeapon(state, "blue", hero.id, "escopeta")).toBe(true);
    expect(hero.heroWeaponId).toBe("escopeta");
    expect(hero.range).toBeLessThan(baseRange);
    expect(hero.weapon.burst).toBe(4);
  });

  it("granada atinge o aglomerado, entra em recarga e respeita o alcance", () => {
    const state = battleState();
    const hero = state.blue.units.find((u) => u.hero)!;
    const target = {
      ...hero,
      id: "u-alvo-granada",
      side: "red" as const,
      hero: false,
      groupId: "g-alvo-granada",
      x: hero.x + 3,
      y: hero.y,
      hp: 400,
      maxHp: 400,
      alive: true,
    };
    state.red.units.push(target);

    expect(throwHeroGrenade(state, "blue", hero.id, target.x, target.y)).toEqual({ ok: true });
    expect(target.hp).toBeLessThan(400);
    expect(hero.heroGrenadeCd).toBeGreaterThan(0);

    expect(throwHeroGrenade(state, "blue", hero.id, target.x, target.y).ok).toBe(false);
    hero.heroGrenadeCd = 0;
    expect(throwHeroGrenade(state, "blue", hero.id, hero.x + 60, hero.y).ok).toBe(false);
  });

  it("atalhos de teclado trocam arma e armam a granada no modo chanceler", () => {
    render(
      <ProfileProvider>
        <BattleScreen />
      </ProfileProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: /Iniciar operação/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Comando Global/ }));
    fireEvent.click(screen.getByTestId("command-mode-chanceler"));

    fireEvent.keyDown(window, { key: "e" });
    expect(screen.getByTestId("hero-weapon-escopeta")).toHaveAttribute("aria-pressed", "true");

    fireEvent.keyDown(window, { key: "g" });
    const grenade = screen.getByTestId("hero-grenade");
    expect(grenade).toHaveAttribute("aria-pressed", "true");

    fireEvent.keyDown(window, { key: "Escape" });
    expect(grenade).toHaveAttribute("aria-pressed", "false");
  });

  it("painel do chanceler troca de arma e arma a granada sem esconder o combate", () => {
    render(
      <ProfileProvider>
        <BattleScreen />
      </ProfileProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: /Iniciar operação/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Comando Global/ }));
    fireEvent.click(screen.getByTestId("command-mode-chanceler"));

    expect(screen.getByTestId("chancellor-panel")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Fuzileiros/ })).toBeNull();

    const precisao = screen.getByTestId("hero-weapon-precisao");
    fireEvent.click(precisao);
    expect(precisao).toHaveAttribute("aria-pressed", "true");

    const grenade = screen.getByTestId("hero-grenade");
    fireEvent.click(grenade);
    expect(grenade).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("grenade-range")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("command-mode-tropas"));
    expect(screen.queryByTestId("chancellor-panel")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Baralho/ }));
    expect(screen.getByRole("button", { name: /Fuzileiros/ })).toBeInTheDocument();
  });
});
