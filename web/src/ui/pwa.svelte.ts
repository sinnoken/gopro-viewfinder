import { registerSW } from 'virtual:pwa-register';

/** The browser's install prompt event (Chromium only; not in lib.dom). */
interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<unknown>;
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export type Platform = 'ios' | 'android' | 'desktop';

function detectPlatform(): Platform {
  const ua = navigator.userAgent;
  // iPadOS reports itself as a Mac; touch points give it away.
  if (/iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'ios';
  return /Android/.test(ua) ? 'android' : 'desktop';
}

function isStandalone(): boolean {
  return (
    matchMedia('(display-mode: standalone)').matches ||
    matchMedia('(display-mode: minimal-ui)').matches ||
    matchMedia('(display-mode: window-controls-overlay)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

/**
 * Install and update state for the PWA build. The single-file build cannot
 * be installed (file:// has no manifest scope or service worker), so there
 * everything here stays inert.
 */
class Pwa {
  readonly platform = detectPlatform();
  /** Installing only makes sense from an http(s) origin, and not from the single-file build. */
  readonly installable = !__SINGLE_FILE__ && /^https?:$/.test(location.protocol);

  #deferred = $state.raw<BeforeInstallPromptEvent | null>(null);
  #installed = $state(false);
  /** A new version is downloaded and waiting. Never applied without the user's say-so. */
  updateWaiting = $state(false);
  #applyUpdate: ((reload?: boolean) => Promise<void>) | null = null;

  /** Offer the install action? Not when installed, not on iOS (it would not help), not from a file. */
  get offerInstall(): boolean {
    return this.installable && !this.#installed && this.platform !== 'ios';
  }

  /** True when the browser handed us a one-tap prompt. */
  get canPrompt(): boolean {
    return this.#deferred !== null;
  }

  mount(): () => void {
    if (!this.installable) return () => {};
    this.#installed = isStandalone();

    const onBeforeInstall = (event: Event): void => {
      event.preventDefault(); // keep the browser's own mini-infobar out of the way; we offer a button
      this.#deferred = event as BeforeInstallPromptEvent;
    };
    const onInstalled = (): void => {
      this.#installed = true;
      this.#deferred = null;
    };
    const standalone = matchMedia('(display-mode: standalone)');
    const onDisplayMode = (): void => {
      this.#installed = isStandalone();
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    standalone.addEventListener('change', onDisplayMode);

    // 'prompt' registration: a new service worker waits until updateNow() is called.
    this.#applyUpdate = registerSW({
      immediate: true,
      onNeedRefresh: () => {
        this.updateWaiting = true;
      },
    });

    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
      standalone.removeEventListener('change', onDisplayMode);
    };
  }

  /** Show the browser prompt. Resolves 'manual' when there is none and the caller should show steps. */
  async install(): Promise<'accepted' | 'dismissed' | 'manual'> {
    const event = this.#deferred;
    if (!event) return 'manual';
    this.#deferred = null; // a prompt event can be used once
    await event.prompt();
    const { outcome } = await event.userChoice;
    if (outcome === 'accepted') this.#installed = true;
    return outcome;
  }

  updateNow(): void {
    this.updateWaiting = false;
    void this.#applyUpdate?.(true);
    // The reload normally follows the new worker taking control. A page that
    // no worker controls yet (the very first visit) never gets that signal,
    // so reload it ourselves: the operator asked for the new version.
    setTimeout(() => location.reload(), 3_000);
  }

  updateLater(): void {
    this.updateWaiting = false;
  }
}

export const pwa = new Pwa();
