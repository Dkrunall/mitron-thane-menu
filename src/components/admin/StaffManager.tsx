'use client';

import { useState, useTransition } from 'react';
import { addStaff, removeStaff, setStaffPassword } from '@/lib/actions/staff';
import { WarningIcon } from '@/components/icons';
import type { AdminRole } from '@/types/database';

interface StaffMember {
  id: string;
  email: string;
  role: AdminRole;
  name: string;
}

const ROLE_LABEL: Record<AdminRole, string> = { manager: 'Manager', captain: 'Captain', kitchen: 'Kitchen' };

const inputClass =
  'w-full rounded-xl border border-white/10 bg-black/60 px-3.5 py-2 text-sm font-bold text-zinc-100 outline-none focus:border-[#ff8a3d] focus:ring-1 focus:ring-[#ff8a3d]/40 transition-all';

function StaffRow({ member, isMe, onError }: { member: StaffMember; isMe: boolean; onError: (m: string | null) => void }) {
  const [mode, setMode] = useState<'idle' | 'password' | 'remove'>('idle');
  const [password, setPassword] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function handleSetPassword(e: React.FormEvent) {
    e.preventDefault();
    onError(null);
    startTransition(async () => {
      const { error } = await setStaffPassword(member.id, password);
      if (error) return onError(error);
      setPassword('');
      setMode('idle');
      setNotice('Password changed.');
    });
  }

  function handleRemove() {
    onError(null);
    startTransition(async () => {
      const { error } = await removeStaff(member.id);
      if (error) onError(error);
    });
  }

  return (
    <div className="space-y-2 rounded-xl border border-white/10 bg-[#121215] p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-bold text-zinc-100">
            {member.name} {isMe ? <span className="text-xs font-medium text-zinc-500">(you)</span> : null}
          </p>
          <p className="truncate text-xs text-zinc-400">{member.email}</p>
        </div>
        <div className="flex items-center gap-2">
          <span className="rounded-full border border-white/10 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-zinc-300">
            {ROLE_LABEL[member.role]}
          </span>
          <button
            type="button"
            onClick={() => setMode(mode === 'password' ? 'idle' : 'password')}
            className="rounded-lg border border-white/10 px-2.5 py-1 text-xs font-semibold text-zinc-300 hover:text-white"
          >
            Change password
          </button>
          {!isMe ? (
            <button
              type="button"
              onClick={() => setMode(mode === 'remove' ? 'idle' : 'remove')}
              className="rounded-lg border border-rose-500/30 px-2.5 py-1 text-xs font-semibold text-rose-300 hover:text-rose-200"
            >
              Remove
            </button>
          ) : null}
        </div>
      </div>

      {mode === 'password' ? (
        <form onSubmit={handleSetPassword} className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="New password (8+ characters)"
            autoComplete="new-password"
            className={`${inputClass} max-w-xs`}
          />
          <button type="submit" disabled={isPending} className="gold-gradient-btn rounded-xl px-3.5 py-2 text-xs font-bold disabled:opacity-60">
            {isPending ? 'Saving…' : 'Save password'}
          </button>
        </form>
      ) : null}

      {mode === 'remove' ? (
        <div className="flex flex-wrap items-center gap-2 text-xs text-rose-200">
          Remove {member.name}&apos;s login? They will be signed out and stop getting alerts.
          <button
            type="button"
            onClick={handleRemove}
            disabled={isPending}
            className="rounded-lg bg-rose-600 px-3 py-1.5 font-bold text-white disabled:opacity-60"
          >
            {isPending ? 'Removing…' : 'Yes, remove'}
          </button>
          <button type="button" onClick={() => setMode('idle')} className="font-semibold text-zinc-300">
            Cancel
          </button>
        </div>
      ) : null}

      {notice ? <p className="text-xs text-emerald-400">{notice}</p> : null}
    </div>
  );
}

export function StaffManager({ staff, myId }: { staff: StaffMember[]; myId: string }) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<AdminRole>('captain');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    startTransition(async () => {
      const { error: actionError } = await addStaff({ name, email, password, role });
      if (actionError) return setError(actionError);
      setNotice(`${name.trim()} can now sign in with ${email.trim().toLowerCase()} and the password you set.`);
      setName('');
      setEmail('');
      setPassword('');
    });
  }

  return (
    <div className="space-y-6">
      <form onSubmit={handleAdd} className="space-y-3 rounded-2xl border border-white/10 bg-[#121215] p-4 sm:p-5 shadow-xl">
        <h2 className="text-sm font-bold text-zinc-100">Add staff login</h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name (e.g. Ravi)" className={inputClass} />
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="Email (used to sign in)"
            autoComplete="off"
            className={inputClass}
          />
          <input
            type="text"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Password (8+ characters)"
            autoComplete="new-password"
            className={inputClass}
          />
          <select value={role} onChange={(e) => setRole(e.target.value as AdminRole)} className={inputClass}>
            <option value="captain">Captain</option>
            <option value="kitchen">Kitchen</option>
            <option value="manager">Manager</option>
          </select>
        </div>
        <button type="submit" disabled={isPending} className="gold-gradient-btn rounded-xl px-4 py-2 text-sm font-bold disabled:opacity-60">
          {isPending ? 'Adding…' : 'Add login'}
        </button>
        {notice ? <p className="text-xs text-emerald-400">{notice}</p> : null}
      </form>

      {error ? (
        <div role="alert" className="flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-950/40 p-3 text-xs font-medium text-rose-300">
          <WarningIcon className="h-4 w-4 shrink-0" />
          {error}
        </div>
      ) : null}

      <div className="space-y-2.5">
        {staff.map((member) => (
          <StaffRow key={member.id} member={member} isMe={member.id === myId} onError={setError} />
        ))}
      </div>
    </div>
  );
}
