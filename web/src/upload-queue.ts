// One FIFO for the tab, including new drops and resumed uploads. A lower
// limit only affects the next start, never a request already in progress.
export class UploadQueue {
  private waiting = new Map<string, () => Promise<void>>();
  private running = 0;
  constructor(private limit: number) {}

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
    while (this.running < this.limit) {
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
