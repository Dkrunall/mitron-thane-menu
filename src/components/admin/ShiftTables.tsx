'use client';

import { useCallback, useEffect, useState, useTransition } from 'react';
import Link from 'next/link';
import { createClient } from '@/lib/supabase/client';
import { clearMyTables, setTableCaptain } from '@/lib/actions/captainTables';
import { fetchTodaysAssignments, type TableAssignment } from '@/lib/data/captainTables';
import { groupTablesBySection } from '@/lib/tableSections';
import { useRefetchOnFocus } from '@/lib/useRefetchOnFocus';
import { WarningIcon } from '@/components/icons';
import type { AdminTable } from '@/lib/data/adminTables';
import type { AdminRole } from '@/types/database';

interface Captain {
  id: string;
  name: string;
}

export function ShiftTables({
  viewer,
  tables,
  assignments: initialAssignments,
  captains,
}: {
  viewer: { id: string; role: AdminRole };
  tables: AdminTable[];
  assignments: TableAssignment[];
  captains: Captain[];
}) {
  const isManager = viewer.role === 'manager';
  const [assignments, setAssignments] = useState(initialAssignments);
  // Manager: whose tables a tap assigns. Captain: always themselves.
  const [selectedCaptainId, setSelectedCaptainId] = useState<string | null>(isManager ? (captains[0]?.id ?? null) : viewer.id);
  const [pendingTableId, setPendingTableId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const refetch = useCallback(async () => {
    try {
      setAssignments(await fetchTodaysAssignments(createClient()));
    } catch (err) {
      console.error('Failed to refresh table picks:', err);
    }
  }, []);

  // Another captain (or a manager) changing picks shows up here live.
  useEffect(() => {
    const supabase = createClient();
    const channel = supabase
      .channel('captain-tables')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'captain_tables' }, () => {
        refetch();
      })
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [refetch]);
  useRefetchOnFocus(refetch);

  const byTableId = new Map(assignments.map((a) => [a.tableId, a]));
  const myTables = assignments.filter((a) => a.captainId === viewer.id);
  const sections = groupTablesBySection(tables);

  function save(tableId: string, captainId: string | null) {
    setError(null);
    setPendingTableId(tableId);
    startTransition(async () => {
      try {
        const { error: actionError } = await setTableCaptain(tableId, captainId);
        if (actionError) setError(actionError);
        await refetch();
      } catch {
        setError('Could not save. Check your connection and try again.');
      } finally {
        setPendingTableId(null);
      }
    });
  }

  function handleTap(table: AdminTable) {
    const current = byTableId.get(table.id);
    if (!selectedCaptainId) return;
    if (current?.captainId === selectedCaptainId) {
      save(table.id, null);
    } else if (current && !isManager) {
      setError(`${table.tableNumber} is with ${current.captainName} today. Ask a manager to move it.`);
    } else {
      save(table.id, selectedCaptainId);
    }
  }

  function handleClearMine() {
    setError(null);
    startTransition(async () => {
      const { error: actionError } = await clearMyTables();
      if (actionError) setError(actionError);
      await refetch();
    });
  }

  if (isManager && captains.length === 0) {
    return (
      <div className="rounded-2xl border border-white/10 bg-[#121215] p-6 text-sm text-zinc-300">
        No captains yet. Add your captains on the{' '}
        <Link href="/admin/staff" className="font-bold text-[#ff8a3d] underline">
          Staff
        </Link>{' '}
        page, then they can pick their tables here.
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {error ? (
        <div role="alert" className="flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-950/40 p-3 text-xs font-medium text-rose-300">
          <WarningIcon className="h-4 w-4 shrink-0" />
          {error}
        </div>
      ) : null}

      {isManager ? (
        <div className="space-y-2 rounded-2xl border border-white/10 bg-[#121215] p-4">
          <p className="text-xs font-semibold text-zinc-300">Tap a captain, then tap tables to give them to that captain (tap again to free it).</p>
          <div className="flex flex-wrap gap-2">
            {captains.map((c) => {
              const count = assignments.filter((a) => a.captainId === c.id).length;
              const selected = selectedCaptainId === c.id;
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setSelectedCaptainId(c.id)}
                  className={`rounded-xl border px-3.5 py-2 text-xs font-bold transition-all active:scale-95 ${
                    selected
                      ? 'border-[#ff6830]/60 bg-[#ff6830]/15 text-[#ff8a3d]'
                      : 'border-white/10 bg-black/40 text-zinc-300 hover:text-white'
                  }`}
                >
                  {c.name} · {count}
                </button>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/10 bg-[#121215] p-4">
          <p className="text-sm text-zinc-200">
            {myTables.length === 0 ? (
              <span className="text-amber-300">You haven&apos;t picked any tables today.</span>
            ) : (
              <>
                Your tables: <span className="font-bold text-[#ff8a3d]">{myTables.map((a) => a.tableNumber).join(', ')}</span>
              </>
            )}
          </p>
          {myTables.length > 0 ? (
            <button
              type="button"
              onClick={handleClearMine}
              disabled={isPending}
              className="rounded-xl border border-white/10 bg-white/[0.05] px-3 py-1.5 text-xs font-bold text-zinc-300 hover:text-white disabled:opacity-60"
            >
              Clear my tables
            </button>
          ) : null}
        </div>
      )}

      {sections.map(({ section, tables: sectionTables }) => (
        <div key={section} className="space-y-2.5">
          <h2 className="text-xs font-bold tracking-widest text-zinc-400 uppercase">{section}</h2>
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-5 lg:grid-cols-8">
            {sectionTables.map((table) => {
              const owner = byTableId.get(table.id);
              const isSelectedOwner = owner?.captainId === selectedCaptainId;
              const saving = pendingTableId === table.id;
              return (
                <button
                  key={table.id}
                  type="button"
                  onClick={() => handleTap(table)}
                  disabled={saving}
                  className={`flex min-h-16 flex-col items-center justify-center rounded-xl border px-2 py-2 text-center transition-all active:scale-95 disabled:opacity-60 ${
                    isSelectedOwner
                      ? 'border-[#ff6830]/70 bg-[#ff6830]/20 text-white shadow-[0_0_12px_rgba(230,64,26,0.25)]'
                      : owner
                      ? `border-sky-500/30 bg-sky-500/10 text-zinc-300 ${isManager ? '' : 'opacity-50'}`
                      : 'border-white/10 bg-[#121215] text-zinc-200 hover:border-white/25'
                  }`}
                >
                  <span className="text-sm font-black">{table.tableNumber}</span>
                  <span className="mt-0.5 text-[10px] font-semibold leading-tight text-zinc-400">
                    {saving
                      ? 'Saving…'
                      : owner
                      ? isSelectedOwner && !isManager
                        ? 'Mine'
                        : owner.captainName
                      : 'Free'}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}
