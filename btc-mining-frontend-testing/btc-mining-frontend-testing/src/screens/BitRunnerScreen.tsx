import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator, AppState, BackHandler, Linking, StatusBar, StyleSheet, Text, TouchableOpacity, View, useWindowDimensions,
} from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import LinearGradient from 'react-native-linear-gradient';
import BrandTitle from '../components/games/BrandTitle';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useAuth } from '../auth/AuthProvider';
import { useAdConfig } from '../providers/AdConfigProvider';
import { useRewardedVideoAd } from '../services/googleAds';
import RunnerCanvas, { RunnerHandle, StageResult } from '../games/runner/RunnerCanvas';
import { C, HowToSheet, LeaderboardSheet, PointsPill, ShopSheet } from '../games/runner/RunnerPanels';
import { usePlayPoints } from '../services/playPoints';
import { EMPTY_PROFILE, RunnerProfile, createClaimQueue, runnerApi } from '../games/runner/api';
import {
  DEFAULT_CONFIG, FALLBACK_BILLBOARD, INTERSTITIAL_AFTER_STAGES, INTERSTITIAL_MIN_GAP_MS, MAX_REVIVES, POWERUP_INFO, RunnerConfig, STAGES, STAGE_COUNT,
} from '../games/runner/config';
import { useInterstitial } from '../games/shared/useInterstitial';

/** Shown in Game Zone. Rewards are Play Points (shared with every game), never GH/s. */
export const RUNNER_REWARD_LABEL = 'Earn Play Points';

/** Set true only for local QA builds: the runner cannot crash. Never ship true. */
const QA_INVINCIBLE = false;

type Phase = 'menu' | 'starting' | 'playing' | 'paused' | 'crashed' | 'stageClear' | 'over';

type StageClaim = { stage: number; points: number | null; failed?: boolean; doubled?: boolean };

export default function BitRunnerScreen() {
  const navigation = useNavigation<any>();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const { user } = useAuth();
  const userId = String((user as any)?.id ?? (user as any)?.userId ?? '');
  const { ads } = useAdConfig();

  const canvas = useRef<RunnerHandle>(null);
  const [phase, setPhase] = useState<Phase>('menu');
  const phaseRef = useRef<Phase>('menu');
  const setP = useCallback((p: Phase) => { phaseRef.current = p; setPhase(p); }, []);

  const [config, setConfig] = useState<RunnerConfig>(DEFAULT_CONFIG);
  /** Revive paid on the crash screen costs the same as a Revive item in the shop. */
  const revivePrice = config.shop.powerups.find(p => p.id === 'revive')?.price ?? 400;
  const [profile, setProfile] = useState<RunnerProfile>(EMPTY_PROFILE);
  // Play Points earned in other games land in the shared store
  // (services/playPoints); mirror them into the profile the shop reads.
  const sharedPoints = usePlayPoints();
  useEffect(() => {
    if (sharedPoints != null) setProfile(p => (p.points === sharedPoints ? p : { ...p, points: sharedPoints }));
  }, [sharedPoints]);
  const [loadingProfile, setLoadingProfile] = useState(true);
  const [loadout, setLoadout] = useState<Record<string, boolean>>({ magnet: false, shield: false, headstart: false });
  const [sheet, setSheet] = useState<'shop' | 'board' | 'how' | null>(null);

  // run state
  const session = useRef<string | null>(null);
  const offline = useRef(false);
  const claimQueue = useRef(createClaimQueue());
  const [stageNo, setStageNo] = useState(1);
  const [claims, setClaims] = useState<StageClaim[]>([]);
  const [lastResult, setLastResult] = useState<StageResult | null>(null);
  const revivesUsed = useRef(0);
  const adReviveUsed = useRef(false);
  const [reviveBusy, setReviveBusy] = useState(false);
  const [reviveNote, setReviveNote] = useState<string | null>(null);
  const [endInfo, setEndInfo] = useState<{ victory: boolean; best: number; isBest: boolean; rank: number | null; score: number } | null>(null);

  // Paid billboard for this stage, else the house fallback brand.
  const stageBillboard = config.billboards[String(stageNo)] || FALLBACK_BILLBOARD;

  // ------------------------------------------------------------ data
  const loadProfile = useCallback(async () => {
    if (!userId) { setLoadingProfile(false); return; }
    try { setProfile(await runnerApi.profile(userId)); } catch { /* keep last */ }
    setLoadingProfile(false);
  }, [userId]);

  useEffect(() => {
    runnerApi.config().then(setConfig).catch(() => { /* defaults */ });
    loadProfile();
  }, [loadProfile]);

  // ------------------------------------------------------------ ads
  const interstitial = useInterstitial(INTERSTITIAL_MIN_GAP_MS);
  const adPurpose = useRef<'double' | 'revive' | null>(null);
  const adEarned = useRef(false);
  const [adWaiting, setAdWaiting] = useState(false);

  const onAdReward = useCallback(() => { adEarned.current = true; }, []);
  const onAdClosed = useCallback(() => {
    setAdWaiting(false);
    const purpose = adPurpose.current;
    const earned = adEarned.current;
    adPurpose.current = null; adEarned.current = false;
    if (!earned || !purpose) return;
    if (purpose === 'double') doDouble();
    else doRevive('ad');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const rewarded = useRewardedVideoAd(onAdReward, { primaryUnitId: ads.rewardedVideoId }, onAdClosed);

  /** Optional rewarded video, only ever right after the player's own tap. */
  const watchAd = useCallback((purpose: 'double' | 'revive') => {
    if (!rewarded.loaded) { rewarded.show(); setAdWaiting(false); return false; }
    adPurpose.current = purpose; adEarned.current = false;
    setAdWaiting(true);
    rewarded.show();
    return true;
  }, [rewarded]);

  // ------------------------------------------------------------ lifecycle guards
  useFocusEffect(useCallback(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      const p = phaseRef.current;
      if (p === 'playing') { pause(); return true; }
      if (p === 'menu' || p === 'over') return false;
      return true; // mid-run overlays: leave only through their buttons
    });
    return () => sub.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []));

  useEffect(() => {
    const sub = AppState.addEventListener('change', st => {
      if (st !== 'active' && phaseRef.current === 'playing') pause();
    });
    return () => sub.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Leaving the screen mid-run must not leave a frame loop behind.
  useEffect(() => navigation.addListener('blur', () => {
    if (phaseRef.current === 'playing') pause();
  }), [navigation]);

  // ------------------------------------------------------------ run flow
  const pause = useCallback(() => {
    canvas.current?.pause();
    setP('paused');
  }, [setP]);

  const resume = useCallback(() => {
    setP('playing');
    canvas.current?.resume();
  }, [setP]);

  const startRun = useCallback(async () => {
    if (phaseRef.current !== 'menu' && phaseRef.current !== 'over') return;
    setP('starting');
    const use = Object.keys(loadout).filter(k => loadout[k] && (profile.powerups[k] || 0) > 0);
    let used: string[] = [];
    offline.current = false;
    session.current = null;
    try {
      if (!userId) throw new Error('no user');
      const r = await runnerApi.start(userId, use);
      session.current = r.sessionId;
      used = r.used;
      setProfile(r.profile);
    } catch {
      offline.current = true; // still playable; points just are not saved
    }
    claimQueue.current = createClaimQueue();
    revivesUsed.current = 0;
    setReviveNote(null);
    adReviveUsed.current = false;
    setClaims([]);
    setLastResult(null);
    setEndInfo(null);
    setStageNo(1);
    setP('playing');
    canvas.current?.start({
      seed: (Date.now() ^ (Math.random() * 1e9)) | 0,
      skin: profile.equipped.character,
      trail: profile.equipped.trail,
      magnet: used.includes('magnet'),
      shield: used.includes('shield'),
      headstart: used.includes('headstart'),
      qa: QA_INVINCIBLE,
    });
  }, [loadout, profile, userId, setP]);

  const sendImpressions = useCallback((r: StageResult) => {
    const bb = config.billboards[String(r.stage)];
    if (bb && r.impressions > 0 && userId) {
      runnerApi.billboardEvents(userId, [{ billboardId: bb.id, stage: r.stage, type: 'impression', count: r.impressions }]);
    }
  }, [config.billboards, userId]);

  const onStageClear = useCallback((r: StageResult) => {
    setLastResult(r);
    sendImpressions(r);
    setClaims(cs => [...cs, { stage: r.stage, points: null }]);
    // let the runner coast over the line before the panel appears
    setTimeout(() => {
      canvas.current?.pause();
      setP('stageClear');
    }, 700);
    const sid = session.current;
    if (!sid || offline.current) {
      setClaims(cs => cs.map(c => (c.stage === r.stage ? { ...c, points: 0, failed: true } : c)));
      return;
    }
    claimQueue.current(() => runnerApi.stage(userId, sid, r.stage, r.coins, r.boxes))
      .then(d => {
        setClaims(cs => cs.map(c => (c.stage === r.stage ? { ...c, points: d.points } : c)));
        setProfile(p => ({ ...p, points: d.totalPoints }));
      })
      .catch(() => setClaims(cs => cs.map(c => (c.stage === r.stage ? { ...c, points: 0, failed: true } : c))));
  }, [sendImpressions, setP, userId]);

  const onCrash = useCallback((r: StageResult) => {
    setLastResult(r);
    sendImpressions(r);
    setTimeout(() => {
      canvas.current?.pause();
      setP('crashed');
    }, 650);
  }, [sendImpressions, setP]);

  const finishRun = useCallback(async (victory: boolean, r: StageResult | null) => {
    setP('over');
    const res = r || lastResult;
    const stageReached = victory ? STAGE_COUNT : (res?.stage ?? 1);
    const score = (res?.dist ?? 0) + (res?.coinsRun ?? 0) * 5;
    setEndInfo({ victory, best: Math.max(profile.bestScore, score), isBest: score > profile.bestScore, rank: null, score });
    const sid = session.current;
    if (sid && !offline.current) {
      try {
        // wait for pending stage claims so the leaderboard sees the final stage
        await claimQueue.current(() => Promise.resolve(null));
        const d = await runnerApi.end(userId, sid, score, stageReached, res?.coinsRun ?? 0);
        setEndInfo({ victory, best: d.bestScore, isBest: d.isBest, rank: d.rank, score });
      } catch { /* keep local summary */ }
    }
    loadProfile();
  }, [lastResult, loadProfile, profile.bestScore, setP, userId]);

  const doRevive = useCallback(async (method: 'item' | 'ad' | 'points') => {
    if (revivesUsed.current >= MAX_REVIVES) return;
    const sid = session.current;
    if (method === 'points') {
      // The server charges first; no revive without it.
      if (!sid || offline.current || reviveBusy) return;
      if (profile.points < revivePrice) { setReviveNote(`You need ${revivePrice} Play Points to revive.`); return; }
      setReviveBusy(true);
      setReviveNote(null);
      try {
        const d = await runnerApi.revive(userId, sid, 'points', revivesUsed.current + 1);
        setProfile(p => ({ ...p, points: d.totalPoints ?? p.points, powerups: { ...p.powerups, ...d.powerups } }));
        // the run may have ended meanwhile (End run is disabled while reviving, but be safe)
        if (phaseRef.current !== 'crashed' || session.current !== sid) { setReviveBusy(false); return; }
      } catch (e: any) {
        setReviveBusy(false);
        setReviveNote(e?.code === 'INSUFFICIENT_POINTS' ? 'Not enough Play Points to revive.' : e?.status === 409 ? 'No revives left for this run.' : 'Could not reach the server. Try again.');
        return;
      }
      setReviveBusy(false);
    } else if (method === 'item') {
      if ((profile.powerups.revive || 0) <= 0) return;
      setReviveBusy(true);
      try {
        if (sid && !offline.current) {
          const d = await runnerApi.revive(userId, sid, 'item');
          setProfile(p => ({ ...p, powerups: { ...p.powerups, ...d.powerups } }));
        }
      } catch {
        setReviveBusy(false);
        return;
      }
      setReviveBusy(false);
    } else {
      adReviveUsed.current = true;
      if (sid && !offline.current) runnerApi.revive(userId, sid, 'ad').catch(() => undefined);
    }
    revivesUsed.current += 1;
    setP('playing');
    canvas.current?.revive();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile.powerups.revive, profile.points, reviveBusy, setP, userId]);

  const doDouble = useCallback(async () => {
    const sid = session.current;
    const stage = lastResult?.stage;
    if (!sid || !stage || offline.current) return;
    try {
      const d = await claimQueue.current(() => runnerApi.double(userId, sid, stage));
      setClaims(cs => cs.map(c => (c.stage === stage ? { ...c, doubled: true, points: (c.points || 0) + d.added } : c)));
      setProfile(p => ({ ...p, points: d.totalPoints }));
    } catch { /* already doubled or offline */ }
  }, [lastResult, userId]);

  const nextStage = useCallback(() => {
    const cleared = lastResult?.stage ?? stageNo;
    if (cleared >= STAGE_COUNT) { finishRun(true, lastResult); return; }
    const go = () => {
      setStageNo(cleared + 1);
      setP('playing');
      canvas.current?.nextStage(cleared); // 0-based index of the next stage
    };
    // Interstitial only at these natural breaks, after the player's tap.
    if (INTERSTITIAL_AFTER_STAGES.has(cleared)) interstitial.showThen(go);
    else go();
  }, [finishRun, interstitial, lastResult, setP, stageNo]);

  const visitSponsor = useCallback(() => {
    const bb = stageBillboard;
    if (!bb) return;
    if (userId && !bb.house) runnerApi.billboardEvents(userId, [{ billboardId: bb.id, stage: stageNo, type: 'click' }]);
    Linking.openURL(bb.targetUrl).catch(() => undefined);
  }, [stageBillboard, stageNo, userId]);

  const quitToMenu = useCallback(() => {
    finishRun(false, lastResult);
  }, [finishRun, lastResult]);

  const backToMenu = useCallback(() => {
    setP('menu');
    setEndInfo(null);
    canvas.current?.preview(profile.equipped.character, profile.equipped.trail);
  }, [profile.equipped, setP]);

  useEffect(() => {
    if (phase === 'menu') canvas.current?.preview(profile.equipped.character, profile.equipped.trail);
  }, [phase, profile.equipped.character, profile.equipped.trail]);

  // ------------------------------------------------------------ render helpers
  const runPoints = useMemo(() => claims.reduce((a, c) => a + (c.points || 0), 0), [claims]);
  const currentClaim = claims.find(c => c.stage === lastResult?.stage);
  const canDouble = !!session.current && !offline.current && !!currentClaim && currentClaim.points != null && !currentClaim.failed && !currentClaim.doubled && (currentClaim.points || 0) > 0;
  const canReviveItem = revivesUsed.current < MAX_REVIVES && (profile.powerups.revive || 0) > 0;
  const canReviveAd = revivesUsed.current < MAX_REVIVES && !adReviveUsed.current;
  const canRevivePoints = revivesUsed.current < MAX_REVIVES && !!session.current && !offline.current && !!userId;

  return (
    <View style={styles.root}>
      <StatusBar hidden={phase === 'playing'} barStyle="light-content" translucent backgroundColor="transparent" />
      <RunnerCanvas
        ref={canvas}
        width={width}
        height={height}
        topInset={insets.top}
        billboardUrl={stageBillboard?.localImage ?? (stageBillboard?.imageUrl || stageBillboard?.logoUrl || null)}
        brand={stageBillboard?.brandName}
        hasBillboard={!!stageBillboard}
        onStageClear={onStageClear}
        onCrash={onCrash}
      />

      {phase === 'playing' && (
        <TouchableOpacity style={[styles.pauseBtn, { top: insets.top + 8 }]} onPress={pause} hitSlop={10} accessibilityLabel="Pause">
          <Icon name="pause" size={22} color="#fff" />
        </TouchableOpacity>
      )}

      {phase === 'menu' && (
        <LinearGradient colors={['rgba(7,11,24,0.55)', 'rgba(7,11,24,0.2)', 'rgba(7,11,24,0.92)']} style={[StyleSheet.absoluteFill, { paddingTop: insets.top + 6, paddingBottom: insets.bottom + 16 }]}>
          <View style={styles.topRow}>
            <TouchableOpacity onPress={() => navigation.goBack()} hitSlop={12} accessibilityLabel="Back">
              <Icon name="arrow-left" size={26} color="#fff" />
            </TouchableOpacity>
            <PointsPill points={profile.points} />
          </View>
          <View style={styles.titleWrap}>
            <BrandTitle title="BIT RUNNER" />
            <Text style={styles.subtitle}>6 stages · dodge, jump, slide · beat the Core</Text>
          </View>
          <View style={{ flex: 1 }} />
          <View style={styles.statsRow}>
            <Stat icon="trophy-outline" label="Best" value={profile.bestScore.toLocaleString()} />
            <Stat icon="flag-checkered" label="Top stage" value={profile.bestStage ? `${profile.bestStage}/6` : '-'} />
            <Stat icon="fire" label="Streak" value={profile.streak.count ? `${profile.streak.count}d +${Math.round(profile.streak.bonus * 100)}%` : 'Day 1'} />
          </View>
          <Text style={styles.loadTitle}>Power-ups for this run</Text>
          <View style={styles.loadRow}>
            {(['headstart', 'magnet', 'shield'] as const).map(k => {
              const n = profile.powerups[k] || 0;
              const on = loadout[k] && n > 0;
              const info = POWERUP_INFO[k];
              return (
                <TouchableOpacity
                  key={k}
                  style={[styles.loadChip, on && { borderColor: info.color, backgroundColor: 'rgba(255,255,255,0.08)' }, n === 0 && { opacity: 0.45 }]}
                  onPress={() => (n > 0 ? setLoadout(l => ({ ...l, [k]: !l[k] })) : setSheet('shop'))}
                  accessibilityLabel={`${k} power-up, ${n} owned`}
                >
                  <Icon name={info.icon} size={22} color={info.color} />
                  <Text style={styles.loadTxt}>{n > 0 ? `x${n}` : 'Get'}</Text>
                  {on && <Icon name="check-circle" size={14} color={info.color} style={styles.loadCheck} />}
                </TouchableOpacity>
              );
            })}
          </View>
          <TouchableOpacity style={styles.playBtn} onPress={startRun} disabled={loadingProfile} activeOpacity={0.85}>
            <LinearGradient colors={['#22D3EE', '#8B5CF6']} start={{ x: 0, y: 1 }} end={{ x: 1, y: 0 }} style={styles.playGrad}>
              {loadingProfile ? <ActivityIndicator color="#fff" /> : <><Icon name="play" size={28} color="#fff" /><Text style={styles.playTxt}>RUN</Text></>}
            </LinearGradient>
          </TouchableOpacity>
          <View style={styles.menuRow}>
            <MenuBtn icon="storefront-outline" label="Shop" onPress={() => setSheet('shop')} />
            <MenuBtn icon="podium" label="Leaderboard" onPress={() => setSheet('board')} />
            <MenuBtn icon="help-circle-outline" label="How to play" onPress={() => setSheet('how')} />
          </View>
        </LinearGradient>
      )}

      {phase === 'starting' && (
        <View style={styles.center}><ActivityIndicator size="large" color={C.cyan} /></View>
      )}

      {phase === 'paused' && (
        <Overlay>
          <Text style={styles.ovTitle}>Paused</Text>
          <Text style={styles.ovSub}>Stage {stageNo} · {STAGES[stageNo - 1]?.name}</Text>
          <BigBtn label="Resume" icon="play" onPress={resume} primary />
          {stageBillboard && <BigBtn label={`Visit ${stageBillboard.brandName}`} icon="open-in-new" onPress={visitSponsor} sponsor />}
          <BigBtn label="End run" icon="flag-outline" onPress={quitToMenu} />
        </Overlay>
      )}

      {phase === 'crashed' && (
        <Overlay>
          <Icon name="flash-alert" size={44} color={C.red} />
          <Text style={styles.ovTitle}>Crashed!</Text>
          <Text style={styles.ovSub}>
            {runPoints > 0 ? `${runPoints} Play Points from cleared stages are already saved.` : 'Clear a stage to bank its Play Points.'}
          </Text>
          {canReviveItem && (
            <BigBtn label={reviveBusy ? 'Reviving…' : `Use Revive (${profile.powerups.revive} left)`} icon="heart-pulse" onPress={() => doRevive('item')} primary disabled={reviveBusy} />
          )}
          {canReviveAd && (
            <BigBtn label={adWaiting ? 'Loading video…' : 'Watch ad → Revive'} icon="play-circle-outline" onPress={() => watchAd('revive')} disabled={adWaiting || reviveBusy} primary={!canReviveItem} />
          )}
          {canRevivePoints && !canReviveItem && (
            <PointsBtn
              label={reviveBusy ? 'Reviving…' : 'Revive'}
              price={revivePrice}
              onPress={() => doRevive('points')}
              disabled={reviveBusy || adWaiting}
              short={profile.points < revivePrice}
              primary={!canReviveAd}
            />
          )}
          <BigBtn label="End run" icon="flag-outline" onPress={() => finishRun(false, lastResult)} disabled={reviveBusy} />
          <Text style={styles.ovFine}>
            {reviveNote || (canRevivePoints && !canReviveItem
              ? `You have ${profile.points.toLocaleString()} Play Points.${canReviveAd ? ' The video is optional.' : ''}`
              : canReviveAd ? 'The video is optional.' : '')}
          </Text>
        </Overlay>
      )}

      {phase === 'stageClear' && lastResult && (
        <Overlay>
          <Icon name={lastResult.stage >= STAGE_COUNT ? 'trophy' : 'flag-checkered'} size={44} color={C.gold} />
          <Text style={styles.ovTitle}>{lastResult.stage >= STAGE_COUNT ? 'Final stage cleared!' : `Stage ${lastResult.stage} cleared`}</Text>
          <View style={styles.sumRow}>
            <Sum label="Chips" value={String(lastResult.coins)} />
            <Sum label="Gift boxes" value={`${lastResult.boxes}/3`} />
            <Sum label="Distance" value={`${lastResult.dist} m`} />
          </View>
          <View style={styles.pointsBox}>
            {currentClaim?.points == null ? <ActivityIndicator color={C.gold} /> : currentClaim.failed ? (
              <Text style={styles.ovFine}>{offline.current ? 'Offline run: Play Points are not saved.' : 'Could not save this stage. Check your connection.'}</Text>
            ) : (
              <>
                <Text style={styles.pointsBig}>+{currentClaim.points}</Text>
                <Text style={styles.pointsLbl}>Play Points saved{currentClaim.doubled ? ' (doubled)' : ''}</Text>
              </>
            )}
          </View>
          {canDouble && (
            <BigBtn label={adWaiting ? 'Loading video…' : 'Watch ad → Double points'} icon="play-circle-outline" onPress={() => watchAd('double')} disabled={adWaiting} />
          )}
          {stageBillboard && <BigBtn label={`Visit ${stageBillboard.brandName}`} icon="open-in-new" onPress={visitSponsor} sponsor />}
          <BigBtn
            label={lastResult.stage >= STAGE_COUNT ? 'Finish' : lastResult.stage === STAGE_COUNT - 1 ? 'Enter the final stage' : `Next: Stage ${lastResult.stage + 1}`}
            icon="arrow-right"
            onPress={nextStage}
            primary
          />
          {canDouble && <Text style={styles.ovFine}>The video is optional; your Play Points are already saved.</Text>}
        </Overlay>
      )}

      {phase === 'over' && endInfo && (
        <Overlay>
          <Icon name={endInfo.victory ? 'trophy' : 'run-fast'} size={48} color={endInfo.victory ? C.gold : C.cyan} />
          <Text style={styles.ovTitle}>{endInfo.victory ? 'You beat the Core!' : 'Run over'}</Text>
          <Text style={styles.scoreBig}>{endInfo.score.toLocaleString()}</Text>
          <Text style={styles.ovSub}>
            {endInfo.isBest ? 'New best score!' : `Best ${endInfo.best.toLocaleString()}`}{endInfo.rank ? ` · #${endInfo.rank} today` : ''}
          </Text>
          <View style={styles.pointsBox}>
            {offline.current ? (
              <Text style={styles.ovFine}>Offline — Play Points not saved</Text>
            ) : (
              <>
                <Text style={styles.pointsBig}>+{runPoints}</Text>
                <Text style={styles.pointsLbl}>Play Points this run</Text>
              </>
            )}
          </View>
          <BigBtn label="Run again" icon="replay" onPress={() => { setP('menu'); setTimeout(startRun, 0); }} primary />
          <BigBtn label="Menu" icon="home-outline" onPress={backToMenu} />
        </Overlay>
      )}

      <ShopSheet visible={sheet === 'shop'} onClose={() => setSheet(null)} config={config} profile={profile} userId={userId} onProfile={setProfile} />
      <LeaderboardSheet visible={sheet === 'board'} onClose={() => setSheet(null)} userId={userId} />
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

function BigBtn({ label, icon, onPress, primary, sponsor, disabled }: { label: string; icon: string; onPress: () => void; primary?: boolean; sponsor?: boolean; disabled?: boolean }) {
  return (
    <TouchableOpacity
      style={[styles.bigBtn, primary && styles.bigPrimary, sponsor && styles.bigSponsor, disabled && { opacity: 0.6 }]}
      onPress={onPress}
      disabled={disabled}
      activeOpacity={0.85}
    >
      <Icon name={icon} size={20} color={primary ? '#0B1020' : '#fff'} />
      <Text style={[styles.bigTxt, primary && { color: '#0B1020' }]} numberOfLines={1}>{label}</Text>
      {sponsor && <Text style={styles.adTag}>Ad</Text>}
    </TouchableOpacity>
  );
}

function Stat({ icon, label, value }: { icon: string; label: string; value: string }) {
  return (
    <View style={styles.stat}>
      <Icon name={icon} size={18} color={C.cyan} />
      <Text style={styles.statVal} numberOfLines={1}>{value}</Text>
      <Text style={styles.statLbl}>{label}</Text>
    </View>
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

function MenuBtn({ icon, label, onPress }: { icon: string; label: string; onPress: () => void }) {
  return (
    <TouchableOpacity style={styles.menuBtn} onPress={onPress} activeOpacity={0.85}>
      <Icon name={icon} size={22} color="#fff" />
      <Text style={styles.menuTxt}>{label}</Text>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  pauseBtn: { position: 'absolute', right: 12, width: 44, height: 34, borderRadius: 17, backgroundColor: 'rgba(0,0,0,0.45)', alignItems: 'center', justifyContent: 'center' },
  topRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16 },
  titleWrap: { alignItems: 'center', marginTop: 18 },
  subtitle: { color: '#CBD5E1', fontSize: 14, marginTop: 4 },
  statsRow: { flexDirection: 'row', gap: 10, paddingHorizontal: 16, marginBottom: 14 },
  stat: { flex: 1, backgroundColor: 'rgba(17,24,51,0.85)', borderRadius: 14, paddingVertical: 10, alignItems: 'center', borderWidth: 1, borderColor: C.line },
  statVal: { color: '#fff', fontWeight: '800', fontSize: 15, marginTop: 3 },
  statLbl: { color: C.dim, fontSize: 11, marginTop: 1 },
  loadTitle: { color: C.dim, fontSize: 12, fontWeight: '700', textAlign: 'center', marginBottom: 8, textTransform: 'uppercase', letterSpacing: 1 },
  loadRow: { flexDirection: 'row', justifyContent: 'center', gap: 12, marginBottom: 16 },
  loadChip: { width: 76, height: 56, borderRadius: 14, borderWidth: 1.5, borderColor: C.line, backgroundColor: 'rgba(17,24,51,0.85)', alignItems: 'center', justifyContent: 'center' },
  loadTxt: { color: '#fff', fontSize: 12, fontWeight: '800', marginTop: 2 },
  loadCheck: { position: 'absolute', top: 4, right: 4 },
  playBtn: { marginHorizontal: 40, borderRadius: 22, overflow: 'hidden', elevation: 6 },
  playGrad: { height: 64, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  playTxt: { color: '#fff', fontSize: 26, fontWeight: '900', letterSpacing: 4 },
  menuRow: { flexDirection: 'row', gap: 10, paddingHorizontal: 16, marginTop: 16 },
  menuBtn: { flex: 1, backgroundColor: 'rgba(17,24,51,0.85)', borderRadius: 14, paddingVertical: 12, alignItems: 'center', borderWidth: 1, borderColor: C.line },
  menuTxt: { color: '#fff', fontSize: 12, fontWeight: '700', marginTop: 4 },
  center: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.35)' },
  ovBack: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(3,6,16,0.72)', alignItems: 'center', justifyContent: 'center', padding: 20 },
  ovCard: { width: '100%', maxWidth: 420, backgroundColor: C.card, borderRadius: 22, padding: 20, alignItems: 'center', borderWidth: 1, borderColor: C.line },
  ovTitle: { color: '#fff', fontSize: 26, fontWeight: '900', marginTop: 6, textAlign: 'center' },
  ovSub: { color: C.dim, fontSize: 14, marginTop: 6, marginBottom: 12, textAlign: 'center' },
  ovFine: { color: C.dim, fontSize: 12, marginTop: 8, textAlign: 'center' },
  bigBtn: { width: '100%', height: 52, borderRadius: 14, backgroundColor: C.cardHi, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, marginTop: 10, borderWidth: 1, borderColor: C.line, paddingHorizontal: 14 },
  bigPrimary: { backgroundColor: C.cyan, borderColor: C.cyan },
  ptsBtn: { borderColor: C.gold },
  ptsPrimary: { backgroundColor: C.gold, borderColor: C.gold },
  ptsChip: { flexDirection: 'row', alignItems: 'center', gap: 3, backgroundColor: C.gold, borderRadius: 10, paddingHorizontal: 8, paddingVertical: 3, marginLeft: 4 },
  ptsChipTxt: { color: '#0B1020', fontWeight: '900', fontSize: 13 },
  bigSponsor: { borderColor: 'rgba(250,204,21,0.5)' },
  bigTxt: { color: '#fff', fontSize: 16, fontWeight: '800', flexShrink: 1 },
  adTag: { color: '#0B1020', backgroundColor: C.gold, fontSize: 10, fontWeight: '900', paddingHorizontal: 5, paddingVertical: 1, borderRadius: 4, overflow: 'hidden', marginLeft: 4 },
  sumRow: { flexDirection: 'row', width: '100%', marginVertical: 12 },
  sumVal: { color: '#fff', fontSize: 20, fontWeight: '900' },
  sumLbl: { color: C.dim, fontSize: 12, marginTop: 2 },
  pointsBox: { width: '100%', minHeight: 74, borderRadius: 16, backgroundColor: '#0B1026', alignItems: 'center', justifyContent: 'center', marginVertical: 6, padding: 10 },
  pointsBig: { color: C.gold, fontSize: 34, fontWeight: '900' },
  pointsLbl: { color: C.dim, fontSize: 12 },
  scoreBig: { color: '#fff', fontSize: 40, fontWeight: '900', marginTop: 4 },
});
