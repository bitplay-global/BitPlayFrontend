/**
 * Play Points Shop: one place to spend the shared Play Points balance on
 * lives, power-ups and looks in every game that has a shop (Bit Runner,
 * Bit Snake, Bit Chase). Opened from the points badge in Game Zone.
 *
 * Buying and equipping go through each game's own shop sheet and server
 * endpoints, so prices, ownership and the balance stay exactly what the game
 * itself shows. Play Points have no cash value; nothing here is bought with
 * money or converts to GH/s or BTC.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Image, ScrollView, StatusBar, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { SafeAreaView } from 'react-native-safe-area-context';
import LinearGradient from 'react-native-linear-gradient';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useAuth } from '../auth/AuthProvider';
import { usePlayPoints } from '../services/playPoints';
import { C, PointsPill, RunnerShopTab, ShopSheet as RunnerShop } from '../games/runner/RunnerPanels';
import { ShopSheet as SnakeShop, ShopTab as SnakeShopTab } from '../games/snake/SnakePanels';
import { ShopSheet as ChaseShop, ShopTab as ChaseShopTab } from '../games/chase/ChasePanels';
import { EMPTY_PROFILE as RUNNER_EMPTY, RunnerProfile, runnerApi } from '../games/runner/api';
import { DEFAULT_CONFIG as RUNNER_DEFAULT, RunnerConfig } from '../games/runner/config';
import { EMPTY_PROFILE as SNAKE_EMPTY, SnakeProfile, snakeApi } from '../games/snake/api';
import { DEFAULT_CONFIG as SNAKE_DEFAULT, FREE_CONTINUE_UPGRADE, SnakeConfig } from '../games/snake/config';
import { EMPTY_PROFILE as CHASE_EMPTY, ChaseProfile, chaseApi } from '../games/chase/api';
import { DEFAULT_CONFIG as CHASE_DEFAULT, ChaseConfig } from '../games/chase/config';
import { ShopSheet as MatchShop, MatchShopTab } from '../games/match/MatchPanels';
import { EMPTY_PROFILE as MATCH_EMPTY, MatchProfile, matchApi } from '../games/match/api';
import { DEFAULT_CONFIG as MATCH_DEFAULT, MatchConfig } from '../games/match/config';

const BRAND_GRAD = ['#22D3EE', '#8B5CF6'];
const ICONS = {
  runner: require('../assets/images/icon_bit_runner.png'),
  snake: require('../assets/images/icon_bit_snake.png'),
  chase: require('../assets/images/icon_bit_chase.png'),
  match: require('../assets/images/icon_bit_match.png'),
};

type Open =
  | { game: 'runner'; tab: RunnerShopTab }
  | { game: 'snake'; tab: SnakeShopTab }
  | { game: 'chase'; tab: ChaseShopTab }
  | { game: 'match'; tab: MatchShopTab }
  | null;

export default function PlayPointsShopScreen() {
  const navigation = useNavigation<any>();
  const { user } = useAuth();
  const userId = String((user as any)?.id ?? (user as any)?.userId ?? '');
  const shared = usePlayPoints(userId || null);

  const [runnerCfg, setRunnerCfg] = useState<RunnerConfig>(RUNNER_DEFAULT);
  const [snakeCfg, setSnakeCfg] = useState<SnakeConfig>(SNAKE_DEFAULT);
  const [chaseCfg, setChaseCfg] = useState<ChaseConfig>(CHASE_DEFAULT);
  const [runner, setRunner] = useState<RunnerProfile>(RUNNER_EMPTY);
  const [snake, setSnake] = useState<SnakeProfile>(SNAKE_EMPTY);
  const [chase, setChase] = useState<ChaseProfile>(CHASE_EMPTY);
  const [matchCfg, setMatchCfg] = useState<MatchConfig>(MATCH_DEFAULT);
  const [match, setMatch] = useState<MatchProfile>(MATCH_EMPTY);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState<Open>(null);
  const live = useRef(true);
  useEffect(() => () => { live.current = false; }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setFailed(false);
    runnerApi.config().then(c => live.current && setRunnerCfg(c)).catch(() => undefined);
    snakeApi.config().then(c => live.current && setSnakeCfg(c)).catch(() => undefined);
    chaseApi.config().then(c => live.current && setChaseCfg(c)).catch(() => undefined);
    matchApi.config().then(c => live.current && setMatchCfg(c)).catch(() => undefined);
    if (!userId) { setLoading(false); setFailed(true); return; }
    const r = await Promise.allSettled([runnerApi.profile(userId), snakeApi.profile(userId), chaseApi.profile(userId)]);
    matchApi.profile(userId).then(p => live.current && setMatch(p)).catch(() => undefined);
    if (!live.current) return;
    if (r[0].status === 'fulfilled') setRunner(r[0].value);
    if (r[1].status === 'fulfilled') setSnake(r[1].value);
    if (r[2].status === 'fulfilled') setChase(r[2].value);
    setFailed(r.every(x => x.status === 'rejected'));
    setLoading(false);
  }, [userId]);

  useEffect(() => { load(); }, [load]);

  // One balance everywhere: whatever a sheet or game last reported.
  const points = shared ?? Math.max(runner.points, snake.points, chase.points);
  const withPoints = <T extends { points: number }>(p: T): T => (p.points === points ? p : { ...p, points });

  // ------------------------------------------------------------ summaries
  const chaseNextUp = chaseCfg.upgrades.find(u => !chase.owned.includes(u.id));
  const snakeFree = snake.freeContinue || snake.owned.includes(FREE_CONTINUE_UPGRADE);
  const snakeUp = snakeCfg.upgrades.find(u => u.id === FREE_CONTINUE_UPGRADE) || snakeCfg.upgrades[0];
  const runnerPowerups = runnerCfg.shop.powerups;
  const revive = runnerPowerups.find(p => p.id === 'revive');
  const powerupCount = runnerPowerups.reduce((n, p) => n + (runner.powerups[p.id] || 0), 0);

  const lookCount = (owned: string[], items: { id: string; price: number }[]) => ({
    have: items.filter(i => i.price === 0 || owned.includes(i.id)).length,
    total: items.length,
  });
  const runnerLooks = lookCount(runner.owned, [...runnerCfg.shop.characters, ...runnerCfg.shop.trails]);
  const snakeLooks = lookCount(snake.owned, [...snakeCfg.skins, ...snakeCfg.themes]);
  const chaseLooks = lookCount(chase.owned, [...chaseCfg.skins, ...chaseCfg.themes]);
  const snakeMazes = { have: snake.unlockedMazes.length, total: snakeCfg.mazes.length };
  const chaseMazes = { have: chase.unlockedMazes.length, total: chaseCfg.mazes.length };
  const matchThemes = lookCount(match.owned, matchCfg.themes);
  const matchBoosters = (match.boosters.hammer || 0) + (match.boosters.shuffle || 0);

  return (
    <View style={s.root}>
      <StatusBar barStyle="light-content" translucent backgroundColor="transparent" />
      <SafeAreaView style={{ flex: 1 }} edges={['top', 'left', 'right', 'bottom']}>
        <View style={s.top}>
          <TouchableOpacity onPress={() => navigation.goBack()} hitSlop={12} accessibilityLabel="Back">
            <Icon name="arrow-left" size={26} color="#fff" />
          </TouchableOpacity>
          <Text style={s.title}>Play Points Shop</Text>
          <PointsPill points={points} />
        </View>

        <ScrollView contentContainerStyle={s.scroll} showsVerticalScrollIndicator={false}>
          <LinearGradient colors={BRAND_GRAD} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={s.hero}>
            <Icon name="star-four-points" size={30} color="#fff" />
            <View style={{ flex: 1 }}>
              <Text style={s.heroTitle}>Spend your Play Points</Text>
              <Text style={s.heroSub}>Extra lives, power-ups and new looks in every game. Win games to earn more.</Text>
            </View>
          </LinearGradient>

          {loading && <ActivityIndicator color={C.cyan} style={{ marginVertical: 12 }} />}
          {failed && !loading && (
            <TouchableOpacity style={s.notice} onPress={load}>
              <Icon name="wifi-off" size={18} color={C.gold} />
              <Text style={s.noticeTxt}>Could not load your items. Tap to try again.</Text>
            </TouchableOpacity>
          )}

          <Text style={s.section}>Lives & power-ups</Text>
          <Card
            icon={ICONS.chase}
            game="Bit Chase"
            title={chaseNextUp ? `+1 starting life · ${chaseNextUp.price.toLocaleString()} pts` : 'All life upgrades owned'}
            sub={`You start every game with ${chase.lives} lives. Extra life mid-game: ${chaseCfg.lifePrice} pts.`}
            badge={`${chase.lives} ❤`}
            cta={chaseNextUp ? 'Upgrade' : 'View'}
            onPress={() => setOpen({ game: 'chase', tab: 'lives' })}
          />
          <Card
            icon={ICONS.snake}
            game="Bit Snake"
            title={snakeFree ? 'Free continue every game · owned' : `Free continue every game · ${(snakeUp?.price ?? 0).toLocaleString()} pts`}
            sub={`Continue after a crash mid-game: ${snakeCfg.continuePrice} pts.`}
            badge={snakeFree ? 'Owned' : undefined}
            cta={snakeFree ? 'View' : 'Buy'}
            onPress={() => setOpen({ game: 'snake', tab: 'upgrades' })}
          />
          <Card
            icon={ICONS.runner}
            game="Bit Runner"
            title={`Revive, Shield, Magnet, Head Start`}
            sub={`You have ${runner.powerups.revive || 0} revives and ${powerupCount} power-ups. Revive mid-run: ${revive?.price ?? 400} pts.`}
            badge={powerupCount ? `${powerupCount}` : undefined}
            cta="Stock up"
            onPress={() => setOpen({ game: 'runner', tab: 'powerups' })}
          />

          <Card
            icon={ICONS.match}
            game="Bit Match"
            title="Hammer & Shuffle boosters"
            sub={`You have ${match.boosters.hammer || 0} hammers and ${match.boosters.shuffle || 0} shuffles. +5 moves mid-level: ${matchCfg.movesPrice} pts.`}
            badge={matchBoosters ? `${matchBoosters}` : undefined}
            cta="Stock up"
            onPress={() => setOpen({ game: 'match', tab: 'boosters' })}
          />

          <Text style={s.section}>Looks & mazes</Text>
          <Card
            icon={ICONS.runner}
            game="Bit Runner"
            title="Characters & trails"
            sub={`${runnerLooks.have} of ${runnerLooks.total} owned`}
            cta="Shop"
            onPress={() => setOpen({ game: 'runner', tab: 'characters' })}
          />
          <Card
            icon={ICONS.snake}
            game="Bit Snake"
            title="Skins, themes & mazes"
            sub={`${snakeLooks.have} of ${snakeLooks.total} looks · ${snakeMazes.have} of ${snakeMazes.total} mazes`}
            cta="Shop"
            onPress={() => setOpen({ game: 'snake', tab: 'skins' })}
          />
          <Card
            icon={ICONS.chase}
            game="Bit Chase"
            title="Coins, themes & mazes"
            sub={`${chaseLooks.have} of ${chaseLooks.total} looks · ${chaseMazes.have} of ${chaseMazes.total} mazes`}
            cta="Shop"
            onPress={() => setOpen({ game: 'chase', tab: 'skins' })}
          />

          <Card
            icon={ICONS.match}
            game="Bit Match"
            title="Gem themes"
            sub={`${matchThemes.have} of ${matchThemes.total} owned`}
            cta="Shop"
            onPress={() => setOpen({ game: 'match', tab: 'themes' })}
          />

          <Text style={s.fine}>
            Play Points are earned by playing Game Zone games. They have no cash value and can't be bought, sold, transferred, or exchanged for mining power (GH/s), BTC or anything outside the games.
          </Text>
        </ScrollView>
      </SafeAreaView>

      <RunnerShop
        visible={open?.game === 'runner'}
        onClose={() => setOpen(null)}
        config={runnerCfg}
        profile={withPoints(runner)}
        userId={userId}
        onProfile={setRunner}
        initialTab={open?.game === 'runner' ? open.tab : undefined}
      />
      <SnakeShop
        visible={open?.game === 'snake'}
        onClose={() => setOpen(null)}
        config={snakeCfg}
        profile={withPoints(snake)}
        userId={userId}
        onProfile={fn => setSnake(p => fn(withPoints(p)))}
        initialTab={open?.game === 'snake' ? open.tab : undefined}
      />
      <MatchShop
        visible={open?.game === 'match'}
        onClose={() => setOpen(null)}
        config={matchCfg}
        profile={withPoints(match)}
        userId={userId}
        onProfile={fn => setMatch(p => fn(withPoints(p)))}
        initialTab={open?.game === 'match' ? open.tab : undefined}
      />
      <ChaseShop
        visible={open?.game === 'chase'}
        onClose={() => setOpen(null)}
        config={chaseCfg}
        profile={withPoints(chase)}
        userId={userId}
        onProfile={fn => setChase(p => fn(withPoints(p)))}
        initialTab={open?.game === 'chase' ? open.tab : undefined}
      />
    </View>
  );
}

function Card({ icon, game, title, sub, badge, cta, onPress }: {
  icon: any; game: string; title: string; sub: string; badge?: string; cta: string; onPress: () => void;
}) {
  return (
    <TouchableOpacity style={s.card} onPress={onPress} activeOpacity={0.85} accessibilityRole="button" accessibilityLabel={`${game}: ${title}. ${cta}`}>
      <View>
        <Image source={icon} style={s.cardIcon} />
        {badge ? <View style={s.badge}><Text style={s.badgeTxt}>{badge}</Text></View> : null}
      </View>
      <View style={{ flex: 1 }}>
        <Text style={s.cardGame}>{game}</Text>
        <Text style={s.cardTitle}>{title}</Text>
        <Text style={s.cardSub}>{sub}</Text>
      </View>
      <View style={s.cta}><Text style={s.ctaTxt}>{cta}</Text></View>
    </TouchableOpacity>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0A0A1A' },
  top: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 10 },
  title: { flex: 1, color: '#F8FAFC', fontSize: 20, fontWeight: '900' },
  scroll: { paddingHorizontal: 16, paddingBottom: 32 },
  hero: { flexDirection: 'row', alignItems: 'center', gap: 14, borderRadius: 18, padding: 16, marginTop: 4 },
  heroTitle: { color: '#fff', fontSize: 18, fontWeight: '900' },
  heroSub: { color: 'rgba(255,255,255,0.9)', fontSize: 13, marginTop: 3, lineHeight: 18 },
  notice: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 12, padding: 10, borderRadius: 12, backgroundColor: 'rgba(250,204,21,0.12)', borderWidth: 1, borderColor: 'rgba(250,204,21,0.4)' },
  noticeTxt: { color: C.text, flex: 1, fontSize: 13 },
  section: { color: '#F8FAFC', fontSize: 16, fontWeight: '800', marginTop: 22, marginBottom: 10 },
  card: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: C.card, borderRadius: 16, padding: 12, marginBottom: 10, borderWidth: 1, borderColor: C.line },
  cardIcon: { width: 56, height: 56, borderRadius: 14 },
  badge: { position: 'absolute', right: -6, bottom: -6, backgroundColor: C.gold, borderRadius: 10, paddingHorizontal: 6, paddingVertical: 1, minWidth: 22, alignItems: 'center' },
  badgeTxt: { color: '#0B1020', fontSize: 11, fontWeight: '900' },
  cardGame: { color: C.cyan, fontSize: 11, fontWeight: '800', letterSpacing: 0.5, textTransform: 'uppercase' },
  cardTitle: { color: C.text, fontSize: 15, fontWeight: '800', marginTop: 2 },
  cardSub: { color: C.dim, fontSize: 12, marginTop: 3, lineHeight: 16 },
  cta: { backgroundColor: C.gold, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 8 },
  ctaTxt: { color: '#0B1020', fontWeight: '900', fontSize: 13 },
  fine: { color: C.dim, fontSize: 12, textAlign: 'center', marginTop: 16, lineHeight: 17 },
});
