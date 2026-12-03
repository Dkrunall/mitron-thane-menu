// Client-only sound + browser notification helpers. No audio assets —
// tones are synthesized with the Web Audio API so there's nothing to embed
// or fail to load.

let audioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!audioCtx) audioCtx = new Ctor();
  if (audioCtx.state === 'suspended') void audioCtx.resume().catch(() => {});
  return audioCtx;
}

/** Call this from inside a click handler once, to satisfy browser autoplay
 *  policies before any later programmatic `playXChime()` call. */
export function primeAudio() {
  const ctx = getAudioContext();
  if (!ctx) return;
  // Older iPhones only unlock Web Audio once something has actually played
  // inside a tap, so play one silent sample.
  try {
    const buffer = ctx.createBuffer(1, 1, 22050);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    source.start(0);
  } catch {
    // Nothing to unlock on this browser.
  }
}

/**
 * Keeps sound working on the guest's order page: any tap anywhere unlocks
 * audio (needed on iPhone after a reload or a return visit), and coming
 * back to the page wakes audio that the phone paused. Returns a cleanup.
 */
export function keepAudioUnlocked(): () => void {
  if (typeof window === 'undefined') return () => {};
  const unlock = () => primeAudio();
  const onVisible = () => {
    if (document.visibilityState === 'visible' && audioCtx?.state === 'suspended') {
      void audioCtx.resume().catch(() => {});
    }
  };
  window.addEventListener('pointerdown', unlock, { passive: true });
  window.addEventListener('touchend', unlock, { passive: true });
  window.addEventListener('keydown', unlock);
  document.addEventListener('visibilitychange', onVisible);
  return () => {
    window.removeEventListener('pointerdown', unlock);
    window.removeEventListener('touchend', unlock);
    window.removeEventListener('keydown', unlock);
    document.removeEventListener('visibilitychange', onVisible);
  };
}

let guestBus: AudioNode | null = null;

/** Guest chimes go through a limiter so stacked bell partials never clip. */
function guestOutput(ctx: AudioContext): AudioNode {
  if (guestBus && guestBus.context === ctx) return guestBus;
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -8;
  limiter.knee.value = 6;
  limiter.ratio.value = 12;
  limiter.attack.value = 0.003;
  limiter.release.value = 0.25;
  limiter.connect(ctx.destination);
  guestBus = limiter;
  return limiter;
}

/** A soft bell: a sine with two quieter overtones and a long natural fade. */
function bell(ctx: AudioContext, freq: number, start: number, duration: number, volume: number) {
  const out = guestOutput(ctx);
  const partials: [number, number][] = [
    [1, 1],
    [2, 0.32],
    [3.01, 0.12],
  ];
  for (const [ratio, level] of partials) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq * ratio;
    const peak = volume * level;
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(peak, start + 0.012);
    // Higher overtones die away faster, like a real bell.
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration / ratio);
    osc.connect(gain);
    gain.connect(out);
    osc.start(start);
    osc.stop(start + duration / ratio + 0.05);
  }
}

/** Guest: kitchen has started the order. Gentle two-note rise. */
export function playPreparingChime() {
  const ctx = getAudioContext();
  if (!ctx) return;
  const now = ctx.currentTime + 0.02;
  bell(ctx, 659.25, now, 0.9, 0.22); // E5
  bell(ctx, 880, now + 0.18, 1.1, 0.24); // A5
}

/** Guest: order is ready. Bright rising arpeggio, played twice so it is
 *  hard to miss at a busy table. */
export function playReadyChime() {
  const ctx = getAudioContext();
  if (!ctx) return;
  const notes = [1046.5, 1318.5, 1568, 2093]; // C6 E6 G6 C7
  for (const round of [0, 1.35]) {
    const t = ctx.currentTime + 0.02 + round;
    notes.forEach((f, i) => bell(ctx, f, t + i * 0.12, i === notes.length - 1 ? 1.4 : 0.8, 0.3));
  }
}

/** Guest: food is at the table. Warm major chord, then a high sparkle. */
export function playServedChime() {
  const ctx = getAudioContext();
  if (!ctx) return;
  const now = ctx.currentTime + 0.02;
  bell(ctx, 783.99, now, 1.6, 0.22); // G5
  bell(ctx, 987.77, now + 0.04, 1.6, 0.2); // B5
  bell(ctx, 1174.66, now + 0.08, 1.6, 0.2); // D6
  bell(ctx, 1567.98, now + 0.42, 1.8, 0.26); // G6
}

function tone(ctx: AudioContext, freq: number, startTime: number, duration: number, volume = 0.2) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.value = freq;
  gain.gain.setValueAtTime(0, startTime);
  gain.gain.linearRampToValueAtTime(volume, startTime + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.001, startTime + duration);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(startTime);
  osc.stop(startTime + duration);
}

/** Two-note alert for a new order landing on the admin dashboard. */
export function playNewOrderChime() {
  const ctx = getAudioContext();
  if (!ctx) return;
  const now = ctx.currentTime;
  tone(ctx, 880, now, 0.16);
  tone(ctx, 1108, now + 0.16, 0.22);
}

/** Low double-buzz for an order that's been sitting unacknowledged too long. */
export function playStaleOrderChime() {
  const ctx = getAudioContext();
  if (!ctx) return;
  const now = ctx.currentTime;
  tone(ctx, 440, now, 0.18, 0.25);
  tone(ctx, 392, now + 0.22, 0.22, 0.25);
}

/** Three quick same-pitch pings for a "Call Waiter" / "Request Bill" —
 *  deliberately distinct from the two-note new-order chime, the rising
 *  three-note ready chime, and the low stale-order buzz, so staff can tell
 *  them apart by ear alone. */
export function playServiceRequestChime() {
  const ctx = getAudioContext();
  if (!ctx) return;
  const now = ctx.currentTime;
  tone(ctx, 988, now, 0.1, 0.22);
  tone(ctx, 988, now + 0.14, 0.1, 0.22);
  tone(ctx, 988, now + 0.28, 0.16, 0.22);
}

export function vibrateIfSupported(pattern: number[]) {
  if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
    try {
      navigator.vibrate(pattern);
    } catch {
      // Some browsers restrict this to certain contexts — safe to ignore.
    }
  }
}

// ── Browser (Notification API) alerts, for the admin dashboard ───────────
// This is the plain Notification API, not full Web Push: it only fires
// while this browser is running (the dashboard tab can be minimized or in
// another window, but the browser process must stay open). True
// works-when-the-browser-is-closed push would need a service worker + a
// push subscription server, which is a bigger addition — ask if you want it.

export function isNotificationSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export function getNotificationPermission(): NotificationPermission | null {
  return isNotificationSupported() ? Notification.permission : null;
}

export async function requestNotificationPermission(): Promise<NotificationPermission> {
  if (!isNotificationSupported()) return 'denied';
  return Notification.requestPermission();
}

export function showBrowserNotification(title: string, body: string, tag = 'opa-order') {
  if (!isNotificationSupported() || Notification.permission !== 'granted') return;
  // Matching `tag` between this and a Web Push notification for the same
  // event (see lib/push/notify.ts) makes the OS replace rather than stack
  // them, in the rare case both arrive — e.g. the customer's tab is open
  // when the push also lands.
  const options: NotificationOptions & { vibrate?: number[] } = {
    body,
    tag,
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    // Android buzzes with the notification itself (navigator.vibrate alone
    // is ignored when the screen is off or the page isn't focused).
    vibrate: [300, 100, 300, 100, 300],
    // Tapping it (handled in public/sw.js) reopens this page.
    data: { url: window.location.pathname + window.location.search },
  };

  // Android Chrome (and installed home-screen apps) refuse `new
  // Notification()` and only show notifications through the service
  // worker, so staff phones/tablets never saw a single alert. Use the
  // service worker first (public/sw.js, registered on every page).
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker
      .getRegistration()
      .then((registration) => {
        if (!registration) {
          new Notification(title, options);
          return;
        }
        // The background push for the same event may already be on screen;
        // replacing it would be silent, so leave it as it is.
        return registration.getNotifications({ tag }).then((existing) => {
          if (existing.length === 0) return registration.showNotification(title, options);
        });
      })
      .catch(() => {
        try {
          new Notification(title, options);
        } catch {
          // No way to show it on this browser; the chime still plays.
        }
      });
    return;
  }
  try {
    new Notification(title, options);
  } catch {
    // No way to show it on this browser; the chime still plays.
  }
}
