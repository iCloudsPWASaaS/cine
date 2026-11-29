export const ADMIN_COOKIE_NAME = "cinewood-admin";
export const ADMIN_COOKIE_MAX_AGE = 60 * 60 * 24 * 7;

export interface AdminSessionPayload {
  sub: string;
  email: string;
  exp: number;
}

function sessionSecret(): string {
  return (
    process.env.ADMIN_SESSION_SECRET ||
    process.env.ADMIN_API_KEY ||
    process.env.ADMIN_PASSWORD ||
    "cinewood-local-session-secret"
  );
}

function encodeBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function decodeBase64Url(value: string): Uint8Array {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  ) as ArrayBuffer;
}

async function hmacKey(): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(sessionSecret()),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

export async function signSessionToken(
  payload: AdminSessionPayload,
): Promise<string> {
  const data = new TextEncoder().encode(JSON.stringify(payload));
  const signature = await crypto.subtle.sign(
    "HMAC",
    await hmacKey(),
    toArrayBuffer(data),
  );
  return `${encodeBase64Url(data)}.${encodeBase64Url(new Uint8Array(signature))}`;
}

export async function verifySessionToken(
  token: string | undefined,
): Promise<AdminSessionPayload | null> {
  if (!token) return null;
  const [encodedData, encodedSignature] = token.split(".");
  if (!encodedData || !encodedSignature) return null;
  try {
    const data = decodeBase64Url(encodedData);
    const signature = decodeBase64Url(encodedSignature);
    const valid = await crypto.subtle.verify(
      "HMAC",
      await hmacKey(),
      toArrayBuffer(signature),
      toArrayBuffer(data),
    );
    if (!valid) return null;
    const payload = JSON.parse(new TextDecoder().decode(data)) as AdminSessionPayload;
    if (!payload.sub || !payload.email || !payload.exp) return null;
    if (payload.exp < Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}
