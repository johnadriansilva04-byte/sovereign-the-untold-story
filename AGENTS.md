<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

## What Lovable manages

Rules outside this block are the project's own. Change the pieces below in
Lovable, not by hand. With the [Lovable MCP](https://mcp.lovable.dev)
connected, `send_message` asks Lovable to do it; otherwise ask the user to
use the editor.

- **Database.** Do not add or edit `supabase/migrations/` or `drizzle/`.
  Ask Lovable to change the schema.
- **Generated files.** Do not edit a file whose header says it is automatically
  generated.
- **AI gateway.** Keep model calls on Lovable's gateway, and keep
  `LOVABLE_API_KEY` out of browser code.
- **Connectors.** Lovable provides native connectors. `list_connectors` shows
  which are enabled; `add_connector` only returns the dashboard link. When a
  connector is enabled, calls go through the connector gateway and need
  `LOVABLE_API_KEY`. When Lovable does not provide one, users can bring their
  own key and store it in Secrets.
- **Secrets.** Lovable manages them. Do not put secret values in the repo.
<!-- LOVABLE:END -->

<!-- SOVEREIGN:GRAN-STRATEGY (notas de trabalho do agente — fora do bloco Lovable) -->
## Roadmap: guerra territorial (sessão 2026)

Já implementado e commitado (main): realismo de combate (dispersão/supressão/rout/
decals/aceleração), guarnição de estruturas, contra-bateria, doutrinas por capítulo
(src/game/battle/doctrines.ts), produção territorial automática (updateProduction,
setProduction, warPlan em BattleConfig), ponte construível (BridgeSite,
setBridgeMission — rio nasce bloqueado, retângulo volta a water[].bridges ao concluir).

### Backlog aprovado pelo usuário (ordem)
1. Produção por BASE/canteiro com múltiplas linhas simultâneas (1 por engenheiro);
   infantaria produzida auto-guarnece armas pesadas (canhão/torre) salvo ordem.
2. Ordem PREDITIVA: programar destino/missão de tropa antes dela existir (fila de
   ordens esperando o pelotão se formar — "Tropa X → setor Y").
3. Especialista trocável: engenheiro de canhão assume fábrica de infantaria
   (setProduction já aceita nova fila; falta carta de engenheiro especializada e
   UI). Território neutro central = zona que decide vantagem (design pendente:
   renda dobrada? controle de pontes?).
   DECIDIDO: o "Nó Central" (`t-c`, `Territory.strategic`) dobra a renda
   territorial e acelera a produção em 25% enquanto um lado o domina
   (`holdsStrategic` em engine.ts). Especialistas `inf-eng-canhao` e
   `inf-eng-blindado` assumem o canteiro via `takeoverProduction`, que troca a
   fila e libera as linhas dos engenheiros comuns.
4. Visual de cidade: cerca quebrável no contorno, identidade por dono, arruamento;
   minimapa + câmera do mapa gigante seguindo chanceler com retorno suave.
5. UI de mandatos: menu contextual por tropa (clique na tropa → listinha de
   mandatos: avançar/defender/recuar/escoltar chanceler/produzir/construir ponte);
   2º clique no membro desce p/ indivíduo (assignEscort já aceita unitId).
6. IA usando produção e pontes conforme doutrina; mineiro espalhando minas;
   muro/ninho de MG construíveis; tropas mistas 15-25.

Regras do jogo (usuário): meta sempre a mesma — construir/proteger OU destruir
pontes, atravessar, aniquilar todas as bases inimigas (victory "annihilation").
Missões por ordem são PRÉ-ESTABELECIDAS e automáticas (avançar→ponte, defender→
fortificar, recuar→fallback); jogador só dá o mandato e intervém quando quer.
Efetivo alvo 200-300/lado; esquadrões de ~15-25; ~20-30min por partida.
Testes: npx vitest run (e2e ~60s); typecheck npx tsc --noEmit.
