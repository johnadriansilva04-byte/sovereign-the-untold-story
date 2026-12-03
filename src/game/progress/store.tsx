// Contexto global de perfil do jogador.
// Local-first: o estado vive no localStorage e é a fonte da verdade durante o jogo.
// A sincronização com o Supabase acontece em segundo plano e nunca bloqueia a jogabilidade.

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import type { NationState } from "@/game/battle/missions";
import { applyConsequences, consequencesOf, missionById } from "@/game/battle/missions";
import type { BattleResult } from "@/game/battle/types";
import {
  loadAccount,
  loadSession,
  restoreSession,
  signIn,
  signOut,
  signUp,
  startGuestSession,
  type Account,
  type AuthResult,
  type AuthSession,
  type Credentials,
} from "@/lib/auth";
import type { Difficulty, Reward, TechDef } from "./catalog";
import { copiesToLevel } from "@/game/battle/catalog";
import { chapterMetaById } from "./campaign";
import { decisionOption } from "./decisions";
import {
  applyChapterResult,
  buyGear,
  createProfile,
  grantGear,
  grantReward,
  loadProfile,
  saveProfile,
  resetProfile,
  setChancellorIdentity,
  syncUnlocks,
  toggleGear,
  type BattleRecord,
  type LevelUpInfo,
  type ProfileState,
  type SavedDeck,
} from "./profile";
import type { ChancellorIdentity } from "@/game/battle/chancellor";
import { ensureSession, pushBattleRecord, pushProfile } from "./sync";

// O jogo é local-first: nenhuma chamada de rede pode segurar a abertura da tela.
// Se o Supabase não responder em 2,5 s, seguimos com o perfil do localStorage.
function withTimeout<T>(promise: Promise<T>, fallback: T, ms = 2500): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((resolve) => {
      setTimeout(() => resolve(fallback), ms);
    }),
  ]);
}

// Mensagem usada quando o Supabase não está configurado — offline normal, não é falha.
const OFFLINE_MESSAGE = "Supabase não configurado.";

// Falhas que não merecem aparecer para o jogador: jogo offline, rede instável ou
// limite temporário de requisições do Supabase. O perfil local segue válido.
function isTransientSyncError(message: string | null): boolean {
  if (!message) return true;
  return (
    message === OFFLINE_MESSAGE ||
    /rate limit|429|fetch|network|failed to fetch|timeout|temporar/i.test(message)
  );
}

export interface ProfileContextValue {
  ready: boolean;
  profile: ProfileState;
  signedIn: boolean;
  lastError: string | null;
  /** Conta ativa (nula quando o jogador ainda não entrou). */
  account: Account | null;
  /** Sessão autenticada (nula antes do login). */
  session: AuthSession | null;
  /** Cria a conta do jogador e inicia a sessão. */
  signUpAccount: (c: Credentials) => Promise<AuthResult>;
  /** Entra numa conta existente. */
  signInAccount: (email: string, password: string) => Promise<AuthResult>;
  /** Entra direto no jogo, sem cadastro (progresso só neste dispositivo). */
  playAsGuest: () => void;
  /** Encerra a sessão (mantém o progresso local). */
  signOutAccount: () => Promise<void>;
  /** Conclui um capítulo, aplicando recompensa e desbloqueando o próximo. */
  completeChapter: (opts: {
    chapterId: string;
    result: BattleResult;
    difficulty: Difficulty;
    rewards?: Reward;
  }) => { reward: Reward; levelUps: LevelUpInfo[]; gearId?: string };
  /** Registra um resultado fora da campanha (treino/PvP). */
  recordBattle: (rec: Omit<BattleRecord, "id" | "createdAt">) => void;
  setNation: (nation: NationState) => void;
  /** Pesquisa uma tecnologia: consome pesquisa e aplica os efeitos à nação. */
  researchTech: (tech: TechDef) => boolean;
  /** Registra a escolha de um capítulo (dilema), aplicando o bônus único de pesquisa/soberanos. */
  chooseDecision: (chapterId: string, optionId: string) => void;
  /** Cria/edita o chanceler do jogador (nome, uniforme, estilo de comando). */
  setChancellor: (identity: ChancellorIdentity) => void;
  /** Equipa/desequipa uma peça do acervo do chanceler. */
  toggleChancellorGear: (gearId: string) => void;
  /** Compra uma peça com Sovereigns. */
  buyChancellorGear: (gearId: string) => void;
  saveDeck: (deck: SavedDeck) => void;
  setActiveDeck: (deckId: string) => void;
  setDisplayName: (name: string) => void;
  /** Remove cartas do inventário (usado quando se perde uma aposta no PvP). */
  removeCards: (cardIds: string[]) => void;
  /** Evolui uma carta para o próximo nível, consumindo cópias. */
  levelUpCard: (cardId: string) => boolean;
  hardReset: () => void;
  syncNow: () => Promise<void>;
}

const ProfileContext = createContext<ProfileContextValue | null>(null);

export function ProfileProvider({ children }: { children: ReactNode }) {
  // Estado inicial determinístico: o mesmo no servidor e na primeira renderização do cliente,
  // evitando divergência de hidratação. O perfil real do localStorage entra no efeito abaixo.
  const [profile, setProfile] = useState<ProfileState>(() => createProfile());
  const [signedIn, setSignedIn] = useState(false);
  const [lastError, setLastError] = useState<string | null>(null);
  const [account, setAccount] = useState<Account | null>(null);
  const [session, setSession] = useState<AuthSession | null>(null);
  const [ready, setReady] = useState(false);
  const profileRef = useRef<ProfileState>(profile);
  profileRef.current = profile;

  useEffect(() => {
    const loaded = syncUnlocks(loadProfile());
    setProfile(loaded);
    profileRef.current = loaded;
    saveProfile(loaded);
    // Sessão: entra direto se já houver conta/sessão neste dispositivo.
    setAccount(loadAccount());
    setSession(loadSession());
    void (async () => {
      const restored = await withTimeout(restoreSession(), null);
      if (restored) {
        setSession(restored);
        // O nome de exibição do perfil segue a conta, quando ainda é o padrão.
        const named = { ...profileRef.current };
        if (restored.username) named.displayName = restored.username;
        saveProfile(named);
        profileRef.current = named;
        setProfile(named);
      }
      const { userId, error } = await withTimeout(ensureSession(), {
        userId: null,
        error: "timeout",
      });
      setLastError(userId || isTransientSyncError(error) ? null : error);
      // Timeout não derruba a sessão local: o jogo continua no dispositivo.
      setSignedIn(Boolean(userId || loadSession()));
      if (userId) await pushProfile(profileRef.current);
      setReady(true);
    })();
  }, []);

  const persist = useCallback((next: ProfileState) => {
    const synced = syncUnlocks(next);
    saveProfile(synced);
    profileRef.current = synced;
    setProfile(synced);
    void pushProfile(synced);
  }, []);

  const completeChapter = useCallback<ProfileContextValue["completeChapter"]>(
    ({ chapterId, result, difficulty, rewards }) => {
      const current = profileRef.current;
      const now = new Date().toISOString();
      const {
        profile: applied,
        reward,
        levelUps,
      } = applyChapterResult(current, {
        chapterId,
        result,
        difficulty,
        rewards,
        recordId: `r-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        createdAt: now,
      });
      const nation = applyConsequences(
        { ...applied.nation },
        consequencesOf(result, missionById(result.configId)),
      );
      let next: ProfileState = { ...applied, nation };
      // PRÊMIO DE GUERRA: cada vitória libera a próxima peça do acervo do chanceler que
      // o capítulo já permite — o herói cresce junto com a campanha.
      let gearId: string | undefined;
      if (result.outcome === "vitoria") {
        const dropped = grantGear(next, chapterMetaById(chapterId)?.number ?? 1);
        next = dropped.profile;
        gearId = dropped.gearId;
      }
      persist(next);
      void pushBattleRecord({
        mode: "campanha",
        missionId: result.configId,
        missionName: result.missionName,
        outcome: result.outcome,
        difficulty,
        duration: result.duration,
        kills: result.kills.blue,
        losses: result.losses.blue,
        territorialScore: Math.round(result.territorialScore.blue),
        rewards: (result.outcome === "vitoria" ? reward : {}) as Record<string, unknown>,
      });
      return { reward, levelUps, ...(gearId ? { gearId } : {}) };
    },
    [persist],
  );

  const recordBattle = useCallback<ProfileContextValue["recordBattle"]>(
    (rec) => {
      const current = profileRef.current;
      if (!current) return;
      const record: BattleRecord = {
        ...rec,
        id: `r-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        createdAt: new Date().toISOString(),
      };
      persist({ ...current, records: [record, ...current.records].slice(0, 60) });
      void pushBattleRecord({
        mode: rec.mode,
        missionId: rec.missionId,
        missionName: rec.missionName,
        outcome: rec.outcome,
        difficulty: rec.difficulty,
        duration: rec.duration,
        kills: rec.kills,
        losses: rec.losses,
        territorialScore: rec.territorialScore,
      });
    },
    [persist],
  );

  const researchTech = useCallback<ProfileContextValue["researchTech"]>(
    (tech) => {
      const current = profileRef.current;
      if (!current) return false;
      if (current.nation.techs.includes(tech.id)) return false;
      if (current.research < tech.cost) return false;
      if (!(tech.requires ?? []).every((r) => current.nation.techs.includes(r))) return false;
      const eff = tech.effect ?? {};
      const clamp = (v: number) => Math.max(0, Math.min(100, v));
      const nation: NationState = {
        ...current.nation,
        techs: [...current.nation.techs, tech.id],
        military: clamp(current.nation.military + (eff.military ?? 0)),
        stability: clamp(current.nation.stability + (eff.stability ?? 0)),
        industry: clamp(current.nation.industry + (eff.industry ?? 0)),
        logistics: clamp(current.nation.logistics + (eff.logistics ?? 0)),
      };
      persist({ ...current, nation, research: current.research - tech.cost });
      return true;
    },
    [persist],
  );

  const setNation = useCallback<ProfileContextValue["setNation"]>(
    (nation) => {
      const current = profileRef.current;
      if (!current) return;
      persist({ ...current, nation });
    },
    [persist],
  );

  const chooseDecision = useCallback<ProfileContextValue["chooseDecision"]>(
    (chapterId, optionId) => {
      const current = profileRef.current;
      if (!current) return;
      const opt = decisionOption(chapterId, optionId);
      if (!opt) return;
      const already = current.decisions[chapterId];
      if (already === optionId) return;
      // O bônus único (pesquisa/soberanos) só é concedido na primeira vez que a opção é escolhida.
      const firstTime = already === undefined;
      const bonus = firstTime ? opt.effect : {};
      const next: ProfileState = {
        ...current,
        decisions: { ...current.decisions, [chapterId]: optionId },
        research: current.research + (bonus.research ?? 0),
        sovereigns: current.sovereigns + (bonus.sovereigns ?? 0),
      };
      persist(next);
    },
    [persist],
  );

  const setChancellor = useCallback<ProfileContextValue["setChancellor"]>(
    (identity) => {
      const current = profileRef.current;
      if (!current) return;
      persist(setChancellorIdentity(current, identity));
    },
    [persist],
  );

  const toggleChancellorGear = useCallback<ProfileContextValue["toggleChancellorGear"]>(
    (gearId) => {
      const current = profileRef.current;
      if (!current) return;
      persist(toggleGear(current, gearId));
    },
    [persist],
  );

  const buyChancellorGear = useCallback<ProfileContextValue["buyChancellorGear"]>(
    (gearId) => {
      const current = profileRef.current;
      if (!current) return;
      persist(buyGear(current, gearId));
    },
    [persist],
  );

  const saveDeck = useCallback<ProfileContextValue["saveDeck"]>(
    (deck) => {
      const current = profileRef.current;
      if (!current) return;
      const exists = current.decks.some((d) => d.id === deck.id);
      const decks = exists
        ? current.decks.map((d) => (d.id === deck.id ? deck : d))
        : [...current.decks, deck];
      persist({ ...current, decks });
    },
    [persist],
  );

  const setActiveDeck = useCallback<ProfileContextValue["setActiveDeck"]>(
    (deckId) => {
      const current = profileRef.current;
      if (!current) return;
      persist({ ...current, activeDeckId: deckId });
    },
    [persist],
  );

  const setDisplayName = useCallback<ProfileContextValue["setDisplayName"]>(
    (name) => {
      const current = profileRef.current;
      if (!current) return;
      persist({ ...current, displayName: name });
    },
    [persist],
  );

  const removeCards = useCallback<ProfileContextValue["removeCards"]>(
    (cardIds) => {
      const current = profileRef.current;
      if (!current) return;
      const cards = { ...current.inventory.cards };
      for (const id of cardIds) {
        const q = (cards[id] ?? 0) - 1;
        if (q <= 0) delete cards[id];
        else cards[id] = q;
      }
      // remove do baralho ativo cartas que não são mais possuídas
      const decks = current.decks.map((d) => ({
        ...d,
        cards: d.cards.filter((c) => (cards[c] ?? 0) > 0),
      }));
      persist({ ...current, inventory: { ...current.inventory, cards }, decks });
    },
    [persist],
  );

  const levelUpCard = useCallback<ProfileContextValue["levelUpCard"]>(
    (cardId) => {
      const current = profileRef.current;
      if (!current) return false;
      const level = current.cardLevels[cardId] ?? 1;
      const need = copiesToLevel(level);
      const owned = current.inventory.cards[cardId] ?? 0;
      if (need <= 0 || owned < need) return false;
      persist({
        ...current,
        cardLevels: { ...current.cardLevels, [cardId]: level + 1 },
      });
      return true;
    },
    [persist],
  );

  const hardReset = useCallback(() => {
    const fresh = resetProfile();
    profileRef.current = fresh;
    setProfile(fresh);
    void pushProfile(fresh);
  }, []);

  const signUpAccount = useCallback<ProfileContextValue["signUpAccount"]>(
    async (c) => {
      const res = await signUp(c);
      if (!res.ok || !res.session) return res;
      setSession(res.session);
      setAccount(loadAccount());
      const next = { ...profileRef.current, displayName: res.session.username };
      persist(next);
      const { userId } = await ensureSession();
      setSignedIn(Boolean(userId));
      return res;
    },
    [persist],
  );

  const signInAccount = useCallback<ProfileContextValue["signInAccount"]>(
    async (email, password) => {
      const res = await signIn(email, password);
      if (!res.ok || !res.session) return res;
      setSession(res.session);
      setAccount(loadAccount());
      const next = { ...profileRef.current, displayName: res.session.username };
      persist(next);
      const { userId } = await ensureSession();
      setSignedIn(Boolean(userId));
      if (userId) await pushProfile(profileRef.current);
      return res;
    },
    [persist],
  );

  const playAsGuest = useCallback(() => {
    const session = startGuestSession(profileRef.current.displayName);
    setSession(session);
    setAccount(loadAccount());
    persist({ ...profileRef.current, displayName: session.username });
    setSignedIn(false);
  }, [persist]);

  const signOutAccount = useCallback(async () => {
    await signOut();
    setSession(null);
    setSignedIn(false);
  }, []);

  const syncNow = useCallback(async () => {
    const current = profileRef.current;
    if (!current) return;
    const { userId } = await ensureSession();
    setSignedIn(Boolean(userId));
    const res = await pushProfile(current);
    if (!res.ok && res.error && !isTransientSyncError(res.error)) setLastError(res.error);
    else setLastError(null);
  }, []);

  const value = useMemo<ProfileContextValue>(() => {
    return {
      ready,
      profile,
      signedIn,
      lastError,
      account,
      session,
      signUpAccount,
      signInAccount,
      playAsGuest,
      signOutAccount,
      completeChapter,
      recordBattle,
      setNation,
      researchTech,
      chooseDecision,
      setChancellor,
      toggleChancellorGear,
      buyChancellorGear,
      saveDeck,
      setActiveDeck,
      setDisplayName,
      removeCards,
      levelUpCard,
      hardReset,
      syncNow,
    };
  }, [
    ready,
    profile,
    signedIn,
    lastError,
    account,
    session,
    signUpAccount,
    signInAccount,
    playAsGuest,
    signOutAccount,
    completeChapter,
    recordBattle,
    setNation,
    researchTech,
    chooseDecision,
    saveDeck,
    setActiveDeck,
    setDisplayName,
    removeCards,
    levelUpCard,
    hardReset,
    syncNow,
  ]);

  return <ProfileContext.Provider value={value}>{children}</ProfileContext.Provider>;
}

export function useProfile(): ProfileContextValue {
  const ctx = useContext(ProfileContext);
  if (!ctx) throw new Error("useProfile precisa estar dentro de <ProfileProvider>.");
  return ctx;
}
