/**
 * One per PHYSICAL device. A device has a single GATT server, shared by every
 * object that ever connected to it, so attempts must not overlap and a link
 * from an earlier attempt must not be able to tear down a later one.
 *
 * `run` starts an attempt only after every earlier attempt on the device has
 * settled, and hands it a generation number. Code holding an old generation
 * must check `isCurrent` before touching the shared server.
 */
export class DeviceGate {
  #tail: Promise<unknown> = Promise.resolve();
  #generation = 0;

  run<T>(attempt: (generation: number) => Promise<T>): Promise<T> {
    const result = this.#tail.then(() => attempt(++this.#generation));
    this.#tail = result.catch(() => {});
    return result;
  }

  isCurrent(generation: number): boolean {
    return generation === this.#generation;
  }
}

/** Reject as soon as `signal` aborts, whether or not `promise` ever settles. */
export function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    promise.catch(() => {});
    return Promise.reject(signal.reason);
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener('abort', onAbort);
        reject(error);
      },
    );
  });
}
