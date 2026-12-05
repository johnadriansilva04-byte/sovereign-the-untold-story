import { createFileRoute } from "@tanstack/react-router";

import { HomeScreen } from "@/components/game/HomeScreen";
import { pageHead } from "@/components/game/shell";

export const Route = createFileRoute("/")({
  head: () =>
    pageHead(
      "A história que não te contaram",
      "SOVEREIGN: estratégia geopolítica, batalhas táticas e uma campanha que vai da guerra híbrida de hoje à Força Expedicionária Brasileira.",
    ),
  component: HomeScreen,
});
