import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator, AppState, BackHandler, ScrollView, StatusBar, StyleSheet, Text, TouchableOpacity, View, useWindowDimensions,
} from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import LinearGradient from 'react-native-linear-gradient';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import BrandTitle from '../components/games/BrandTitle';
import { useAuth } from '../auth/AuthProvider';
import { useAdConfig } from '../providers/AdConfigProvider';
import { useRewardedVideoAd } from '../services/googleAds';
import { usePlayPoints } from '../services/playPoints';
import { C, PointsPill } from '../games/runner/RunnerPanels';
import { createClaimQueue } from '../games/shared/claimQueue';
import { useInterstitial } from '../games/shared/useInterstitial';
import ChaseCanvas, { ChaseHandle } from '../games/chase/ChaseCanvas';
import { ACCENT, BRAND_GRAD, DPad, HowToSheet, LeaderboardSheet, MazeThumb, ShopSheet, ShopTab } from '../games/chase/ChasePanels';
import { ChaseProfile, EMPTY_PROFILE, EndResult, chaseApi, endPayload } from '../games/chase/api';
import {
  CHASE_REWARD_LABEL, COLS, ChaseConfig, DEFAULT_CONFIG, INTERSTITIAL_EVERY_GAMES, INTERSTITIAL_MIN_GAP_MS, MazeId, ROWS,
  isMazeUnlocked, previousMaze,
} from '../games/chase/config';
import { ChaseSummary, EV_BOT, EV_CAUGHT, EV_CLEAR, EV_POWER } from '../games/chase/rules';
import { Layout } from '../games/chase/render';
import { ChaseSettings, buzz, loadSettings, saveSettings } from '../games/chase/settings';

/** Maze picker card width (also used to scroll the selected card into view). */
const MAZE_CARD_W = 112;

/** Shown in Game Zone. Rewards are Play Points (shared with every game), never GH/s. */
export const BIT_CHASE_REWARD_LABEL = CHASE_REWARD_LABEL;

type Phase = 'menu' | 'starting' | 'playing' | 'paused' | 'over';

type EndState =
  | { kind: 'pending' }
  | { kind: 'saved'; r: EndResult }
  | { kind: 'offline' }
  | { kind: 'expired' }
  | { kind: 'failed' };

const HUD_H = 48;
/** /continue retries after a network/5xx failure (the life is given locally anyway). */
const CONTINUE_RETRY_MS = [1500, 4000];

export default function BitChaseScreen() {
  const navigation = useNavigation<any>();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const { user } = useAuth();
  const userId = String((user as any)?.id ?? (user as any)?.userId ?? '');
  const { ads } = useAdConfig();

  const canvas = useRef<ChaseHandle>(null);
  const mazeScroll = useRef<ScrollView>(null);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  const [phase, setPhase] = useState<Phase>('menu');
  const phaseRef = useRef<Phase>('menu');
  const setP = useCallback((p: Phase) => { phaseRef.current = p; if (mounted.current) setPhase(p); }, []);

  const [config, setConfig] = useState<ChaseConfig>(DEFAULT_CONFIG);
  const [profile, setProfile] = useState<ChaseProfile>(EMPTY_PROFILE);
  const [loadingProfile, setLoadingProfile] = useState(true);
  const sharedPoints = usePlayPoints();
  useEffect(() => {
    if (sharedPoints != null) setProfile(p => (p.points === sharedPoints ? p : { ...p, points: sharedPoints }));
  }, [sharedPoints]);

  const [settings, setSettings] = useState<ChaseSettings>(loadSettings);
  const updateSettings = useCallback((patch: Partial<ChaseSettings>) => {
    setSettings(s => { const n = { ...s, ...patch }; saveSettings(n); return n; });
  }, []);
  const vibrationRef = useRef(settings.vibration);
  vibrationRef.current = settings.vibration;

  const [sheet, setSheet] = useState<'shop' | 'board' | 'how' | null>(null);
  const [shopTab, setShopTab] = useState<ShopTab | undefined>(undefined);

  const maze = settings.maze;
  const mazeOpen = isMazeUnlocked(maze, profile.unlockedMazes, profile.bestLevel, config.mazes);
  const mazeBest = profile.best[maze] || 0;

  // ------------------------------------------------------------ data
  const loadProfile = useCallback(async () => {
    if (!userId) { setLoadingProfile(false); return; }
    try {
      const p = await chaseApi.profile(userId);
      if (mounted.current) setProfile(p);
    } catch { /* keep last; play offline */ }
    if (mounted.current) setLoadingProfile(false);
  }, [userId]);

  useEffect(() => {
    chaseApi.config().then(c => { if (mounted.current) setConfig(c); }).catch(() => { /* defaults */ });
    loadProfile();
  }, [loadProfile]);

  // ------------------------------------------------------------ layout
  const dpadSize = settings.dpad ? Math.round(Math.min(168, width * 0.44)) : 0;
  const dpadArea = settings.dpad ? dpadSize + 12 : 0;
  const layout: Layout = useMemo(() => {
    const hudY = insets.top + 4;
    const bottom = insets.bottom + 10;
    const availW = width - 20;
    const availH = height - (hudY + HUD_H) - bottom - dpadArea - 16;
    const cell = Math.max(8, Math.floor(Math.min(availW / COLS, availH / ROWS)));
    const ox = Math.round((width - cell * COLS) / 2);
    const oy = Math.round(hudY + HUD_H + 8 + Math.max(0, (availH - cell * ROWS) / 2));
    return { W: width, H: height, hudY, hudH: HUD_H, ox, oy, cell };
  }, [width, height, insets.top, insets.bottom, dpadArea]);
  const touchHeight = settings.dpad ? height - insets.bottom - dpadArea : height;

  // ------------------------------------------------------------ game state
  const session = useRef<string | null>(null);
  const offline = useRef(false);
  const queue = useRef(createClaimQueue());
  const lastSummary = useRef<ChaseSummary | null>(null);
  const endSent = useRef(false);
  const continueUsed = useRef(false);
  /** Set only once /continue succeeded (or answered CONTINUE_USED) for this session. */
  const continueConfirmed = useRef(false);
  const continueCall = useRef<Promise<void> | null>(null);
  const forfeited = useRef(false);
  /** Extra lives bought with Play Points this game (server-charged). */
  const boughtLives = useRef(0);
  const [buyingLife, setBuyingLife] = useState(false);
  const gamesFinished = useRef(0);
  const lastAdAt = useRef(0);
  const roundMaze = useRef<MazeId>(maze);
  const [summary, setSummary] = useState<ChaseSummary | null>(null);
  const [ended, setEnded] = useState(false);
  const [endState, setEndState] = useState<EndState>({ kind: 'pending' });
  const [localBest, setLocalBest] = useState<{ best: number; isBest: boolean }>({ best: 0, isBest: false });
  const [adNote, setAdNote] = useState<string | null>(null);

  // Menu preview: the selected maze with the equipped look.
  useEffect(() => {
    if (phase !== 'menu') return;
    canvas.current?.prepare({ maze, seed: 1, best: mazeBest, lives: profile.lives });
  }, [phase, maze, mazeBest, layout, profile.lives]);

  // ------------------------------------------------------------ finishing
  const sendEnd = useCallback((s: ChaseSummary) => {
    if (endSent.current) return;
    endSent.current = true;
    gamesFinished.current += 1;
    const mz = roundMaze.current;
    const prevBest = profile.best[mz] || 0;
    setLocalBest({ best: Math.max(prevBest, s.score), isBest: s.score > prevBest && s.score > 0 });
    // keep the menu's best and unlock progress current even before (or without) the server
    setProfile(p => {
      const best = Math.max(p.best[mz] || 0, s.score);
      const lvl = Math.max(p.bestLevel[mz] || 0, s.level);
      if (best === p.best[mz] && lvl === p.bestLevel[mz]) return p;
      return { ...p, best: { ...p.best, [mz]: best }, bestLevel: { ...p.bestLevel, [mz]: lvl } };
    });
    const sid = session.current;
    if (!sid || offline.current || !userId) { setEndState({ kind: 'offline' }); return; }
    setEndState({ kind: 'pending' });
    const pendingContinue = continueCall.current;
    queue.current(async () => {
      // the server rejects extraLife without a confirmed /continue: wait for it first
      if (pendingContinue) await pendingContinue.catch(() => undefined);
      return chaseApi.end(userId, sid, endPayload(s, continueConfirmed.current));
    })
      .then(r => {
        if (!mounted.current) return;
        setEndState({ kind: 'saved', r });
        if (r.best != null) setLocalBest({ best: r.best, isBest: r.isBest });
        setProfile(p => ({
          ...p,
          points: r.balance ?? p.points,
          bestLevel: r.bestLevel != null ? { ...p.bestLevel, [mz]: Math.max(p.bestLevel[mz] || 0, r.bestLevel) } : p.bestLevel,
          unlockedMazes: r.unlocked.length ? Array.from(new Set([...p.unlockedMazes, ...r.unlocked])) : p.unlockedMazes,
        }));
      })
      .catch((e: any) => {
        if (!mounted.current) return;
        setEndState({ kind: e?.status === 410 || e?.code === 'SESSION_EXPIRED' ? 'expired' : 'failed' });
      });
  }, [profile, userId]);

  const finish = useCallback(() => {
    const s = lastSummary.current;
    if (!s) return;
    setEnded(true);
    sendEnd(s);
  }, [sendEnd]);

  // Leaving with an unbanked game still banks it (fire and forget).
  const sendEndRef = useRef(sendEnd);
  sendEndRef.current = sendEnd;
  useEffect(() => () => {
    const s = lastSummary.current;
    if (s && !endSent.current && phaseRef.current === 'over') sendEndRef.current(s);
  }, []);

  // ------------------------------------------------------------ canvas events
  const onEvent = useCallback((ev: number) => {
    const on = vibrationRef.current;
    if (ev & EV_CAUGHT) buzz('caught', on);
    else if (ev & EV_CLEAR) buzz('clear', on);
    else if (ev & EV_BOT) buzz('bot', on);
    else if (ev & EV_POWER) buzz('power', on);
  }, []);

  /** A paid life needs the server (it charges first), so only in an online game. */
  const canBuyLife = () => !!session.current && !offline.current && !!userId && boughtLives.current < config.maxBoughtLives;
  const canContinue = () => !forfeited.current && (!continueUsed.current || canBuyLife());

  const onOver = useCallback((s: ChaseSummary) => {
    lastSummary.current = s;
    setSummary(s);
    canvas.current?.stop();
    setAdNote(null);
    setP('over');
    // No extra life on offer: the game is final, bank it straight away.
    if (!canContinue()) { setEnded(true); sendEnd(s); } else setEnded(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sendEnd, setP, config.maxBoughtLives, userId]);

  // ------------------------------------------------------------ ads
  const interstitial = useInterstitial(INTERSTITIAL_MIN_GAP_MS);
  const adEarned = useRef(false);
  const adPending = useRef(false);
  const [adWaiting, setAdWaiting] = useState(false);

  /** Confirm the extra life with the server; the life itself is already given. */
  const confirmContinue = useCallback((sid: string) => {
    const attempt = async () => {
      for (let i = 0; i <= CONTINUE_RETRY_MS.length; i++) {
        if (i > 0) await new Promise<void>(r => { setTimeout(() => r(), CONTINUE_RETRY_MS[i - 1]); });
        if (session.current !== sid) return; // a new game started meanwhile
        try {
          await chaseApi.continue(userId, sid);
          continueConfirmed.current = true;
          return;
        } catch (e: any) {
          if (e?.status === 409 || e?.code === 'CONTINUE_USED') { continueConfirmed.current = true; return; }
          // other 4xx will not fix themselves
          if (e?.status && e.status >= 400 && e.status < 500 && e.status !== 429) return;
        }
      }
    };
    continueCall.current = attempt();
  }, [userId]);

  const doContinue = useCallback(() => {
    if (continueUsed.current || phaseRef.current !== 'over') return;
    continueUsed.current = true;
    const sid = session.current;
    if (sid && !offline.current && userId) confirmContinue(sid);
    setP('playing');
    canvas.current?.revive();
  }, [confirmContinue, setP, userId]);

  const onAdReward = useCallback(() => { adEarned.current = true; }, []);
  const onAdClosed = useCallback(() => {
    if (!mounted.current) return;
    setAdWaiting(false);
    const earned = adEarned.current && adPending.current;
    adEarned.current = false;
    adPending.current = false;
    if (earned) doContinue();
  }, [doContinue]);
  const rewarded = useRewardedVideoAd(onAdReward, { primaryUnitId: ads.rewardedVideoId }, onAdClosed);

  const watchAdForLife = useCallback(() => {
    if (!rewarded.loaded) {
      rewarded.show(); // kicks off a load
      setAdNote('The video is not ready yet. Try again in a moment.');
      return;
    }
    setAdNote(null);
    adPending.current = true;
    adEarned.current = false;
    setAdWaiting(true);
    rewarded.show();
  }, [rewarded]);

  /** Extra life paid with Play Points: the server charges, then the life is given. */
  const buyLife = useCallback(async () => {
    const sid = session.current;
    if (buyingLife || phaseRef.current !== 'over' || !sid || !canBuyLife()) return;
    if (profile.points < config.lifePrice) { setAdNote(`You need ${config.lifePrice} Play Points for an extra life.`); return; }
    setBuyingLife(true);
    setAdNote(null);
    try {
      const r = await chaseApi.buyLife(userId, sid, boughtLives.current + 1);
      // the game may have been banked meanwhile (Finish is disabled while buying, but be safe)
      if (!mounted.current || session.current !== sid || phaseRef.current !== 'over' || endSent.current) return;
      boughtLives.current += 1;
      if (r.balance != null) setProfile(p => ({ ...p, points: r.balance as number }));
      setP('playing');
      canvas.current?.revive(true);
    } catch (e: any) {
      if (!mounted.current) return;
      setAdNote(
        e?.code === 'INSUFFICIENT_POINTS' ? 'Not enough Play Points for an extra life.' :
          e?.code === 'NO_LIVES_LEFT' ? `You can buy up to ${config.maxBoughtLives} extra lives per game.` :
            'Could not reach the server. Try again.',
      );
      if (e?.code === 'NO_LIVES_LEFT') boughtLives.current = config.maxBoughtLives;
    } finally {
      if (mounted.current) setBuyingLife(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [buyingLife, config.lifePrice, config.maxBoughtLives, profile.points, setP, userId]);

  // ------------------------------------------------------------ flow
  const pause = useCallback(() => {
    if (phaseRef.current !== 'playing') return;
    canvas.current?.pause();
    setP('paused');
  }, [setP]);

  const resume = useCallback(() => {
    if (phaseRef.current !== 'paused') return;
    setP('playing');
    canvas.current?.resume();
  }, [setP]);

  const startGame = useCallback(async () => {
    const p = phaseRef.current;
    if (p !== 'menu' && p !== 'over') return;
    if (!config.enabled) return;
    if (!mazeOpen) { setShopTab('mazes'); setSheet('shop'); return; }
    setP('starting');
    roundMaze.current = maze;
    session.current = null;
    offline.current = false;
    endSent.current = false;
    continueUsed.current = false;
    continueConfirmed.current = false;
    continueCall.current = null;
    forfeited.current = false;
    boughtLives.current = 0;
    lastSummary.current = null;
    queue.current = createClaimQueue();
    setSummary(null);
    setEnded(false);
    setEndState({ kind: 'pending' });
    let seed = (Date.now() ^ Math.floor(Math.random() * 2147483647)) | 0;
    let lives = profile.lives;
    try {
      if (!userId) throw new Error('no user');
      const r = await chaseApi.start(userId, maze);
      session.current = r.sessionId;
      seed = r.seed;
      // the server's count (upgrades it knows about) is what /end is checked against
      if (r.lives != null) {
        lives = r.lives;
        if (r.lives !== profile.lives) setProfile(p => ({ ...p, lives: r.lives as number }));
      }
    } catch (e: any) {
      if (e?.status === 403 && e?.code === 'MAZE_LOCKED') {
        // the server disagrees about the unlock: refresh and send the player to the shop
        if (!mounted.current) return;
        loadProfile();
        setP('menu');
        setShopTab('mazes');
        setSheet('shop');
        return;
      }
      offline.current = true; // still playable; points just are not saved
    }
    if (!mounted.current) return;
    canvas.current?.prepare({ maze, seed, best: profile.best[maze] || 0, lives });
    setP('playing');
    canvas.current?.start();
  }, [config.enabled, mazeOpen, maze, profile, setP, userId, loadProfile]);

  /** Interstitial at most once every N finished games, only on the player's tap. */
  const afterBreak = useCallback((go: () => void) => {
    const n = gamesFinished.current;
    if (n > 0 && n % INTERSTITIAL_EVERY_GAMES === 0 && lastAdAt.current !== n) {
      lastAdAt.current = n;
      interstitial.showThen(() => { if (mounted.current) go(); });
    } else {
      go();
    }
  }, [interstitial]);

  const playAgain = useCallback(() => {
    if (!ended) finish();
    afterBreak(() => { setP('menu'); setTimeout(() => { if (mounted.current) startGame(); }, 0); });
  }, [afterBreak, ended, finish, setP, startGame]);

  const toMenu = useCallback(() => {
    if (!ended) finish();
    afterBreak(() => { setP('menu'); setSummary(null); });
  }, [afterBreak, ended, finish, setP]);

  const endFromPause = useCallback(() => {
    forfeited.current = true;
    canvas.current?.forfeit();
  }, []);

  // ------------------------------------------------------------ lifecycle guards
  const toMenuRef = useRef(toMenu);
  toMenuRef.current = toMenu;
  useFocusEffect(useCallback(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      const p = phaseRef.current;
      if (p === 'menu') return false;
      if (p === 'playing') { pause(); return true; }
      if (p === 'paused') { resume(); return true; }
      if (p === 'over') { toMenuRef.current(); return true; }
      return true; // starting: wait
    });
    return () => sub.remove();
  }, [pause, resume]));

  useEffect(() => {
    const sub = AppState.addEventListener('change', st => { if (st !== 'active') pause(); });
    return () => sub.remove();
  }, [pause]);

  useEffect(() => navigation.addListener('blur', () => pause()), [navigation, pause]);

  // ------------------------------------------------------------ render
  const playing = phase === 'playing';
  const mazeName = (id: MazeId) => config.mazes.find(m => m.id === id)?.name || id;

  return (
    <View style={styles.root}>
      <StatusBar hidden={playing} barStyle="light-content" translucent backgroundColor="transparent" />
      <ChaseCanvas
        ref={canvas}
        width={width}
        height={height}
        layout={layout}
        skin={profile.equipped.skin}
        theme={profile.equipped.theme}
        touchHeight={touchHeight}
        onEvent={onEvent}
        onOver={onOver}
      />

      {playing && (
        <TouchableOpacity style={[styles.pauseBtn, { top: layout.hudY + 7 }]} onPress={pause} hitSlop={10} accessibilityLabel="Pause">
          <Icon name="pause" size={22} color="#fff" />
        </TouchableOpacity>
      )}

      {playing && settings.dpad && (
        <View style={[styles.dpadWrap, { bottom: insets.bottom + 6 }]} pointerEvents="box-none">
          <DPad size={dpadSize} onDir={d => canvas.current?.input(d)} />
        </View>
      )}

      {phase === 'menu' && (
        <LinearGradient
          colors={['rgba(7,11,24,0.82)', 'rgba(7,11,24,0.35)', 'rgba(7,11,24,0.94)', 'rgba(7,11,24,0.98)']}
          locations={[0, 0.3, 0.55, 1]}
          style={[StyleSheet.absoluteFill, { paddingTop: insets.top + 6, paddingBottom: insets.bottom + 12 }]}
        >
          <View style={styles.topRow}>
            <TouchableOpacity onPress={() => navigation.goBack()} hitSlop={12} accessibilityLabel="Back">
              <Icon name="arrow-left" size={26} color="#fff" />
            </TouchableOpacity>
            <PointsPill points={profile.points} />
          </View>
          <View style={styles.titleWrap}>
            <BrandTitle title="BIT CHASE" />
            <Text style={styles.subtitle}>Grab every bit · dodge the Glitch bots</Text>
          </View>
          <ScrollView style={{ flex: 1 }} contentContainerStyle={styles.menuScroll} showsVerticalScrollIndicator={false}>
            {!config.enabled && (
              <View style={styles.notice}><Icon name="tools" size={18} color={C.gold} /><Text style={styles.noticeTxt}>Bit Chase is taking a short break. Check back soon.</Text></View>
            )}
            <ScrollView
              ref={mazeScroll}
              horizontal
              style={styles.mazeScroll}
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.mazeRow}
              onContentSizeChange={() => {
                const i = config.mazes.findIndex(m => m.id === maze);
                if (i > 0) mazeScroll.current?.scrollTo({ x: Math.max(0, i * (MAZE_CARD_W + 10) - 16), animated: false });
              }}
            >
              {config.mazes.map(m => {
                const open = isMazeUnlocked(m.id, profile.unlockedMazes, profile.bestLevel, config.mazes);
                const on = maze === m.id;
                const prev = previousMaze(m.id);
                const best = profile.best[m.id] || 0;
                return (
                  <TouchableOpacity key={m.id} style={[styles.mazeCard, on && styles.mazeCardOn]} onPress={() => updateSettings({ maze: m.id })} accessibilityLabel={`${m.name} maze${open ? '' : ', locked'}`}>
                    <View>
                      <MazeThumb id={m.id} width={52} theme={profile.equipped.theme} />
                      {!open && <View style={styles.lockVeil}><Icon name="lock" size={20} color="#fff" /></View>}
                    </View>
                    <Text style={styles.mazeName}>{m.name}</Text>
                    <Text style={styles.mazeSub} numberOfLines={3}>
                      {open
                        ? (best ? `Best ${best.toLocaleString()} · L${profile.bestLevel[m.id] || 1}` : 'Unlocked')
                        : `Reach level ${m.unlockLevel} in ${prev ? mazeName(prev) : ''} or buy for ${m.price.toLocaleString()} pts`}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>

            <TouchableOpacity style={styles.playBtn} onPress={startGame} disabled={loadingProfile || !config.enabled} activeOpacity={0.85} accessibilityLabel={mazeOpen ? 'Play' : 'Unlock this maze in the shop'}>
              <LinearGradient colors={mazeOpen ? BRAND_GRAD : ['#475569', '#334155']} start={{ x: 0, y: 1 }} end={{ x: 1, y: 0 }} style={[styles.playGrad, !config.enabled && { opacity: 0.5 }]}>
                {loadingProfile ? <ActivityIndicator color="#fff" /> : mazeOpen ? (
                  <><Icon name="play" size={28} color="#fff" /><Text style={styles.playTxt}>PLAY</Text></>
                ) : (
                  <><Icon name="lock-open-variant-outline" size={22} color="#fff" /><Text style={[styles.playTxt, { fontSize: 18 }]}>UNLOCK {mazeName(maze).toUpperCase()}</Text></>
                )}
              </LinearGradient>
            </TouchableOpacity>
            <Text style={styles.bestLine}>{mazeName(maze)} best: {mazeBest.toLocaleString()}</Text>

            <View style={styles.menuRow}>
              <MenuBtn icon="storefront-outline" label="Shop" onPress={() => { setShopTab(undefined); setSheet('shop'); }} />
              <MenuBtn icon="podium" label="Leaderboard" onPress={() => setSheet('board')} />
              <MenuBtn icon="help-circle-outline" label="How to play" onPress={() => setSheet('how')} />
            </View>
            <View style={styles.menuRow}>
              <Toggle icon="gamepad-round-outline" label="D-pad" on={settings.dpad} onPress={() => updateSettings({ dpad: !settings.dpad })} />
              <Toggle icon="vibrate" label="Vibration" on={settings.vibration} onPress={() => updateSettings({ vibration: !settings.vibration })} />
            </View>
          </ScrollView>
        </LinearGradient>
      )}

      {phase === 'starting' && (
        <View style={styles.center}><ActivityIndicator size="large" color={ACCENT} /></View>
      )}

      {phase === 'paused' && (
        <Overlay>
          <Icon name="pause-circle-outline" size={44} color={ACCENT} />
          <Text style={styles.ovTitle}>Paused</Text>
          <Text style={styles.ovSub}>Play resumes after a short Ready.</Text>
          <BigBtn label="Resume" icon="play" onPress={resume} primary />
          <BigBtn label={settings.vibration ? 'Vibration: on' : 'Vibration: off'} icon="vibrate" onPress={() => updateSettings({ vibration: !settings.vibration })} />
          <BigBtn label="End game" icon="flag-outline" onPress={endFromPause} />
        </Overlay>
      )}

      {phase === 'over' && summary && (
        <Overlay>
          <Icon name="robot-angry-outline" size={46} color={ACCENT} />
          <Text style={styles.ovTitle}>{ended ? 'Game over' : 'Out of lives!'}</Text>
          <Text style={styles.scoreBig}>{summary.score.toLocaleString()}</Text>
          {ended && (localBest.isBest
            ? <Text style={styles.newBest}>NEW BEST</Text>
            : <Text style={styles.ovSub}>Best {localBest.best.toLocaleString()}</Text>)}
          <View style={styles.sumRow}>
            <Sum label="Level" value={String(summary.level)} />
            <Sum label="Bits" value={String(summary.bits)} />
            <Sum label="Cores" value={String(summary.powers)} />
            <Sum label="Bots" value={String(summary.bots)} />
          </View>

          {!ended ? (
            <>
              {!continueUsed.current && (
                <BigBtn label={adWaiting ? 'Loading video…' : 'Watch ad → Extra life'} icon="play-circle-outline" onPress={watchAdForLife} disabled={adWaiting || buyingLife} primary />
              )}
              {canBuyLife() && (
                <PointsBtn
                  label={buyingLife ? 'Adding life…' : 'Extra life'}
                  price={config.lifePrice}
                  onPress={buyLife}
                  disabled={buyingLife || adWaiting}
                  short={profile.points < config.lifePrice}
                  primary={continueUsed.current}
                />
              )}
              <BigBtn label="Finish" icon="flag-checkered" onPress={finish} disabled={buyingLife} />
              <Text style={styles.ovFine}>
                {adNote || (canBuyLife()
                  ? `Keep your level, score and cleared bits. You have ${profile.points.toLocaleString()} Play Points · ${config.maxBoughtLives - boughtLives.current} paid ${config.maxBoughtLives - boughtLives.current === 1 ? 'life' : 'lives'} left this game.`
                  : 'The video is optional. You keep your level, score and the bits you cleared, once per game.')}
              </Text>
            </>
          ) : (
            <>
              <View style={styles.pointsBox}>
                {endState.kind === 'pending' ? <ActivityIndicator color={C.gold} /> :
                  endState.kind === 'offline' ? <Text style={styles.ovFine}>Offline — points not saved</Text> :
                    endState.kind === 'expired' ? <Text style={styles.ovFine}>Session expired — points not saved</Text> :
                      endState.kind === 'failed' ? <Text style={styles.ovFine}>Could not save this game. Check your connection.</Text> : (
                        <>
                          <Text style={styles.pointsBig}>+{endState.r.granted}</Text>
                          <Text style={styles.pointsLbl}>Play Points earned</Text>
                          {endState.r.streakBonus?.points ? <Text style={styles.pointsNote}>Streak bonus +{endState.r.streakBonus.points}</Text> : null}
                          {endState.r.reason && endState.r.granted < endState.r.asked ? <Text style={styles.pointsNote}>{endState.r.reason}</Text> : null}
                          {endState.r.unlocked.length > 0 && (
                            <Text style={[styles.pointsNote, { color: ACCENT }]}>
                              Unlocked: {endState.r.unlocked.map(u => mazeName(u as MazeId)).join(', ')}
                            </Text>
                          )}
                        </>
                      )}
              </View>
              <BigBtn label="Play again" icon="replay" onPress={playAgain} primary />
              <BigBtn label="Menu" icon="home-outline" onPress={toMenu} />
            </>
          )}
        </Overlay>
      )}

      <ShopSheet
        visible={sheet === 'shop'}
        onClose={() => setSheet(null)}
        config={config}
        profile={profile}
        userId={userId}
        onProfile={setProfile}
        initialTab={shopTab}
      />
      <LeaderboardSheet visible={sheet === 'board'} onClose={() => setSheet(null)} userId={userId} config={config} initialMaze={maze} />
      <HowToSheet visible={sheet === 'how'} onClose={() => setSheet(null)} />
    </View>
  );
}

function Overlay({ children }: { children: React.ReactNode }) {
  return (
    <View style={styles.ovBack}>
      <View style={styles.ovCard}>{children}</View>
    </View>
  );
}

function BigBtn({ label, icon, onPress, primary, disabled }: { label: string; icon: string; onPress: () => void; primary?: boolean; disabled?: boolean }) {
  return (
    <TouchableOpacity style={[styles.bigBtn, primary && styles.bigPrimary, disabled && { opacity: 0.6 }]} onPress={onPress} disabled={disabled} activeOpacity={0.85}>
      <Icon name={icon} size={20} color={primary ? '#0B1020' : '#fff'} />
      <Text style={[styles.bigTxt, primary && { color: '#0B1020' }]} numberOfLines={1}>{label}</Text>
    </TouchableOpacity>
  );
}

/** Gold "spend Play Points" button: label on the left, price chip on the right. */
function PointsBtn({ label, price, onPress, disabled, short, primary }: {
  label: string; price: number; onPress: () => void; disabled?: boolean; short?: boolean; primary?: boolean;
}) {
  return (
    <TouchableOpacity
      style={[styles.bigBtn, primary && !short ? styles.ptsPrimary : styles.ptsBtn, (disabled || short) && { opacity: 0.6 }]}
      onPress={onPress}
      disabled={disabled}
      activeOpacity={0.85}
      accessibilityLabel={`${label} for ${price} Play Points`}
    >
      <Icon name="heart-plus" size={20} color={primary && !short ? '#0B1020' : C.gold} />
      <Text style={[styles.bigTxt, primary && !short && { color: '#0B1020' }]} numberOfLines={1}>{label}</Text>
      <View style={styles.ptsChip}>
        <Icon name="star-four-points" size={12} color="#0B1020" />
        <Text style={styles.ptsChipTxt}>{price.toLocaleString()}</Text>
      </View>
    </TouchableOpacity>
  );
}

function MenuBtn({ icon, label, onPress }: { icon: string; label: string; onPress: () => void }) {
  return (
    <TouchableOpacity style={styles.menuBtn} onPress={onPress} activeOpacity={0.85}>
      <Icon name={icon} size={22} color="#fff" />
      <Text style={styles.menuTxt}>{label}</Text>
    </TouchableOpacity>
  );
}

function Toggle({ icon, label, on, onPress }: { icon: string; label: string; on: boolean; onPress: () => void }) {
  return (
    <TouchableOpacity style={[styles.toggle, on && { borderColor: ACCENT }]} onPress={onPress} accessibilityRole="switch" accessibilityState={{ checked: on }} accessibilityLabel={label}>
      <Icon name={icon} size={18} color={on ? ACCENT : C.dim} />
      <Text style={styles.toggleTxt}>{label}</Text>
      <View style={[styles.knobTrack, on && { backgroundColor: ACCENT }]}>
        <View style={[styles.knob, on && { alignSelf: 'flex-end' }]} />
      </View>
    </TouchableOpacity>
  );
}

function Sum({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ alignItems: 'center', flex: 1 }}>
      <Text style={styles.sumVal}>{value}</Text>
      <Text style={styles.sumLbl}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0A0A1A' },
  pauseBtn: { position: 'absolute', right: 12, width: 44, height: 34, borderRadius: 17, backgroundColor: 'rgba(0,0,0,0.45)', alignItems: 'center', justifyContent: 'center' },
  dpadWrap: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  topRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16 },
  titleWrap: { alignItems: 'center', marginTop: 14 },
  subtitle: { color: '#CBD5E1', fontSize: 14, marginTop: 4 },
  menuScroll: { flexGrow: 1, justifyContent: 'flex-end', paddingTop: 12 },
  notice: { flexDirection: 'row', alignItems: 'center', gap: 8, marginHorizontal: 16, marginBottom: 10, padding: 10, borderRadius: 12, backgroundColor: 'rgba(250,204,21,0.12)', borderWidth: 1, borderColor: 'rgba(250,204,21,0.4)' },
  noticeTxt: { color: C.text, flex: 1, fontSize: 13 },
  mazeScroll: { flexGrow: 0, flexShrink: 0 },
  mazeRow: { gap: 10, paddingHorizontal: 16, paddingBottom: 12, alignItems: 'flex-start' },
  mazeCard: { width: MAZE_CARD_W, minHeight: 150, backgroundColor: 'rgba(17,24,51,0.9)', borderRadius: 14, padding: 10, alignItems: 'center', borderWidth: 1.5, borderColor: C.line },
  mazeCardOn: { borderColor: ACCENT },
  lockVeil: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(7,11,24,0.6)', borderRadius: 6, alignItems: 'center', justifyContent: 'center' },
  mazeName: { color: '#fff', fontWeight: '800', fontSize: 14, marginTop: 6 },
  mazeSub: { color: C.dim, fontSize: 10.5, textAlign: 'center', marginTop: 2 },
  playBtn: { marginHorizontal: 40, borderRadius: 22, overflow: 'hidden', elevation: 6 },
  playGrad: { height: 62, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  playTxt: { color: '#fff', fontSize: 26, fontWeight: '900', letterSpacing: 4 },
  bestLine: { color: C.dim, fontSize: 12, textAlign: 'center', marginTop: 8 },
  menuRow: { flexDirection: 'row', gap: 10, paddingHorizontal: 16, marginTop: 12 },
  menuBtn: { flex: 1, backgroundColor: 'rgba(17,24,51,0.9)', borderRadius: 14, paddingVertical: 12, alignItems: 'center', borderWidth: 1, borderColor: C.line },
  menuTxt: { color: '#fff', fontSize: 12, fontWeight: '700', marginTop: 4 },
  toggle: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: 'rgba(17,24,51,0.9)', borderRadius: 14, paddingVertical: 10, paddingHorizontal: 12, borderWidth: 1, borderColor: C.line },
  toggleTxt: { color: '#fff', fontWeight: '700', fontSize: 13, flex: 1 },
  knobTrack: { width: 34, height: 20, borderRadius: 10, backgroundColor: C.line, padding: 2, justifyContent: 'center' },
  knob: { width: 16, height: 16, borderRadius: 8, backgroundColor: '#fff' },
  center: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.35)' },
  ovBack: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(3,6,16,0.72)', alignItems: 'center', justifyContent: 'center', padding: 20 },
  ovCard: { width: '100%', maxWidth: 420, backgroundColor: C.card, borderRadius: 22, padding: 20, alignItems: 'center', borderWidth: 1, borderColor: C.line },
  ovTitle: { color: '#fff', fontSize: 26, fontWeight: '900', marginTop: 6, textAlign: 'center' },
  ovSub: { color: C.dim, fontSize: 14, marginTop: 4, marginBottom: 4, textAlign: 'center' },
  ovFine: { color: C.dim, fontSize: 12, marginTop: 8, textAlign: 'center' },
  newBest: { color: '#0B1020', backgroundColor: C.gold, fontWeight: '900', fontSize: 12, letterSpacing: 1.5, paddingHorizontal: 10, paddingVertical: 3, borderRadius: 8, overflow: 'hidden', marginTop: 4 },
  scoreBig: { color: '#fff', fontSize: 44, fontWeight: '900', marginTop: 2 },
  sumRow: { flexDirection: 'row', width: '100%', marginVertical: 12 },
  sumVal: { color: '#fff', fontSize: 18, fontWeight: '900' },
  sumLbl: { color: C.dim, fontSize: 12, marginTop: 2 },
  pointsBox: { width: '100%', minHeight: 74, borderRadius: 16, backgroundColor: '#0B1026', alignItems: 'center', justifyContent: 'center', marginVertical: 6, padding: 10 },
  pointsBig: { color: C.gold, fontSize: 34, fontWeight: '900' },
  pointsLbl: { color: C.dim, fontSize: 12 },
  pointsNote: { color: C.dim, fontSize: 12, marginTop: 4, textAlign: 'center' },
  bigBtn: { width: '100%', height: 52, borderRadius: 14, backgroundColor: C.cardHi, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, marginTop: 10, borderWidth: 1, borderColor: C.line, paddingHorizontal: 14 },
  bigPrimary: { backgroundColor: ACCENT, borderColor: ACCENT },
  ptsBtn: { borderColor: C.gold },
  ptsPrimary: { backgroundColor: C.gold, borderColor: C.gold },
  ptsChip: { flexDirection: 'row', alignItems: 'center', gap: 3, backgroundColor: C.gold, borderRadius: 10, paddingHorizontal: 8, paddingVertical: 3, marginLeft: 4 },
  ptsChipTxt: { color: '#0B1020', fontWeight: '900', fontSize: 13 },
  bigTxt: { color: '#fff', fontSize: 16, fontWeight: '800', flexShrink: 1 },
});
