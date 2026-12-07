import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Modal, Platform, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Canvas, Picture, Skia, matchFont } from '@shopify/react-native-skia';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { C, PointsPill } from '../runner/RunnerPanels';
import { BOOSTER_INFO, EXTRA_MOVES, GEM_NAMES, MatchConfig, SP_BOMB, SP_NONE, SP_PRISM, SP_ROW, themeOf } from './config';
import { LbMe, LbRow, MatchProfile, matchApi } from './api';
import { drawGem } from './MatchBoard';

export const ACCENT = '#22D3EE';
export const BRAND_GRAD = ['#22D3EE', '#8B5CF6'];

/** A row of gems drawn with the board's own art (theme preview, legend). */
export function GemStrip({ theme, kinds = [0, 1, 2, 3, 4, 5], sp = SP_NONE, size = 30 }: { theme: string; kinds?: number[]; sp?: number; size?: number }) {
  const w = kinds.length * size;
  const pic = useMemo(() => {
    const font = matchFont({ fontFamily: Platform.select({ ios: 'Helvetica', default: 'sans-serif' }) as string, fontSize: Math.round(size * 0.42), fontWeight: 'bold' });
    const rec = Skia.PictureRecorder();
    const c = rec.beginRecording(Skia.XYWHRect(0, 0, w, size));
    kinds.forEach((k, i) => drawGem(c, k, sp, i * size + size / 2, size / 2, size, themeOf(theme), 1, font));
    return rec.finishRecordingAsPicture();
  }, [theme, kinds.join(','), sp, size, w]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Canvas style={{ width: w, height: size }}>
      <Picture picture={pic} />
    </Canvas>
  );
}

function Sheet({ visible, title, onClose, children, right }: { visible: boolean; title: string; onClose: () => void; children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <View style={s.backdrop}>
        <View style={s.sheet}>
          <View style={s.sheetHead}>
            <Text style={s.sheetTitle}>{title}</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              {right}
              <TouchableOpacity onPress={onClose} hitSlop={12} accessibilityLabel="Close"><Icon name="close" size={24} color={C.dim} /></TouchableOpacity>
            </View>
          </View>
          {children}
        </View>
      </View>
    </Modal>
  );
}

export type MatchShopTab = 'boosters' | 'themes';

export function ShopSheet({ visible, onClose, config, profile, userId, onProfile, initialTab }: {
  visible: boolean; onClose: () => void; config: MatchConfig; profile: MatchProfile; userId: string;
  onProfile: (fn: (p: MatchProfile) => MatchProfile) => void; initialTab?: MatchShopTab;
}) {
  const [tab, setTab] = useState<MatchShopTab>('boosters');
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const live = useRef(true);
  useEffect(() => () => { live.current = false; }, []);
  useEffect(() => { if (visible) { setMsg(null); if (initialTab) setTab(initialTab); } }, [visible, initialTab]);

  const fail = (e: any) => {
    if (!live.current) return;
    setMsg(
      e?.code === 'INSUFFICIENT_POINTS' ? 'Not enough Play Points yet. Keep playing!' :
        e?.code === 'MAX_STACK' ? 'You already hold the most of this booster.' :
          e?.code === 'ALREADY_OWNED' ? 'You already own this.' : 'Could not reach the server. Try again.',
    );
  };

  const buy = useCallback(async (id: string) => {
    if (busy || !userId) return;
    setBusy(id); setMsg(null);
    try {
      const d = await matchApi.buy(userId, id);
      if (!live.current) return;
      onProfile(p => ({ ...p, points: d.balance ?? p.points, owned: d.owned ?? p.owned, boosters: d.boosters ?? p.boosters }));
    } catch (e) { fail(e); } finally { if (live.current) setBusy(null); }
  }, [busy, userId, onProfile]);

  const equip = useCallback(async (id: string) => {
    if (busy || !userId) return;
    setBusy(id); setMsg(null);
    try {
      const d = await matchApi.equip(userId, id);
      if (live.current) onProfile(p => ({ ...p, equipped: { theme: d.theme } }));
    } catch (e) { fail(e); } finally { if (live.current) setBusy(null); }
  }, [busy, userId, onProfile]);

  return (
    <Sheet visible={visible} title="Match Shop" onClose={onClose} right={<PointsPill points={profile.points} />}>
      <View style={s.tabs}>
        {([['boosters', 'Boosters'], ['themes', 'Gem themes']] as [MatchShopTab, string][]).map(([k, label]) => (
          <TouchableOpacity key={k} style={[s.tab, tab === k && s.tabOn]} onPress={() => setTab(k)} accessibilityState={{ selected: tab === k }}>
            <Text style={[s.tabTxt, tab === k && s.tabTxtOn]}>{label}</Text>
          </TouchableOpacity>
        ))}
      </View>
      {msg ? <Text style={s.msg}>{msg}</Text> : null}
      <ScrollView contentContainerStyle={{ paddingBottom: 24 }}>
        {tab === 'boosters' && (
          <>
            {config.boosters.map(b => {
              const have = profile.boosters[b.id] || 0;
              const full = have >= b.max;
              const ok = profile.points >= b.price && !full;
              const info = BOOSTER_INFO[b.id];
              return (
                <View key={b.id} style={s.row}>
                  <View style={s.icon}><Icon name={info?.icon || 'star'} size={30} color={C.gold} /></View>
                  <View style={{ flex: 1 }}>
                    <Text style={s.rowName}>{b.name}</Text>
                    <Text style={s.rowSub}>{info?.desc}{'\n'}You have {have}</Text>
                  </View>
                  {busy === b.id ? <ActivityIndicator color={ACCENT} /> : (
                    <TouchableOpacity style={[s.btnSm, ok ? s.btnGold : s.btnGhost]} disabled={!ok} onPress={() => buy(b.id)} accessibilityLabel={`Buy ${b.name} for ${b.price} Play Points`}>
                      <Text style={ok ? s.btnSmTxtDark : s.btnSmTxt}>{full ? 'Full' : b.price.toLocaleString()}</Text>
                    </TouchableOpacity>
                  )}
                </View>
              );
            })}
            <View style={s.row}>
              <View style={s.icon}><Icon name="plus-circle-multiple" size={30} color="#4ADE80" /></View>
              <View style={{ flex: 1 }}>
                <Text style={s.rowName}>+{EXTRA_MOVES} moves in a level</Text>
                <Text style={s.rowSub}>Out of moves? Keep going for {config.movesPrice} Play Points (up to {config.maxBoughtMoves} per level), or watch a free video once.</Text>
              </View>
            </View>
          </>
        )}
        {tab === 'themes' && config.themes.map(t => {
          const owned = t.price === 0 || profile.owned.includes(t.id);
          const on = profile.equipped.theme === t.id;
          const ok = profile.points >= t.price;
          return (
            <View key={t.id} style={[s.row, on && { borderColor: ACCENT }]}>
              <View style={[s.themeBox, { backgroundColor: themeOf(t.id).board }]}>
                <GemStrip theme={t.id} kinds={[0, 1, 2]} size={22} />
                <GemStrip theme={t.id} kinds={[3, 4, 5]} size={22} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={s.rowName}>{t.name}</Text>
                <Text style={s.rowSub}>{owned ? (on ? 'Equipped' : 'Owned') : `${t.price.toLocaleString()} Play Points`}</Text>
              </View>
              {busy === t.id ? <ActivityIndicator color={ACCENT} /> : on ? (
                <View style={[s.btnSm, s.btnGhost]}><Text style={s.btnSmTxt}>In use</Text></View>
              ) : owned ? (
                <TouchableOpacity style={[s.btnSm, s.btnAccent]} onPress={() => equip(t.id)}><Text style={s.btnSmTxtDark}>Equip</Text></TouchableOpacity>
              ) : (
                <TouchableOpacity style={[s.btnSm, ok ? s.btnGold : s.btnGhost]} disabled={!ok} onPress={() => buy(t.id)} accessibilityLabel={`Buy ${t.name} for ${t.price} Play Points`}>
                  <Text style={ok ? s.btnSmTxtDark : s.btnSmTxt}>{t.price.toLocaleString()}</Text>
                </TouchableOpacity>
              )}
            </View>
          );
        })}
        <Text style={s.fine}>Play Points are earned in Bit Match and the other Game Zone games. They have no cash value and can't be bought, sold, transferred, or exchanged for mining power (GH/s), BTC or anything outside the games.</Text>
      </ScrollView>
    </Sheet>
  );
}

/** Players ranked by total stars (then highest level). Names are first name + initial, never emails. */
export function LeaderboardSheet({ visible, onClose, userId }: { visible: boolean; onClose: () => void; userId: string }) {
  const [rows, setRows] = useState<LbRow[] | null>(null);
  const [me, setMe] = useState<LbMe>(null);
  const [err, setErr] = useState(false);
  useEffect(() => {
    if (!visible) return;
    let live = true;
    setRows(null); setErr(false); setMe(null);
    matchApi.leaderboard(userId)
      .then(d => { if (live) { setRows(d.rows); setMe(d.me); } })
      .catch(() => { if (live) { setErr(true); setRows([]); } });
    return () => { live = false; };
  }, [visible, userId]);
  return (
    <Sheet visible={visible} title="Leaderboard" onClose={onClose}>
      <Text style={s.lbSub}>Ranked by total stars, then highest level</Text>
      {me && (
        <View style={[s.lbRow, s.lbMe]}>
          <Text style={s.lbRank}>#{me.rank}</Text>
          <Text style={[s.lbName, { color: ACCENT }]}>You</Text>
          <Text style={s.lbLvl}>Lv {me.level}</Text>
          <Text style={s.lbStars}><Icon name="star" size={14} color={C.gold} /> {me.stars}</Text>
        </View>
      )}
      {rows === null ? <ActivityIndicator color={ACCENT} style={{ marginTop: 24 }} /> : (
        <ScrollView contentContainerStyle={{ paddingBottom: 24 }}>
          {err && <Text style={s.fine}>Could not load the leaderboard. Check your connection.</Text>}
          {!err && rows.length === 0 && <Text style={s.fine}>No one has cleared a level yet. Be the first!</Text>}
          {rows.map(r => (
            <View key={r.rank} style={s.lbRow}>
              <Text style={[s.lbRank, r.rank <= 3 && { color: C.gold }]}>{r.rank}</Text>
              <Text style={s.lbName} numberOfLines={1}>{r.name}</Text>
              <Text style={s.lbLvl}>Lv {r.level}</Text>
              <Text style={s.lbStars}><Icon name="star" size={14} color={C.gold} /> {r.stars}</Text>
            </View>
          ))}
        </ScrollView>
      )}
    </Sheet>
  );
}

export function HowToSheet({ visible, onClose, theme }: { visible: boolean; onClose: () => void; theme: string }) {
  const Line = ({ children, art }: { children: React.ReactNode; art: React.ReactNode }) => (
    <View style={s.howRow}><View style={s.howArt}>{art}</View><Text style={s.howTxt}>{children}</Text></View>
  );
  return (
    <Sheet visible={visible} title="How to play" onClose={onClose}>
      <ScrollView contentContainerStyle={{ paddingBottom: 24 }}>
        <Line art={<GemStrip theme={theme} kinds={[0, 0, 0]} size={24} />}>Swipe (or tap two) neighbouring gems to swap them. Line up 3 or more of a kind to clear them.</Line>
        <Line art={<GemStrip theme={theme} kinds={[2]} sp={SP_ROW} size={34} />}>Match 4 in a line: a Line gem. When it clears, it wipes out its whole row or column.</Line>
        <Line art={<GemStrip theme={theme} kinds={[4]} sp={SP_BOMB} size={34} />}>Match in an L or T shape: a Bomb that clears the 3×3 around it.</Line>
        <Line art={<GemStrip theme={theme} kinds={[0]} sp={SP_PRISM} size={34} />}>Match 5 in a line: a Prism. Swap it with any gem to clear every gem of that kind.</Line>
        <Line art={<Icon name="flag-checkered" size={28} color={C.gold} />}>Reach the target score before your moves run out. Some levels also ask you to collect gems of one kind. Hit 1.5× and 2× the target for more stars.</Line>
        <Line art={<Icon name="star-four-points" size={28} color={C.gold} />}>Winning a level earns Play Points (more stars, more points). Spend them on boosters, extra moves and gem themes.</Line>
        <Text style={s.fine}>Gems: {GEM_NAMES.join(', ')}. Each has its own shape, so you never need to tell colours apart.</Text>
      </ScrollView>
    </Sheet>
  );
}

const s = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: C.bg, borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 16, maxHeight: '86%' },
  sheetHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 },
  sheetTitle: { color: '#fff', fontSize: 22, fontWeight: '900' },
  tabs: { flexDirection: 'row', backgroundColor: C.card, borderRadius: 14, padding: 4, marginBottom: 12 },
  tab: { flex: 1, paddingVertical: 9, borderRadius: 10, alignItems: 'center' },
  tabOn: { backgroundColor: C.cardHi },
  tabTxt: { color: C.dim, fontWeight: '700' },
  tabTxtOn: { color: '#fff' },
  msg: { color: C.gold, textAlign: 'center', marginBottom: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: C.card, borderRadius: 16, padding: 10, marginBottom: 10, borderWidth: 1.5, borderColor: C.line },
  icon: { width: 64, height: 64, borderRadius: 12, backgroundColor: '#0B1026', alignItems: 'center', justifyContent: 'center' },
  themeBox: { width: 72, height: 64, borderRadius: 12, alignItems: 'center', justifyContent: 'center', gap: 2 },
  rowName: { color: '#fff', fontWeight: '800', fontSize: 15 },
  rowSub: { color: C.dim, fontSize: 12, marginTop: 2 },
  btnSm: { minWidth: 76, paddingHorizontal: 12, height: 36, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  btnGold: { backgroundColor: C.gold },
  btnAccent: { backgroundColor: ACCENT },
  btnGhost: { backgroundColor: 'transparent', borderWidth: 1, borderColor: C.line },
  btnSmTxt: { color: C.dim, fontWeight: '800' },
  btnSmTxtDark: { color: '#0B1020', fontWeight: '800' },
  fine: { color: C.dim, fontSize: 12, textAlign: 'center', marginTop: 10, lineHeight: 17 },
  lbSub: { color: C.dim, fontSize: 12, marginBottom: 10 },
  lbRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, paddingHorizontal: 12, borderBottomWidth: 1, borderColor: C.line },
  lbMe: { backgroundColor: C.cardHi, borderRadius: 12, borderBottomWidth: 0, marginBottom: 8 },
  lbRank: { color: '#fff', fontWeight: '900', width: 40 },
  lbName: { color: '#fff', fontWeight: '700', flex: 1 },
  lbLvl: { color: C.dim, fontSize: 12, width: 50, textAlign: 'right' },
  lbStars: { color: '#fff', fontWeight: '800', width: 64, textAlign: 'right' },
  howRow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 14 },
  howArt: { width: 80, alignItems: 'center' },
  howTxt: { color: C.text, flex: 1, fontSize: 14, lineHeight: 20 },
});
