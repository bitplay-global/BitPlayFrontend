/**
 * Bit Match: an original BitPlay match-3 puzzle (swap gems, clear each
 * level's goal within its moves). Pays Play Points only, never GH/s.
 *
 * Out of moves: +5 moves for the optional video (once per level) or for Play
 * Points (server-charged, up to config.maxBoughtMoves per level). Boosters
 * (Hammer, Shuffle) are bought in the shop and spent through the server.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator, AppState, BackHandler, Platform, ScrollView, Vibration, StatusBar, StyleSheet, Text, TouchableOpacity, View, useWindowDimensions,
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
import MatchBoard, { MatchBoardHandle, TurnResult } from '../games/match/MatchBoard';
import { ACCENT, BRAND_GRAD, GemStrip, HowToSheet, LeaderboardSheet, MatchShopTab, ShopSheet } from '../games/match/MatchPanels';
import { EMPTY_PROFILE, EndResult, MatchProfile, matchApi } from '../games/match/api';
import {
  BOOSTER_INFO, COLS, DEFAULT_CONFIG, EXTRA_MOVES, INTERSTITIAL_EVERY_GAMES, INTERSTITIAL_MIN_GAP_MS, LevelDef, MATCH_REWARD_LABEL,
  MAX_LEVEL, MatchConfig, ROWS, SCORE_MOVE_LEFT, levelDef, starsFor,
} from '../games/match/config';
import { getObjectFromStorage, saveObjectToStorage } from '../config/storage';

/** Shown in Game Zone. Rewards are Play Points (shared with every game), never GH/s. */
export const BIT_MATCH_REWARD_LABEL = MATCH_REWARD_LABEL;

type Phase = 'menu' | 'starting' | 'playing' | 'paused' | 'outOfMoves' | 'over';
type EndState = { kind: 'pending' } | { kind: 'saved'; r: EndResult } | { kind: 'offline' } | { kind: 'expired' } | { kind: 'failed' };

const SETTINGS_KEY = 'bitMatch.settings.v1';
function loadVibration(): boolean {
  try { const s = getObjectFromStorage(SETTINGS_KEY); return typeof s?.vibration === 'boolean' ? s.vibration : true; } catch { return true; }
}
function buzz(kind: 'match' | 'blast' | 'bad' | 'win', on: boolean) {
  if (!on) return;
  try {
    if (Platform.OS === 'ios') { if (kind === 'win') Vibration.vibrate(); return; }
    if (kind === 'match') Vibration.vibrate(12);
    else if (kind === 'blast') Vibration.vibrate([0, 25, 40, 25]);
    else if (kind === 'bad') Vibration.vibrate(40);
    else Vibration.vibrate([0, 30, 60, 30, 60, 50]);
  } catch { /* no vibrator */ }
}

export default function BitMatchScreen() {
  const navigation = useNavigation<any>();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const { user } = useAuth();
  const userId = String((user as any)?.id ?? (user as any)?.userId ?? '');
  const { ads } = useAdConfig();

  const board = useRef<MatchBoardHandle>(null);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  const [phase, setPhase] = useState<Phase>('menu');
  const phaseRef = useRef<Phase>('menu');
  const setP = useCallback((p: Phase) => {
    phaseRef.current = p;
    board.current?.setLocked(p !== 'playing');
    if (mounted.current) setPhase(p);
  }, []);

  const [config, setConfig] = useState<MatchConfig>(DEFAULT_CONFIG);
  const [profile, setProfile] = useState<MatchProfile>(EMPTY_PROFILE);
  const [loadingProfile, setLoadingProfile] = useState(true);
  const shared = usePlayPoints();
  useEffect(() => { if (shared != null) setProfile(p => (p.points === shared ? p : { ...p, points: shared })); }, [shared]);
  const [vibration, setVibration] = useState(loadVibration);
  const vibRef = useRef(vibration);
  vibRef.current = vibration;
  const toggleVibration = () => setVibration(v => { try { saveObjectToStorage(SETTINGS_KEY, { vibration: !v }); } catch { /* memory only */ } return !v; });

  const [sheet, setSheet] = useState<'shop' | 'how' | 'board' | null>(null);
  const [shopTab, setShopTab] = useState<MatchShopTab | undefined>(undefined);
  const [selected, setSelected] = useState(1);

  const loadProfile = useCallback(async () => {
    if (!userId) { setLoadingProfile(false); return; }
    try {
      const p = await matchApi.profile(userId);
      if (!mounted.current) return;
      setProfile(p);
      setSelected(Math.min(MAX_LEVEL, p.unlocked + 1));
    } catch { /* keep last; play offline */ }
    if (mounted.current) setLoadingProfile(false);
  }, [userId]);

  useEffect(() => {
    matchApi.config().then(c => { if (mounted.current) setConfig(c); }).catch(() => undefined);
    loadProfile();
  }, [loadProfile]);

  // ------------------------------------------------------------ layout
  const HUD_TOP = insets.top + 8;
  const HUD_H = 132;
  const BOOST_H = 84;
  const cell = Math.max(24, Math.floor(Math.min((width - 28) / COLS, (height - HUD_TOP - HUD_H - BOOST_H - insets.bottom - 16) / ROWS)));
  const bx = Math.round((width - cell * COLS) / 2);
  const by = HUD_TOP + HUD_H + Math.max(0, Math.round((height - HUD_TOP - HUD_H - BOOST_H - insets.bottom - 16 - cell * ROWS) / 2));

  // ------------------------------------------------------------ level state
  const [def, setDef] = useState<LevelDef>(levelDef(1));
  const defRef = useRef(def);
  defRef.current = def;
  const session = useRef<string | null>(null);
  const offline = useRef(false);
  const queue = useRef(createClaimQueue());
  const [moves, setMoves] = useState(0);
  const movesRef = useRef(0);
  const movesUsed = useRef(0);
  const [score, setScore] = useState(0);
  const scoreRef = useRef(0);
  const [collected, setCollected] = useState(0);
  const collectedRef = useRef(0);
  const startedAt = useRef(0);
  const adUsed = useRef(false);
  const bought = useRef(0);
  const [buying, setBuying] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [won, setWon] = useState(false);
  const [endState, setEndState] = useState<EndState>({ kind: 'pending' });
  const [hammer, setHammer] = useState(false);
  const [boostBusy, setBoostBusy] = useState(false);
  const endSent = useRef(false);
  /** A turn finished while paused: check win / out of moves on resume. */
  const checkOnResume = useRef(false);
  /** The ad +5 moves confirmation with the server (the moves are given right away). */
  const adConfirm = useRef<Promise<void> | null>(null);
  const adConfirmed = useRef(false);
  const [boostNote, setBoostNote] = useState<string | null>(null);
  const boostNoteTimer = useRef<any>(null);
  const flashBoost = (msg: string) => {
    setBoostNote(msg);
    clearTimeout(boostNoteTimer.current);
    boostNoteTimer.current = setTimeout(() => { if (mounted.current) setBoostNote(null); }, 2800);
  };
  /** Board to deal once the board view is mounted and the level is in play. */
  const pendingDeal = useRef<{ seed: number; kinds: number } | null>(null);
  useEffect(() => {
    if (phase !== 'playing' || !pendingDeal.current || !board.current) return;
    const { seed, kinds } = pendingDeal.current;
    pendingDeal.current = null;
    board.current.setLocked(false);
    board.current.deal(seed, kinds);
  }, [phase]);
  const gamesFinished = useRef(0);
  const lastAdAt = useRef(0);

  const goalDone = (s: number, c: number, d: LevelDef) => s >= d.target && (!d.collect || c >= d.collect.count);

  // ------------------------------------------------------------ finishing
  const sendEnd = useCallback((didWin: boolean, finalScore: number) => {
    if (endSent.current) return;
    endSent.current = true;
    gamesFinished.current += 1;
    const d = defRef.current;
    const stars = didWin ? starsFor(finalScore, d.target) : 0;
    // keep the map current even before (or without) the server
    if (didWin) {
      setProfile(p => {
        const st = [...p.stars];
        st[d.level - 1] = Math.max(st[d.level - 1] || 0, stars);
        return { ...p, stars: st, unlocked: Math.max(p.unlocked, d.level) };
      });
      setSelected(Math.min(MAX_LEVEL, d.level + 1));
    }
    const sid = session.current;
    if (!sid || offline.current || !userId) { setEndState({ kind: 'offline' }); return; }
    setEndState({ kind: 'pending' });
    const pendingAd = adConfirm.current;
    queue.current(async () => {
      if (pendingAd) await pendingAd.catch(() => undefined);
      // what the server will accept: the level's moves + confirmed top-ups
      const allowed = d.moves + EXTRA_MOVES * ((adConfirmed.current ? 1 : 0) + bought.current);
      const body = {
        score: finalScore, movesUsed: Math.min(movesUsed.current, allowed), won: didWin,
        durationMs: Date.now() - startedAt.current, collected: d.collect ? collectedRef.current : 0,
      };
      return matchApi.end(userId, sid, body);
    })
      .then(r => {
        if (!mounted.current) return;
        setEndState({ kind: 'saved', r });
        if (r.balance != null) setProfile(p => ({ ...p, points: r.balance as number }));
      })
      .catch((e: any) => {
        if (mounted.current) setEndState({ kind: e?.status === 410 || e?.code === 'SESSION_EXPIRED' ? 'expired' : 'failed' });
      });
  }, [userId]);

  const finish = useCallback((didWin: boolean) => {
    let final = scoreRef.current;
    if (didWin) {
      final += movesRef.current * SCORE_MOVE_LEFT;
      scoreRef.current = final;
      setScore(final);
      buzz('win', vibRef.current);
    }
    setWon(didWin);
    setHammer(false);
    board.current?.setHammer(false);
    setP('over');
    sendEnd(didWin, final);
  }, [sendEnd, setP]);

  // Leaving mid-level banks it as a loss (fire and forget) so the session closes.
  const finishRef = useRef(finish);
  finishRef.current = finish;
  useEffect(() => () => {
    const p = phaseRef.current;
    if ((p === 'playing' || p === 'paused' || p === 'outOfMoves') && !endSent.current) finishRef.current(false);
  }, []);

  /** Win or out of moves? Only while playing (a paused game checks on resume). */
  const checkEnd = useCallback(() => {
    const d = defRef.current;
    if (goalDone(scoreRef.current, collectedRef.current, d)) { finish(true); return; }
    if (movesRef.current <= 0) {
      setNote(null);
      setP('outOfMoves');
      const canPaid = !!session.current && !offline.current && bought.current < config.maxBoughtMoves;
      if (adUsed.current && !canPaid) finish(false);
    }
  }, [config.maxBoughtMoves, finish, setP]);

  const onTurn = useCallback((r: TurnResult, usedMove: boolean) => {
    // A turn always counts once it was made (it can finish animating after a pause).
    if (phaseRef.current === 'over' || phaseRef.current === 'menu' || endSent.current) return;
    const d = defRef.current;
    scoreRef.current += r.gained;
    setScore(scoreRef.current);
    if (d.collect) {
      collectedRef.current += r.collected[d.collect.kind] || 0;
      setCollected(collectedRef.current);
    }
    if (usedMove) {
      movesRef.current -= 1;
      movesUsed.current += 1;
      setMoves(movesRef.current);
    }
    if (phaseRef.current !== 'playing') { checkOnResume.current = true; return; }
    checkEnd();
  }, [checkEnd]);

  // ------------------------------------------------------------ extra moves
  const addMoves = useCallback(() => {
    movesRef.current += EXTRA_MOVES;
    setMoves(movesRef.current);
    setP('playing');
  }, [setP]);

  const interstitial = useInterstitial(INTERSTITIAL_MIN_GAP_MS);
  const adEarned = useRef(false);
  const adPending = useRef(false);
  const [adWaiting, setAdWaiting] = useState(false);
  const onAdReward = useCallback(() => { adEarned.current = true; }, []);
  const onAdClosed = useCallback(() => {
    if (!mounted.current) return;
    setAdWaiting(false);
    const earned = adEarned.current && adPending.current;
    adEarned.current = false;
    adPending.current = false;
    if (!earned || adUsed.current || phaseRef.current !== 'outOfMoves') return;
    adUsed.current = true;
    const sid = session.current;
    if (sid && !offline.current && userId) {
      adConfirm.current = (async () => {
        for (const wait of [0, 1500, 4000]) {
          if (wait) await new Promise<void>(r => { setTimeout(() => r(), wait); });
          if (session.current !== sid) return;
          try { await matchApi.continueAd(userId, sid); adConfirmed.current = true; return; } catch (e: any) {
            if (e?.code === 'CONTINUE_USED') { adConfirmed.current = true; return; }
            if (e?.status && e.status >= 400 && e.status < 500 && e.status !== 429) return;
          }
        }
      })();
    }
    addMoves();
  }, [addMoves, userId]);
  const rewarded = useRewardedVideoAd(onAdReward, { primaryUnitId: ads.rewardedVideoId }, onAdClosed);
  const watchAd = useCallback(() => {
    if (!rewarded.loaded) { rewarded.show(); setNote('The video is not ready yet. Try again in a moment.'); return; }
    setNote(null);
    adPending.current = true;
    adEarned.current = false;
    setAdWaiting(true);
    rewarded.show();
  }, [rewarded]);

  const canBuyMoves = () => !!session.current && !offline.current && !!userId && bought.current < config.maxBoughtMoves;
  const buyMoves = useCallback(async () => {
    const sid = session.current;
    if (buying || phaseRef.current !== 'outOfMoves' || !sid || !canBuyMoves()) return;
    if (profile.points < config.movesPrice) { setNote(`You need ${config.movesPrice} Play Points for +${EXTRA_MOVES} moves.`); return; }
    setBuying(true); setNote(null);
    try {
      const r = await matchApi.buyMoves(userId, sid, bought.current + 1);
      if (!mounted.current || session.current !== sid || phaseRef.current !== 'outOfMoves' || endSent.current) return;
      bought.current += 1;
      if (r.balance != null) setProfile(p => ({ ...p, points: r.balance as number }));
      addMoves();
    } catch (e: any) {
      if (!mounted.current) return;
      if (e?.code === 'NO_MOVES_LEFT') bought.current = config.maxBoughtMoves;
      setNote(e?.code === 'INSUFFICIENT_POINTS' ? 'Not enough Play Points.' : e?.code === 'NO_MOVES_LEFT' ? `You can buy extra moves ${config.maxBoughtMoves} times per level.` : 'Could not reach the server. Try again.');
    } finally {
      if (mounted.current) setBuying(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [addMoves, buying, config.maxBoughtMoves, config.movesPrice, profile.points, userId]);

  // ------------------------------------------------------------ boosters
  /**
   * Boosters. The hammer is armed locally and only charged when it hits a gem
   * (onHammerTap), so cancelling an armed hammer costs nothing. Shuffle is
   * charged, then played, with the board locked in between so no swap can
   * start and make the shuffle skip.
   */
  const spendBooster = useCallback(async (id: 'hammer' | 'shuffle') => {
    if (phaseRef.current !== 'playing' || boostBusy || board.current?.busy()) return;
    if (id === 'hammer' && hammer) { setHammer(false); board.current?.setHammer(false); return; }
    if ((profile.boosters[id] || 0) <= 0) { setShopTab('boosters'); setSheet('shop'); return; }
    const sid = session.current;
    if (!sid || offline.current || !userId) { flashBoost('Boosters need a connection to the server.'); return; }
    if (id === 'hammer') { setHammer(true); board.current?.setHammer(true); flashBoost('Tap a gem to smash it.'); return; }
    setBoostBusy(true);
    board.current?.setLocked(true);
    try {
      const left = await matchApi.useBooster(userId, sid, id);
      if (!mounted.current) return;
      setProfile(p => ({ ...p, boosters: left }));
      await board.current?.shuffle();
    } catch (e: any) {
      if (mounted.current) flashBoost(e?.code === 'NO_BOOSTER' ? 'No shuffles left.' : 'Could not reach the server. Try again.');
      if (e?.code === 'NO_BOOSTER') setProfile(p => ({ ...p, boosters: { ...p.boosters, shuffle: 0 } }));
    } finally {
      board.current?.setLocked(phaseRef.current !== 'playing');
      if (mounted.current) setBoostBusy(false);
    }
  }, [boostBusy, hammer, profile.boosters, userId]);

  /** The armed hammer hit a gem: charge it now; false keeps the gem (and the booster). */
  const onHammerTap = useCallback(async (): Promise<boolean> => {
    setHammer(false);
    const sid = session.current;
    if (!sid || offline.current || !userId) return false;
    setBoostBusy(true);
    try {
      const left = await matchApi.useBooster(userId, sid, 'hammer');
      if (mounted.current) setProfile(p => ({ ...p, boosters: left }));
      return true;
    } catch (e: any) {
      if (mounted.current) {
        flashBoost(e?.code === 'NO_BOOSTER' ? 'No hammers left.' : 'Could not reach the server. The hammer was not used.');
        if (e?.code === 'NO_BOOSTER') setProfile(p => ({ ...p, boosters: { ...p.boosters, hammer: 0 } }));
      }
      return false;
    } finally {
      if (mounted.current) setBoostBusy(false);
    }
  }, [userId]);

  // ------------------------------------------------------------ flow
  const startLevel = useCallback(async (level: number) => {
    const p = phaseRef.current;
    if (p !== 'menu' && p !== 'over') return;
    if (!config.enabled || level > profile.unlocked + 1) return;
    const d = levelDef(level);
    setDef(d);
    defRef.current = d;
    setP('starting');
    session.current = null;
    offline.current = false;
    endSent.current = false;
    adUsed.current = false;
    adConfirm.current = null;
    adConfirmed.current = false;
    checkOnResume.current = false;
    bought.current = 0;
    queue.current = createClaimQueue();
    movesRef.current = d.moves; setMoves(d.moves);
    movesUsed.current = 0;
    scoreRef.current = 0; setScore(0);
    collectedRef.current = 0; setCollected(0);
    setWon(false); setNote(null); setHammer(false);
    setEndState({ kind: 'pending' });
    let seed = (Date.now() ^ Math.floor(Math.random() * 2147483647)) | 0;
    try {
      if (!userId) throw new Error('no user');
      const r = await matchApi.start(userId, level);
      session.current = r.sessionId;
      seed = r.seed;
    } catch (e: any) {
      if (e?.code === 'LEVEL_LOCKED') { loadProfile(); if (mounted.current) setP('menu'); return; }
      offline.current = true; // still playable; points just are not saved
    }
    if (!mounted.current) return;
    startedAt.current = Date.now();
    pendingDeal.current = { seed, kinds: d.kinds };
    setP('playing');
  }, [config.enabled, loadProfile, profile.unlocked, setP, userId]);

  const afterBreak = useCallback((go: () => void) => {
    const n = gamesFinished.current;
    if (n > 0 && n % INTERSTITIAL_EVERY_GAMES === 0 && lastAdAt.current !== n) {
      lastAdAt.current = n;
      interstitial.showThen(() => { if (mounted.current) go(); });
    } else go();
  }, [interstitial]);

  const toMenu = useCallback(() => afterBreak(() => setP('menu')), [afterBreak, setP]);
  const next = useCallback(() => {
    const lvl = won ? Math.min(MAX_LEVEL, def.level + 1) : def.level;
    afterBreak(() => { setTimeout(() => { if (mounted.current) startLevel(lvl); }, 0); });
  }, [afterBreak, def.level, startLevel, won]);

  const pause = useCallback(() => { if (phaseRef.current === 'playing') setP('paused'); }, [setP]);
  const resume = useCallback(() => {
    if (phaseRef.current !== 'paused') return;
    setP('playing');
    if (checkOnResume.current) { checkOnResume.current = false; checkEnd(); }
  }, [checkEnd, setP]);

  useFocusEffect(useCallback(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      const p = phaseRef.current;
      if (p === 'menu') return false;
      if (p === 'playing') { pause(); return true; }
      if (p === 'paused') { resume(); return true; }
      if (p === 'over') { toMenu(); return true; }
      return true;
    });
    return () => sub.remove();
  }, [pause, resume, toMenu]));
  useEffect(() => { const sub = AppState.addEventListener('change', st => { if (st !== 'active') pause(); }); return () => sub.remove(); }, [pause]);
  useEffect(() => navigation.addListener('blur', () => pause()), [navigation, pause]);

  // ------------------------------------------------------------ render
  const inLevel = phase !== 'menu';
  const totalStars = profile.stars.reduce((a, b) => a + (b || 0), 0);
  const levels = useMemo(() => Array.from({ length: Math.min(MAX_LEVEL, profile.unlocked + 12) }, (_, i) => i + 1), [profile.unlocked]);
  const progress = Math.min(1, score / def.target);
  const stars = starsFor(score, def.target);

  return (
    <View style={s.root}>
      <StatusBar barStyle="light-content" translucent backgroundColor="transparent" />

      {inLevel && (
        <>
          <View style={[s.hud, { top: HUD_TOP }]}>
            <View style={s.hudRow}>
              <TouchableOpacity onPress={pause} hitSlop={10} style={s.roundBtn} accessibilityLabel="Pause">
                <Icon name="pause" size={22} color="#fff" />
              </TouchableOpacity>
              <Text style={s.hudLevel}>Level {def.level}</Text>
              <View style={s.movesBox} accessible accessibilityLabel={`${moves} moves left`}>
                <Text style={s.movesNum}>{moves}</Text>
                <Text style={s.movesLbl}>moves</Text>
              </View>
            </View>
            <View style={s.scoreRow}>
              <Text style={s.scoreTxt}>{score.toLocaleString()}</Text>
              <Text style={s.targetTxt}>/ {def.target.toLocaleString()}</Text>
              <View style={{ flex: 1 }} />
              {[1, 2, 3].map(k => <Icon key={k} name={stars >= k ? 'star' : 'star-outline'} size={20} color={C.gold} />)}
            </View>
            <View style={s.bar}><LinearGradient colors={BRAND_GRAD} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={[s.barFill, { width: `${progress * 100}%` }]} /></View>
            {def.collect && (
              <View style={s.goalRow}>
                <GemStrip theme={profile.equipped.theme} kinds={[def.collect.kind]} size={26} />
                <Text style={s.goalTxt}>Collect {Math.min(collected, def.collect.count)} / {def.collect.count}</Text>
                {collected >= def.collect.count && <Icon name="check-circle" size={18} color={C.green} />}
              </View>
            )}
          </View>

          <MatchBoard
            ref={board}
            x={bx}
            y={by}
            cell={cell}
            theme={profile.equipped.theme}
            onTurn={onTurn}
            onHammerTap={onHammerTap}
            onBuzz={k => buzz(k, vibRef.current)}
          />

          {boostNote && <Text style={[s.boostNote, { bottom: insets.bottom + 84 }]}>{boostNote}</Text>}
          <View style={[s.boosters, { bottom: insets.bottom + 10 }]}>
            {(['hammer', 'shuffle'] as const).map(id => {
              const n = profile.boosters[id] || 0;
              const on = id === 'hammer' && hammer;
              return (
                <TouchableOpacity key={id} style={[s.boostBtn, on && { borderColor: C.red, backgroundColor: 'rgba(248,113,113,0.15)' }]} onPress={() => spendBooster(id)} disabled={boostBusy || phase !== 'playing'} accessibilityLabel={`${BOOSTER_INFO[id].desc}. ${n} left`}>
                  <Icon name={BOOSTER_INFO[id].icon} size={26} color={on ? C.red : C.gold} />
                  <Text style={s.boostTxt}>{on ? 'Tap a gem' : id === 'hammer' ? 'Hammer' : 'Shuffle'}</Text>
                  <View style={[s.boostCount, n === 0 && { backgroundColor: ACCENT }]}>
                    {n > 0 ? <Text style={s.boostCountTxt}>{n}</Text> : <Icon name="plus" size={14} color="#0B1020" />}
                  </View>
                </TouchableOpacity>
              );
            })}
          </View>
        </>
      )}

      {phase === 'menu' && (
        <LinearGradient colors={['#0A0A1A', '#0F1030', '#0A0A1A']} style={[StyleSheet.absoluteFill, { paddingTop: insets.top + 6, paddingBottom: insets.bottom + 12 }]}>
          <View style={s.topRow}>
            <TouchableOpacity onPress={() => navigation.goBack()} hitSlop={12} accessibilityLabel="Back"><Icon name="arrow-left" size={26} color="#fff" /></TouchableOpacity>
            <PointsPill points={profile.points} />
          </View>
          <View style={{ alignItems: 'center', marginTop: 8 }}>
            <BrandTitle title="BIT MATCH" />
            <Text style={s.subtitle}>Swap gems · match 3 · clear the level</Text>
            <View style={{ marginTop: 10 }}><GemStrip theme={profile.equipped.theme} size={34} /></View>
          </View>
          {!config.enabled && (
            <View style={s.notice}><Icon name="tools" size={18} color={C.gold} /><Text style={s.noticeTxt}>Bit Match is taking a short break. Check back soon.</Text></View>
          )}
          <View style={s.mapHead}>
            <Text style={s.mapTitle}>Levels</Text>
            <Text style={s.mapStars}><Icon name="star" size={14} color={C.gold} /> {totalStars} / {MAX_LEVEL * 3}</Text>
          </View>
          <ScrollView style={{ flex: 1 }} contentContainerStyle={s.grid} showsVerticalScrollIndicator={false}>
            {levels.map(n => {
              const open = n <= profile.unlocked + 1;
              const st = profile.stars[n - 1] || 0;
              const on = n === selected;
              return (
                <TouchableOpacity key={n} style={[s.lvl, !open && s.lvlLocked, on && s.lvlOn]} disabled={!open} onPress={() => setSelected(n)} accessibilityLabel={`Level ${n}${open ? `, ${st} stars` : ', locked'}`}>
                  {open ? <Text style={s.lvlNum}>{n}</Text> : <Icon name="lock" size={18} color={C.dim} />}
                  {open && <View style={s.lvlStars}>{[1, 2, 3].map(k => <Icon key={k} name="star" size={10} color={st >= k ? C.gold : '#334155'} />)}</View>}
                </TouchableOpacity>
              );
            })}
          </ScrollView>
          <TouchableOpacity style={s.playBtn} onPress={() => startLevel(selected)} disabled={loadingProfile || !config.enabled} activeOpacity={0.85} accessibilityLabel={`Play level ${selected}`}>
            <LinearGradient colors={BRAND_GRAD} start={{ x: 0, y: 1 }} end={{ x: 1, y: 0 }} style={[s.playGrad, !config.enabled && { opacity: 0.5 }]}>
              {loadingProfile ? <ActivityIndicator color="#fff" /> : <><Icon name="play" size={26} color="#fff" /><Text style={s.playTxt}>PLAY LEVEL {selected}</Text></>}
            </LinearGradient>
          </TouchableOpacity>
          <View style={s.menuRow}>
            <MenuBtn icon="storefront-outline" label="Shop" onPress={() => { setShopTab(undefined); setSheet('shop'); }} />
            <MenuBtn icon="podium" label="Leaderboard" onPress={() => setSheet('board')} />
            <MenuBtn icon="help-circle-outline" label="How to play" onPress={() => setSheet('how')} />
          </View>
        </LinearGradient>
      )}

      {phase === 'starting' && <View style={s.center}><ActivityIndicator size="large" color={ACCENT} /></View>}

      {phase === 'paused' && (
        <Overlay>
          <Icon name="pause-circle-outline" size={44} color={ACCENT} />
          <Text style={s.ovTitle}>Paused</Text>
          <Text style={s.ovSub}>Level {def.level} · {moves} moves left</Text>
          <BigBtn label="Resume" icon="play" onPress={resume} primary />
          <BigBtn label={vibration ? 'Vibration: on' : 'Vibration: off'} icon="vibrate" onPress={toggleVibration} />
          <BigBtn label="Quit level" icon="flag-outline" onPress={() => finish(false)} />
        </Overlay>
      )}

      {phase === 'outOfMoves' && (
        <Overlay>
          <Icon name="timer-sand-complete" size={44} color={ACCENT} />
          <Text style={s.ovTitle}>Out of moves!</Text>
          <Text style={s.ovSub}>
            {score.toLocaleString()} / {def.target.toLocaleString()}{def.collect ? ` · collected ${Math.min(collected, def.collect.count)} / ${def.collect.count}` : ''}
          </Text>
          {!adUsed.current && (
            <BigBtn label={adWaiting ? 'Loading video…' : `Watch ad → +${EXTRA_MOVES} moves`} icon="play-circle-outline" onPress={watchAd} disabled={adWaiting || buying} primary />
          )}
          {canBuyMoves() && (
            <PointsBtn label={buying ? 'Adding moves…' : `+${EXTRA_MOVES} moves`} price={config.movesPrice} onPress={buyMoves} disabled={buying || adWaiting} short={profile.points < config.movesPrice} primary={adUsed.current} />
          )}
          <BigBtn label="Give up" icon="flag-checkered" onPress={() => finish(false)} disabled={buying} />
          <Text style={s.ovFine}>
            {note || (canBuyMoves()
              ? `You have ${profile.points.toLocaleString()} Play Points · ${config.maxBoughtMoves - bought.current} paid ${config.maxBoughtMoves - bought.current === 1 ? 'top-up' : 'top-ups'} left this level.`
              : 'The video is optional.')}
          </Text>
        </Overlay>
      )}

      {phase === 'over' && (
        <Overlay>
          <Icon name={won ? 'trophy' : 'emoticon-sad-outline'} size={46} color={won ? C.gold : ACCENT} />
          <Text style={s.ovTitle}>{won ? `Level ${def.level} cleared!` : 'Level failed'}</Text>
          {won && <View style={{ flexDirection: 'row', marginTop: 4 }}>{[1, 2, 3].map(k => <Icon key={k} name={starsFor(score, def.target) >= k ? 'star' : 'star-outline'} size={36} color={C.gold} />)}</View>}
          <Text style={s.scoreBig}>{score.toLocaleString()}</Text>
          {won && moves > 0 && <Text style={s.ovSub}>Includes {moves} {moves === 1 ? 'move' : 'moves'} left × {SCORE_MOVE_LEFT}</Text>}
          <View style={s.pointsBox}>
            {endState.kind === 'pending' ? <ActivityIndicator color={C.gold} /> :
              endState.kind === 'offline' ? <Text style={s.ovFine}>Offline — points not saved</Text> :
                endState.kind === 'expired' ? <Text style={s.ovFine}>Session expired — points not saved</Text> :
                  endState.kind === 'failed' ? <Text style={s.ovFine}>Could not save this level. Check your connection.</Text> : (
                    <>
                      <Text style={s.pointsBig}>+{endState.r.granted}</Text>
                      <Text style={s.pointsLbl}>Play Points earned</Text>
                      {endState.r.streakBonus?.points ? <Text style={s.pointsNote}>Streak bonus +{endState.r.streakBonus.points}</Text> : null}
                      {endState.r.reason && endState.r.granted < endState.r.asked ? <Text style={s.pointsNote}>{endState.r.reason}</Text> : null}
                    </>
                  )}
          </View>
          <BigBtn label={won ? (def.level < MAX_LEVEL ? `Next: level ${def.level + 1}` : 'Play again') : 'Try again'} icon={won ? 'arrow-right' : 'replay'} onPress={next} primary />
          <BigBtn label="Levels" icon="view-grid-outline" onPress={toMenu} />
        </Overlay>
      )}

      <ShopSheet visible={sheet === 'shop'} onClose={() => setSheet(null)} config={config} profile={profile} userId={userId} onProfile={setProfile} initialTab={shopTab} />
      <HowToSheet visible={sheet === 'how'} onClose={() => setSheet(null)} theme={profile.equipped.theme} />
      <LeaderboardSheet visible={sheet === 'board'} onClose={() => setSheet(null)} userId={userId} />
    </View>
  );
}

function Overlay({ children }: { children: React.ReactNode }) {
  return <View style={s.ovBack}><View style={s.ovCard}>{children}</View></View>;
}

function BigBtn({ label, icon, onPress, primary, disabled }: { label: string; icon: string; onPress: () => void; primary?: boolean; disabled?: boolean }) {
  return (
    <TouchableOpacity style={[s.bigBtn, primary && s.bigPrimary, disabled && { opacity: 0.6 }]} onPress={onPress} disabled={disabled} activeOpacity={0.85}>
      <Icon name={icon} size={20} color={primary ? '#0B1020' : '#fff'} />
      <Text style={[s.bigTxt, primary && { color: '#0B1020' }]} numberOfLines={1}>{label}</Text>
    </TouchableOpacity>
  );
}

function PointsBtn({ label, price, onPress, disabled, short, primary }: { label: string; price: number; onPress: () => void; disabled?: boolean; short?: boolean; primary?: boolean }) {
  return (
    <TouchableOpacity style={[s.bigBtn, primary && !short ? s.ptsPrimary : s.ptsBtn, (disabled || short) && { opacity: 0.6 }]} onPress={onPress} disabled={disabled} activeOpacity={0.85} accessibilityLabel={`${label} for ${price} Play Points`}>
      <Icon name="plus-circle-multiple" size={20} color={primary && !short ? '#0B1020' : C.gold} />
      <Text style={[s.bigTxt, primary && !short && { color: '#0B1020' }]} numberOfLines={1}>{label}</Text>
      <View style={s.ptsChip}><Icon name="star-four-points" size={12} color="#0B1020" /><Text style={s.ptsChipTxt}>{price.toLocaleString()}</Text></View>
    </TouchableOpacity>
  );
}

function MenuBtn({ icon, label, onPress }: { icon: string; label: string; onPress: () => void }) {
  return (
    <TouchableOpacity style={s.menuBtn} onPress={onPress} activeOpacity={0.85}>
      <Icon name={icon} size={22} color="#fff" />
      <Text style={s.menuTxt} numberOfLines={1}>{label}</Text>
    </TouchableOpacity>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0A0A1A' },
  hud: { position: 'absolute', left: 14, right: 14 },
  hudRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  roundBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: C.card, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: C.line },
  hudLevel: { color: '#fff', fontSize: 20, fontWeight: '900', flex: 1 },
  movesBox: { minWidth: 76, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 14, backgroundColor: C.card, borderWidth: 1.5, borderColor: ACCENT, alignItems: 'center' },
  movesNum: { color: '#fff', fontSize: 24, fontWeight: '900', lineHeight: 28 },
  movesLbl: { color: C.dim, fontSize: 11, fontWeight: '700' },
  scoreRow: { flexDirection: 'row', alignItems: 'baseline', gap: 6, marginTop: 10 },
  scoreTxt: { color: '#fff', fontSize: 22, fontWeight: '900' },
  targetTxt: { color: C.dim, fontSize: 14, fontWeight: '700' },
  bar: { height: 8, borderRadius: 4, backgroundColor: C.card, marginTop: 6, overflow: 'hidden' },
  barFill: { height: 8, borderRadius: 4 },
  goalRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 8 },
  goalTxt: { color: C.text, fontWeight: '800' },
  boostNote: { position: 'absolute', left: 14, right: 14, textAlign: 'center', color: C.gold, fontWeight: '700', fontSize: 13 },
  boosters: { position: 'absolute', left: 14, right: 14, flexDirection: 'row', gap: 12 },
  boostBtn: { flex: 1, height: 64, borderRadius: 16, backgroundColor: C.card, borderWidth: 1.5, borderColor: C.line, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  boostTxt: { color: '#fff', fontWeight: '800', fontSize: 15 },
  boostCount: { minWidth: 24, height: 24, borderRadius: 12, backgroundColor: C.gold, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 },
  boostCountTxt: { color: '#0B1020', fontWeight: '900', fontSize: 13 },
  topRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16 },
  subtitle: { color: '#CBD5E1', fontSize: 14, marginTop: 4 },
  notice: { flexDirection: 'row', alignItems: 'center', gap: 8, marginHorizontal: 16, marginTop: 10, padding: 10, borderRadius: 12, backgroundColor: 'rgba(250,204,21,0.12)', borderWidth: 1, borderColor: 'rgba(250,204,21,0.4)' },
  noticeTxt: { color: C.text, flex: 1, fontSize: 13 },
  mapHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 18, marginTop: 16, marginBottom: 8 },
  mapTitle: { color: '#fff', fontSize: 16, fontWeight: '800' },
  mapStars: { color: C.gold, fontWeight: '800' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, paddingHorizontal: 16, paddingBottom: 12, justifyContent: 'center' },
  lvl: { width: 58, height: 62, borderRadius: 14, backgroundColor: C.card, borderWidth: 1.5, borderColor: C.line, alignItems: 'center', justifyContent: 'center' },
  lvlLocked: { opacity: 0.45 },
  lvlOn: { borderColor: ACCENT, backgroundColor: C.cardHi },
  lvlNum: { color: '#fff', fontSize: 18, fontWeight: '900' },
  lvlStars: { flexDirection: 'row', marginTop: 2 },
  playBtn: { marginHorizontal: 32, borderRadius: 22, overflow: 'hidden', elevation: 6, marginTop: 8 },
  playGrad: { height: 58, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  playTxt: { color: '#fff', fontSize: 20, fontWeight: '900', letterSpacing: 2 },
  menuRow: { flexDirection: 'row', gap: 10, paddingHorizontal: 16, marginTop: 12 },
  menuBtn: { flex: 1, backgroundColor: 'rgba(17,24,51,0.9)', borderRadius: 14, paddingVertical: 12, alignItems: 'center', borderWidth: 1, borderColor: C.line },
  menuTxt: { color: '#fff', fontSize: 12, fontWeight: '700', marginTop: 4 },
  center: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.35)' },
  ovBack: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(3,6,16,0.72)', alignItems: 'center', justifyContent: 'center', padding: 20 },
  ovCard: { width: '100%', maxWidth: 420, backgroundColor: C.card, borderRadius: 22, padding: 20, alignItems: 'center', borderWidth: 1, borderColor: C.line },
  ovTitle: { color: '#fff', fontSize: 26, fontWeight: '900', marginTop: 6, textAlign: 'center' },
  ovSub: { color: C.dim, fontSize: 14, marginTop: 4, marginBottom: 4, textAlign: 'center' },
  ovFine: { color: C.dim, fontSize: 12, marginTop: 8, textAlign: 'center' },
  scoreBig: { color: '#fff', fontSize: 40, fontWeight: '900', marginTop: 2 },
  pointsBox: { width: '100%', minHeight: 74, borderRadius: 16, backgroundColor: '#0B1026', alignItems: 'center', justifyContent: 'center', marginVertical: 8, padding: 10 },
  pointsBig: { color: C.gold, fontSize: 34, fontWeight: '900' },
  pointsLbl: { color: C.dim, fontSize: 12 },
  pointsNote: { color: C.dim, fontSize: 12, marginTop: 4, textAlign: 'center' },
  bigBtn: { width: '100%', height: 52, borderRadius: 14, backgroundColor: C.cardHi, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, marginTop: 10, borderWidth: 1, borderColor: C.line, paddingHorizontal: 14 },
  bigPrimary: { backgroundColor: ACCENT, borderColor: ACCENT },
  bigTxt: { color: '#fff', fontSize: 16, fontWeight: '800', flexShrink: 1 },
  ptsBtn: { borderColor: C.gold },
  ptsPrimary: { backgroundColor: C.gold, borderColor: C.gold },
  ptsChip: { flexDirection: 'row', alignItems: 'center', gap: 3, backgroundColor: C.gold, borderRadius: 10, paddingHorizontal: 8, paddingVertical: 3, marginLeft: 4 },
  ptsChipTxt: { color: '#0B1020', fontWeight: '900', fontSize: 13 },
});
