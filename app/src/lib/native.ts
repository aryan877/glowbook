// Everything that behaves differently inside the Capacitor app vs a browser.
import { App } from '@capacitor/app';
import { Browser } from '@capacitor/browser';
import { Capacitor } from '@capacitor/core';

export const isNative = Capacitor.isNativePlatform();

/** Tells the backend where Stripe should send the pro after onboarding. */
export const surface: 'native' | 'web' = isNative ? 'native' : 'web';

export type OnboardingResult = 'done' | 'expired';

/**
 * Stripe's hosted onboarding has to run in a real browser, not the WebView:
 * SFSafariViewController on iOS, Chrome Custom Tabs on Android.
 */
export async function openExternal(url: string): Promise<void> {
  if (isNative) await Browser.open({ url });
  else window.location.assign(url);
}

/**
 * Calls back when Stripe sends the pro back from onboarding.
 * Phones: the glowbook://pro?onboarding=... deep link. Web: the same query on page load.
 */
export function onOnboardingReturn(handler: (result: OnboardingResult) => void): () => void {
  const read = (url: string) => {
    const result = new URL(url).searchParams.get('onboarding');
    if (result === 'done' || result === 'expired') handler(result);
  };

  if (!isNative) {
    read(window.location.href);
    window.history.replaceState(null, '', window.location.pathname);
    return () => {};
  }

  const listener = App.addListener('appUrlOpen', ({ url }) => {
    if (!url.startsWith('glowbook://')) return;
    Browser.close().catch(() => {}); // Android custom tabs close themselves
    read(url);
  });
  return () => void listener.then((l) => l.remove());
}
