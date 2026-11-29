import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { createAdminClient } from "@/lib/db/client";
import {
  ADMIN_COOKIE_NAME,
  verifySessionToken,
  type AdminSessionPayload,
} from "@/lib/session";

export interface AdminSession {
  user: {
    id: string;
    email?: string | null;
  };
  profile: {
    id: string;
    email: string | null;
    display_name: string | null;
    role: string;
  };
}

async function readSession(): Promise<AdminSession | null> {
  const cookieStore = await cookies();
  const payload: AdminSessionPayload | null = await verifySessionToken(
    cookieStore.get(ADMIN_COOKIE_NAME)?.value,
  );
  if (!payload) return null;

  const admin = createAdminClient();
  const { data } = await admin
    .from("profiles")
    .select("id, email, display_name, role")
    .eq("id", payload.sub)
    .maybeSingle();

  const profile = data as {
    id: string;
    email: string | null;
    display_name: string | null;
    role: string;
  } | null;
  if (!profile || profile.role !== "admin") return null;

  return {
    user: { id: String(profile.id), email: payload.email || profile.email },
    profile: {
      id: String(profile.id),
      email: profile.email,
      display_name: profile.display_name,
      role: profile.role,
    },
  };
}

export async function getAdminSession(): Promise<AdminSession | null> {
  return readSession();
}

export async function requireAdmin(): Promise<AdminSession> {
  const session = await readSession();
  if (!session) redirect("/admin/login?error=auth");
  return session;
}
