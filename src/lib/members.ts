/**
 * Team members — the people who can log into the dashboard.
 *
 * A member = one auth user + their profile row (db/033). Reads merge profiles
 * (name + role + active) with auth.users (email + last sign-in) via the
 * service-role client, since auth.users is not anon-readable. Mutations
 * (invite, role/active change) also need service role and are owner-gated at
 * the route layer.
 *
 * Everything degrades to empty / a typed error when the service-role env is
 * absent or db/033 isn't applied yet.
 */
import { getSupabaseAdminClient } from "@/lib/supabase/admin";

export type MemberRole = "owner" | "worker";

export type Member = {
  userId: string;
  email: string | null;
  displayName: string | null;
  role: MemberRole;
  active: boolean;
  createdAt: string | null;
  lastSignInAt: string | null;
};

type ProfileRow = {
  user_id: string;
  display_name: string | null;
  role: string | null;
  active: boolean | null;
  created_at: string | null;
};

/** All members, owners first then by name. Empty when unconfigured. */
export async function getMembers(): Promise<Member[]> {
  const admin = getSupabaseAdminClient();
  if (!admin) return [];

  const { data: profiles, error } = await admin
    .from("profiles")
    .select("user_id, display_name, role, active, created_at");
  if (error) {
    console.error("getMembers profiles failed:", error.message);
    return [];
  }

  // email + last_sign_in come from auth.users (admin only).
  const emails = new Map<string, { email: string | null; lastSignInAt: string | null }>();
  try {
    const { data, error: listErr } = await admin.auth.admin.listUsers({ page: 1, perPage: 200 });
    if (listErr) console.error("getMembers listUsers failed:", listErr.message);
    else
      for (const u of data.users) {
        emails.set(u.id, { email: u.email ?? null, lastSignInAt: u.last_sign_in_at ?? null });
      }
  } catch (e) {
    console.error("getMembers listUsers threw:", (e as Error).message);
  }

  const members: Member[] = ((profiles ?? []) as ProfileRow[]).map((p) => ({
    userId: p.user_id,
    email: emails.get(p.user_id)?.email ?? null,
    displayName: p.display_name,
    role: p.role === "owner" ? "owner" : "worker",
    active: p.active !== false,
    createdAt: p.created_at,
    lastSignInAt: emails.get(p.user_id)?.lastSignInAt ?? null,
  }));

  members.sort((a, b) => {
    if (a.role !== b.role) return a.role === "owner" ? -1 : 1;
    return (a.displayName ?? a.email ?? "").localeCompare(b.displayName ?? b.email ?? "", "bg");
  });
  return members;
}

export type CreateMemberInput = {
  email: string;
  password: string;
  displayName: string;
  role: MemberRole;
};

export type CreateMemberResult =
  | { ok: true; userId: string }
  | { ok: false; status: number; error: string };

/**
 * Create a worker/owner with a temporary password they can change later.
 * email_confirm:true so they can sign in immediately (no email round-trip).
 * The handle_new_user trigger creates the profile; we then set name + role.
 */
export async function createMember(input: CreateMemberInput): Promise<CreateMemberResult> {
  const admin = getSupabaseAdminClient();
  if (!admin) {
    return { ok: false, status: 503, error: "Управлението на екипа не е конфигурирано на сървъра." };
  }

  const { data, error } = await admin.auth.admin.createUser({
    email: input.email,
    password: input.password,
    email_confirm: true,
    user_metadata: { display_name: input.displayName },
  });
  if (error || !data.user) {
    const msg = error?.message ?? "Създаването на акаунт не успя.";
    // Supabase returns 422 for an already-registered email.
    const status = /registered|already/i.test(msg) ? 409 : 400;
    return {
      ok: false,
      status,
      error: status === 409 ? "Вече има акаунт с този имейл." : msg,
    };
  }

  // Set name + role on the auto-created profile (trigger defaulted it to worker).
  const { error: upErr } = await admin
    .from("profiles")
    .update({ display_name: input.displayName, role: input.role, active: true } as never)
    .eq("user_id", data.user.id);
  if (upErr) console.error("createMember profile update failed:", upErr.message);

  return { ok: true, userId: data.user.id };
}

export type UpdateMemberResult =
  | { ok: true }
  | { ok: false; status: number; error: string };

/** Change a member's role and/or active flag. */
export async function updateMember(
  userId: string,
  patch: { role?: MemberRole; active?: boolean },
): Promise<UpdateMemberResult> {
  const admin = getSupabaseAdminClient();
  if (!admin) {
    return { ok: false, status: 503, error: "Управлението на екипа не е конфигурирано на сървъра." };
  }
  const fields: Record<string, unknown> = {};
  if (patch.role) fields.role = patch.role;
  if (typeof patch.active === "boolean") fields.active = patch.active;
  if (Object.keys(fields).length === 0) {
    return { ok: false, status: 400, error: "Нищо за промяна." };
  }
  const { error } = await admin
    .from("profiles")
    .update(fields as never)
    .eq("user_id", userId);
  if (error) {
    console.error("updateMember failed:", error.message);
    return { ok: false, status: 500, error: "Промяната не успя." };
  }

  // A profiles.active flag alone does not stop a fresh sign-in — signInWithPassword
  // still succeeds. Gate the auth account too: ban on deactivate, lift on
  // reactivate. Combined with the getAuthUser/middleware active check (which
  // handles the still-valid-token window), this fully revokes access.
  if (typeof patch.active === "boolean") {
    const { error: banErr } = await admin.auth.admin.updateUserById(userId, {
      ban_duration: patch.active ? "none" : "876000h", // ~100 years; "none" lifts
    });
    if (banErr) {
      console.error("updateMember ban toggle failed:", banErr.message);
      return {
        ok: false,
        status: 500,
        error: patch.active
          ? "Профилът е активиран, но възстановяването на достъпа не успя."
          : "Профилът е спрян, но пълното отнемане на достъпа не успя.",
      };
    }
  }
  return { ok: true };
}
