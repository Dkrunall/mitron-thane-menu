'use client';

// Client helpers for a staff phone's background alerts, shared by Live
// Orders and the Alerts page.
import { ensurePushSubscription, isPushSupported } from '@/lib/push/subscribeClient';
import { subscribeStaffPush, unsubscribeStaffPush } from '@/lib/actions/push';

/** 'on' = this device gets alerts even with the app closed / phone locked. */
export type BackgroundState = 'checking' | 'on' | 'failed' | 'needs-install' | 'unsupported';

export function isIOS(): boolean {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

export function isStandalone(): boolean {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

/** A readable name for this device, e.g. "iPhone · Home Screen app". */
export function deviceLabel(): string {
  const ua = navigator.userAgent;
  const os = isIOS()
    ? /iPad/.test(ua) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(ua)) ? 'iPad' : 'iPhone'
    : /Android/.test(ua)
      ? 'Android'
      : /Windows/.test(ua)
        ? 'Windows'
        : /Macintosh/.test(ua)
          ? 'Mac'
          : 'Computer';
  if (isStandalone()) return `${os} · Home Screen app`;
  const browser = /SamsungBrowser/.test(ua)
    ? 'Samsung Internet'
    : /Edg\//.test(ua)
      ? 'Edge'
      : /Firefox|FxiOS/.test(ua)
        ? 'Firefox'
        : /Chrome|CriOS/.test(ua)
          ? 'Chrome'
          : /Safari/.test(ua)
            ? 'Safari'
            : 'Browser';
  return `${os} · ${browser}`;
}

/** Registers this device for background staff alerts; never throws. */
export async function registerBackgroundAlerts(): Promise<BackgroundState> {
  if (!isPushSupported()) {
    // iPhone only supports web push in apps added to the Home Screen.
    return isIOS() && !isStandalone() ? 'needs-install' : 'unsupported';
  }
  const subscription = await ensurePushSubscription();
  if (!subscription) return 'failed';
  const saved = await subscribeStaffPush(subscription, { label: deviceLabel(), userAgent: navigator.userAgent });
  return saved ? 'on' : 'failed';
}

/** This device's current push address, if it has one. */
export async function currentEndpoint(): Promise<string | null> {
  try {
    const registration = await navigator.serviceWorker?.getRegistration();
    const subscription = await registration?.pushManager?.getSubscription();
    return subscription?.endpoint ?? null;
  } catch {
    return null;
  }
}

/** Stops staff alerts on this device (sign-out, sign-in page, "Turn off"). */
export async function forgetThisDevice(): Promise<void> {
  const endpoint = await currentEndpoint();
  if (endpoint) await unsubscribeStaffPush(endpoint);
}
