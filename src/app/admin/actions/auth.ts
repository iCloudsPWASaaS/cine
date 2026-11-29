"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { createAdminClient } from "@/lib/db/client";
import {
  ADMIN_COOKIE_MAX_AGE,
  ADMIN_COOKIE_NAME,
  signSessionToken,
} from "@/lib/session";

export interface LoginState {
  error?: string;
}

export async function loginAction(
  _previous: LoginState,
  formData: FormData,
): Promise<LoginState> {
  const email = String(formData.get("email") || "").trim();
  const password = String(formData.get("password") || "");

  if (!email || !password) {
    return { error: "Email and password are required." };
  }

  const expectedEmail = process.env.ADMIN_EMAIL;
  const expectedPassword = process.env.ADMIN_PASSWORD;
  if (!expectedEmail || !expectedPassword) {
    return { error: "Admin credentials are not configured." };
  }
  if (
    email.toLowerCase() !== expectedEmail.toLowerCase() ||
    password !== expectedPassword
  ) {
    return { error: "Invalid email or password." };
  }

  const admin = createAdminClient();
  const { data } = await admin
    .from("profiles")
    .select("id, email, display_name, role")
    .eq("email", email)
    .maybeSingle();

  const profile = data as {
    id: string;
    email: string | null;
    display_name: string | null;
    role: string;
  } | null;
  if (!profile || profile.role !== "admin") {
    return { error: "This account does not have admin access." };
  }

  const token = await signSessionToken({
    sub: String(profile.id),
    email: profile.email || email,
    exp: Date.now() + ADMIN_COOKIE_MAX_AGE * 1000,
  });
  const cookieStore = await cookies();
  cookieStore.set(ADMIN_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: ADMIN_COOKIE_MAX_AGE,
  });

  redirect("/admin");
}

export async function logoutAction() {
  const cookieStore = await cookies();
  cookieStore.delete(ADMIN_COOKIE_NAME);
  redirect("/admin/login");
}
