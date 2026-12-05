// Mitron — background alert worker.
//
// Every few seconds asks the app to send alerts that are due: retries of
// failed sends, and anything the app could not send right away (for
// example after a restart). All sending logic lives in the app
// (/api/push/drain -> src/lib/push/queue.ts); this only keeps it moving.
//
// Run under PM2 on the server (see ecosystem.config.cjs):
//   pm2 start ecosystem.config.cjs && pm2 save
//
// Needs, in its environment:
//   PUSH_DRAIN_URL       e.g. https://thane.mitroncafe.in/api/push/drain
//   PUSH_WORKER_SECRET   same value as in the app's environment
//   PUSH_WORKER_INTERVAL_MS  optional, default 15000

const url = process.env.PUSH_DRAIN_URL;
const secret = process.env.PUSH_WORKER_SECRET;
const intervalMs = Math.max(5000, Number(process.env.PUSH_WORKER_INTERVAL_MS) || 15000);

if (!url || !secret) {
  console.error('[push-worker] PUSH_DRAIN_URL and PUSH_WORKER_SECRET must be set.');
  process.exit(1);
}

let stopping = false;
let failuresInARow = 0;

function log(level, message, extra) {
  const line = JSON.stringify({ t: new Date().toISOString(), level, message, ...extra });
  (level === 'error' ? console.error : console.log)(line);
}

async function tick() {
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${secret}` },
      signal: AbortSignal.timeout(55_000),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`HTTP ${res.status} ${body.error ?? ''}`.trim());
    failuresInARow = 0;
    if (body.jobs > 0 || body.pruned > 0) log('info', 'sent', body);
  } catch (err) {
    failuresInARow += 1;
    // Log the first failure and then every 20th, not every tick.
    if (failuresInARow === 1 || failuresInARow % 20 === 0) {
      log('error', 'drain failed', { error: String(err?.message ?? err), failuresInARow });
    }
  }
}

async function loop() {
  log('info', 'started', { url: new URL(url).origin, intervalMs });
  while (!stopping) {
    const started = Date.now();
    await tick();
    const wait = Math.max(1000, intervalMs - (Date.now() - started));
    await new Promise((resolve) => setTimeout(resolve, wait));
  }
  log('info', 'stopped');
  process.exit(0);
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    stopping = true;
  });
}

loop();
