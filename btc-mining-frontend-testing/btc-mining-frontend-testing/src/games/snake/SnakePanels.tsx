import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Modal, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Canvas, Path, Skia } from '@shopify/react-native-skia';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { C, PointsPill } from '../runner/RunnerPanels';
import {
  COLS, FREE_CONTINUE_UPGRADE, MAZE_IDS, MAZE_LAYOUTS, MazeId, ModeId, ROWS, ShopItem, SnakeConfig, isMazeUnlocked, previousMaze, skinColors, skinOf, themeOf,
} from './config';
import { LbMe, LbRow, SnakeProfile, snakeApi } from './api';
import { DOWN, LEFT, RIGHT, UP } from './rules';

/** BitPlay cyan: selected borders, toggles, small buttons. */
export const ACCENT = '#22D3EE';
/** BitPlay cyan -> purple for primary buttons and the classic skin swatch. */
export const BRAND_GRAD = ['#22D3EE', '#8B5CF6'];

// ---------------------------------------------------------------- small art
/** Maze map thumbnail: one Skia path per layout, built once. */
export function MazeThumb({ id, width, theme }: { id: MazeId; width: number; theme: string }) {
  const T = themeOf(theme);
  const height = Math.round((width / COLS) * ROWS);
  const path = useMemo(() => {
    const p = Skia.Path.Make();
    const k = width / COLS;
    const rows = MAZE_LAYOUTS[id];
    rows.forEach((line, y) => {
      for (let x = 0; x < line.length; x++) {
        if (line[x] === '#') p.addRect(Skia.XYWHRect(x * k, y * k, k + 0.3, k + 0.3));
      }
    });
    return p;
  }, [id, width]);
  return (
    <View style={{ width, height, borderRadius: 6, overflow: 'hidden', backgroundColor: T.screen }}>
      <Canvas style={{ width, height }}>
        <Path path={path} color={T.brand ? T.wallHi : T.wall} />
      </Canvas>
    </View>
  );
}

/** A little snake drawn with views: theme screen, skin body, eyes. */
export function SnakeSwatch({ skin, theme, size = 64 }: { skin: string; theme: string; size?: number }) {
  const T = themeOf(theme);
  const S = skinOf(skin);
  const { body, alt } = skinColors(skin, theme);
  const seg = Math.round(size / 6);
  const ramp = !!T.brand && !S.body && !S.rainbow;
  const colors = S.rainbow ? ['#F87171', '#FACC15', '#4ADE80', '#22D3EE', '#818CF8']
    : ramp ? ['#A78BFA', '#8E9AF6', '#74AAF2', '#4CBFEF', '#2FCBEE'] : [alt, alt, body, body, body];
  return (
    <View style={{ width: size, height: size, borderRadius: 12, backgroundColor: T.screen, alignItems: 'center', justifyContent: 'center' }}>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        {colors.map((c, i) => (
          <View
            key={i}
            style={{
              width: seg, height: seg, marginLeft: i ? -1 : 0, backgroundColor: c,
              borderTopLeftRadius: i === 0 ? seg / 2 : 2, borderBottomLeftRadius: i === 0 ? seg / 2 : 2,
              shadowColor: S.glow ? body : 'transparent', shadowOpacity: S.glow ? 0.9 : 0, shadowRadius: 6, elevation: S.glow ? 4 : 0,
            }}
          />
        ))}
        <View style={{ width: seg * 1.4, height: seg * 1.4, borderRadius: seg, backgroundColor: S.rainbow ? '#F472B6' : body, marginLeft: -2, justifyContent: 'center', alignItems: 'flex-end', paddingRight: 2 }}>
          {[0, 1].map(i => (
            <View key={i} style={{ width: seg * 0.42, height: seg * 0.42, borderRadius: seg, backgroundColor: S.eye, marginVertical: 1, alignItems: 'flex-end', justifyContent: 'center' }}>
              <View style={{ width: seg * 0.2, height: seg * 0.2, borderRadius: seg, backgroundColor: S.pupil }} />
            </View>
          ))}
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
type ShopProps = {
  visible: boolean;
  onClose: () => void;
  config: SnakeConfig;
  profile: SnakeProfile;
  userId: string;
  onProfile: (fn: (p: SnakeProfile) => SnakeProfile) => void;
  initialTab?: ShopTab;
};

export type ShopTab = 'skins' | 'themes' | 'mazes' | 'upgrades';

export function ShopSheet({ visible, onClose, config, profile, userId, onProfile, initialTab }: ShopProps) {
  const [tab, setTab] = useState<ShopTab>('skins');
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const live = useRef(true);
  useEffect(() => () => { live.current = false; }, []);
  useEffect(() => { if (visible) { setMsg(null); if (initialTab) setTab(initialTab); } }, [visible, initialTab]);

  const fail = useCallback((e: any, item?: string) => {
    if (!live.current) return;
    if (e?.code === 'ALREADY_OWNED' || (e?.status === 409 && item)) {
      // Already ours (e.g. bought on another device): reflect it locally.
      if (item) {
        onProfile(p => item.startsWith('maze_')
          ? { ...p, unlockedMazes: Array.from(new Set([...p.unlockedMazes, item.slice(5)])) }
          : { ...p, owned: Array.from(new Set([...p.owned, item])) });
      }
      return;
    }
    setMsg(e?.code === 'INSUFFICIENT_POINTS' || e?.status === 400 || e?.status === 402 ? 'Not enough Play Points yet. Keep playing!' : 'Could not reach the server. Try again.');
  }, [onProfile]);

  const buy = useCallback(async (item: string) => {
    if (busy || !userId) return;
    setBusy(item); setMsg(null);
    try {
      const d = await snakeApi.buy(userId, item);
      onProfile(p => ({
        ...p,
        points: d.balance ?? p.points,
        owned: d.owned ? Array.from(new Set([...p.owned, ...d.owned])) : item.startsWith('maze_') ? p.owned : [...p.owned, item],
        unlockedMazes: d.unlockedMazes ? Array.from(new Set(['box', ...d.unlockedMazes])) : item.startsWith('maze_') ? [...p.unlockedMazes, item.slice(5)] : p.unlockedMazes,
        freeContinue: d.freeContinue ?? (item === FREE_CONTINUE_UPGRADE ? true : p.freeContinue),
      }));
    } catch (e) { fail(e, item); } finally { if (live.current) setBusy(null); }
  }, [busy, userId, onProfile, fail]);

  const equip = useCallback(async (kind: 'skin' | 'theme', id: string) => {
    if (busy || !userId) return;
    setBusy(id); setMsg(null);
    try {
      const d = await snakeApi.equip(userId, { [kind]: id });
      onProfile(p => ({ ...p, equipped: { ...p.equipped, [kind]: id, ...(d.equipped || {}) } }));
    } catch (e) { fail(e); } finally { if (live.current) setBusy(null); }
  }, [busy, userId, onProfile, fail]);

  const renderItem = (item: ShopItem, kind: 'skin' | 'theme') => {
    const owned = item.price === 0 || profile.owned.includes(item.id);
    const equipped = kind === 'skin' ? profile.equipped.skin === item.id : profile.equipped.theme === item.id;
    const affordable = profile.points >= item.price;
    return (
      <View key={item.id} style={[s.row, equipped && { borderColor: ACCENT }]}>
        <SnakeSwatch skin={kind === 'skin' ? item.id : profile.equipped.skin} theme={kind === 'theme' ? item.id : profile.equipped.theme} />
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
    <Sheet visible={visible} title="Snake Shop" onClose={onClose} right={<PointsPill points={profile.points} />}>
      <Tabs value={tab} onChange={setTab} options={[['skins', 'Skins'], ['themes', 'Themes'], ['mazes', 'Mazes'], ['upgrades', 'Lives']]} />
      {msg ? <Text style={s.msg}>{msg}</Text> : null}
      <ScrollView contentContainerStyle={{ paddingBottom: 24 }}>
        {tab === 'skins' && config.skins.map(i => renderItem(i, 'skin'))}
        {tab === 'themes' && config.themes.map(i => renderItem(i, 'theme'))}
        {tab === 'mazes' && config.mazes.map(m => {
          const open = isMazeUnlocked(m.id, profile.unlockedMazes, profile.best.maze, config.mazes);
          const prev = previousMaze(m.id);
          const prevName = config.mazes.find(x => x.id === prev)?.name || prev;
          const affordable = profile.points >= m.price;
          const key = `maze_${m.id}`;
          return (
            <View key={m.id} style={s.row}>
              <MazeThumb id={m.id} width={46} theme={profile.equipped.theme} />
              <View style={{ flex: 1 }}>
                <Text style={s.rowName}>{m.name}</Text>
                <Text style={s.rowSub}>{open ? 'Unlocked' : `Score ${m.unlockScore} in ${prevName} or buy for ${m.price.toLocaleString()} pts`}</Text>
              </View>
              {open ? <Icon name="lock-open-variant-outline" size={22} color={ACCENT} /> : busy === key ? <ActivityIndicator color={ACCENT} /> : (
                <TouchableOpacity style={[s.btnSm, affordable ? s.btnGold : s.btnGhost]} disabled={!affordable} onPress={() => buy(key)} accessibilityLabel={`Unlock ${m.name} for ${m.price} Play Points`}>
                  <Text style={affordable ? s.btnSmTxtDark : s.btnSmTxt}>{m.price.toLocaleString()}</Text>
                </TouchableOpacity>
              )}
            </View>
          );
        })}
        {tab === 'upgrades' && (
          <>
            {config.upgrades.map(u => {
              const owned = profile.owned.includes(u.id) || (u.id === FREE_CONTINUE_UPGRADE && profile.freeContinue);
              const affordable = profile.points >= u.price;
              return (
                <View key={u.id} style={[s.row, owned && { borderColor: ACCENT }]}>
                  <View style={s.upIcon}><Icon name="heart-plus" size={30} color="#F472B6" /></View>
                  <View style={{ flex: 1 }}>
                    <Text style={s.rowName}>{u.name}</Text>
                    <Text style={s.rowSub}>{owned ? 'Owned · one free continue in every game' : 'Keep going once per game after a crash, no video needed. Yours forever.'}</Text>
                  </View>
                  {owned ? <Icon name="check-circle" size={24} color={ACCENT} /> : busy === u.id ? <ActivityIndicator color={ACCENT} /> : (
                    <TouchableOpacity style={[s.btnSm, affordable ? s.btnGold : s.btnGhost]} disabled={!affordable} onPress={() => buy(u.id)} accessibilityLabel={`Buy ${u.name} for ${u.price} Play Points`}>
                      <Text style={affordable ? s.btnSmTxtDark : s.btnSmTxt}>{u.price.toLocaleString()}</Text>
                    </TouchableOpacity>
                  )}
                </View>
              );
            })}
            <View style={s.row}>
              <View style={s.upIcon}><Icon name="heart-pulse" size={30} color="#4ADE80" /></View>
              <View style={{ flex: 1 }}>
                <Text style={s.rowName}>Continue in a game</Text>
                <Text style={s.rowSub}>After a crash, keep your score and length for {config.continuePrice} Play Points (up to {config.maxBoughtContinues} per game), or watch a free video once.</Text>
              </View>
            </View>
          </>
        )}
        <Text style={s.fine}>Play Points are earned in Bit Snake, Bit Runner and the other Game Zone games. They have no cash value and can't be bought, sold, transferred, or exchanged for mining power (GH/s), BTC or anything outside the games.</Text>
      </ScrollView>
    </Sheet>
  );
}

// ---------------------------------------------------------------- leaderboard
export function LeaderboardSheet({ visible, onClose, userId, config, initialMode, initialMaze }: {
  visible: boolean; onClose: () => void; userId: string; config: SnakeConfig; initialMode: ModeId; initialMaze: MazeId;
}) {
  const [mode, setMode] = useState<ModeId>(initialMode);
  const [maze, setMaze] = useState<MazeId>(initialMaze);
  const [period, setPeriod] = useState<'daily' | 'weekly' | 'all'>('daily');
  const [rows, setRows] = useState<LbRow[] | null>(null);
  const [me, setMe] = useState<LbMe>(null);
  const [err, setErr] = useState(false);

  useEffect(() => { if (visible) { setMode(initialMode); setMaze(initialMaze); } }, [visible, initialMode, initialMaze]);

  useEffect(() => {
    if (!visible) return;
    let live = true;
    setRows(null); setErr(false); setMe(null);
    snakeApi.leaderboard(userId, mode, period, maze)
      .then(d => { if (live) { setRows(d.rows); setMe(d.me); } })
      .catch(() => { if (live) { setErr(true); setRows([]); } });
    return () => { live = false; };
  }, [visible, mode, maze, period, userId]);

  return (
    <Sheet visible={visible} title="Leaderboard" onClose={onClose}>
      <Tabs value={mode} onChange={setMode} options={[['classic', 'Classic'], ['maze', 'Maze'], ['wrap', 'Wrap']]} />
      {mode === 'maze' && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0, marginBottom: 10 }} contentContainerStyle={{ gap: 8 }}>
          {config.mazes.map(m => (
            <TouchableOpacity key={m.id} onPress={() => setMaze(m.id)} style={[s.chipBtn, maze === m.id && s.chipBtnOn]}>
              <Text style={[s.chipTxt, maze === m.id && { color: '#0B1020' }]}>{m.name}</Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      )}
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
              <Text style={s.lbScore}>{item.score.toLocaleString()}</Text>
            </View>
          )}
          ListFooterComponent={me ? (
            <View style={[s.lbRow, { borderColor: ACCENT, marginTop: 10 }]}>
              <Text style={s.lbRank}>{me.rank ?? '-'}</Text>
              <Text style={[s.lbName, { flex: 1 }]}>You</Text>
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
export function HowToSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const rows: [string, string][] = [
    ['gesture-swipe', 'Swipe anywhere to turn (or switch on the D-pad). You can line up two turns ahead.'],
    ['rhombus', 'Eat bits to grow. Every 5 bits the snake speeds up (speed 1 to 10).'],
    ['ladybug', 'After every 6th bit a bonus bug appears for 5 seconds. It is worth 5 bits.'],
    ['star-four-points-outline', 'Each bite scores its value times your current speed, so late bites count more.'],
    ['wall', 'Hitting a wall or yourself ends the game. A late swipe right at a wall still saves you.'],
    ['swap-horizontal', 'Wrap: no walls; leave one side and come back on the other.'],
    ['view-grid-outline', 'Maze: 5 layouts. Score in one maze to unlock the next, or unlock it with Play Points.'],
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
        <Text style={s.fine}>Finished games earn Play Points for skins, themes and mazes. Play Points have no cash value.</Text>
      </ScrollView>
    </Sheet>
  );
}

// ---------------------------------------------------------------- d-pad
export function DPad({ size, onDir }: { size: number; onDir: (d: number) => void }) {
  const b = Math.round(size / 3);
  const btn = (d: number, icon: string, style: object, label: string) => (
    <TouchableOpacity
      key={d}
      style={[s.dBtn, { width: b, height: b, borderRadius: b * 0.28 }, style]}
      onPressIn={() => onDir(d)}
      activeOpacity={0.6}
      accessibilityLabel={label}
      hitSlop={4}
    >
      <Icon name={icon} size={b * 0.6} color="#E2E8F0" />
    </TouchableOpacity>
  );
  return (
    <View style={{ width: size, height: size }}>
      {btn(UP, 'chevron-up', { position: 'absolute', left: b, top: 0 }, 'Up')}
      {btn(LEFT, 'chevron-left', { position: 'absolute', left: 0, top: b }, 'Left')}
      {btn(RIGHT, 'chevron-right', { position: 'absolute', left: b * 2, top: b }, 'Right')}
      {btn(DOWN, 'chevron-down', { position: 'absolute', left: b, top: b * 2 }, 'Down')}
    </View>
  );
}

export { MAZE_IDS };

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
  upIcon: { width: 64, height: 64, borderRadius: 12, backgroundColor: '#0B1026', alignItems: 'center', justifyContent: 'center' },
  empty: { color: C.dim, textAlign: 'center', marginTop: 30 },
  chipBtn: { paddingHorizontal: 14, paddingVertical: 7, borderRadius: 16, borderWidth: 1, borderColor: C.line, backgroundColor: C.card },
  chipBtnOn: { backgroundColor: ACCENT, borderColor: ACCENT },
  chipTxt: { color: C.text, fontWeight: '700', fontSize: 13 },
  lbRow: { flexDirection: 'row', alignItems: 'center', backgroundColor: C.card, borderRadius: 12, padding: 12, marginBottom: 8, borderWidth: 1, borderColor: 'transparent', gap: 12 },
  lbRank: { color: C.dim, fontWeight: '900', fontSize: 18, width: 34, textAlign: 'center' },
  lbName: { color: C.text, fontWeight: '700', fontSize: 15 },
  lbScore: { color: C.gold, fontWeight: '900', fontSize: 16 },
  howRow: { flexDirection: 'row', alignItems: 'center', gap: 14, backgroundColor: C.card, borderRadius: 12, padding: 14, marginBottom: 8 },
  howTxt: { color: C.text, fontSize: 15, flex: 1 },
  dBtn: { backgroundColor: 'rgba(30,41,59,0.85)', borderWidth: 1, borderColor: 'rgba(148,163,184,0.35)', alignItems: 'center', justifyContent: 'center' },
});
