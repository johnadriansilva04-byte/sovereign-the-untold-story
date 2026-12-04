// DOUTRINAS DE CAMPANHA — a cara de cada fase.
//
// O inimigo não é um boneco genérico que escala número: cada bloco de capítulos
// tem uma DOUTRINA própria — um jeito reconhecível de lutar, com telatório que o
// jogador aprende a ler e um contra-jogo que ele pode preparar. A assimetria é a
// aula: quem decora o padrão vence; quem entende o porquê vence sempre.
//
// Cada doutrina combina:
//  · PESOS — viés na pontuação de cartas e frentes da IA (AiWeights);
//  · ASSINATURA — um comportamento que só ela tem no motor (ponte, cerco, caça);
//  · TELATÓRIO — o que o jogador vê acontecendo e pode explorar;
//  · CONTRA-JOGO — a resposta que a fase ensina.

import type { AiWeights } from "./ai";

export type DoctrineSignature = "pontes" | "baluarte" | "caca" | "total" | null;

export interface EnemyDoctrine {
  id: string;
  name: string;
  /** Em qual bloco de capítulos ela comanda (faixas da campanha, 1..50). */
  fromChapter: number;
  /** Pesos que SOBREPÕEM os da IA inimiga naquele bloco. */
  weights: Partial<AiWeights>;
  /** Comportamento exclusivo no motor (ver ai.ts). */
  signature: DoctrineSignature;
  /** O que o jogador percebe no campo — a "assinatura" visível da fase. */
  telltale: string;
  /** A fraqueza explorável que a fase ensina a contra-atacar. */
  counter: string;
}

export const ENEMY_DOCTRINES: EnemyDoctrine[] = [
  {
    id: "ensaios",
    name: "Ensaios de Frente",
    fromChapter: 1,
    weights: {},
    signature: null,
    telltale: "O inimigo aprende a guerra junto com você: linhas simples, sem truque.",
    counter: "Doutrina básica — superioridade de posição e fogo resolve.",
  },
  {
    id: "pontes",
    name: "Colunas de Ponte",
    fromChapter: 7,
    weights: { aggression: 1.25, objective: 1.15, economy: 0.85, counter: 1.1 },
    signature: "pontes",
    telltale:
      "O inimigo massifica o avanço: em vez de se espalhar, ele empurra tudo por UMA ponte — o corredor fica lotado e previsível.",
    counter:
      "Leia a ponte que ele escolheu e feche-a: minas, ninhos de metralhadora e fogo de artilharia no gargalo transformam a coluna em fila.",
  },
  {
    id: "baluarte",
    name: "Baluarte de Fogo",
    fromChapter: 20,
    weights: {
      aggression: 0.65,
      economy: 1.2,
      objective: 1.25,
      support: 1.3,
      counter: 0.9,
    },
    signature: "baluarte",
    telltale:
      "O inimigo se entrinha: arma a retaguarda com artilharia, segura território e deixa você vir até ele.",
    counter:
      "Ele troca espaço por tempo — não alimente a artilharia dele. Reconhecimento revela as peças; contra-bateria e assalto às posições antes da linha assada.",
  },
  {
    id: "caca",
    name: "Guerra de Caça",
    fromChapter: 34,
    weights: {
      aggression: 1.45,
      counter: 1.2,
      support: 1.25,
      economy: 0.9,
      objective: 0.9,
    },
    signature: "caca",
    telltale:
      "O inimigo não defende território — caça: drones de combate, atiradores de elite e o próprio chanceler dele viram a linha de frente.",
    counter:
      "Unidade de caça é frágil de perto e depende de visão. Fumaça, guerra eletrônica e infantaria em mato despedaçam a matilha.",
  },
  {
    id: "total",
    name: "Guerra Total",
    fromChapter: 47,
    weights: {
      aggression: 1.3,
      economy: 1.1,
      objective: 1.2,
      support: 1.2,
      counter: 1.15,
      coord: 1.2,
    },
    signature: "total",
    telltale:
      "Tudo ao mesmo tempo: o inimigo late-game não escolhe frente — bombardeia, infiltra, cerca e contra-ataca no mesmo compasso.",
    counter:
      "Não há brecha única: se decide em profundidade — suprimentos cortados, defesas escalonadas e reservas para o contra-ataque.",
  },
];

/** Doutrina que comanda o inimigo neste capítulo (a última cuja faixa já abriu). */
export function enemyDoctrineForChapter(chapter: number | undefined): EnemyDoctrine | null {
  if (chapter === undefined) return null;
  let pick: EnemyDoctrine = ENEMY_DOCTRINES[0]!;
  for (const d of ENEMY_DOCTRINES) if (chapter >= d.fromChapter) pick = d;
  return pick;
}
