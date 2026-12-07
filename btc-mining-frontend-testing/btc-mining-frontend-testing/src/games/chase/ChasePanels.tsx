import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Modal, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Canvas, Path, Skia } from '@shopify/react-native-skia';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { C, PointsPill } from '../runner/RunnerPanels';
import {
  BOT_COLORS, COLS, ChaseConfig, MAZE_LAYOUTS, MazeId, ROWS, ShopItem, isMazeUnlocked, previousMaze, skinOf, themeOf,
} from './config';
import { ChaseProfile, LbMe, LbRow, chaseApi } from './api';

export { DPad } from '../snake/SnakePanels';

/** BitPlay cyan: selected borders, toggles, small buttons. */
export const ACCENT = '#22D3EE';
/** BitPlay cyan -> purple for primary buttons. */
export const BRAND_GRAD = ['#22D3EE', '#8B5CF6'];

// ---------------------------------------------------------------- small art
/** Maze map thumbnail: walls and the four power cores, built once per maze. */
export function MazeThumb({ id, width, theme }: { id: MazeId; width: number; theme: string }) {
  const T = themeOf(theme);
  const height = Math.round((width / COLS) * ROWS);
  const { walls, cores } = useMemo(() => {
    const w = Skia.Path.Make();
    const p = Skia.Path.Make();
    const k = width / COLS;
    MAZE_LAYOUTS[id].forEach((line, y) => {
      for (let x = 0; x < line.length; x++) {
        if (line[x] === '#') w.addRect(Skia.XYWHRect(x * k, y * k, k + 0.3, k + 0.3));
        else if (line[x] === 'o') p.addCircle((x + 0.5) * k, (y + 0.5) * k, k * 0.6);
      }
    });
    return { walls: w, cores: p };
  }, [id, width]);
  return (
    <View style={{ width, height, borderRadius: 6, overflow: 'hidden', backgroundColor: T.board }}>
      <Canvas style={{ width, height }}>
        <Path path={walls} color={T.wallEdge} opacity={0.85} />
        <Path path={cores} color={T.powerHi} />
      </Canvas>
    </View>
  );
}

/** The player coin with a skin on a theme's board. */
export function CoinSwatch({ skin, theme, size = 64 }: { skin: string; theme: string; size?: number }) {
  const T = themeOf(theme);
  const S = skinOf(skin);
  const d = Math.round(size * 0.62);
  return (
    <View style={{ width: size, height: size, borderRadius: 12, backgroundColor: T.board, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: T.wall }}>
      <View
        style={{
          width: d, height: d, borderRadius: d / 2, backgroundColor: S.prism ? '#A78BFA' : S.face, borderWidth: 2, borderColor: S.rim,
          alignItems: 'center', justifyContent: 'center',
          shadowColor: S.rim, shadowOpacity: S.glow ? 0.9 : 0, shadowRadius: 8, elevation: S.glow ? 5 : 0,
        }}
      >
        <View style={[StyleSheet.absoluteFill, { borderRadius: d / 2, backgroundColor: S.faceAlt, opacity: S.face === S.faceAlt ? 0 : 0.45, left: d * 0.4 }]} />
        <Text style={{ color: S.mark, fontWeight: '900', fontSize: d * 0.5 }}>B</Text>
      </View>
    </View>
  );
}

/** A tiny Glitch bot made of views (How to play). */
export function BotBadge({ color, size = 30 }: { color: string; size?: number }) {
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'flex-end' }}>
      <View style={{ position: 'absolute', top: 0, width: size * 0.16, height: size * 0.16, borderRadius: size, backgroundColor: color }} />
      <View style={{ position: 'absolute', top: size * 0.1, width: 2, height: size * 0.16, backgroundColor: color }} />
      <View style={{ width: size * 0.84, height: size * 0.62, borderRadius: size * 0.14, backgroundColor: color, alignItems: 'center', paddingTop: size * 0.1 }}>
        <View style={{ width: size * 0.64, height: size * 0.22, borderRadius: 3, backgroundColor: '#0B1020', flexDirection: 'row', justifyContent: 'space-around', alignItems: 'center' }}>
          <View style={{ width: size * 0.12, height: size * 0.12, backgroundColor: '#fff' }} />
          <View style={{ width: size * 0.12, height: size * 0.12, backgroundColor: '#fff' }} />
        </View>
      </View>
    </View>
  );
}

// ---------------------------------------------------------------- sheet
function Sheet({ visible, title, onClose, children, right }: { visible: boolean; title: string; onClose: () => void; children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <View style={s.backdrop}>
        <View style={s.sheet}>
          <View style={s.sheetHead}>
            <Text style={s.sheetTitle}>{title}</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              {right}
              <TouchableOpacity onPress={onClose} hitSlop={12} accessibilityLabel="Close">
                <Icon name="close" size={24} color={C.dim} />
              </TouchableOpacity>
            </View>
          </View>
          {children}
        </View>
      </View>
    </Modal>
  );
}

function Tabs<T extends string>({ value, options, onChange }: { value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <View style={s.tabs}>
      {options.map(([k, label]) => (
        <TouchableOpacity key={k} style={[s.tab, value === k && s.tabOn]} onPress={() => onChange(k)} accessibilityState={{ selected: value === k }}>
          <Text style={[s.tabTxt, value === k && s.tabTxtOn]}>{label}</Text>
        </TouchableOpacity>
      ))}
    </View>
  );
}

// ---------------------------------------------------------------- shop
export type ShopTab = 'skins' | 'themes' | 'mazes' | 'lives';
type ShopProps = {
  visible: boolean;
  onClose: () => void;
  config: ChaseConfig;
  profile: ChaseProfile;
  userId: string;
  onProfile: (fn: (p: ChaseProfile) => ChaseProfile) => void;
  initialTab?: ShopTab;
};

export function ShopSheet({ visible, onClose, config, profile, userId, onProfile, initialTab }: ShopProps) {
  const [tab, setTab] = useState<ShopTab>('skins');
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const live = useRef(true);
  useEffect(() => () => { live.current = false; }, []);
  useEffect(() => { if (visible) { setMsg(null); if (initialTab) setTab(initialTab); } }, [visible, initialTab]);

  const fail = useCallback((e: any, item?: string) => {
    if (!live.current) return;
    if (e?.code === 'ALREADY_OWNED' || (e?.status === 409 && item && e?.code !== 'NEEDS_PREVIOUS')) {
      // Already ours (e.g. bought on another device): reflect it locally.
      if (item) {
        onProfile(p => item.startsWith('maze_')
          ? { ...p, unlockedMazes: Array.from(new Set([...p.unlockedMazes, item.slice(5)])) }
          : { ...p, owned: Array.from(new Set([...p.owned, item])) });
      }
      return;
    }
    if (e?.code === 'NEEDS_PREVIOUS') { setMsg('Buy the first +1 life upgrade before this one.'); return; }
    setMsg(e?.code === 'INSUFFICIENT_POINTS' || e?.status === 400 || e?.status === 402 ? 'Not enough Play Points yet. Keep playing!' : 'Could not reach the server. Try again.');
  }, [onProfile]);

  const buy = useCallback(async (item: string) => {
    if (busy || !userId) return;
    setBusy(item); setMsg(null);
    try {
      const d = await chaseApi.buy(userId, item);
      if (!live.current) return;
      onProfile(p => ({
        ...p,
        points: d.balance ?? p.points,
        owned: d.owned ? Array.from(new Set([...p.owned, ...d.owned])) : item.startsWith('maze_') ? p.owned : [...p.owned, item],
        unlockedMazes: d.unlockedMazes ? Array.from(new Set(['grid', ...d.unlockedMazes])) : item.startsWith('maze_') ? [...p.unlockedMazes, item.slice(5)] : p.unlockedMazes,
        lives: d.lives ?? p.lives,
      }));
    } catch (e) { fail(e, item); } finally { if (live.current) setBusy(null); }
  }, [busy, userId, onProfile, fail]);

  const equip = useCallback(async (kind: 'skin' | 'theme', id: string) => {
    if (busy || !userId) return;
    setBusy(id); setMsg(null);
    try {
      const d = await chaseApi.equip(userId, { [kind]: id });
      if (!live.current) return;
      onProfile(p => ({ ...p, equipped: { ...p.equipped, [kind]: id, ...(d.equipped || {}) } }));
    } catch (e) { fail(e); } finally { if (live.current) setBusy(null); }
  }, [busy, userId, onProfile, fail]);

  const renderItem = (item: ShopItem, kind: 'skin' | 'theme') => {
    const owned = item.price === 0 || profile.owned.includes(item.id);
    const equipped = kind === 'skin' ? profile.equipped.skin === item.id : profile.equipped.theme === item.id;
    const affordable = profile.points >= item.price;
    return (
      <View key={item.id} style={[s.row, equipped && { borderColor: ACCENT }]}>
        <CoinSwatch skin={kind === 'skin' ? item.id : profile.equipped.skin} theme={kind === 'theme' ? item.id : profile.equipped.theme} />
        <View style={{ flex: 1 }}>
          <Text style={s.rowName}>{item.name}</Text>
          <Text style={s.rowSub}>{owned ? (equipped ? 'Equipped' : 'Owned') : `${item.price.toLocaleString()} Play Points`}</Text>
        </View>
        {busy === item.id ? <ActivityIndicator color={ACCENT} /> : equipped ? (
          <View style={[s.btnSm, s.btnGhost]}><Text style={s.btnSmTxt}>In use</Text></View>
        ) : owned ? (
          <TouchableOpacity style={[s.btnSm, s.btnAccent]} onPress={() => equip(kind, item.id)}><Text style={s.btnSmTxtDark}>Equip</Text></TouchableOpacity>
        ) : (
          <TouchableOpacity style={[s.btnSm, affordable ? s.btnGold : s.btnGhost]} disabled={!affordable} onPress={() => buy(item.id)} accessibilityLabel={`Buy ${item.name} for ${item.price} Play Points`}>
            <Text style={affordable ? s.btnSmTxtDark : s.btnSmTxt}>{item.price.toLocaleString()}</Text>
          </TouchableOpacity>
        )}
      </View>
    );
  };

  return (
    <Sheet visible={visible} title="Chase Shop" onClose={onClose} right={<PointsPill points={profile.points} />}>
      <Tabs value={tab} onChange={setTab} options={[['skins', 'Coins'], ['themes', 'Themes'], ['mazes', 'Mazes'], ['lives', 'Lives']]} />
      {msg ? <Text style={s.msg}>{msg}</Text> : null}
      <ScrollView contentContainerStyle={{ paddingBottom: 24 }}>
        {tab === 'skins' && config.skins.map(i => renderItem(i, 'skin'))}
        {tab === 'themes' && config.themes.map(i => renderItem(i, 'theme'))}
        {tab === 'mazes' && config.mazes.map(m => {
          const open = isMazeUnlocked(m.id, profile.unlockedMazes, profile.bestLevel, config.mazes);
          const prev = previousMaze(m.id);
          const prevName = config.mazes.find(x => x.id === prev)?.name || prev;
          const affordable = profile.points >= m.price;
          const key = `maze_${m.id}`;
          return (
            <View key={m.id} style={s.row}>
              <MazeThumb id={m.id} width={46} theme={profile.equipped.theme} />
              <View style={{ flex: 1 }}>
                <Text style={s.rowName}>{m.name}</Text>
                <Text style={s.rowSub}>{open ? 'Unlocked' : `Reach level ${m.unlockLevel} in ${prevName} or buy for ${m.price.toLocaleString()} pts`}</Text>
              </View>
              {open ? <Icon name="lock-open-variant-outline" size={22} color={ACCENT} /> : busy === key ? <ActivityIndicator color={ACCENT} /> : (
                <TouchableOpacity style={[s.btnSm, affordable ? s.btnGold : s.btnGhost]} disabled={!affordable} onPress={() => buy(key)} accessibilityLabel={`Unlock ${m.name} for ${m.price} Play Points`}>
                  <Text style={affordable ? s.btnSmTxtDark : s.btnSmTxt}>{m.price.toLocaleString()}</Text>
                </TouchableOpacity>
              )}
            </View>
          );
        })}
        {tab === 'lives' && (
          <>
            <View style={s.livesHead}>
              <Icon name="heart" size={20} color="#F472B6" />
              <Text style={s.livesHeadTxt}>You start every game with {profile.lives} {profile.lives === 1 ? 'life' : 'lives'}</Text>
            </View>
            {config.upgrades.map((u, i) => {
              const owned = profile.owned.includes(u.id);
              const locked = !!u.requires && !profile.owned.includes(u.requires);
              const affordable = profile.points >= u.price;
              const total = config.baseLives + config.upgrades.slice(0, i + 1).reduce((n, x) => n + x.lives, 0);
              return (
                <View key={u.id} style={[s.row, owned && { borderColor: ACCENT }]}>
                  <View style={s.lifeIcon}>
                    <Icon name="heart-plus" size={30} color="#F472B6" />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={s.rowName}>{u.name}</Text>
                    <Text style={s.rowSub}>
                      {owned ? `Owned · start with ${total} lives` : locked ? 'Buy the previous upgrade first' : `Start every game with ${total} lives. Yours forever.`}
                    </Text>
                  </View>
                  {owned ? <Icon name="check-circle" size={24} color={ACCENT} /> : busy === u.id ? <ActivityIndicator color={ACCENT} /> : (
                    <TouchableOpacity style={[s.btnSm, affordable && !locked ? s.btnGold : s.btnGhost]} disabled={!affordable || locked} onPress={() => buy(u.id)} accessibilityLabel={`Buy ${u.name} for ${u.price} Play Points`}>
                      <Text style={affordable && !locked ? s.btnSmTxtDark : s.btnSmTxt}>{u.price.toLocaleString()}</Text>
                    </TouchableOpacity>
                  )}
                </View>
              );
            })}
            <View style={s.row}>
              <View style={s.lifeIcon}><Icon name="heart-pulse" size={30} color="#4ADE80" /></View>
              <View style={{ flex: 1 }}>
                <Text style={s.rowName}>Extra life in a game</Text>
                <Text style={s.rowSub}>When you run out of lives, keep going for {config.lifePrice} Play Points (up to {config.maxBoughtLives} per game), or watch a free video once.</Text>
              </View>
            </View>
          </>
        )}
        <Text style={s.fine}>Play Points are earned in Bit Chase and the other Game Zone games. They have no cash value and can't be bought, sold, transferred, or exchanged for mining power (GH/s), BTC or anything outside the games.</Text>
      </ScrollView>
    </Sheet>
  );
}

// ---------------------------------------------------------------- leaderboard
export function LeaderboardSheet({ visible, onClose, userId, config, initialMaze }: {
  visible: boolean; onClose: () => void; userId: string; config: ChaseConfig; initialMaze: MazeId;
}) {
  const [maze, setMaze] = useState<MazeId>(initialMaze);
  const [period, setPeriod] = useState<'daily' | 'weekly' | 'all'>('daily');
  const [rows, setRows] = useState<LbRow[] | null>(null);
  const [me, setMe] = useState<LbMe>(null);
  const [err, setErr] = useState(false);

  useEffect(() => { if (visible) setMaze(initialMaze); }, [visible, initialMaze]);

  useEffect(() => {
    if (!visible) return;
    let live = true;
    setRows(null); setErr(false); setMe(null);
    chaseApi.leaderboard(userId, maze, period)
      .then(d => { if (live) { setRows(d.rows); setMe(d.me); } })
      .catch(() => { if (live) { setErr(true); setRows([]); } });
    return () => { live = false; };
  }, [visible, maze, period, userId]);

  return (
    <Sheet visible={visible} title="Leaderboard" onClose={onClose}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0, marginBottom: 10 }} contentContainerStyle={{ gap: 8 }}>
        {config.mazes.map(m => (
          <TouchableOpacity key={m.id} onPress={() => setMaze(m.id)} style={[s.chipBtn, maze === m.id && s.chipBtnOn]}>
            <Text style={[s.chipTxt, maze === m.id && { color: '#0B1020' }]}>{m.name}</Text>
          </TouchableOpacity>
        ))}
      </ScrollView>
      <Tabs value={period} onChange={setPeriod} options={[['daily', 'Today'], ['weekly', 'This week'], ['all', 'All time']]} />
      {rows == null ? <ActivityIndicator color={ACCENT} style={{ marginTop: 30 }} /> : (
        <FlatList
          data={rows}
          keyExtractor={r => `${r.rank}-${r.name}`}
          ListEmptyComponent={<Text style={s.empty}>{err ? 'Could not load the leaderboard.' : 'No scores yet. Be the first!'}</Text>}
          renderItem={({ item }) => (
            <View style={s.lbRow}>
              <Text style={[s.lbRank, item.rank <= 3 && { color: [C.gold, '#CBD5E1', '#F59E0B'][item.rank - 1] }]}>{item.rank}</Text>
              <Text style={[s.lbName, { flex: 1 }]} numberOfLines={1}>{item.name}</Text>
              {item.level > 0 ? <Text style={s.lbLevel}>L{item.level}</Text> : null}
              <Text style={s.lbScore}>{item.score.toLocaleString()}</Text>
            </View>
          )}
          ListFooterComponent={me ? (
            <View style={[s.lbRow, { borderColor: ACCENT, marginTop: 10 }]}>
              <Text style={s.lbRank}>{me.rank ?? '-'}</Text>
              <Text style={[s.lbName, { flex: 1 }]}>You</Text>
              {me.level > 0 ? <Text style={s.lbLevel}>L{me.level}</Text> : null}
              <Text style={s.lbScore}>{me.score.toLocaleString()}</Text>
            </View>
          ) : null}
          contentContainerStyle={{ paddingBottom: 24 }}
        />
      )}
    </Sheet>
  );
}

// ---------------------------------------------------------------- how to
const BOT_INFO: [string, string][] = [
  ['Byte', 'Heads straight for you.'],
  ['Lag', 'Aims 4 cells ahead of where you are going.'],
  ['Bug', 'Guards its corner, then chases once you come within 8 cells.'],
  ['Spam', 'Wanders to a random spot every few seconds.'],
];

export function HowToSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const rows: [string, string][] = [
    ['gesture-swipe', 'Swipe to steer (or switch on the D-pad). Swipe early: a turn is remembered for a moment and taken at the next opening. You can turn back any time.'],
    ['circle-small', 'Grab every bit (10) to clear the level (+500 x level). Each level is a little faster.'],
    ['circle-double', 'Power cores (50) make the Glitch bots vulnerable for a few seconds. Catch them for 200, 400, 800, 1600.'],
    ['swap-horizontal', 'Side tunnels wrap around to the other side. Bots slow down inside them.'],
    ['heart-outline', 'You have 3 lives. After a game over you may watch a video once for an extra life.'],
    ['view-grid-outline', '5 mazes. Reach level 3 in one to unlock the next, or unlock it with Play Points.'],
  ];
  return (
    <Sheet visible={visible} title="How to play" onClose={onClose}>
      <ScrollView contentContainerStyle={{ paddingBottom: 24 }}>
        {rows.map(([icon, txt]) => (
          <View key={txt} style={s.howRow}>
            <Icon name={icon} size={24} color={ACCENT} />
            <Text style={s.howTxt}>{txt}</Text>
          </View>
        ))}
        <Text style={[s.sheetTitle, { fontSize: 17, marginTop: 8, marginBottom: 8 }]}>The Glitch bots</Text>
        {BOT_INFO.map(([name, txt], i) => (
          <View key={name} style={s.howRow}>
            <BotBadge color={BOT_COLORS[i]} />
            <Text style={s.howTxt}><Text style={{ fontWeight: '800', color: BOT_COLORS[i] }}>{name}</Text>  {txt}</Text>
          </View>
        ))}
        <Text style={s.fine}>Finished games earn Play Points for coins, themes and mazes. Play Points have no cash value.</Text>
      </ScrollView>
    </Sheet>
  );
}

const s = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: C.bg, borderTopLeftRadius: 22, borderTopRightRadius: 22, maxHeight: '86%', paddingHorizontal: 16, paddingTop: 14, borderTopWidth: 1, borderColor: C.line },
  sheetHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 },
  sheetTitle: { color: C.text, fontSize: 22, fontWeight: '800' },
  tabs: { flexDirection: 'row', backgroundColor: C.card, borderRadius: 12, padding: 4, marginBottom: 12 },
  tab: { flex: 1, paddingVertical: 9, borderRadius: 9, alignItems: 'center' },
  tabOn: { backgroundColor: C.cardHi },
  tabTxt: { color: C.dim, fontWeight: '700', fontSize: 13 },
  tabTxtOn: { color: C.text },
  msg: { color: C.red, textAlign: 'center', marginBottom: 8 },
  row: { flexDirection: 'row', alignItems: 'center', backgroundColor: C.card, borderRadius: 14, padding: 10, marginBottom: 10, borderWidth: 1, borderColor: 'transparent', gap: 12 },
  rowName: { color: C.text, fontWeight: '800', fontSize: 16 },
  rowSub: { color: C.dim, fontSize: 12, marginTop: 3 },
  btnSm: { minWidth: 76, paddingHorizontal: 12, paddingVertical: 9, borderRadius: 10, alignItems: 'center' },
  btnGold: { backgroundColor: C.gold },
  btnAccent: { backgroundColor: ACCENT },
  btnGhost: { backgroundColor: 'transparent', borderWidth: 1, borderColor: C.line },
  btnSmTxt: { color: C.dim, fontWeight: '800' },
  btnSmTxtDark: { color: '#0B1020', fontWeight: '800' },
  fine: { color: C.dim, fontSize: 12, textAlign: 'center', marginTop: 10, lineHeight: 17 },
  livesHead: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10, paddingHorizontal: 4 },
  livesHeadTxt: { color: C.text, fontSize: 14, fontWeight: '700' },
  lifeIcon: { width: 64, height: 64, borderRadius: 12, backgroundColor: '#0B1026', alignItems: 'center', justifyContent: 'center' },
  empty: { color: C.dim, textAlign: 'center', marginTop: 30 },
  chipBtn: { paddingHorizontal: 14, paddingVertical: 7, borderRadius: 16, borderWidth: 1, borderColor: C.line, backgroundColor: C.card },
  chipBtnOn: { backgroundColor: ACCENT, borderColor: ACCENT },
  chipTxt: { color: C.text, fontWeight: '700', fontSize: 13 },
  lbRow: { flexDirection: 'row', alignItems: 'center', backgroundColor: C.card, borderRadius: 12, padding: 12, marginBottom: 8, borderWidth: 1, borderColor: 'transparent', gap: 12 },
  lbRank: { color: C.dim, fontWeight: '900', fontSize: 18, width: 34, textAlign: 'center' },
  lbName: { color: C.text, fontWeight: '700', fontSize: 15 },
  lbLevel: { color: ACCENT, fontWeight: '800', fontSize: 12 },
  lbScore: { color: C.gold, fontWeight: '900', fontSize: 16 },
  howRow: { flexDirection: 'row', alignItems: 'center', gap: 14, backgroundColor: C.card, borderRadius: 12, padding: 14, marginBottom: 8 },
  howTxt: { color: C.text, fontSize: 15, flex: 1 },
});
