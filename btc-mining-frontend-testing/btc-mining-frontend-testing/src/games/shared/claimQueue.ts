/**
 * Ordered, retrying request queue shared by the Skia games.
 *
 * Claims must reach the server in order (Bit Runner's stage N needs N-1
 * first), and a flaky connection must not cost the player their points.
 * Requests are chained and each one retries with backoff; the server makes a
 * repeated claim a no-op.
 */
export function createClaimQueue(delays: number[] = [0, 1500, 4000, 8000]) {
  let chain: Promise<unknown> = Promise.resolve();
  return function enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const run = async () => {
      let lastErr: any;
      for (const d of delays) {
        if (d) await new Promise<void>(r => { setTimeout(() => r(), d); });
        try { return await fn(); } catch (e: any) {
          lastErr = e;
          // A 4xx other than rate limiting will not fix itself.
          if (e?.status && e.status >= 400 && e.status < 500 && e.status !== 429) break;
        }
      }
      throw lastErr;
    };
    const p: Promise<T> = chain.then(() => run(), () => run());
    chain = p.catch(() => undefined);
    return p;
  };
}
