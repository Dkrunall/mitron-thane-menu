'use client';

import { throwIfActionError } from '@/lib/actions/errors';
import { useEffect, useState, useTransition } from 'react';
import { unstable_rethrow } from 'next/navigation';
import { signIn } from '@/lib/actions/auth';
import { WarningIcon } from '@/components/icons';
import { forgetThisDevice } from '@/lib/push/staffDevice';

export function LoginForm() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  // Whoever used this phone before (signed out, or their session ran out)
  // stops getting staff alerts here; the next person turns them on again.
  useEffect(() => {
    void forgetThisDevice();
  }, []);

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    startTransition(async () => {
      try {
        throwIfActionError(await signIn(email, password));
      } catch (err) {
        unstable_rethrow(err);
        setError(err instanceof Error && err.message ? err.message : 'Something went wrong. Please try again.');
      }
    });
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div>
        <label htmlFor="email" className="mb-1.5 block text-xs font-semibold text-zinc-300">
          Email Address
        </label>
        <input
          id="email"
          type="email"
          autoComplete="username"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="admin@mitronthane.example"
          className="w-full rounded-xl border border-white/10 bg-black/60 px-4 py-3 text-sm text-zinc-100 placeholder-zinc-500 outline-none focus:border-[#ff8a3d] focus:ring-1 focus:ring-[#ff8a3d]/40 transition-all"
        />
      </div>
      <div>
        <label htmlFor="password" className="mb-1.5 block text-xs font-semibold text-zinc-300">
          Password
        </label>
        <input
          id="password"
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="••••••••"
          className="w-full rounded-xl border border-white/10 bg-black/60 px-4 py-3 text-sm text-zinc-100 placeholder-zinc-500 outline-none focus:border-[#ff8a3d] focus:ring-1 focus:ring-[#ff8a3d]/40 transition-all"
        />
      </div>

      {error ? (
        <div className="flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-950/40 p-3 text-xs font-medium text-rose-300">
          <WarningIcon className="h-4 w-4 shrink-0" />
          {error}
        </div>
      ) : null}

      <button
        type="submit"
        disabled={isPending}
        className="w-full rounded-xl py-3.5 text-center text-sm font-extrabold text-zinc-950 bg-[linear-gradient(90deg,#ff6830_0%,#ef3b50_55%,#db2777_100%)] shadow-[0_8px_24px_rgba(239,59,80,0.35)] hover:brightness-105 active:scale-[0.98] disabled:opacity-60 transition-all cursor-pointer"
      >
        {isPending ? (
          <span className="flex items-center justify-center gap-2">
            <span className="h-4 w-4 rounded-full border-2 border-black border-t-transparent animate-spin" />
            Authenticating...
          </span>
        ) : (
          'Sign In to Dashboard'
        )}
      </button>
    </form>
  );
}

