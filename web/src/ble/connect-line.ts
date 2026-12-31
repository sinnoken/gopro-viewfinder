/**
 * One connection attempt at a time, whatever the number of cameras. Android
 * works on a single one anyway, so a camera that is switched off would use up
 * the time of all the others, and on macOS overlapping attempts have made
 * connected cameras fall silent.
 *
 * Only finding and connecting to the camera needs the place. What follows, the
 * system's pairing prompt included, happens on a link of its own.
 */
export class ConnectLine {
  #taken = false;
  readonly #waiting: { urgent: boolean; go: () => void }[] = [];

  /** Resolves when it is this attempt's turn, with the function that gives the place up. Rejects when `signal` aborts. */
  enter(signal: AbortSignal, urgent = false): Promise<() => void> {
    if (signal.aborted) return Promise.reject(signal.reason);
    if (!this.#taken) return Promise.resolve(this.#take());
    return new Promise((resolve, reject) => {
      const leave = (): void => {
        const at = this.#waiting.indexOf(entry);
        if (at >= 0) this.#waiting.splice(at, 1);
        reject(signal.reason);
      };
      const entry = {
        urgent,
        go: () => {
          signal.removeEventListener('abort', leave);
          resolve(this.#take());
        },
      };
      signal.addEventListener('abort', leave, { once: true });
      // Urgent ones go first, in the order they came
      const at = urgent ? this.#waiting.findIndex((w) => !w.urgent) : -1;
      this.#waiting.splice(at < 0 ? this.#waiting.length : at, 0, entry);
    });
  }

  #take(): () => void {
    this.#taken = true;
    let mine = true;
    return () => {
      if (!mine) return;
      mine = false;
      this.#taken = false;
      this.#waiting.shift()?.go();
    };
  }
}
