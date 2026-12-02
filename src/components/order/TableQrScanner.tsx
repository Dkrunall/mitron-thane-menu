'use client';

import { useEffect, useRef, useState } from 'react';
import { recordTableScan, tableFromQrText } from '@/lib/tableScan';

type ScanState = 'starting' | 'scanning' | 'denied' | 'unavailable' | 'found';

interface BarcodeDetectorLike {
  detect(source: CanvasImageSource): Promise<{ rawValue: string }[]>;
}

const SCAN_EVERY_MS = 250;

/**
 * In-app QR scanner for the table codes. Uses the browser's built-in
 * BarcodeDetector where it exists (Android Chrome) and the jsQR decoder
 * otherwise (iPhone). On a valid table code it opens that table's menu.
 */
export function TableQrScanner() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [state, setState] = useState<ScanState>('starting');
  const [hint, setHint] = useState<string | null>(null);

  useEffect(() => {
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let stopped = false;
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });

    function stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
    }

    async function start() {
      if (!navigator.mediaDevices?.getUserMedia) {
        setState('unavailable');
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
      } catch (err) {
        const name = (err as { name?: string } | null)?.name;
        setState(name === 'NotAllowedError' || name === 'SecurityError' ? 'denied' : 'unavailable');
        return;
      }
      if (stopped) return stop();
      const video = videoRef.current;
      if (!video) return stop();
      video.srcObject = stream;
      await video.play().catch(() => {});
      setState('scanning');

      const DetectorCtor = (window as unknown as { BarcodeDetector?: new (o: { formats: string[] }) => BarcodeDetectorLike })
        .BarcodeDetector;
      const detector = DetectorCtor ? new DetectorCtor({ formats: ['qr_code'] }) : null;
      const jsQR = detector ? null : (await import('jsqr')).default;

      async function readFrame(): Promise<string | null> {
        if (!video || video.readyState < 2) return null;
        if (detector) {
          const codes = await detector.detect(video).catch(() => []);
          return codes[0]?.rawValue ?? null;
        }
        if (!ctx || !jsQR) return null;
        // Decode a downscaled frame: plenty for a table QR, and fast.
        const scale = Math.min(1, 640 / Math.max(video.videoWidth, video.videoHeight));
        canvas.width = Math.round(video.videoWidth * scale);
        canvas.height = Math.round(video.videoHeight * scale);
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
        return jsQR(image.data, image.width, image.height, { inversionAttempts: 'dontInvert' })?.data ?? null;
      }

      async function tick() {
        if (stopped) return;
        const text = await readFrame();
        if (text) {
          const table = tableFromQrText(text);
          if (table) {
            setState('found');
            stop();
            recordTableScan(table);
            window.location.replace(`/order?table=${encodeURIComponent(table)}`);
            return;
          }
          setHint('That is not a Mitron table QR. Scan the code on your table.');
        }
        timer = setTimeout(tick, SCAN_EVERY_MS);
      }
      tick();
    }

    start();
    return stop;
  }, []);

  return (
    <div className="flex min-h-screen flex-col items-center bg-[#09090b] px-5 pt-10 pb-8 text-center">
      <h1 className="display text-3xl tracking-wider text-white">SCAN YOUR TABLE</h1>
      <p className="mt-2 max-w-xs text-sm text-zinc-400">
        Point the camera at the QR code on your table to open the menu for that table.
      </p>

      <div className="relative mt-6 aspect-square w-full max-w-sm overflow-hidden rounded-3xl border border-white/10 bg-black shadow-2xl">
        <video ref={videoRef} playsInline muted className="h-full w-full object-cover" />
        {state === 'scanning' ? (
          <div className="pointer-events-none absolute inset-[15%] rounded-2xl border-4 border-[#ff6830]/80 shadow-[0_0_0_9999px_rgba(0,0,0,0.35)]" />
        ) : null}
        {state === 'starting' ? (
          <p className="absolute inset-0 flex items-center justify-center text-sm text-zinc-400">Opening camera…</p>
        ) : null}
        {state === 'found' ? (
          <p className="absolute inset-0 flex items-center justify-center bg-black/70 text-sm font-bold text-emerald-300">
            Table found — opening menu…
          </p>
        ) : null}
      </div>

      {hint && state === 'scanning' ? <p className="mt-4 text-xs font-semibold text-amber-300">{hint}</p> : null}

      {state === 'denied' ? (
        <div className="mt-5 max-w-sm space-y-2 rounded-2xl border border-amber-400/30 bg-amber-950/20 p-4 text-sm text-amber-100">
          <p className="font-bold">Camera access is blocked.</p>
          <p className="text-xs text-amber-100/80">
            Allow the camera for this app in your phone&apos;s Settings, then tap Try again. Or scan the table&apos;s QR with your
            phone&apos;s camera app.
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-1 rounded-xl bg-[#ff6830] px-4 py-2 text-xs font-bold text-black"
          >
            Try again
          </button>
        </div>
      ) : null}
      {state === 'unavailable' ? (
        <p className="mt-5 max-w-sm text-sm text-amber-200">
          This phone can&apos;t open the camera here. Scan the QR on your table with your phone&apos;s camera app instead.
        </p>
      ) : null}
    </div>
  );
}
