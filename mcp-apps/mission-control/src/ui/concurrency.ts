/**
 * Bounded concurrency limiter enforcing Antigravity's hard ceiling of
 * at most 4 in-flight `app.callServerTool()` requests per MCP App.
 */

export const MAX_CONCURRENT_APP_CALLS = 4;

export interface ConcurrencyQueue {
  run<T>(fn: () => Promise<T>): Promise<T>;
  getInFlight(): number;
  getQueued(): number;
  getPeakInFlight(): number;
}

export function createConcurrencyQueue(maxConcurrent = MAX_CONCURRENT_APP_CALLS): ConcurrencyQueue {
  const cap = Math.max(1, Math.min(Math.floor(maxConcurrent), MAX_CONCURRENT_APP_CALLS));
  let inFlight = 0;
  let peakInFlight = 0;
  const waiting: Array<() => void> = [];

  const acquire = async (): Promise<void> => {
    if (inFlight < cap) {
      inFlight += 1;
      if (inFlight > peakInFlight) peakInFlight = inFlight;
      return;
    }
    await new Promise<void>((resolve) => {
      waiting.push(resolve);
    });
  };

  const release = (): void => {
    const nextWake = waiting.shift();
    if (nextWake) {
      // Transfer the active slot directly to the next queued caller so
      // `inFlight` never exceeds `cap` even across synchronous microtasks.
      nextWake();
      return;
    }
    inFlight -= 1;
  };

  return {
    async run<T>(fn: () => Promise<T>): Promise<T> {
      await acquire();
      try {
        return await fn();
      } finally {
        release();
      }
    },
    getInFlight: () => inFlight,
    getQueued: () => waiting.length,
    getPeakInFlight: () => peakInFlight,
  };
}

export interface SurfaceCapabilities {
  canCallServerTools: boolean;
  canSendMessage: boolean;
  canUpdateModelContext: boolean;
  canOpenLinks: boolean;
}

export function detectSurfaceCapabilities(
  hostCaps: {
    serverTools?: unknown;
    message?: unknown;
    updateModelContext?: unknown;
    openLinks?: unknown;
  } | null | undefined,
): SurfaceCapabilities {
  return {
    canCallServerTools: Boolean(hostCaps?.serverTools),
    canSendMessage: Boolean(hostCaps?.message),
    canUpdateModelContext: Boolean(hostCaps?.updateModelContext),
    canOpenLinks: Boolean(hostCaps?.openLinks),
  };
}

export function isMethodNotFoundError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const rec = err as { code?: unknown; message?: unknown };
  if (rec.code === -32601) return true;
  if (typeof rec.message === "string" && rec.message.includes("-32601")) return true;
  return false;
}
