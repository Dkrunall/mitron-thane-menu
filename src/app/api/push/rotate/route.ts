import { createClient } from '@/lib/supabase/server';

// The service worker calls this when the browser replaces this device's
// push address ('pushsubscriptionchange'), so staff and guest alerts keep
// arriving. The old address is a secret only this device knows, which is
// what makes the move safe (rotate_push_endpoint, 0025).

interface Body {
  oldEndpoint?: unknown;
  subscription?: { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
}

const isHttpsUrl = (v: unknown): v is string => typeof v === 'string' && v.startsWith('https://') && v.length <= 1000;

export async function POST(request: Request) {
  let body: Body;
  try {
    body = (await request.json()) as Body;
  } catch {
    return Response.json({ error: 'bad request' }, { status: 400 });
  }
  const sub = body.subscription;
  if (
    !isHttpsUrl(body.oldEndpoint) ||
    !isHttpsUrl(sub?.endpoint) ||
    typeof sub?.keys?.p256dh !== 'string' ||
    typeof sub?.keys?.auth !== 'string'
  ) {
    return Response.json({ error: 'bad request' }, { status: 400 });
  }

  const supabase = await createClient();
  const { error } = await supabase.rpc('rotate_push_endpoint', {
    p_old_endpoint: body.oldEndpoint,
    p_new_endpoint: sub.endpoint,
    p_p256dh: sub.keys.p256dh,
    p_auth: sub.keys.auth,
  });
  if (error) {
    console.error('[push] rotate failed:', error.message);
    return Response.json({ error: 'failed' }, { status: 400 });
  }
  return Response.json({ ok: true });
}
