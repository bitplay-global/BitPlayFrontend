import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, Modal, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { RunnerConfig, ShopItem, POWERUP_INFO, SKINS } from './config';
import { RunnerProfile, runnerApi } from './api';
import RunnerAvatar from './RunnerAvatar';

export const C = {
  bg: '#070B18',
  card: '#111833',
  cardHi: '#18224A',
  line: '#26305A',
  text: '#F1F5F9',
  dim: '#94A3B8',
  cyan: '#22D3EE',
  gold: '#FACC15',
  pink: '#F472B6',
  green: '#4ADE80',
  red: '#F87171',
};

export function PointsPill({ points }: { points: number }) {
  return (
    <View style={s.pill} accessible accessibilityLabel={`${points.toLocaleString()} Play Points`}>
      <View style={s.chip}><View style={s.chipIn} /></View>
      <Text style={s.pillTxt}>{points.toLocaleString()}</Text>
      <Text style={s.pillUnit}>pts</Text>
    </View>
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

type ShopProps = {
  visible: boolean;
  onClose: () => void;
  config: RunnerConfig;
  profile: RunnerProfile;
  userId: string;
  onProfile: (p: RunnerProfile) => void;
  /** Tab to show each time the sheet opens (default: characters). */
  initialTab?: RunnerShopTab;
};

export type RunnerShopTab = 'characters' | 'trails' | 'powerups';

export function ShopSheet({ visible, onClose, config, profile, userId, onProfile, initialTab }: ShopProps) {
  const [tab, setTab] = useState<RunnerShopTab>('characters');
  useEffect(() => { if (visible && initialTab) setTab(initialTab); }, [visible, initialTab]);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const act = useCallback(async (item: ShopItem, kind: 'buy' | 'equip') => {
    if (busy) return;
    setBusy(item.id); setMsg(null);
    try {
      const p = kind === 'buy'
        ? await runnerApi.buy(userId, item.id)
        : await runnerApi.equip(userId, tab === 'trails' ? 'trail' : 'character', item.id);
      onProfile(p);
    } catch (e: any) {
      setMsg(e?.status === 400 ? 'Not enough Play Points yet. Keep playing!' : 'Could not reach the server. Try again.');
    } finally {
      setBusy(null);
    }
  }, [busy, userId, tab, onProfile]);

  const items = config.shop[tab];
  return (
    <Sheet visible={visible} title="Shop" onClose={onClose} right={<PointsPill points={profile.points} />}>
      <View style={s.tabs}>
        {(['characters', 'trails', 'powerups'] as const).map(t => (
          <TouchableOpacity key={t} style={[s.tab, tab === t && s.tabOn]} onPress={() => setTab(t)}>
            <Text style={[s.tabTxt, tab === t && s.tabTxtOn]}>{t === 'powerups' ? 'Power-ups' : t[0].toUpperCase() + t.slice(1)}</Text>
          </TouchableOpacity>
        ))}
      </View>
      {msg ? <Text style={s.msg}>{msg}</Text> : null}
      <ScrollView contentContainerStyle={{ paddingBottom: 24 }}>
        {items.map(item => {
          const isPower = tab === 'powerups';
          const owned = !isPower && profile.owned.includes(item.id);
          const equipped = !isPower && (profile.equipped.character === item.id || profile.equipped.trail === item.id);
          const count = isPower ? profile.powerups[item.id] || 0 : 0;
          const atMax = isPower && item.max != null && count >= item.max;
          const affordable = profile.points >= item.price;
          const info = POWERUP_INFO[item.id];
          return (
            <View key={item.id} style={[s.row, equipped && { borderColor: C.cyan }]}>
              <View style={s.rowArt}>
                {tab === 'characters' ? <RunnerAvatar skin={item.id} size={64} /> :
                  tab === 'trails' ? <RunnerAvatar skin={profile.equipped.character} trail={item.id} size={64} /> :
                    <Icon name={info?.icon || 'star'} size={34} color={info?.color || C.gold} />}
              </View>
              <View style={{ flex: 1 }}>
                <Text style={s.rowName}>{item.name}</Text>
                <Text style={s.rowSub}>
                  {isPower ? `${info?.desc || ''}\nOwned: ${count}` : SKINS[item.id] || tab === 'trails' ? (owned ? (equipped ? 'Equipped' : 'Owned') : `${item.price.toLocaleString()} Play Points`) : ''}
                </Text>
              </View>
              {busy === item.id ? <ActivityIndicator color={C.cyan} /> : equipped ? (
                <View style={[s.btnSm, s.btnGhost]}><Text style={s.btnSmTxt}>In use</Text></View>
              ) : owned ? (
                <TouchableOpacity style={[s.btnSm, s.btnCyan]} onPress={() => act(item, 'equip')}><Text style={s.btnSmTxtDark}>Equip</Text></TouchableOpacity>
              ) : (
                <TouchableOpacity
                  style={[s.btnSm, affordable && !atMax ? s.btnGold : s.btnGhost]}
                  disabled={!affordable || atMax}
                  onPress={() => act(item, 'buy')}
                >
                  <Text style={affordable && !atMax ? s.btnSmTxtDark : s.btnSmTxt}>{atMax ? 'Max' : item.price.toLocaleString()}</Text>
                </TouchableOpacity>
              )}
            </View>
          );
        })}
        <Text style={s.fine}>Play Points are earned by playing Bit Runner and the other Game Zone games. They have no cash value and can't be bought, sold, transferred, or exchanged for mining power (GH/s), BTC or anything outside the game.</Text>
      </ScrollView>
    </Sheet>
  );
}

type LbRow = { rank: number; name: string; score: number; stageReached: number; isMe: boolean };

export function LeaderboardSheet({ visible, onClose, userId }: { visible: boolean; onClose: () => void; userId: string }) {
  const [period, setPeriod] = useState<'daily' | 'weekly' | 'all'>('daily');
  const [rows, setRows] = useState<LbRow[] | null>(null);
  const [me, setMe] = useState<{ rank: number; score: number } | null>(null);
  const [err, setErr] = useState(false);

  useEffect(() => {
    if (!visible) return;
    let live = true;
    setRows(null); setErr(false);
    runnerApi.leaderboard(userId, period)
      .then(d => { if (live) { setRows(d.top || []); setMe(d.me || null); } })
      .catch(() => { if (live) { setErr(true); setRows([]); } });
    return () => { live = false; };
  }, [visible, period, userId]);

  return (
    <Sheet visible={visible} title="Leaderboard" onClose={onClose}>
      <View style={s.tabs}>
        {(['daily', 'weekly', 'all'] as const).map(t => (
          <TouchableOpacity key={t} style={[s.tab, period === t && s.tabOn]} onPress={() => setPeriod(t)}>
            <Text style={[s.tabTxt, period === t && s.tabTxtOn]}>{t === 'daily' ? 'Today' : t === 'weekly' ? 'This week' : 'All time'}</Text>
          </TouchableOpacity>
        ))}
      </View>
      {rows == null ? <ActivityIndicator color={C.cyan} style={{ marginTop: 30 }} /> : (
        <FlatList
          data={rows}
          keyExtractor={r => `${r.rank}-${r.name}`}
          ListEmptyComponent={<Text style={s.empty}>{err ? 'Could not load the leaderboard.' : 'No runs yet. Be the first!'}</Text>}
          renderItem={({ item }) => (
            <View style={[s.lbRow, item.isMe && { borderColor: C.cyan, backgroundColor: C.cardHi }]}>
              <Text style={[s.lbRank, item.rank <= 3 && { color: [C.gold, '#CBD5E1', '#F59E0B'][item.rank - 1] }]}>{item.rank}</Text>
              <View style={{ flex: 1 }}>
                <Text style={s.lbName} numberOfLines={1}>{item.name}{item.isMe ? ' (you)' : ''}</Text>
                <Text style={s.lbSub}>{item.stageReached >= 6 ? 'Cleared all 6 stages' : `Reached stage ${item.stageReached}`}</Text>
              </View>
              <Text style={s.lbScore}>{item.score.toLocaleString()}</Text>
            </View>
          )}
          ListFooterComponent={me && !rows.some(r => r.isMe) ? (
            <View style={[s.lbRow, { borderColor: C.cyan, marginTop: 10 }]}>
              <Text style={s.lbRank}>{me.rank}</Text>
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

export function HowToSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const rows: [string, string][] = [
    ['gesture-swipe-left', 'Swipe left / right to change lane'],
    ['gesture-swipe-up', 'Swipe up to jump over low barriers'],
    ['gesture-swipe-down', 'Swipe down to slide under bars (or drop fast from a jump)'],
    ['hexagon-slice-6', 'Grab chips and up to 3 gift boxes in every stage'],
    ['flag-checkered', 'Reach the finish line to bank the stage\'s Play Points'],
    ['fire', 'Play daily for a streak bonus of up to +50%'],
  ];
  return (
    <Sheet visible={visible} title="How to play" onClose={onClose}>
      <ScrollView contentContainerStyle={{ paddingBottom: 24 }}>
        {rows.map(([icon, txt]) => (
          <View key={txt} style={s.howRow}>
            <Icon name={icon} size={26} color={C.cyan} />
            <Text style={s.howTxt}>{txt}</Text>
          </View>
        ))}
        <Text style={s.fine}>
          6 stages, each faster than the last; the final stage is the hardest. Points from a stage are saved when you cross its finish line, so a crash later never takes them away.
          Points unlock characters, trails and power-ups. They have no cash value.
        </Text>
      </ScrollView>
    </Sheet>
  );
}

const s = StyleSheet.create({
  pill: { flexDirection: 'row', alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.45)', borderRadius: 18, paddingHorizontal: 10, paddingVertical: 5, borderWidth: 1, borderColor: 'rgba(250,204,21,0.35)' },
  chip: { width: 18, height: 18, borderRadius: 9, backgroundColor: '#22D3EE', borderWidth: 2, borderColor: '#A78BFA', alignItems: 'center', justifyContent: 'center', marginRight: 6 },
  chipIn: { width: 6, height: 6, borderRadius: 3, backgroundColor: '#F8FAFC' },
  pillTxt: { color: C.text, fontWeight: '800', fontSize: 15 },
  pillUnit: { color: C.dim, fontWeight: '700', fontSize: 11, marginLeft: 4 },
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
  rowArt: { width: 64, height: 64, borderRadius: 12, backgroundColor: '#0B1026', alignItems: 'center', justifyContent: 'center' },
  rowName: { color: C.text, fontWeight: '800', fontSize: 16 },
  rowSub: { color: C.dim, fontSize: 12, marginTop: 3 },
  btnSm: { minWidth: 76, paddingHorizontal: 12, paddingVertical: 9, borderRadius: 10, alignItems: 'center' },
  btnGold: { backgroundColor: C.gold },
  btnCyan: { backgroundColor: C.cyan },
  btnGhost: { backgroundColor: 'transparent', borderWidth: 1, borderColor: C.line },
  btnSmTxt: { color: C.dim, fontWeight: '800' },
  btnSmTxtDark: { color: '#0B1020', fontWeight: '800' },
  fine: { color: C.dim, fontSize: 12, textAlign: 'center', marginTop: 10, lineHeight: 17 },
  empty: { color: C.dim, textAlign: 'center', marginTop: 30 },
  lbRow: { flexDirection: 'row', alignItems: 'center', backgroundColor: C.card, borderRadius: 12, padding: 12, marginBottom: 8, borderWidth: 1, borderColor: 'transparent', gap: 12 },
  lbRank: { color: C.dim, fontWeight: '900', fontSize: 18, width: 34, textAlign: 'center' },
  lbName: { color: C.text, fontWeight: '700', fontSize: 15 },
  lbSub: { color: C.dim, fontSize: 12, marginTop: 2 },
  lbScore: { color: C.gold, fontWeight: '900', fontSize: 16 },
  howRow: { flexDirection: 'row', alignItems: 'center', gap: 14, backgroundColor: C.card, borderRadius: 12, padding: 14, marginBottom: 8 },
  howTxt: { color: C.text, fontSize: 15, flex: 1 },
});
