import React, { useState, useEffect, useCallback, useRef } from 'react';
import { BANNER_ADS_ENABLED } from '../config/adPlacements';
import {
  View, Text, StyleSheet, TouchableOpacity, ScrollView,
  TextInput, Animated, Dimensions, Image, NativeSyntheticEvent, NativeScrollEvent,
  LayoutChangeEvent,
  Platform,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import { StackNavigationProp } from '@react-navigation/stack';
import LinearGradient from 'react-native-linear-gradient';
import MaterialCommunityIcons from 'react-native-vector-icons/MaterialCommunityIcons';
import { StatusBar } from 'react-native';
import { RootStackParamList } from '../components/types';
import { BannerAdSlot } from '../components/ads/BannerAdSlot';
import { BannerAdSize } from 'react-native-google-mobile-ads';
import { DEFAULT_ADMOB_BANNER_ID } from '../services/adUnitDefaults';
import { useAdConfig } from '../providers/AdConfigProvider';
import GameEngagementCard from '../components/games/GameEngagementCard';
import { WIN_GH_REWARD as TRADING_WIN_GH } from './TradingScreen';
import { WIN_REWARD_GH as MEMORY_WIN_GH } from './MemoryCardMatchScreen';
import { SLICES as SPIN_SLICES } from './SpinAndWinScreen';
import { WIN_REWARD_GH as SCRATCH_MAX_GH } from './ScratchAndWinScreen';
import { WIN_REWARD_GH as BOMB_MAX_GH } from './TapToBombScreen';
import { WIN_REWARD_GH as HILO_MAX_GH } from './HigherLowerScreen';
import { WIN_REWARD_GH as RPS_MAX_GH } from './RockPaperScissorsScreen';
import { WIN_REWARD_GH as DICE_MAX_GH } from './LuckyDiceScreen';
import { WIN_REWARD_GH as CHEST_MAX_GH } from './TreasureChestScreen';
import { WIN_REWARD_GH as REACT_MAX_GH } from './ReactionTapScreen';
import { WIN_REWARD_GH as ODD_MAX_GH } from './OddOneOutScreen';
import { WIN_REWARD_GH as RUSH_MAX_GH } from './NumberRushScreen';
import { WIN_REWARD_GH as SIMON_MAX_GH } from './SimonSaysScreen';
import { WIN_REWARD_GH as GUESS_MAX_GH } from './GuessBtcPriceScreen';
import { WIN_REWARD_GH as SLOT_MAX_GH } from './SlotMachineScreen';
import { WIN_REWARD_GH as WORD_MAX_GH } from './WordScrambleScreen';
import { WIN_REWARD_GH as MATH_MAX_GH } from './MathBlitzScreen';
import { WIN_REWARD_GH as TAP_MAX_GH } from './SpeedTapScreen';
import { WIN_REWARD_GH as WHACK_MAX_GH } from './WhackABlockScreen';
import { WIN_REWARD_GH as STACK_MAX_GH } from './StackTowerScreen';
import { WIN_REWARD_GH as CRASH_MAX_GH } from './CrashCashOutScreen';
import { WIN_REWARD_GH as QUIZ_MAX_GH } from './CryptoQuizScreen';
import { WIN_REWARD_GH as CLASH_MAX_GH } from './ColorClashScreen';
import { WIN_REWARD_GH as SWIPE_MAX_GH } from './SwipeSortScreen';
import { RUNNER_REWARD_LABEL } from './BitRunnerScreen';
import { BIT_SNAKE_REWARD_LABEL } from './BitSnakeScreen';
import { CHASE_REWARD_LABEL } from '../games/chase/config';
import { MATCH_REWARD_LABEL } from '../games/match/config';
import { toPoints, PLAY_POINTS_NAME } from '../config/playPoints';
import { usePlayPoints } from '../services/playPoints';
import { useAuth } from '../auth/AuthProvider';

type Nav = StackNavigationProp<RootStackParamList>;
const { width: W } = Dimensions.get('window');

// Real per-game reward, sourced from each game's own reward constant/table —
// never hand-typed here, so this can't drift out of sync with what a player
// actually earns.
const SPIN_MAX_GH = Math.max(...SPIN_SLICES.filter(s => s.gh > 0).map(s => s.gh));

export interface GameEntry {
  name: string;
  icon: string;
  iconImage?: any;
  color: string;
  route: keyof RootStackParamList;
  category: string;
  desc: string;
  /** Human-readable reward label, derived from the game's real reward constant(s). */
  rewardLabel: string;
}

/**
 * Every game, with its route, icon and real reward label. Home's Play & Earn
 * uses it too. Games pay Play Points (config/playPoints.ts), never GH/s; each
 * screen still exports its max on the old GH scale, converted here.
 */
const ALL_GAMES: GameEntry[] = [
  { name: 'Bit Runner', icon: 'run-fast', iconImage: require('../assets/images/icon_bit_runner.png'), color: '#22d3ee', route: 'BitRunner', category: 'Featured', desc: 'Dodge, jump and slide through 6 stages', rewardLabel: RUNNER_REWARD_LABEL },
  { name: 'Bit Snake', icon: 'snake', iconImage: require('../assets/images/icon_bit_snake.png'), color: '#a78bfa', route: 'BitSnake', category: 'Featured', desc: 'Classic snake: eat, grow, don’t crash', rewardLabel: BIT_SNAKE_REWARD_LABEL },
  { name: 'Bit Chase', icon: 'robot-outline', iconImage: require('../assets/images/icon_bit_chase.png'), color: '#22d3ee', route: 'BitChase', category: 'Featured', desc: 'Grab every bit, dodge the Glitch bots', rewardLabel: CHASE_REWARD_LABEL },
  { name: 'Bit Match', icon: 'diamond-stone', iconImage: require('../assets/images/icon_bit_match.png'), color: '#a78bfa', route: 'BitMatch', category: 'Featured', desc: 'Swap gems, match 3, clear 100 levels', rewardLabel: MATCH_REWARD_LABEL },
  { name: 'BTC Trading', icon: 'bitcoin', iconImage: require('../assets/images/icon_btc_trading.png'), color: '#f59e0b', route: 'TradingScreen', category: 'Featured', desc: 'Trade BTC and earn rewards', rewardLabel: `+${toPoints(TRADING_WIN_GH)} pts` },
  { name: 'Spin & Win', icon: 'rotate-3d-variant', iconImage: require('../assets/images/game_spin.png'), color: '#22d3ee', route: 'SpinAndWin', category: 'Featured', desc: 'Spin the wheel, win rewards', rewardLabel: `Up to ${toPoints(SPIN_MAX_GH)} pts` },
  { name: 'Memory Match', icon: 'cards', iconImage: require('../assets/images/icon_memory_match.png'), color: '#7c3aed', route: 'MemoryCardMatch', category: 'Featured', desc: 'Match all the pairs', rewardLabel: `+${toPoints(MEMORY_WIN_GH)} pts` },
  { name: 'Scratch & Win', icon: 'ticket-confirmation-outline', iconImage: require('../assets/images/icon_scratch_win.png'), color: '#22c55e', route: 'ScratchAndWin', category: 'Featured', desc: 'Scratch to reveal your reward', rewardLabel: `Up to ${toPoints(SCRATCH_MAX_GH)} pts` },
  { name: 'Tap to Bomb', icon: 'bomb', iconImage: require('../assets/images/icon_tap_bomb.png'), color: '#ef4444', route: 'TapToBomb', category: 'Featured', desc: 'Tap a tile, dodge the bombs', rewardLabel: `Up to ${toPoints(BOMB_MAX_GH)} pts` },
  { name: 'Higher or Lower', icon: 'cards-playing-outline', iconImage: require('../assets/images/icon_higher_lower.png'), color: '#38bdf8', route: 'HigherLower', category: 'Featured', desc: 'Guess the next card', rewardLabel: `Up to ${toPoints(HILO_MAX_GH)} pts` },
  { name: 'Rock Paper Scissors', icon: 'hand-front-right', iconImage: require('../assets/images/icon_rps.png'), color: '#f472b6', route: 'RockPaperScissors', category: 'Featured', desc: 'Beat the house', rewardLabel: `Up to ${toPoints(RPS_MAX_GH)} pts` },
  { name: 'Lucky Dice', icon: 'dice-multiple', iconImage: require('../assets/images/icon_lucky_dice.png'), color: '#fbbf24', route: 'LuckyDice', category: 'Featured', desc: 'Roll higher than 7', rewardLabel: `Up to ${toPoints(DICE_MAX_GH)} pts` },
  { name: 'Treasure Chests', icon: 'treasure-chest', iconImage: require('../assets/images/icon_treasure_chest.png'), color: '#f59e0b', route: 'TreasureChest', category: 'Featured', desc: 'Pick the right chest', rewardLabel: `Up to ${toPoints(CHEST_MAX_GH)} pts` },
  { name: 'Reaction Tap', icon: 'lightning-bolt', iconImage: require('../assets/images/icon_reaction_tap.png'), color: '#4ade80', route: 'ReactionTap', category: 'Featured', desc: 'Tap when it turns green', rewardLabel: `Up to ${toPoints(REACT_MAX_GH)} pts` },
  { name: 'Odd One Out', icon: 'palette-outline', iconImage: require('../assets/images/icon_odd_one_out.png'), color: '#a78bfa', route: 'OddOneOut', category: 'Featured', desc: 'Spot the different shade', rewardLabel: `Up to ${toPoints(ODD_MAX_GH)} pts` },
  { name: 'Number Rush', icon: 'numeric', iconImage: require('../assets/images/icon_number_rush.png'), color: '#22d3ee', route: 'NumberRush', category: 'Featured', desc: 'Tap 1 to 12 in order', rewardLabel: `Up to ${toPoints(RUSH_MAX_GH)} pts` },
  { name: 'Simon Says', icon: 'music-note-eighth', iconImage: require('../assets/images/icon_simon_says.png'), color: '#4ade80', route: 'SimonSays', category: 'Featured', desc: 'Repeat the sequence', rewardLabel: `Up to ${toPoints(SIMON_MAX_GH)} pts` },
  { name: 'Guess the Price', icon: 'bitcoin', iconImage: require('../assets/images/icon_guess_price.png'), color: '#f7931a', route: 'GuessBtcPrice', category: 'Featured', desc: 'Spot the real BTC price', rewardLabel: `Up to ${toPoints(GUESS_MAX_GH)} pts` },
  { name: 'Slot Machine', icon: 'slot-machine', iconImage: require('../assets/images/icon_slot_machine.png'), color: '#f472b6', route: 'SlotMachine', category: 'Featured', desc: 'Match symbols to win', rewardLabel: `Up to ${toPoints(SLOT_MAX_GH)} pts` },
  { name: 'Word Scramble', icon: 'format-letter-case', iconImage: require('../assets/images/icon_word_scramble.png'), color: '#38bdf8', route: 'WordScramble', category: 'Featured', desc: 'Unscramble the crypto word', rewardLabel: `Up to ${toPoints(WORD_MAX_GH)} pts` },
  { name: 'Math Blitz', icon: 'calculator-variant-outline', iconImage: require('../assets/images/icon_math_blitz.png'), color: '#4ade80', route: 'MathBlitz', category: 'Featured', desc: 'Solve before the clock', rewardLabel: `Up to ${toPoints(MATH_MAX_GH)} pts` },
  { name: 'Speed Tap', icon: 'gesture-double-tap', iconImage: require('../assets/images/icon_speed_tap.png'), color: '#fbbf24', route: 'SpeedTap', category: 'Featured', desc: 'Tap as fast as you can', rewardLabel: `Up to ${toPoints(TAP_MAX_GH)} pts` },
  { name: 'Whack-a-Block', icon: 'hammer', iconImage: require('../assets/images/icon_whack_block.png'), color: '#f472b6', route: 'WhackABlock', category: 'Featured', desc: 'Hit blocks before they vanish', rewardLabel: `Up to ${toPoints(WHACK_MAX_GH)} pts` },
  { name: 'Stack Tower', icon: 'layers-triple-outline', iconImage: require('../assets/images/icon_stack_tower.png'), color: '#22d3ee', route: 'StackTower', category: 'Featured', desc: 'Drop blocks and keep aligned', rewardLabel: `Up to ${toPoints(STACK_MAX_GH)} pts` },
  { name: 'Crash Cash-Out', icon: 'chart-line-variant', iconImage: require('../assets/images/icon_crash_cashout.png'), color: '#22c55e', route: 'CrashCashOut', category: 'Featured', desc: 'Cash out before it crashes', rewardLabel: `Up to ${toPoints(CRASH_MAX_GH)} pts` },
  { name: 'Crypto Quiz', icon: 'help-circle-outline', iconImage: require('../assets/images/icon_crypto_quiz.png'), color: '#38bdf8', route: 'CryptoQuiz', category: 'Featured', desc: 'Answer 4 crypto questions', rewardLabel: `Up to ${toPoints(QUIZ_MAX_GH)} pts` },
  { name: 'Color Clash', icon: 'palette-swatch-outline', iconImage: require('../assets/images/icon_color_clash.png'), color: '#a78bfa', route: 'ColorClash', category: 'Featured', desc: 'Match the word to its colour', rewardLabel: `Up to ${toPoints(CLASH_MAX_GH)} pts` },
  { name: 'Swipe Sort', icon: 'gesture-swipe-horizontal', iconImage: require('../assets/images/icon_swipe_sort.png'), color: '#f59e0b', route: 'SwipeSort', category: 'Featured', desc: 'Real coin or fake coin?', rewardLabel: `Up to ${toPoints(SWIPE_MAX_GH)} pts` },
];

/**
 * Games of pure chance. (They paid GH/s, which converts to withdrawable BTC,
 * when this list was made; all games now pay Play Points. The list is kept
 * unchanged.)
 * Hidden on iOS: App Store 5.3 treats chance + a prize with real value as
 * gambling/lottery that needs licensing, and 3.1.5(v) bars crypto rewards
 * for tasks. Android keeps them.
 */
export const IOS_HIDDEN_GAMES = new Set([
  'Spin & Win', 'Scratch & Win', 'Lucky Dice', 'Treasure Chests', 'Slot Machine',
  'Crash Cash-Out', 'Tap to Bomb', 'Higher or Lower', 'Rock Paper Scissors',
]);

export const GAMES: GameEntry[] = Platform.OS === 'ios'
  ? ALL_GAMES.filter(g => !IOS_HIDDEN_GAMES.has(g.name))
  : ALL_GAMES;

const CATEGORIES = [
  { key: 'Featured' },
  { key: 'All' },
];

/** Wraps any pressable in a gentle scale-down/spring-back — the app's one shared press micro-interaction. */
function PressScale({
  children, onPress, style, disabled,
}: { children: React.ReactNode; onPress?: () => void; style?: any; disabled?: boolean }) {
  const scale = useRef(new Animated.Value(1)).current;
  const onPressIn = () => Animated.spring(scale, { toValue: 0.96, useNativeDriver: true, speed: 40, bounciness: 6 }).start();
  const onPressOut = () => Animated.spring(scale, { toValue: 1, useNativeDriver: true, speed: 40, bounciness: 6 }).start();
  return (
    <Animated.View style={[{ transform: [{ scale }] }, style]}>
      <TouchableOpacity activeOpacity={0.85} onPress={onPress} onPressIn={onPressIn} onPressOut={onPressOut} disabled={disabled}>
        {children}
      </TouchableOpacity>
    </Animated.View>
  );
}

// 8px-based spacing scale — kept file-local, matching this codebase's
// established convention of per-screen constants (no centralized theme file
// exists anywhere in src/).
const SPACING = { xs: 4, sm: 8, md: 16, lg: 24, xl: 32 };

// Carousel geometry: one shared source of truth for slide width, used both
// to size each slide AND to compute the scroll index — this is what keeps
// the "peek of next card" composition and the pagination dots in sync.
const CAROUSEL_PEEK = 28;
const SLIDE_WIDTH = W - SPACING.md * 2 - CAROUSEL_PEEK;
const SLIDE_STRIDE = SLIDE_WIDTH + SPACING.md;

// Space reserved at the end of the list for the bottom banner. With banners off
// the wrapper never renders, so its onLayout never fires and this default would
// otherwise sit there forever as dead space above the tab bar.
const DEFAULT_BOTTOM_BAR_HEIGHT = BANNER_ADS_ENABLED ? 72 : 0;

export default function GameZoneScreen() {
  const navigation = useNavigation<Nav>();
  const insets = useSafeAreaInsets();
  // Server-configured banner unit, same source HomeScreen uses. The hardcoded
  // DEFAULT_ADMOB_BANNER_ID is only a last-resort fallback -- on iOS that unit
  // does not serve, which is why this screen showed no ad on TestFlight while
  // Home did.
  const { ads } = useAdConfig();
  const bannerUnitId = ads?.homeBannerId ?? DEFAULT_ADMOB_BANNER_ID;
  const { user } = useAuth();
  const playPoints = usePlayPoints(user?.id);
  const [search, setSearch] = useState('');
  const [activeCategory, setActiveCategory] = useState('Featured');
  const [featuredIndex, setFeaturedIndex] = useState(0);
  // Measured height of the fixed bottom ad bar, so scrollable content can
  // reserve exactly enough space to never slide underneath it. Starts at a
  // sane default to avoid a first-frame gap before onLayout fires.
  const [bottomBarHeight, setBottomBarHeight] = useState(DEFAULT_BOTTOM_BAR_HEIGHT);
  const searchDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const handleSearch = useCallback((text: string) => {
    setSearch(text);
    if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
    if (text.trim().length >= 2) {
      searchDebounceRef.current = setTimeout(() => {
        const matches = GAMES.filter(g => g.name.toLowerCase().includes(text.toLowerCase())).length;
      }, 800);
    }
  }, []);

  const headerAnim = useRef(new Animated.Value(0)).current;
  const gridAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.parallel([
      Animated.timing(headerAnim, { toValue: 1, duration: 500, useNativeDriver: true }),
      Animated.timing(gridAnim, { toValue: 1, duration: 700, delay: 200, useNativeDriver: true }),
    ]).start();
  }, []);

  const filtered = GAMES.filter(g => {
    const matchCat = activeCategory === 'All' || g.category === activeCategory;
    const matchSearch = g.name.toLowerCase().includes(search.toLowerCase());
    return matchCat && matchSearch;
  });

  const onFeaturedScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const idx = Math.round(e.nativeEvent.contentOffset.x / SLIDE_STRIDE);
    if (idx !== featuredIndex) setFeaturedIndex(idx);
  };

  const onBottomBarLayout = (e: LayoutChangeEvent) => {
    const h = e.nativeEvent.layout.height;
    if (h > 0 && Math.abs(h - bottomBarHeight) > 0.5) setBottomBarHeight(h);
  };

  const showFeaturedCarousel = activeCategory === 'Featured' && filtered.length > 0;

  return (
    <View style={styles.root}>
      <LinearGradient colors={['#050914', '#0A0F1C']} style={StyleSheet.absoluteFill} />
      <StatusBar barStyle="light-content" backgroundColor="transparent" translucent />
      {/* No `edges` override — SafeAreaView pads all 4 sides once, exactly
          like HomeScreen, so we never hand-add insets.bottom ourselves. */}
      <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>

        {/* Header */}
        <Animated.View style={[styles.header, { opacity: headerAnim, transform: [{ translateY: headerAnim.interpolate({ inputRange: [0, 1], outputRange: [-20, 0] }) }] }]}>
          {/* No back button: Game Zone is a tab. (The empty spacer that stood
              in for it pushed the title out of line with the cards below.) */}
          <View style={styles.headerText}>
            <Text style={styles.headerTitle}>Game Zone</Text>
            <Text style={styles.headerSub}>
              {GAMES.length} games <Text style={styles.headerSubDot}>&middot;</Text> <Text style={styles.accent}>Earn {PLAY_POINTS_NAME}</Text>
            </Text>
          </View>
          {/* Shared Play Points balance; opens the Play Points Shop (every game's lives, power-ups and looks). */}
          <PressScale onPress={() => navigation.navigate('PlayPointsShop' as never)}>
            <View style={styles.pointsPill} accessibilityRole="button" accessibilityLabel={`${playPoints ?? 0} ${PLAY_POINTS_NAME}. Open the Play Points Shop.`}>
              <MaterialCommunityIcons name="star-four-points" size={14} color="#FBBF24" />
              <Text style={styles.pointsPillTxt}>{playPoints == null ? '—' : playPoints.toLocaleString()}</Text>
              <Text style={styles.pointsPillUnit}>pts</Text>
              <MaterialCommunityIcons name="storefront-outline" size={15} color="#FDE68A" style={{ marginLeft: 2 }} />
            </View>
          </PressScale>
          {/* (The "24" capsule repeated the game count shown under the title.) */}
        </Animated.View>

        {/* Banner Ad below header, outside ScrollView for reliable rendering */}
        {BANNER_ADS_ENABLED && (
          <View style={styles.bannerTop}>
            <BannerAdSlot unitId={bannerUnitId} size={BannerAdSize.ANCHORED_ADAPTIVE_BANNER} />
          </View>
        )}

        <ScrollView
          style={{ flex: 1 }}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ paddingBottom: bottomBarHeight + SPACING.lg }}
        >

          {/* Game streak + weekly leaderboard */}
          <GameEngagementCard />

          {/* Search */}
          <View style={styles.searchWrap}>
            <MaterialCommunityIcons name="magnify" size={17} color="#7E8CA3" style={styles.searchIcon} />
            <TextInput
              style={styles.search}
              placeholder="Search games..."
              placeholderTextColor="#556277"
              value={search}
              onChangeText={handleSearch}
            />
            {search.length > 0 && (
              <TouchableOpacity onPress={() => setSearch('')}>
                <MaterialCommunityIcons name="close-circle" size={16} color="#7E8CA3" />
              </TouchableOpacity>
            )}
          </View>

          {/* Category tabs — segmented pill active-state, not just an underline/text-color change */}
          <View style={styles.tabsRow}>
            {CATEGORIES.map(cat => {
              const active = activeCategory === cat.key;
              return (
                <TouchableOpacity
                  key={cat.key}
                  onPress={() => setActiveCategory(cat.key)}
                  activeOpacity={0.75}
                  style={[styles.tab, active && styles.tabActive]}
                >
                  <Text style={[styles.tabTxt, active && styles.tabTxtActive]}>{cat.key === 'All' ? 'All Games' : cat.key}</Text>
                </TouchableOpacity>
              );
            })}
          </View>

          {/* Section label */}
          <View style={styles.sectionTitleRow}>
            <Text style={styles.sectionTitle}>{activeCategory === 'All' ? 'All Games' : 'Featured'}</Text>
            <Text style={styles.sectionCount}>{filtered.length} {filtered.length === 1 ? 'game' : 'games'}</Text>
          </View>

          {showFeaturedCarousel ? (
            /* Featured: large spotlight cards, one dominant card + peek of next, swipeable */
            <Animated.View style={{ opacity: gridAnim }}>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                decelerationRate="fast"
                snapToInterval={SLIDE_STRIDE}
                snapToAlignment="start"
                contentContainerStyle={{ paddingHorizontal: SPACING.md }}
                onScroll={onFeaturedScroll}
                scrollEventThrottle={16}
              >
                {filtered.map((game, i) => {
                  const isLast = i === filtered.length - 1;
                  return (
                    <View key={game.route} style={{ width: SLIDE_WIDTH, marginRight: isLast ? 0 : SPACING.md }}>
                      <PressScale onPress={() => navigation.navigate(game.route as any)}>
                        <View style={styles.featuredCard}>
                          <View style={styles.featuredArt}>
                            {game.iconImage ? (
                              <Image source={game.iconImage} style={styles.featuredIconImg} resizeMode="contain" />
                            ) : (
                              <View style={[styles.featuredArtFallback, { backgroundColor: game.color + '12' }]}>
                                <MaterialCommunityIcons name={game.icon} size={56} color={game.color} />
                              </View>
                            )}
                          </View>
                          <View style={styles.featuredBody}>
                            <View style={styles.featuredTag}>
                              <Text style={styles.featuredTagTxt}>FEATURED</Text>
                            </View>
                            <Text style={styles.featuredTitle} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>{game.name}</Text>
                            <Text style={styles.featuredDesc} numberOfLines={2}>{game.desc}</Text>
                            <View style={styles.rewardRow}>
                              <MaterialCommunityIcons name="lightning-bolt" size={14} color="#18D4F2" />
                              <Text style={styles.rewardTxt}>{game.rewardLabel}</Text>
                            </View>
                            <View style={styles.playNowBtn}>
                              <Text style={styles.playNowTxt}>Play Now</Text>
                              <MaterialCommunityIcons name="arrow-right" size={15} color="#18D4F2" />
                            </View>
                          </View>
                        </View>
                      </PressScale>
                    </View>
                  );
                })}
              </ScrollView>
              {filtered.length > 1 && filtered.length <= 8 && (
                <View style={styles.dots}>
                  {filtered.map((_, i) => (
                    <View key={i} style={[styles.dot, i === featuredIndex && styles.dotActive]} />
                  ))}
                </View>
              )}
              {/* A row of 24 dots ran edge to edge; a counter reads better. */}
              {filtered.length > 8 && (
                <View style={styles.dots}>
                  <Text style={{ color: TEXT_DIM, fontSize: 13, fontWeight: '600' }}>
                    {featuredIndex + 1} / {filtered.length}
                  </Text>
                </View>
              )}
            </Animated.View>
          ) : (
            /* All Games: compact grid */
            <Animated.View style={[styles.grid, { opacity: gridAnim, transform: [{ translateY: gridAnim.interpolate({ inputRange: [0, 1], outputRange: [30, 0] }) }] }]}>
              <View style={styles.cardRow}>
                {filtered.map(game => {
                  return (
                    <PressScale key={game.route} onPress={() => navigation.navigate(game.route as any)} style={styles.card}>
                      <View style={[styles.gameArt, { backgroundColor: game.color + '10' }]}>
                        {game.iconImage ? (
                          <Image source={game.iconImage} style={styles.gameArtImg} resizeMode="cover" />
                        ) : (
                          <MaterialCommunityIcons name={game.icon} size={40} color={game.color} />
                        )}
                      </View>
                      <View style={styles.cardInfo}>
                        <Text style={styles.cardName} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>{game.name}</Text>
                        <Text style={styles.cardDesc} numberOfLines={2}>{game.desc}</Text>
                        <View style={styles.cardFooter}>
                          <View style={styles.rewardRow}>
                            <MaterialCommunityIcons name="lightning-bolt" size={12} color="#18D4F2" />
                            <Text style={styles.cardRewardTxt}>{game.rewardLabel}</Text>
                          </View>
                          <View style={styles.playCircle}>
                            <MaterialCommunityIcons name="play" size={12} color="#18D4F2" />
                          </View>
                        </View>
                      </View>
                    </PressScale>
                  );
                })}
              </View>

              {filtered.length === 0 && (
                <View style={styles.emptyWrap}>
                  <MaterialCommunityIcons name="magnify" size={40} color="#556277" style={{ marginBottom: 12 }} />
                  <Text style={styles.emptyTitle}>No games found</Text>
                  <Text style={styles.emptyDesc}>Try a different search or category</Text>
                  <PressScale onPress={() => { setSearch(''); setActiveCategory('All'); }}>
                    <View style={styles.clearBtn}>
                      <Text style={styles.clearBtnTxt}>Clear filters</Text>
                    </View>
                  </PressScale>
                </View>
              )}
            </Animated.View>
          )}

          {/* Play More, Earn More */}
          <View style={styles.promo}>
            <View style={styles.promoIcon}>
              <MaterialCommunityIcons name="gift-outline" size={19} color="#C084FC" />
            </View>
            <View style={styles.promoText}>
              <Text style={styles.promoTitle}>Play More, Earn More</Text>
              <Text style={styles.promoDesc}>Play games to earn Play Points for extra lives, power-ups, new looks and the leaderboard. No cash value.</Text>
            </View>
            <PressScale onPress={() => navigation.navigate('PlayPointsShop' as never)}>
              <View style={styles.promoBtn} accessibilityRole="button" accessibilityLabel="Open the Play Points Shop">
                <Text style={styles.promoBtnTxt}>Open shop</Text>
              </View>
            </PressScale>
          </View>
        </ScrollView>

        {/* Fixed bottom banner ad — absolutely pinned, mirrors HomeScreen's
            pattern exactly (no manual insets.bottom math; SafeAreaView above
            already accounts for it since we no longer exclude the bottom
            edge). Reserved-content padding above is driven by this View's
            own measured height via onLayout. */}
        {BANNER_ADS_ENABLED && (
          <View style={styles.bottomBannerWrap} onLayout={onBottomBarLayout}>
            <BannerAdSlot unitId={bannerUnitId} size={BannerAdSize.ANCHORED_ADAPTIVE_BANNER} />
          </View>
        )}
      </SafeAreaView>
    </View>
  );
}

const CYAN = '#18D4F2';
const TEXT = '#F5F7FA';
const TEXT_DIM = '#7E8CA3';
const TEXT_MUTED = '#556277';
const SURFACE = '#0B111D';
const SURFACE_2 = '#101827';
const BORDER = 'rgba(255,255,255,0.08)';
const BORDER_SOFT = 'rgba(255,255,255,0.05)';

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#050914' },
  safe: { flex: 1 },

  header: {
    flexDirection: 'row', alignItems: 'flex-start',
    paddingHorizontal: SPACING.lg, paddingTop: SPACING.sm + 4, paddingBottom: SPACING.md,
  },
  backBtn: { padding: 4, marginRight: SPACING.sm + 4, marginTop: 2 },
  headerText: { flex: 1 },
  headerTitle: { fontSize: 26, fontWeight: '800', color: TEXT, letterSpacing: -0.3 },
  headerSub: { fontSize: 13.5, color: TEXT_DIM, marginTop: 4, fontWeight: '500' },
  headerSubDot: { color: TEXT_MUTED },
  accent: { color: CYAN },
  pointsPill: {
    flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 4,
    paddingHorizontal: 11, paddingVertical: 7, borderRadius: 999,
    backgroundColor: 'rgba(251,191,36,0.10)', borderWidth: 1, borderColor: 'rgba(251,191,36,0.35)',
  },
  pointsPillTxt: { color: '#FDE68A', fontSize: 14, fontWeight: '800' },
  pointsPillUnit: { color: '#CBB994', fontSize: 11, fontWeight: '700' },
  statusCapsule: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    backgroundColor: 'rgba(255,255,255,0.06)', borderWidth: 1, borderColor: BORDER,
    borderRadius: 20, paddingHorizontal: SPACING.md - 3, paddingVertical: SPACING.sm, marginTop: 2,
  },
  statusCapsuleTxt: { color: TEXT, fontWeight: '700', fontSize: 14 },

  bannerTop: {
    alignItems: 'center', paddingVertical: 6,
    borderBottomWidth: 1, borderBottomColor: BORDER_SOFT,
    backgroundColor: 'rgba(11,17,29,0.4)',
  },

  sectionTitleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: SPACING.lg, marginBottom: SPACING.md - 4, marginTop: 4 },
  sectionTitleWithIcon: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  sectionTitle: { fontSize: 19, fontWeight: '800', color: TEXT, letterSpacing: -0.2 },
  sectionCount: { fontSize: 12, color: TEXT_MUTED, fontWeight: '600' },


  searchWrap: {
    marginHorizontal: SPACING.lg, marginTop: SPACING.md + 2, marginBottom: SPACING.md + 2,
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: SURFACE_2, borderRadius: 16,
    paddingHorizontal: SPACING.md, height: 52,
    borderWidth: 1, borderColor: BORDER,
  },
  searchIcon: { marginRight: SPACING.sm + 2 },
  search: { flex: 1, color: TEXT, fontSize: 15 },

  tabsRow: { flexDirection: 'row', gap: SPACING.sm, paddingHorizontal: SPACING.lg, marginBottom: SPACING.lg - 4 },
  tab: {
    paddingHorizontal: SPACING.md, paddingVertical: SPACING.sm + 2, borderRadius: 12,
    borderWidth: 1, borderColor: 'transparent',
  },
  tabActive: {
    backgroundColor: 'rgba(24,212,242,0.12)', borderColor: 'rgba(24,212,242,0.3)',
  },
  tabTxt: { fontSize: 14.5, fontWeight: '600', color: TEXT_MUTED },
  tabTxtActive: { color: CYAN, fontWeight: '700' },

  featuredCard: {
    flexDirection: 'row', borderRadius: 20, borderWidth: 1, borderColor: BORDER,
    backgroundColor: SURFACE, overflow: 'hidden',
    shadowColor: CYAN, shadowOffset: { width: 0, height: 6 }, shadowOpacity: 0.14, shadowRadius: 16,
    elevation: 4,
  },
  /* Bounded, padded, contain-fit art container — no absolute overlap with body,
     never crops the circular wheel, never stretches it. Sized conservatively
     (34%, tight 12px margin) so the body column keeps enough width for the
     title to never clip, down to small ~320dp-wide screens. */
  featuredArt: {
    width: '34%', aspectRatio: 1, alignSelf: 'center',
    margin: SPACING.sm + 4, borderRadius: 16, overflow: 'hidden',
    backgroundColor: 'rgba(255,255,255,0.03)',
  },
  featuredArtFallback: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  featuredIconImg: { width: '100%', height: '100%' },
  featuredBody: { flex: 1, paddingVertical: SPACING.lg, paddingRight: SPACING.md, paddingLeft: 0, justifyContent: 'center' },
  featuredTag: {
    alignSelf: 'flex-start', backgroundColor: 'rgba(24,212,242,0.12)', borderWidth: 1, borderColor: 'rgba(24,212,242,0.3)',
    borderRadius: 7, paddingHorizontal: SPACING.sm + 2, paddingVertical: 5, marginBottom: SPACING.sm + 2,
  },
  featuredTagTxt: { fontSize: 10.5, fontWeight: '700', color: CYAN, letterSpacing: 0.8 },
  featuredTitle: { fontSize: 18, fontWeight: '800', color: TEXT, letterSpacing: -0.2, marginBottom: 6 },
  featuredDesc: { fontSize: 13, color: TEXT_DIM, lineHeight: 18 },
  rewardRow: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: SPACING.sm + 4 },
  rewardTxt: { fontSize: 14, fontWeight: '700', color: CYAN, fontVariant: ['tabular-nums'] },
  playNowBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 8, alignSelf: 'flex-start',
    borderWidth: 1.5, borderColor: CYAN, borderRadius: 12,
    paddingHorizontal: SPACING.md + 4, paddingVertical: SPACING.sm + 3, marginTop: SPACING.sm + 4,
    shadowColor: CYAN, shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.25, shadowRadius: 8,
  },
  playNowTxt: { fontSize: 14, fontWeight: '700', color: CYAN },

  dots: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: SPACING.sm, marginTop: SPACING.md - 2 },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: TEXT_MUTED, opacity: 0.5 },
  dotActive: { width: 16, backgroundColor: CYAN, opacity: 1 },

  grid: { paddingHorizontal: SPACING.lg, paddingTop: 4 },
  cardRow: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' },
  card: {
    width: '47.5%', backgroundColor: SURFACE, borderRadius: 16,
    marginBottom: SPACING.md - 2, overflow: 'hidden',
    borderWidth: 1, borderColor: BORDER,
  },
  gameArt: {
    aspectRatio: 1.5, alignItems: 'center', justifyContent: 'center', position: 'relative', overflow: 'hidden',
  },
  gameArtImg: { width: '100%', height: '100%' },
  cardInfo: { padding: SPACING.md - 3 },
  cardName: { fontSize: 14.5, fontWeight: '700', color: TEXT, marginBottom: 3 },
  cardDesc: { fontSize: 11.5, color: TEXT_DIM, lineHeight: 15.5, marginBottom: SPACING.sm + 2, minHeight: 31 },
  cardFooter: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  cardRewardTxt: { fontSize: 12, fontWeight: '700', color: CYAN, fontVariant: ['tabular-nums'] },
  playCircle: {
    width: 28, height: 28, borderRadius: 14, borderWidth: 1.5, borderColor: CYAN,
    alignItems: 'center', justifyContent: 'center',
  },

  emptyWrap: { alignItems: 'center', paddingTop: 60, paddingBottom: 40 },
  emptyTitle: { fontSize: 17, fontWeight: '700', color: TEXT, marginBottom: 6 },
  emptyDesc: { fontSize: 13.5, color: TEXT_DIM, marginBottom: SPACING.lg - 4 },
  clearBtn: { backgroundColor: CYAN, paddingHorizontal: SPACING.lg - 2, paddingVertical: SPACING.sm + 3, borderRadius: 12 },
  clearBtnTxt: { color: '#050914', fontWeight: '700', fontSize: 13.5 },

  promo: {
    flexDirection: 'row', alignItems: 'center', gap: SPACING.sm + 5,
    backgroundColor: SURFACE, borderWidth: 1, borderColor: BORDER, borderRadius: 16,
    padding: SPACING.md - 1, marginHorizontal: SPACING.lg,
    // 10px (was 6) so the card clears the Featured carousel's pagination
    // dots, which sit directly above it.
    marginTop: 10,
  },
  promoIcon: {
    width: 40, height: 40, borderRadius: 11,
    backgroundColor: 'rgba(192,132,252,0.14)', borderWidth: 1, borderColor: 'rgba(192,132,252,0.3)',
    alignItems: 'center', justifyContent: 'center',
  },
  promoText: { flex: 1 },
  promoTitle: { fontSize: 13.5, fontWeight: '700', color: TEXT },
  promoDesc: { fontSize: 11, color: TEXT_DIM, marginTop: 3, lineHeight: 15 },
  promoBtn: {
    borderWidth: 1.5, borderColor: CYAN, borderRadius: 10,
    paddingHorizontal: SPACING.md - 3, paddingVertical: SPACING.sm + 1,
  },
  promoBtnTxt: { fontSize: 11.5, fontWeight: '700', color: CYAN },

  // Fixed, absolutely-pinned bottom ad bar — mirrors HomeScreen's
  // `bannerWrapper` exactly. No manual insets.bottom: SafeAreaView (no
  // `edges` override above) already pads for it on Android's nav-bar inset.
  bottomBannerWrap: {
    position: 'absolute', bottom: 0, left: 0, right: 0,
    alignItems: 'center',
    backgroundColor: 'rgba(5,9,20,0.92)',
    borderTopWidth: 1, borderTopColor: BORDER_SOFT,
  },
});
