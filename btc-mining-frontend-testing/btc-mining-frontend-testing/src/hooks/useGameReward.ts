import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useAuth } from '../auth/AuthProvider';
import { useHashPower } from '../stores/HashPowerStore';
import { claimGamePoints, claimBannerText } from '../services/playPoints';
import { useAdConfig } from '../providers/AdConfigProvider';
import { useRewardedVideoAd } from '../services/googleAds';
import { get_data_uri } from '../config/api';
import { freeRetriesLeft, resetFreeRetries, noteLoss, noteWin } from '../services/gameRetryCredits';

/**
 * The ad-gated reward flow every mini-game shares.
 *
 * Extracted because four games were about to repeat the same ~80 lines. The
 * rules encoded here are the ones that are easy to get subtly wrong:
 *
 *  - A reward is credited ONLY on EARNED_REWARD (a full watch). `onAdClosed`
 *    fires on every close, so the earned flag is set in the reward callback and
 *    consumed on close -- a skipped ad grants nothing.
 *  - `pendingWinPoints` is nulled only once the reward actually fires, so a
 *    skipped claim ad neither pays out nor silently discards a still-valid win.
 *  - A loss retries for free a few times before it needs a video
 *    (services/gameRetryCredits.ts); any video watched here starts the free
 *    retries again. Wins always need the claim video, as before.
 *  - Games pay Play Points, never mining power (config/playPoints.ts). The
 *    claim goes to POST /api/games/claim (services/playPoints.ts), which is
 *    authoritative: the banner shows what the server actually granted (it caps
 *    daily) and the shared Play Points balance takes the server's `balance`.
 */
export function useGameReward({
  onNewRound,
  gameName,
}: {
  /** Called after a successful claim or a successful ad-gated retry. Must be stable. */
  onNewRound: () => void;
  /** Names the game: the "still loading" copy and the free-retry count. */
  gameName?: string;
}) {
  const retryKey = gameName || 'game';
  const { user } = useAuth();
  const { isMiningActive: storeMiningActive } = useHashPower();
  const { ads } = useAdConfig();

  // Local mirror of the store value so the lock shows without waiting on the
  // network, refreshed against the authoritative backend value on focus.
  const [isMiningActive, setIsMiningActive] = useState<boolean | null>(storeMiningActive);
  useEffect(() => { setIsMiningActive(storeMiningActive); }, [storeMiningActive]);
  useFocusEffect(
    useCallback(() => {
      setIsMiningActive(storeMiningActive);
      if (!user?.id) return;
      fetch(`${get_data_uri('USERMININGDETAILS')}/${user.id}`)
        .then(r => r.json())
        .catch(() => null)
        .then(data => {
          if (data?.mining_details != null) setIsMiningActive(!!data.mining_details.mining_isactive);
        });
    }, [user?.id, storeMiningActive]),
  );

  const freeRetries = ads.gameFreeRetries;
  const [retriesLeft, setRetriesLeft] = useState(() => freeRetriesLeft(retryKey, freeRetries));
  const refreshRetriesLeft = useCallback(
    () => setRetriesLeft(freeRetriesLeft(retryKey, freeRetries)),
    [retryKey, freeRetries],
  );
  useEffect(() => { refreshRetriesLeft(); }, [refreshRetriesLeft]);

  const [crediting, setCrediting] = useState(false);
  const [claimedBanner, setClaimedBanner] = useState<string | null>(null);

  const pendingWinPoints = useRef<number | null>(null);
  const claimEarnedRef = useRef(false);

  /** Arm a win (in Play Points) so the claim button can redeem it. */
  const setPendingWin = useCallback((points: number) => { pendingWinPoints.current = points; noteWin(retryKey); }, [retryKey]);
  /** Clear reward state when the game deals a fresh round. */
  const resetReward = useCallback(() => {
    pendingWinPoints.current = null;
    setClaimedBanner(null);
  }, []);

  const onClaimAdReward = useCallback(async () => {
    claimEarnedRef.current = true;
    const points = pendingWinPoints.current;
    if (points == null || !user?.id) return;
    pendingWinPoints.current = null; // guard against a double EARNED_REWARD fire
    setCrediting(true);
    // `game` labels this win for the game streak and leaderboard.
    const result = await claimGamePoints({ userId: String(user.id), game: retryKey, points });
    setCrediting(false);
    setClaimedBanner(claimBannerText(result));
  }, [user?.id, retryKey]);

  const onClaimAdClosed = useCallback(() => {
    if (claimEarnedRef.current) {
      claimEarnedRef.current = false;
      resetFreeRetries(retryKey);
      refreshRetriesLeft();
      onNewRound();
    }
    // Closed early: no reward, no nagging. The panel stays, so the player can
    // watch again or choose "No thanks" (AdMob rewarded-ads policy).
  }, [onNewRound, retryKey, refreshRetriesLeft]);

  const {
    show: showClaimAd, loading: claimAdLoading, loaded: claimAdLoaded,
  } = useRewardedVideoAd(onClaimAdReward, { primaryUnitId: ads.rewardedVideoId }, onClaimAdClosed);


  // When the ad is not ready, still call show(): it kicks off a fresh request
  // rather than leaving the user with a button that only ever apologises. That
  // was how a single failed request became permanent -- nothing retried, and
  // this early return meant nothing ever asked it to.
  const openClaimAd = useCallback(() => {
    if (pendingWinPoints.current == null) return;
    if (!claimAdLoaded) {
      showClaimAd();
      Alert.alert('Almost ready', 'The reward video is still loading. Try again in a few seconds.');
      return;
    }
    showClaimAd();
  }, [claimAdLoaded, showClaimAd]);

  // Trying again after a loss is always free. A video may only be an optional
  // extra the player chooses (AdMob rewarded-ads policy, "user choice"), never
  // the only way to keep playing.
  const openRetryAd = useCallback(() => {
    noteLoss(retryKey);
    onNewRound();
  }, [retryKey, onNewRound]);
  const retryAdLoading = false;
  const retryAdLoaded = true;

  /** Decline the optional reward video on a win and deal a new round. */
  const skipClaim = useCallback(() => {
    pendingWinPoints.current = null;
    onNewRound();
  }, [onNewRound]);

  return {
    isMiningActive,
    crediting,
    claimedBanner,
    setPendingWin,
    resetReward,
    openClaimAd, claimAdLoading, claimAdLoaded, skipClaim,
    openRetryAd, retryAdLoading, retryAdLoaded,
    /** Losses that can still be retried without a video. */
    freeRetriesLeft: retriesLeft,
  };
}
