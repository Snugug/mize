/**
 * Reactive elapsed-seconds ticker for long-running recipe import status labels.
 */
export class ImportTimer {
  elapsedSec = $state(0);
  private handle: ReturnType<typeof setInterval> | null = null;

  start(): void {
    this.stop();
    const started = Date.now();
    this.handle = setInterval(() => {
      this.elapsedSec = Math.floor((Date.now() - started) / 1000);
    }, 1000);
  }

  stop(): void {
    if (this.handle) {
      clearInterval(this.handle);
      this.handle = null;
    }
    this.elapsedSec = 0;
  }

  format(busy: boolean, stageLabel: string, idleNotice: string): string {
    if (!busy) return idleNotice;
    return this.elapsedSec >= 3
      ? `${stageLabel} (${this.elapsedSec}s)`
      : stageLabel;
  }
}
