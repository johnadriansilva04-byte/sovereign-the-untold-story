// Modelo de dados da batalha tática de SOVEREIGN.
// A batalha é um sistema fechado: recebe um BattleConfig (montado a partir da camada
// geopolítica) e devolve um BattleResult que volta para o mapa. Nada aqui depende de rede.

import type { ChancellorLoadout } from "./chancellor";

export type Side = "blue" | "red";

export type UnitCategory =
  "infantaria" | "blindado" | "artilharia" | "defesa" | "reconhecimento" | "apoio";

export type TargetProfile = "terra" | "aereo" | "ambos";

export type Domain = "terra" | "aereo";

export type Order = "avancar" | "defender" | "manter" | "recuar" | "capturar";

export type Doctrine =
  | "Mobilidade"
  | "Defesa territorial"
  | "Poder de fogo"
  | "Infantaria"
  | "Mecanizada"
  | "Operações combinadas";

export type TerrainKind =
  "Campo aberto" | "Floresta" | "Montanha" | "Cidade" | "Travessia de rio" | "Região fortificada";

export type ObjectiveKind = "territorial" | "militar" | "operacional";

export type BattlePhase = "preparacao" | "mobilizacao" | "combate" | "pressao" | "resultado";

export type BattleOutcome = "vitoria" | "derrota" | "empate";

// Silhuetas distintas por unidade — o renderizador desenha cada modelo de forma própria.
export type UnitModel =
  | "soldado-fuzil"
  | "soldado-assalto"
  | "soldado-antitanque"
  | "engenheiro"
  | "canhao"
  | "artilharia-pesada"
  | "carro-prisao"
  | "lmf"
  | "tanque"
  | "vbld"
  | "lancador-missil"
  | "drone-recon"
  | "drone-combate"
  | "aa"
  | "fortificacao"
  | "posto"
  | "paraquedista"
  | "sniper"
  | "morteiro"
  | "caca-tanques"
  | "comboio"
  | "chanceler";

// ---------------------------------------------------------------------------
// Armas e projéteis
// ---------------------------------------------------------------------------

export type WeaponKind =
  | "fuzil" // raycast rápido com traçante
  | "automatica" // rajada rápida
  | "atgm" // foguete guiado antitanque
  | "canhao" // projétil direto com recuo
  | "obus" // tiro em arco, explosão em área
  | "lmf" // saturação de foguetes
  | "missil" // míssil guiado de longo alcance
  | "antiaereo" // tiro rápido guiado contra alvos aéreos
  | "drone"; // armamento leve de drone

/** ARSENAL DO CHANCELER: perfis que ele troca em campo. O tipo vive aqui para o
 *  motor e a interface compartilharem a mesma lista sem import circular. */
export type ChancellorWeaponId = "fuzil" | "escopeta" | "precisao";

export interface WeaponSpec {
  kind: WeaponKind;
  projectileSpeed: number; // unidades de mundo por segundo
  splash: number; // raio de dano em área (0 = alvo único)
  arc: boolean; // trajetória balística (morteiro/obus)
  homing: boolean; // persegue o alvo em movimento
  muzzle: number; // deslocamento do ponto de origem do disparo
  tracer?: boolean; // raio instantâneo (fuzil/automática)
  // RAJADA: quantos traçantes saem no mesmo gatilho. O dano continua no disparo
  // principal; os extras são o rastro real da rajada (leitura de arma automática).
  burst?: number;
  // DISPERSÃO: desvio padrão do ponto de impacto, em unidades de mundo a 30 de
  // distância do alvo (cresce linearmente com a distância). 0/undefined usa o
  // padrão do tipo de arma. Armas de precisão (fuzil, ATGM) erram pouco; morteiros
  // e canhões de campanha erram bastante — e é isso que dá valor ao terreno.
  dispersion?: number;
}

// Uma carta militar representa uma FORÇA, não um único personagem. O tamanho da força
// cresce com o nível da carta, dentro de limites rígidos de equilíbrio.
export interface SquadSpec {
  base: number; // unidades no nível 1
  perLevel: number; // unidades adicionais por nível acima de 1
  max: number; // teto de unidades (protege desempenho e equilíbrio)
  spacing: number; // espaçamento da formação visual (unidades de mundo)
}

// PRODUÇÃO TERRITORIAL: o que uma unidade-engenheiro fabrica quando está posta num
// território aliado. Cada entrada é uma carta militar que o canteiro sabe produzir e
// o tempo de obra em segundos — tanque sai a cada ~60s, fuzileiro a cada ~30s.
export interface ProducerEntry {
  cardId: string;
  buildTime: number;
}

/** ORDEM PREDITIVA: missão programada para uma peça que ainda vai sair da fábrica.
 *  Fica na fila do canteiro até o pelotão nascer; nesse momento o motor aplica a
 *  ordem e a remove. `cardId` limita a ordem a uma carta específica (sem ele, vale
 *  para a próxima peça do canteiro). */
export interface PendingOrder {
  id: string;
  side: Side;
  territoryId: string;
  cardId?: string;
  order: Order;
  x?: number;
  y?: number;
  objectiveId?: string;
  holdAtArrival?: boolean;
  createdAt: number;
}

export interface MilitaryCard {
  id: string;
  kind: "militar";
  name: string;
  short: string;
  category: UnitCategory;
  cost: number; // Energia
  hp: number;
  dmg: number;
  speed: number; // unidades de mundo por segundo
  range: number; // unidades de mundo
  cooldown: number; // segundos entre ataques
  targets: TargetProfile;
  domain: Domain; // como a própria unidade é atingida
  radius: number; // raio de colisão / captura
  model: UnitModel;
  weapon: WeaponSpec;
  // engenharia: constrói/repara bases avançadas
  builder?: boolean;
  // produção territorial: unidades que este engenheiro fabrica em território aliado
  producer?: ProducerEntry[];
  // TIPO DE FÁBRICA: cada engenheiro levanta/opera só a sua linha.
  factoryType?: FactoryType;
  // alvos preferenciais (IA) — ex.: antitanque prioriza blindados
  priority?: UnitCategory[];
  // CICLO DE CONTRAPESOS: multiplicadores de dano contra cada categoria inimiga.
  // Ex.: o tanque esmaga infantaria (×1.8) mas é presa do antitanque; o fuzileiro
  // derruba o antitanque (×1.8) mas mal arranha o blindado (×0.35). Nenhuma unidade
  // é imbatível — toda força tem uma fraqueza que a neutraliza.
  dmgVs?: Partial<Record<UnitCategory, number>>;
  ability?: string;
  role: string;
  unlocksTech?: string[]; // ids de tecnologia necessária (ponte com a campanha)
  // composição da força gerada por esta carta (1 = unidade única, ex.: tanque)
  squad?: SquadSpec;
  // CHANCELER: carta-herói. A unidade gerada é única, insubstituível e não pode ser
  // recomprada; o lado perde se ela morrer. Não entra no baralho normal.
  hero?: boolean;
}

export interface SupportCard {
  id: string;
  kind: "apoio";
  name: string;
  short: string;
  category: "apoio";
  cost: number;
  ability: SupportAbility;
  duration?: number; // segundos de efeito
  magnitude?: number; // dano / cura / alcance
  radius?: number;
  role: string;
  unlocksTech?: string[];
}

export type SupportAbility =
  | "ataque_aereo"
  | "fumaca"
  | "gas"
  | "reforcos"
  | "reparacao"
  | "barricada"
  | "interferencia"
  | "evacuacao"
  | "reconhecimento"
  | "paraquedistas"
  | "bombardeiro"
  | "minas"
  | "ninho";

export type Card = MilitaryCard | SupportCard;

// ---------------------------------------------------------------------------
// Arena
// ---------------------------------------------------------------------------

export interface ControlPoint {
  id: string;
  name: string;
  sector: "norte" | "central" | "sul" | "oeste" | "leste";
  x: number; // 0-100
  y: number; // 0-100
  radius: number;
  value: number; // peso na pontuação territorial
  owner: Side | "neutro";
  progress: Record<Side, number>; // 0-100
}

export interface Obstacle {
  id: string;
  kind: "rio" | "construcao" | "vegetacao" | "elevacao" | "barricada";
  x: number;
  y: number;
  radius: number;
  blocksGround: boolean;
  slow: number; // multiplicador de velocidade (1 = normal)
  cover: number; // redução de dano recebido (0-1)
  side?: Side; // barricadas pertencem a um lado
}

/** VILAREJO: território-oficina. Quando o lado o controla, ele produz sozinho a carta
 *  da sua especialidade (um vilarejo faz fuzileiros, outro faz tanques). A produção
 *  custa Sov/efetivo como qualquer outra — o vilarejo é uma FÁBRICA no mapa, não um
 *  gerador infinito. Fica parado enquanto houver inimigo dentro do perímetro. */
export interface VillageSpec {
  cardId: string;
  label: string;
  buildTime: number; // segundos por peça
  progress: number; // 0-100
}

// Ponto de expansão territorial: círculo branco luminoso que pode ser conquistado
// e, em seguida, receber uma base avançada construída por engenheiros.
// Quando `base` é true, o ponto é uma BASE NEUTRA já erguida no meio do mapa: além
// do marcador de captura, desenha uma instalação militar neutra a ser tomada.
export interface Territory {
  id: string;
  name: string;
  x: number;
  y: number;
  radius: number;
  owner: Side | "neutro";
  progress: Record<Side, number>; // 0-100
  base?: boolean;
  /** NÓ ESTRATÉGICO: território central que decide a vantagem. Quem o domina dobra a
   *  renda territorial e acelera a produção em 25% (ver updateEconomy/updateProduction). */
  strategic?: boolean;
  village?: VillageSpec;
}

// Estrutura fixa do motor (base principal, torre defensiva ou base avançada).
export type StructureKind = "base-principal" | "torre" | "base-avancada" | "prisao" | "ninho";

export interface StructureSpec {
  id: string;
  kind: StructureKind;
  side: Side;
  x: number;
  y: number;
  radius: number;
  hp: number;
  dmg: number; // dano por disparo (0 = estrutura passiva)
  range: number;
  cooldown: number;
  targets: TargetProfile;
  name: string;
  // tempo de construção de uma base avançada (segundos). 0 = já construída.
  buildTime?: number;
  // PRISÃO: lado do chanceler cativo mantido aqui. Destruir a estrutura o liberta.
  captiveSide?: Side;
}

export interface Structure {
  id: string;
  kind: StructureKind;
  side: Side;
  name: string;
  x: number;
  y: number;
  radius: number;
  hp: number;
  maxHp: number;
  dmg: number;
  range: number;
  cooldown: number;
  readyIn: number;
  targets: TargetProfile;
  alive: boolean;
  // construção progressiva de bases avançadas
  underConstruction: boolean;
  buildTime: number;
  buildProgress: number; // 0-100
  territoryId?: string;
  aim: number; // ângulo da torre/canhão (radianos)
  recoil: number; // recuo visual restante
  // PRISÃO: lado do chanceler preso nesta estrutura (undefined nas demais).
  captiveSide?: Side;
}

/**
 * Divisão de água intransponível para tropas terrestres. Só as pontes (`bridges`)
 * deixam passar: quem controla a cabeceira controla o fluxo entre os territórios.
 */
export interface WaterBand {
  id: string;
  /** Segmento central do rio, em coordenadas do mundo. */
  from: [number, number];
  to: [number, number];
  /** Largura da lâmina d'água (unidades do mundo). */
  width: number;
  /** Tabuleiros de ponte que abrem passagem na água. */
  bridges: Rect[];
  /** Curso a que o segmento pertence. Segmentos do mesmo curso são desenhados
   *  como UM rio contínuo (o motor continua colidindo por segmento). */
  course?: string;
}

/** PONTE CONSTRUÍVEL: travessia de rio que começa INTRANSITÁVEL e só vira passagem
 *  quando um engenheiro conclui a obra. Enquanto `built` é false, o tabuleiro NÃO
 *  consta em `arena.water[].bridges` — a água bloqueia tudo; concluída, o retângulo
 *  volta para a lista e o cruzamento passa a existir para aquele lado. */
export interface BridgeSite {
  id: string;
  bandIndex: number;
  bridgeIndex: number;
  x: number;
  y: number;
  w: number;
  h: number;
  buildTime: number; // segundos de obra
  progress: number; // 0-100
  built: boolean;
  builderId?: string; // engenheiro designado
}

export interface Arena {
  id: string;
  name: string;
  terrain: TerrainKind;
  description: string;
  controlPoints: ControlPoint[];
  territories: Territory[];
  structures: StructureSpec[];
  obstacles: Obstacle[];
  /** Rios/canais que bloqueiam terra firme; ausente = campo aberto. */
  water?: WaterBand[];
  /** Pontes do mapa já nascem transitáveis (campanha). Quando falso/ausente, cada
   *  tabuleiro vira um canteiro de obra no início da batalha. */
  bridgesPrebuilt?: boolean;
  /** Regra de encerramento: "annihilation" = só cai quem perde a base principal ou
   *  fica sem soldados; ignora relógio/objetivo territorial. */
  victory?: "annihilation";
  /** Efetivo inicial deste teatro (sobrepõe o padrão global). */
  troopPool?: number;
  /** Vida da Base Principal neste teatro (sobrepõe os 4000 do template). */
  baseHp?: number;
  /** Multiplicador de vida das unidades neste teatro (1 = padrão). */
  unitHp?: number;
  // rotas sugeridas (linhas de deslocamento) — usadas só para desenho e IA
  routes: { from: [number, number]; to: [number, number] }[];
  // ESTRADAS PROGRAMADAS: percursos fixos por módulo (coluna entre rios). As
  // unidades terrestres em marcha longa seguem a malha — a "estrada" é o caminho
  // oficial de avanço/retirada e passa pelas áreas de conquista.
  roads?: { id: string; module: number; points: [number, number][] }[];
  // fronteiras entre territórios vizinhos (traços no ponto médio) — a "linha de mapa"
  // que separa um território do outro. Só pares PRÓXIMOS entram aqui.
  frontiers?: { from: [number, number]; to: [number, number] }[];
  deployZone: { blue: Rect; red: Rect };
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

// ---------------------------------------------------------------------------
// Comandantes e doutrina
// ---------------------------------------------------------------------------

export type CommanderPersonality =
  "Cauteloso" | "Agressivo" | "Econômico" | "Oportunista" | "Metódico";

export interface Commander {
  id: string;
  name: string;
  personality: CommanderPersonality;
  doctrine: Doctrine;
  note: string;
}

export interface DoctrineModifier {
  id: Doctrine;
  summary: string;
  costMultiplier: Partial<Record<UnitCategory, number>>;
  speedMultiplier: Partial<Record<UnitCategory, number>>;
  dmgMultiplier: Partial<Record<UnitCategory, number>>;
  hpMultiplier: Partial<Record<UnitCategory, number>>;
  captureMultiplier: number;
  combinedArmsBonus: number; // bônus de dano quando 3+ categorias atuam juntas
}

// ---------------------------------------------------------------------------
// Estado da batalha
// ---------------------------------------------------------------------------

export type FactoryType = "infantaria" | "artilharia" | "blindado" | "aereo" | "apoio";

export interface BattleUnit {
  id: string;
  side: Side;
  cardId: string;
  name: string;
  short: string;
  category: UnitCategory;
  model: UnitModel;
  weapon: WeaponSpec;
  builder: boolean;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  dmg: number;
  speed: number;
  range: number;
  cooldown: number;
  readyIn: number;
  radius: number;
  targets: TargetProfile;
  domain: Domain;
  // CHANCELER: unidade-herói única e insubstituível. Não vem de carta; é protegida e
  // perde a guerra se morrer. Controlada pelo jogador como qualquer outra unidade.
  hero?: boolean;
  /** ARMA ATUAL do chanceler (fuzil/escopeta/precisão). O motor troca os atributos
   *  da unidade ao equipar; a interface lê este id para marcar o botão ativo. */
  heroWeaponId?: ChancellorWeaponId;
  /** Recarga da granada de mão do chanceler, em segundos. 0 = pronta. */
  heroGrenadeCd?: number;
  // CONTROLE DIRETO (chanceler): vetor de comando em tempo real, -1..1 por eixo.
  // Enquanto for diferente de zero, o motor move a unidade NESSA direção a cada passo
  // (velocidade própria, com contorno de obstáculo) em vez de seguir a IA — é o
  // "joystick": setas do teclado no desktop, analógico no celular. Sem o vetor, o
  // chanceler volta ao comportamento normal (parado até receber ordem).
  driveX?: number;
  driveY?: number;
  // multiplicadores de dano contra cada categoria (ciclo de contrapesos). Copiado da
  // carta no lançamento; aplicado em damageUnit conforme a categoria do alvo.
  dmgVs?: Partial<Record<UnitCategory, number>>;
  // Disparos já feitos (rajada, granada a cada N, emboscada no primeiro tiro).
  shots?: number;
  // MARCA ALVO: segundos restantes de marcação — quem está marcado leva +25% de dano.
  markTimer?: number;
  order: Order;
  objectiveId?: string;
  /** DESTACAMENTO DE CAPTURA: uma unidade do pelotão sai sozinha para tomar o ponto
   *  enquanto o resto continua marchando para o próximo objetivo. */
  captureDetach?: boolean;
  /** Alvos de navegação FIXOS do motor (território e ponto de controle) quando não há
   *  destino explícito. Evitam o vaivém: sem eles, a unidade entre dois alvos quase
   *  equidistantes troca de rumo a cada quadro (a distância oscila enquanto ela anda) e
   *  oscila no lugar. Separados por TIPO para as duas buscas não competirem pelo mesmo id. */
  navTerrId?: string;
  navCpId?: string;
  /** Ponte escolhida para a travessia atual (`bandId:índice`). Mantém a tropa
   *  comprometida com UM vão enquanto ele serve, em vez de trocar de ponte a
   *  cada passo quando duas cabeceiras ficam quase equidistantes. */
  bridgeLock?: string;
  targetId?: string; // alvo atual (unidade)
  targetStructureId?: string; // alvo atual (estrutura)
  buildTerritoryId?: string; // território onde o engenheiro constrói
  /** PRODUÇÃO: fila de cartas que o engenheiro fabrica no território `prodTerritoryId`.
   *  Enquanto a fila não esvazia, a unidade produz em vez de caçar/construir base. */
  prodQueue?: string[];
  prodTerritoryId?: string;
  prodCardId?: string; // carta em produção agora
  prodProgress?: number; // segundos de obra decorridos
  /** FÁBRICA EM CICLO: ao esvaziar a fila, ela recomeça do template. */
  prodRepeat?: boolean;
  prodTemplate?: string[];
  /** TIPO DA FÁBRICA: cada engenheiro levanta UMA fábrica (fuzileiros, canhões,
   *  blindados ou aéreos). Outro engenheiro no mesmo campo levanta outra. */
  factoryType?: FactoryType;
  /** Obra da fábrica: 0-100. Só depois de pronta a linha começa a produzir. */
  factoryBuildProgress?: number;
  factoryBuildTime?: number;
  /** GUARNIÇÃO AUTOMÁTICA: instalação pesada que a peça recém-produzida vai tripular.
   *  Some quando o jogador dá uma ordem explícita (a ordem vence a guarnição). */
  garrisonStructureId?: string;
  /** BLINDADO SEM TRIPULAÇÃO: sai da fábrica parado até um fuzileiro chegar e assumir. */
  unmanned?: boolean;
  /** FUZILEIRO A CAMINHO: infantaria designada para tripular o blindado `crewTargetId`. */
  crewTargetId?: string;
  /** TRIPULAÇÃO: infantaria que foi absorvida por este blindado. */
  crewUnitId?: string;
  /** PONTE: canteiro de travessia que este engenheiro está construindo. */
  bridgeSiteId?: string;
  /** Tabela de produção copiada da carta do engenheiro (o que ele sabe fabricar). */
  producer?: ProducerEntry[];
  /** Canteiro RESERVADO pelo engenheiro enquanto ele MARCHA até lá (antes de iniciar a
   *  obra). Reservar na escolha — e não na chegada — evita que dois construtores elejam o
   *  mesmo território e fiquem empilhados brigando pela separação. */
  buildReservedId?: string;
  // esquadrão: todas as unidades de uma mesma carta/ordem compartilham o grupo.
  groupId: string;
  // Rótulo do PELOTÃO (tropa) a que a unidade pertence — "Tropa A", "Tropa B", … dado no
  // lançamento. Permite ao jogador ver e comandar o esquadrão inteiro como uma só peça.
  groupLabel?: string;
  // destino explícito definido pelo jogador (clique no mapa). Tem prioridade sobre
  // o objetivo automático enquanto a força não chega nem encontra combate.
  goalX?: number;
  goalY?: number;
  // true quando o destino foi escolhido pelo MOTOR (objetivo automático). Nesse caso
  // o destino é PEGAJOSO: não é consumido ao chegar (a força permanece para capturar
  // o ponto/território) e só troca quando outro objetivo fica bem mais perto. Sem
  // isso a unidade recalculava o alvo a cada quadro e oscilava entre pontos vizinhos,
  // parecendo travada. Destinos do jogador/IA não marcam esta flag e são consumidos.
  goalAuto?: boolean;
  // ESCOLTA: id do chanceler aliado que esta unidade acompanha. Quando definido, a
  // unidade abandona o avanço automático e passa a orbitar o chanceler, formando um
  // cerco pelo lado da ameaça — sem encostar nele.
  escortId?: string;
  // estrutura/território que o grupo deve atacar (ordem sobre um alvo do mapa)
  attackStructureId?: string;
  attackTerritoryId?: string;
  // quando true, ao chegar no destino a força assume posição defensiva (segura o
  // local) em vez de retomar o avanço automático. Ordens do jogador marcam true.
  holdAtGoal?: boolean;
  aim: number; // ângulo de mira (radianos)
  /** Direção do casco (radianos). Veículos andam de frente para onde vão e a torre gira
   *  sobre esse rumo; nasce igual à mira para a peça já entrar em campo apontada. */
  heading?: number;
  recoil: number; // recuo visual após disparo
  alive: boolean;
  engaged: boolean;
  // efeitos temporários
  smoke: number; // segundos restantes de ocultação
  jammed: number; // segundos restantes de interferência (não ataca)
  revealed: number; // segundos de revelação forçada
  seen: Record<Side, boolean>; // visibilidade calculada por lado (fog of war)
  // suporte: cura por pulso (0 = unidade de combate comum)
  heal: number;
  // RENDIÇÃO: quando uma unidade é cercada por força MUITO superior (1 contra 3+), o
  // sistema decide se ela se rende (vira prisioneira, sai de combate) ou se luta até o
  // fim — soldados de elite/heroicos recusam a rendição. O dado é do MOTOR, não um
  // efeito visual: rendida, a unidade para de atirar e pode ser capturada/eliminada.
  surrendered?: boolean;
  // Segundos restantes de hesitação antes de decidir render-se ou resistir.
  surrenderCheck?: number;
  // ALVO DE CAPTURA: a unidade porta uma carta que o NOSSO lado não possui. As tropas
  // têm inteligência para reconhecê-la em campo e priorizá-la — abatê-la pode render a
  // carta (espólio de guerra). Marcado no nascimento a partir do baralho adversário.
  bounty?: boolean;
  // A unidade é o ALVO DE CAPTURA em campo: o chanceler adversário ou a unidade que
  // porta a carta nova do inimigo. Recebe um marcador visual próprio e é o alvo válido
  // da ordem "capturar".
  captureTarget?: boolean;
  // ORDEM CAPTURAR: alvo designado pelo jogador. Longe, a tropa atira para abater;
  // perto, inicia a carga da prisão (só tropas de assalto têm essa capacidade).
  captureOrder?: boolean;
  captureTargetId?: string;
  // Capacidade de PRENDER (carregar a prisão): infantaria de assalto/fuzileiros.
  canCapture?: boolean;
  // Carga em andamento (0-100) sobre o alvo designado.
  captureCharge?: number;
  // CATIVO: unidade dentro de um carro-prisão; não combate, não conta como tropa e é
  // libertada se o carro for destruído.
  captive?: boolean;
  // CARRO-PRISÃO: veículo blindado com grades que leva o cativo de volta à base aliada.
  prisonCar?: boolean;
  // Segundos restantes de fúria: a unidade desce sobre o alvo capturado e ignora a
  // escolta no caminho (usado na caçada de captura).
  frenzy?: number;
  // SUPRESSÃO: segundos restantes de fogo próximo/incessante. Enquanto suprimida a
  // unidade atira mais devagar e com dispersão maior — não morre, mas para de ser
  // letal. É o que faz uma barragem de artilharia parecer perigosa mesmo sem matar.
  suppressed?: number;
  // RETIRADA (rout): segundos restantes fugindo do combate em direção à base aliada.
  // A unidade não atira nem recebe ordens enquanto foge; ao expirar, volta à ordem
  // que tinha antes de quebrar (routOrder).
  routed?: number;
  routOrder?: Order;
  // Checagem de moral em andamento (hesitação antes da decisão de fugir ou resistir).
  routCheck?: number;
  // Velocidade atual (aceleração/frenagem): a unidade não atinge o ritmo máximo num
  // frame — acelera ao partir e freia ao chegar. Ausente = velocidade máxima.
  speedCur?: number;
  // nível da carta que originou a unidade (1-15)
  level: number;
  // fração do dano recebido que a unidade IGNORA por ser veterana (0-0,3). Aplicada
  // no motor (damageUnit), não é só um número de ficha.
  armor: number;
  // segundos restantes de "levou dano": a barra de vida só aparece nesse instante (ou
  // quando a unidade está selecionada). O campo limpa a poluição visual permanente.
  hitFlash: number;
  // ANTI-TRAVAMENTO (motor): segundos que a unidade está imóvel em marcha. Ao passar de
  // STALL_SECONDS o motor aplica um contorno lateral persistente (stallBypass) e zera o
  // contador. São estado do MOTOR — resolvem o empacamento, não são efeito visual.
  stall?: number;
  stallBypass?: number;
  stallSign?: number;
  // Âncora de progresso: se a unidade não se afasta dela, está travada (o jitter da
  // separação a move alguns centímetros sem sair do lugar, o que enganaria um detector
  // que só olhasse o deslocamento por quadro).
  stallAnchorX?: number;
  stallAnchorY?: number;
  // ESPERA TÁTICA NA MARGEM: moveToward marcou que a unidade aguarda uma ponte na
  // cabeceira do rio. O anti-travamento respeita a parada — não é emperramento.
  waitingWater?: boolean;
  // Na fila da margem: a unidade já encostou na água e SEGURA a posição (com
  // histérese — entra a ~4.5 do rio, só retoma se afastarem >7). É o que faz a
  // coluna esperar em linha em vez de vibrar no limite do posto de espera.
  bankHold?: boolean;
  // Margem de espera registrada (banda do rio + coordenada ao longo dela): o
  // slot da fila é calculado a partir de ONDE a unidade chegou, não da posição
  // atual — sem isso o alvo recuava junto com ela e ela nunca "chegava".
  bankWaitBand?: number;
  bankWaitPos?: number;
  // ESTRADA PROGRAMADA: fila de pontos do percurso fixo que a unidade segue em
  // marcha longa. `roadGoalX/Y` guarda o destino final da rota — mudou a ordem,
  // a fila é recalculada. Unidade fora da estrada retoma o caminho mais próximo.
  roadPath?: { x: number; y: number }[];
  roadGoalX?: number;
  roadGoalY?: number;
  // Desgaste (atrito de campanha): a unidade perde vida continuamente em campo e um
  // pouco mais enquanto se desloca. O campo é grande; mandar tropa sem plano custa
  // caro — quem cruza o mapa inteiro chega debilitado, e quem fica parado também
  // definha. `wear` acumula os segundos de atrito para o motor escalar o dano.
  wear: number;
  // Carimbos dos últimos avisos táticos, para o texto de combate não repetir a cada
  // projétil (flanco/foco/supressão).
  flankFlash?: number;
  focusFlash?: number;
  suppressFlash?: number;
}

export type ProjectileKind = "tracer" | "shell" | "rocket" | "missile";

export interface Projectile {
  id: string;
  side: Side;
  kind: ProjectileKind;
  x: number;
  y: number;
  startX: number;
  startY: number;
  vx: number;
  vy: number;
  speed: number;
  dmg: number;
  splash: number;
  arc: boolean;
  homing: boolean;
  // multiplicadores de contrapeso herdados do atirador: aplicados no alvo atingido
  // (canhões/mísseis carregam a matriz junto com o projétil).
  dmgVs?: Partial<Record<UnitCategory, number>>;
  targetId?: string;
  targetKind?: "unit" | "structure";
  targetX: number;
  targetY: number;
  travelled: number; // para progresso visual do arco
  totalDistance: number;
  trail?: number; // acumulador da coluna de fumaça de foguetes/mísseis
  remaining: number; // tempo de vida restante
  alive: boolean;
}

export type EffectKind =
  | "muzzle"
  | "tracer"
  | "impact"
  | "explosion"
  | "smoke"
  | "gas"
  | "fire"
  | "spark"
  | "build"
  // TEXTO DE COMBATE: "FLANCO", "FOCO", "SUPRIMIDO" sobem do ponto do impacto por
  // alguns instantes. É leitura tática imediata, não só enfeite.
  | "text"
  // MARCA DE GUERRA: cratera/queimado persistente deixado por explosões e destruição.
  // Diferente dos demais efeitos, dura dezenas de segundos — o campo conta a história
  // da batalha depois que o fogo apagou.
  | "decal";

export interface VisualEffect {
  id: string;
  kind: EffectKind;
  x: number;
  y: number;
  x2?: number; // traçante
  y2?: number;
  radius: number;
  remaining: number;
  ttl: number;
  side?: Side;
  text?: string;
}

export interface EffectZone {
  id: string;
  kind: "fumaca" | "gas" | "barricada" | "reparacao" | "reconhecimento" | "minas";
  side: Side;
  x: number;
  y: number;
  radius: number;
  remaining: number;
  magnitude: number;
}

export interface HandCard {
  cardId: string;
  ready: boolean;
  /** Segundos até a carta voltar a ficar disponível (recarga pós-uso). */
  readyIn?: number;
}

export interface DeckState {
  hand: HandCard[]; // 4 na mão
  queue: string[]; // 4 na fila
  cycle: number;
}

export interface SideState {
  side: Side;
  /** Chanceler do jogador (identidade + equipamento), copiado do SideConfig. */
  hero?: ChancellorLoadout;
  countryId: string;
  countryName: string;
  flag: string;
  commander: Commander;
  doctrine: Doctrine;
  command: number;
  commandMax: number;
  regen: number; // por segundo
  // Moeda da partida: renda das bases avançadas + recompensa por combate. Serve de
  // placar econômico e é convertida em prêmio ao fim da operação.
  coins: number;
  // Renda passiva atual (Sov/s vinda das bases avançadas), para exibir no HUD.
  income: number;
  // Acumulador do pagamento por lote das bases avançadas (a cada 45 s).
  incomeTimer: number;
  // Bônus econômico da nação: aumenta o VALOR do lote de Sov (nunca a frequência).
  economyBonus: number;
  mods?: SideModifiers | undefined; // bônus de acessórios equipados
  cardLevels: Record<string, number>; // nível por carta (1-15)
  deck: DeckState;
  units: BattleUnit[];
  kills: number;
  losses: number;
  structuresDestroyed: number;
  deployed: number;
  // Efetivo restante e teto do efetivo deste lado (soldados). Com troopRules, enviar
  // tropa consome homens e conquistar território NÃO devolve nenhum.
  troops: number;
  troopCap: number;
  score: number;
  // Prisioneiros feitos (inimigos rendidos capturados por este lado) e baixas
  // capturadas do próprio lado. Alimenta o relatório da operação.
  prisonersTaken: number;
  prisonersLost: number;
  // Cartas capturadas como espólio (abatendo unidades que portavam cartas ausentes do
  // nosso arsenal). Ao fim da operação vitoriosa, entram no inventário.
  capturedCards: string[];
}

export interface BattleLogEntry {
  t: number;
  side: Side | "sistema";
  kind:
    | "deploy"
    | "apoio"
    | "captura"
    | "baixa"
    | "ordem"
    | "evento"
    | "ia"
    | "construcao"
    | "destruicao";
  text: string;
}

export interface BattleConfig {
  id: string;
  missionName: string;
  objectiveKind: ObjectiveKind;
  objectiveText: string;
  duration: number; // segundos
  arena: Arena;
  blue: SideConfig;
  red: SideConfig;
  seed: number;
  // parâmetros operacionais (missões)
  militaryThreshold?: number; // % de perda que decide a partida
  operationalTarget?: { controlPointId: string; seconds: number };
  // ajuste do comandante adversário (dificuldade)
  aiDifficulty?: AiDifficulty;
  // DOUTRINA DE CAMPANHA do adversário (id de doctrines.ts): cada bloco de capítulos
  // tem uma estratégia reconhecível — pesos próprios e, nas fases marcadas, uma
  // assinatura comportamental (corredor de ponte, cerco de artilharia, caça).
  enemyDoctrine?: string;
  // PLANO DE GUERRA pré-estabelecido: rotação de produção que os engenheiros do lado
  // executam sozinhos quando postados em território aliado — a "fábrica" da fase.
  // Sem ele, o engenheiro volta ao comportamento clássico (só construir bases).
  warPlan?: { production?: Partial<Record<Side, string[]>> };
  // CARTA NOVA do adversário nesta operação: o adversário entra em campo com um COMBOIO
  // blindado que a porta. A unidade é o ALVO DE CAPTURA (visual próprio): abatê-la perde a
  // carta; capturá-la e conduzi-la à base rende a carta ao arsenal — junto com o chanceler
  // adversário, é objetivo da ordem "capturar".
  prizeCardId?: string;
  // EFETIVO: a guerra medida em soldados. Cada lado entra com o mesmo pool e cada
  // envio consome homens. Desligado, o motor volta ao Sov puro das partidas antigas.
  troopRules?: boolean;
  troopPool?: number; // soldados por lado (padrão TROOP_POOL)
  /** Cada carta militar leva um engenheiro junto: o pelotão constrói e produz. */
  engineerLeaders?: boolean;
  /** Segundos de abertura em que a IA só se organiza e produz, sem atacar. */
  aiOpeningSeconds?: number;
  /** MARCHA ESTRATÉGICA: multiplicador de velocidade quando o destino está em outro
   *  módulo. Dentro do módulo o combate continua na velocidade normal. */
  strategicMarchScale?: number;
  /** Ritmo global de deslocamento (só apresentação/jogo, não muda entre MACRO e
   *  APROXIMAR). Preserva as diferenças de velocidade entre infantaria, veículos e drones. */
  unitSpeedScale?: number;
  /** Piso de tempo para o objetivo operacional decidir a partida. Sem ele, uma
   *  captura cedo do ponto central encerrava a operação em poucos minutos. */
  operationalGateSeconds?: number;
  victory?: "annihilation";
  // CARTAS-ESPÓLIO: cartas do arsenal adversário que o jogador ainda não possui. As
  // tropas azuis as reconhecem em campo e priorizam abatê-las para capturar a carta.
  bountyCardIds?: string[];
  // CHANCELER: onde o único herói da batalha começa. "livre" = unidade em campo desde o
  // início; "preso" = cativo dentro de uma PRISÃO inimiga, libertado quando ela é destruída.
  heroSetup?: HeroSetup[];
  // MODO DO CHANCELER: cada batalha tem UM único chanceler em campo, e o modo diz de
  // quem ele é. "defender" = o NOSSO chanceler está em campo (proteja-o: se ele cai, a
  // batalha está perdida). "capturar" = o chanceler ADVERSÁRIO está em campo (tome-o ou
  // elimine-o: isso vence a batalha).
  chancellorMode?: ChancellorMode;
  // O chanceler DECIDE a partida? No modo "defender" perder o seu perde; no modo
  // "capturar" neutralizar o adversário vence. Sem este campo, a partida usa as regras
  // clássicas (destruir a base principal).
  heroDecisive?: boolean;
  /** Segundos mínimos antes de a queda do chanceler encerrar a partida. */
  heroGraceSeconds?: number;
}

export type ChancellorMode = "defender" | "capturar";

export interface HeroSetup {
  side: Side;
  status: "livre" | "preso";
  x: number;
  y: number;
}

export interface AiDifficulty {
  intervalMult: number; // <1 decide mais rápido
  commandMult: number; // multiplica teto/regeneração da IA
  reserveBonus: number; // soma à reserva que a IA guarda
  isLlm?: boolean | undefined;
}

export interface SideConfig {
  // CHANCELER DO JOGADOR: identidade criada na campanha e bônus do equipamento. Só o
  // lado azul recebe; o adversário usa a persona fixa do país (chancellorPersona).
  hero?: ChancellorLoadout;
  countryId: string;
  countryName: string;
  flag: string;
  commander: Commander;
  doctrine: Doctrine;
  deck: string[]; // 8 cartas
  commandMax: number;
  regen: number;
  /** Sov inicial do lado. Sem o campo, o motor usa o padrão de 500. O PvP usa este
   *  valor para materializar a "força inicial" que o jogador construiu na campanha. */
  startSov?: number;
  // ajustes econômicos vindos da campanha (não permitem "comprar vitória")
  economyBonus: number; // ex.: 0.05 => +5% de regeneração
  // acessórios equipados (bônus de unidade)
  mods?: SideModifiers;
  // nível de cada carta no baralho (1-15). Vida/dano/cura escalam por nível.
  cardLevels?: Record<string, number>;
}

export interface SideModifiers {
  commandMax?: number;
  dmg?: Partial<Record<UnitCategory, number>>;
  hp?: Partial<Record<UnitCategory, number>>;
  speed?: Partial<Record<UnitCategory, number>>;
  capture?: number;
  sight?: number;
}

// CARTA NOVA do adversário em campo: a unidade que a porta é o ALVO DE CAPTURA. Ela é
// usada pela IA como qualquer outra carta; se for abatida ou capturada, o estado registra
// o desfecho. Capturada (levada ao carro-prisão e entregue na base), a carta entra no
// arsenal do jogador ao fim da operação vitoriosa.
export interface PrizeCard {
  cardId: string;
  // Unidade viva que porta a carta (alvo de captura). Ausente após abatida/capturada.
  unitId?: string;
  captured: boolean;
  lost: boolean;
  /** Carta entregue na base aliada: garantida no arsenal. */
  extracted: boolean;
}

// CARRO-PRISÃO em campo: veículo blindado com grades que transporta um cativo (o
// chanceler adversário ou a unidade da carta nova) de volta à base aliada. Se for
// destruído no trajeto, o cativo escapa — a captura falha.
export interface PrisonCarState {
  id: string;
  side: Side; // lado que o opera (quem capturou)
  captiveSide: Side; // lado do cativo transportado
  // O que está preso: o chanceler ou a unidade da carta nova.
  captiveKind: "chanceler" | "carta";
  captiveCardId?: string;
  captured: boolean; // chegou à base: captura confirmada
  lost: boolean; // carro destruído no trajeto: cativo escapou
  x: number;
  y: number;
}

export interface BattleState {
  config: BattleConfig;
  t: number;
  phase: BattlePhase;
  running: boolean;
  blue: SideState;
  red: SideState;
  zones: EffectZone[];
  structures: Structure[];
  territories: Territory[];
  /** Pontes construíveis do teatro (uma por tabuleiro de `water[].bridges`). */
  bridges?: BridgeSite[];
  projectiles: Projectile[];
  effects: VisualEffect[];
  /** Ordens preditivas esperando a peça nascer no canteiro. */
  pendingOrders: PendingOrder[];
  log: BattleLogEntry[];
  outcome: BattleOutcome | null;
  reason: string;
  nextId: number;
  /** Sequência própria de efeitos/zonas: não desloca os ids das unidades (e o jitter
   *  de velocidade derivado deles). */
  fxSeq: number;
  aiTimer: number;
  tick: number; // contador de passos: alterna a ordem de atualização dos lados
  rng: number; // estado do gerador determinístico (mulberry32)
  holds: Record<string, number>; // tempo de manutenção por condição (vitória)
  // Estado do chanceler de cada lado. Sem heroSetup, ambos começam "livre" em campo.
  heroes: Record<Side, HeroStatus>;
  // Carta nova do adversário em campo (só existe quando a operação define prizeCardId).
  prize?: PrizeCard | undefined;
  // Carros-prisão em trânsito (cativo a caminho da base de quem capturou).
  prisonCars?: PrisonCarState[] | undefined;
  // Contador de PELOTÕES por lado: cada lançamento novo recebe o próximo rótulo
  // ("Tropa A", "Tropa B", …). É o nome que o jogador vê e usa para comandar o esquadrão.
  platoons?: Record<Side, number> | undefined;
}

export interface HeroStatus {
  unitId?: string;
  /**
   * Ciclo de vida do chanceler:
   *  - "livre":   em campo sob comando (livre para ir e vir).
   *  - "preso":   cativo numa prisão adversária; só entra em campo se for resgatado.
   *  - "fugindo": recém-resgatado, ainda em território hostil. PRECISA voltar para casa.
   *  - "seguro":  resgatado E de volta ao território controlado.
   *  - "morto":   eliminado; o lado perdeu a guerra.
   */
  state: "livre" | "preso" | "fugindo" | "seguro" | "morto";
  prisonId?: string;
  // O chanceler foi CAPTURADO em campo (levado pelo carro-prisão), não apenas começa
  // cativo numa prisão de cenário. Diferencia "preso por captura" de "preso a resgatar".
  captured?: boolean;
}

export interface BattleResult {
  configId: string;
  missionName: string;
  outcome: BattleOutcome;
  reason: string;
  duration: number;
  territorialScore: Record<Side, number>;
  controlPoints: Record<Side, number>;
  territories: Record<Side, number>;
  structuresDestroyed: Record<Side, number>;
  kills: Record<Side, number>;
  losses: Record<Side, number>;
  remainingCommand: Record<Side, number>;
  coins: Record<Side, number>;
  income: Record<Side, number>;
  pointsHeld: { id: string; name: string; sector: string; owner: Side | "neutro" }[];
  /** Carta capturada em campo nesta operação (null = carta não capturada). */
  prizeCardWon?: string | null;
  /** O chanceler adversário foi capturado e entregue na base aliada. */
  chancellorCaptured?: boolean;
  /** Prisioneiros rendidos feitos por cada lado (mecânica de rendição). */
  prisoners?: { blue: number; red: number };
  /** Cartas capturadas como espólio de guerra (ausentes do arsenal do vencedor). */
  capturedCards?: string[];
}

// ---------------------------------------------------------------------------
// Ações
// ---------------------------------------------------------------------------

export interface DeployAction {
  type: "deploy";
  side: Side;
  cardId: string;
  x: number; // destino da ordem (ponto de clique), NÃO ponto de nascimento
  y: number;
  /** Alvo explícito do clique (unidade/estrutura/território do mapa). */
  targetUnitId?: string;
  targetStructureId?: string;
  targetTerritoryId?: string;
}

// Alvo explícito de uma ordem: o que o jogador clicou no teatro. A força marcha
// até lá e ataca aquilo (unidade, estrutura ou território) em vez de escolher sozinha.
export interface DeployTarget {
  unitId?: string | undefined;
  structureId?: string | undefined;
  territoryId?: string | undefined;
  /** Soltar a carta sobre o PRÓPRIO chanceler destaca a tropa para escoltá-lo. */
  escortId?: string | undefined;
}

export interface SupportAction {
  type: "apoio";
  side: Side;
  cardId: string;
  x: number;
  y: number;
}

export interface OrderAction {
  type: "ordem";
  side: Side;
  /** Unidade avulsa, OU o grupo (tropa) inteiro quando `groupId` é informado. */
  unitId?: string;
  groupId?: string;
  order: Order;
  objectiveId?: string;
  /** DESTACAMENTO DE CAPTURA: uma unidade do pelotão sai sozinha para tomar o ponto
   *  enquanto o resto continua marchando para o próximo objetivo. */
  captureDetach?: boolean;
}

// Reposicionamento de uma força que JÁ está no campo: o jogador seleciona o
// esquadrão e indica um novo destino/alvo. É o que transforma o jogo em tabuleiro.
export interface RepositionAction {
  type: "reposicionar";
  side: Side;
  groupId?: string;
  unitId?: string;
  x: number;
  y: number;
  targetUnitId?: string;
  targetStructureId?: string;
  targetTerritoryId?: string;
  /** Ao chegar, para (padrão) ou volta a caçar o inimigo? */
  holdAtArrival?: boolean;
}

// Quebra uma tropa (grupo) em unidades independentes: cada uma passa a caçar o
// alvo que sua função neutraliza melhor.
export interface SeparateAction {
  type: "separar";
  side: Side;
  groupId: string;
}

// ORDEM DE CAPTURA: o jogador seleciona a TROPA e o ALVO (chanceler adversário ou a
// unidade da carta nova). A tropa marcha até o alvo: de longe atira para abater, de
// perto (se for tropa de assalto) inicia a carga da prisão. Ao prender, um carro-prisão
// é criado e conduz o cativo de volta à base aliada.
export interface CaptureAction {
  type: "capturar";
  side: Side;
  /** Tropa designada: a unidade avulsa OU o grupo (esquadrão) inteiro. */
  unitId?: string;
  groupId?: string;
  /** Alvo de captura (unidade marcada como captureTarget no campo adversário). */
  targetUnitId: string;
}

// LOTE: envia várias cartas de uma vez (a "operação" do HUD) a partir de uma base. O
// motor já fazia isso em `deployBatch`; expor como ação permite o lockstep do PvP
// aplicar o MESMO lote nos dois clientes com um único comando.
export interface BatchDeployAction {
  type: "lote";
  side: Side;
  requests: { cardId: string; count: number }[];
  x: number;
  y: number;
  originStructureId?: string;
  targetUnitId?: string;
  targetStructureId?: string;
  targetTerritoryId?: string;
  escortId?: string;
  holdAtArrival?: boolean;
}

// CONTROLE DIRETO: define o vetor do chanceler (setas/analógico). No PvP é um comando
// efêmero reenviado enquanto a tecla/analógico está pressionado; o lockstep o aplica
// no tick agendado, mantendo os dois clientes iguais.
export interface DriveAction {
  type: "dirigir";
  side: Side;
  unitId: string;
  dx: number;
  dy: number;
}

// ARSENAL DO CHANCELER: troca a arma equipada. A ação é aplicada no motor para o
// PvP lockstep e para o histórico; os atributos da unidade mudam na hora.
export interface ChancellorWeaponAction {
  type: "arma-chanceler";
  side: Side;
  unitId: string;
  weaponId: ChancellorWeaponId;
}

// GRANADA DO CHANCELER: alvo no mapa. O motor valida alcance e recarga, aplica dano
// em área e devolve o erro para a interface.
export interface ChancellorGrenadeAction {
  type: "granada-chanceler";
  side: Side;
  unitId: string;
  x: number;
  y: number;
}

export type BattleAction =
  | DeployAction
  | SupportAction
  | OrderAction
  | RepositionAction
  | SeparateAction
  | CaptureAction
  | BatchDeployAction
  | DriveAction
  | ChancellorWeaponAction
  | ChancellorGrenadeAction;
