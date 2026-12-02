'use server';

import { revalidatePath } from 'next/cache';
import { createServiceClient } from '@/lib/supabase/service';
import { requireManager } from '@/lib/actions/requireManager';
import { ActionError, toActionResult, type ActionResult } from '@/lib/actions/errors';
import type { AdminRole } from '@/types/database';

const GENERIC_FAILURE_MESSAGE = 'Something went wrong. Please try again.';
const ROLES: AdminRole[] = ['captain', 'kitchen', 'manager'];
const MIN_PASSWORD_LENGTH = 8;

// Creating/removing logins needs Supabase's admin API, i.e. the service
// role key — the same server-only key staff push alerts already use.
function serviceClientOrThrow() {
  const service = createServiceClient();
  if (!service) throw new ActionError('Staff logins can’t be managed yet: SUPABASE_SERVICE_ROLE_KEY is missing on the server.');
  return service;
}

function checkPassword(password: string) {
  if (password.length < MIN_PASSWORD_LENGTH) throw new ActionError(`Password must be at least ${MIN_PASSWORD_LENGTH} characters.`);
}

export interface NewStaffInput {
  name: string;
  email: string;
  password: string;
  role: AdminRole;
}

/** Manager → Staff: creates a login (captain, kitchen or manager). */
export async function addStaff(input: NewStaffInput): Promise<ActionResult> {
  return toActionResult(
    async () => {
      await requireManager();
      const name = input.name.trim();
      const email = input.email.trim().toLowerCase();
      if (!name) throw new ActionError('Enter a name.');
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ActionError('Enter a valid email address.');
      checkPassword(input.password);
      if (!ROLES.includes(input.role)) throw new ActionError('Choose a role.');

      const service = serviceClientOrThrow();
      const { data: created, error: createError } = await service.auth.admin.createUser({
        email,
        password: input.password,
        email_confirm: true,
      });
      if (createError) {
        if (createError.code === 'email_exists' || createError.status === 422) {
          throw new ActionError('That email already has a login.');
        }
        throw createError;
      }

      const { error: insertError } = await service
        .from('admin_users')
        .insert({ id: created.user.id, email, role: input.role, name });
      if (insertError) {
        // Don't leave a login behind that can't use the admin.
        await service.auth.admin.deleteUser(created.user.id);
        throw insertError;
      }
      revalidatePath('/admin/staff');
    },
    GENERIC_FAILURE_MESSAGE,
    'addStaff'
  );
}

/** Removes a staff login entirely (their table picks and phone alerts go with it). */
export async function removeStaff(id: string): Promise<ActionResult> {
  return toActionResult(
    async () => {
      const manager = await requireManager();
      if (id === manager.id) throw new ActionError('You can’t remove your own login.');
      const service = serviceClientOrThrow();
      const { error } = await service.auth.admin.deleteUser(id);
      if (error) throw error;
      revalidatePath('/admin/staff');
      revalidatePath('/admin/shift');
    },
    GENERIC_FAILURE_MESSAGE,
    'removeStaff'
  );
}

/** Sets a new password for a staff member who forgot theirs. */
export async function setStaffPassword(id: string, password: string): Promise<ActionResult> {
  return toActionResult(
    async () => {
      await requireManager();
      checkPassword(password);
      const service = serviceClientOrThrow();
      const { error } = await service.auth.admin.updateUserById(id, { password });
      if (error) throw error;
    },
    GENERIC_FAILURE_MESSAGE,
    'setStaffPassword'
  );
}
