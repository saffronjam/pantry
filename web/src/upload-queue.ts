import { RequestError } from "./api";

function wait(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const abort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", abort);
      resolve();
    }, ms);
    signal.addEventListener("abort", abort, { once: true });
  });
}

function temporary(error: unknown) {
  // fetch reports a network failure as TypeError. HTTP failures keep their
  // status so a denied request, missing file or full disk stops immediately.
  return (
    error instanceof TypeError ||
    (error instanceof DOMException && error.name === "TimeoutError") ||
    (error instanceof RequestError &&
      [0, 408, 429, 502, 503, 504].includes(error.status))
  );
}

// One FIFO for the tab, including new drops and resumed uploads. A lower
// limit only affects the next start, never a request already in progress.
export class UploadQueue {
  private waiting = new Map<string, () => Promise<void>>();
  private running = 0;
  private recovering = 0;
  constructor(
    private limit: number,
    private connectionChanged: (offline: boolean) => void,
  ) {}

  get suspended() {
    return this.recovering > 0;
  }

  // Every failed operation retains its place. Only retry requests run while
  // a connection is down, so a failed batch cannot race through the queue.
  async retry<T>(
    signal: AbortSignal,
    run: (retry: boolean) => Promise<T>,
  ): Promise<T> {
    let failures = 0;
    try {
      while (true) {
        signal.throwIfAborted();
        if (!failures && this.suspended) {
          await wait(200, signal);
          continue;
        }
        try {
          return await run(failures > 0);
        } catch (e) {
          if (!temporary(e) || signal.aborted) throw e;
          if (failures === 0) {
            this.recovering++;
            if (this.recovering === 1) this.connectionChanged(true);
          }
          failures++;
          await wait(Math.min(1000 * 2 ** (failures - 1), 15000), signal);
        }
      }
    } finally {
      if (failures && --this.recovering === 0) {
        this.connectionChanged(false);
        this.drain();
      }
    }
  }

  add(key: string, run: () => Promise<void>) {
    this.waiting.set(key, run);
    this.drain();
  }

  cancel(key: string) {
    return this.waiting.delete(key);
  }

  clear() {
    this.waiting.clear();
  }

  setLimit(limit: number) {
    this.limit = limit;
    this.drain();
  }

  private drain() {
    while (!this.suspended && this.running < this.limit) {
      const next = this.waiting.entries().next().value;
      if (!next) return;
      const [key, run] = next;
      this.waiting.delete(key);
      this.running++;
      void run().finally(() => {
        this.running--;
        this.drain();
      });
    }
  }
}
