import { useCallback, useEffect, useRef } from 'react';
import { InterstitialAd, AdEventType, TestIds } from 'react-native-google-mobile-ads';
import DeviceInfo from 'react-native-device-info';
import { useAdConfig } from '../../providers/AdConfigProvider';
import { isGoogleSampleAdUnit } from '../../services/googleAds';

/**
 * Interstitial for game breaks (Bit Runner stage breaks, Bit Snake between
 * games). Shared by every game that shows one.
 *
 * Policy shape (AdMob interstitial guidance):
 *  - shown only at a natural break, right after the player's own tap
 *    ("Next stage", "Play again", "Menu")
 *  - never during play, on app open/exit, or straight after a crash
 *  - skippable by the SDK; no reward ever depends on it
 *  - app-side minimum gap on top of the AdMob frequency cap
 * If no ad is loaded at that moment, the game simply continues -- it never
 * waits for one.
 */
export function useInterstitial(minGapMs: number) {
  const { ads } = useAdConfig();
  // Google's test unit on emulators/dev builds only (they are never real users).
  const testDevice = __DEV__ || safeIsEmulator();
  const clean = (id?: string | null) => {
    const v = id && id.trim() ? id.trim() : null;
    if (!v) return null;
    return testDevice || !isGoogleSampleAdUnit(v) ? v : null;
  };
  // Waterfall: AdMob unit first, then the fallback demand source.
  const units = Array.from(new Set([clean(ads.interstitialId), clean(ads.gamInterstitialId)].filter(Boolean) as string[]));
  if (units.length === 0 && testDevice) units.push(TestIds.INTERSTITIAL);
  const unitKey = units.join('|');

  const adRef = useRef<InterstitialAd | null>(null);
  const loadedRef = useRef(false);
  const lastShownRef = useRef(0);
  const onDoneRef = useRef<(() => void) | null>(null);
  const retryRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const unsubsRef = useRef<Array<() => void>>([]);
  const mountedRef = useRef(true);
  const unitIndexRef = useRef(0);
  const failuresRef = useRef(0);

  const build = useCallback(() => {
    const list = unitKey ? unitKey.split('|') : [];
    if (list.length === 0 || !mountedRef.current) return;
    unsubsRef.current.forEach(u => { try { u(); } catch { /* gone */ } });
    unsubsRef.current = [];
    loadedRef.current = false;
    const idx = Math.min(unitIndexRef.current, list.length - 1);
    const ad = InterstitialAd.createForAdRequest(list[idx]);
    adRef.current = ad;
    unsubsRef.current = [
      ad.addAdEventListener(AdEventType.LOADED, () => { loadedRef.current = true; failuresRef.current = 0; }),
      ad.addAdEventListener(AdEventType.ERROR, () => {
        loadedRef.current = false;
        const done = onDoneRef.current;
        onDoneRef.current = null;
        done?.();
        if (retryRef.current) clearTimeout(retryRef.current);
        // No fill on this unit: go straight to the fallback unit.
        if (unitIndexRef.current < list.length - 1) {
          unitIndexRef.current += 1;
          retryRef.current = setTimeout(build, 300);
          return;
        }
        unitIndexRef.current = 0;
        failuresRef.current += 1;
        retryRef.current = setTimeout(build, Math.min(60_000, 5_000 * failuresRef.current));
      }),
      ad.addAdEventListener(AdEventType.CLOSED, () => {
        loadedRef.current = false;
        const done = onDoneRef.current;
        onDoneRef.current = null;
        // let the ad activity finish tearing down before the game resumes
        setTimeout(() => done?.(), 350);
        if (retryRef.current) clearTimeout(retryRef.current);
        unitIndexRef.current = 0;
        retryRef.current = setTimeout(build, 1_000);
      }),
    ];
    ad.load();
  }, [unitKey]);

  useEffect(() => {
    mountedRef.current = true;
    build();
    return () => {
      mountedRef.current = false;
      if (retryRef.current) clearTimeout(retryRef.current);
      unsubsRef.current.forEach(u => { try { u(); } catch { /* gone */ } });
      unsubsRef.current = [];
      adRef.current = null;
    };
  }, [build]);

  /** Shows the ad if one is ready and the gap allows it; always calls onDone. */
  const showThen = useCallback((onDone: () => void) => {
    const ad = adRef.current;
    const now = Date.now();
    if (!ad || !loadedRef.current || now - lastShownRef.current < minGapMs) { onDone(); return; }
    lastShownRef.current = now;
    onDoneRef.current = onDone;
    ad.show().catch(() => {
      const done = onDoneRef.current;
      onDoneRef.current = null;
      done?.();
    });
  }, [minGapMs]);

  return { showThen };
}

function safeIsEmulator(): boolean {
  try { return DeviceInfo.isEmulatorSync(); } catch { return false; }
}
