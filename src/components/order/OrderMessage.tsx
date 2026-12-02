import Link from 'next/link';

/** Full-page friendly message for invalid/missing table states. */
export function OrderMessage({ title, body, showScan = false }: { title: string; body: string; showScan?: boolean }) {
  return (
    <div className="mx-auto flex min-h-full w-full max-w-lg flex-col items-center justify-center gap-3 px-6 text-center">
      <h1 className="text-xl font-bold">{title}</h1>
      <p className="text-muted">{body}</p>
      {showScan ? (
        <Link href="/scan" className="mt-2 rounded-2xl bg-[#ff6830] px-6 py-3 text-sm font-extrabold text-black">
          Scan table QR
        </Link>
      ) : null}
    </div>
  );
}
