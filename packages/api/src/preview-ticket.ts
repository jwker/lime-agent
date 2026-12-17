import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const PREVIEW_TICKET_TTL_SECONDS = 30 * 60;
export const PREVIEW_COOKIE_NAME = "lime_preview";

interface PreviewTicketPayload {
  agentId: string;
  exp: number;
  nonce: string;
}

export interface IssuedPreviewTicket {
  ticket: string;
  expiresAt: number;
}

export type PreviewTicketVerification =
  | { ok: true; agentId: string }
  | { ok: false; reason: "invalid" | "mismatch" };

function sign(secret: string, encodedPayload: string): string {
  return createHmac("sha256", secret).update(encodedPayload).digest("base64url");
}

function safeEqual(left: string, right: string): boolean {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  if (leftBuffer.length !== rightBuffer.length) return false;
  return timingSafeEqual(leftBuffer, rightBuffer);
}

export function previewCookiePath(agentId: string): string {
  return `/api/agents/${encodeURIComponent(agentId)}/workspace/preview/`;
}

export function isPreviewResourcePath(pathname: string): boolean {
  return /^\/api\/agents\/[^/]+\/workspace\/preview\//.test(pathname);
}

export function issuePreviewTicket(
  secret: string,
  agentId: string,
  now: number = Date.now(),
): IssuedPreviewTicket {
  const expiresAt = now + PREVIEW_TICKET_TTL_SECONDS * 1000;
  const payload: PreviewTicketPayload = {
    agentId,
    exp: expiresAt,
    nonce: randomBytes(16).toString("base64url"),
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload), "utf8").toString(
    "base64url",
  );
  return {
    ticket: `${encodedPayload}.${sign(secret, encodedPayload)}`,
    expiresAt,
  };
}

export function verifyPreviewTicket(
  secret: string,
  ticket: string,
  agentId: string,
  now: number = Date.now(),
): PreviewTicketVerification {
  const separator = ticket.indexOf(".");
  if (separator <= 0 || separator === ticket.length - 1) {
    return { ok: false, reason: "invalid" };
  }
  const encodedPayload = ticket.slice(0, separator);
  const signature = ticket.slice(separator + 1);
  if (!safeEqual(signature, sign(secret, encodedPayload))) {
    return { ok: false, reason: "invalid" };
  }

  let payload: unknown;
  try {
    payload = JSON.parse(
      Buffer.from(encodedPayload, "base64url").toString("utf8"),
    );
  } catch {
    return { ok: false, reason: "invalid" };
  }
  if (
    typeof payload !== "object" ||
    payload === null ||
    typeof (payload as PreviewTicketPayload).agentId !== "string" ||
    typeof (payload as PreviewTicketPayload).exp !== "number" ||
    typeof (payload as PreviewTicketPayload).nonce !== "string"
  ) {
    return { ok: false, reason: "invalid" };
  }
  const parsed = payload as PreviewTicketPayload;
  if (parsed.exp <= now) {
    return { ok: false, reason: "invalid" };
  }
  if (parsed.agentId !== agentId) {
    return { ok: false, reason: "mismatch" };
  }
  return { ok: true, agentId: parsed.agentId };
}

export function buildPreviewCookie(ticket: string, agentId: string): string {
  return [
    `${PREVIEW_COOKIE_NAME}=${ticket}`,
    `Path=${previewCookiePath(agentId)}`,
    "HttpOnly",
    "SameSite=Strict",
    `Max-Age=${PREVIEW_TICKET_TTL_SECONDS}`,
  ].join("; ");
}

export function readPreviewTicketCookie(
  cookieHeader: string | undefined,
): string | undefined {
  if (cookieHeader === undefined) return undefined;
  for (const part of cookieHeader.split(";")) {
    const separator = part.indexOf("=");
    if (separator <= 0) continue;
    if (part.slice(0, separator).trim() !== PREVIEW_COOKIE_NAME) continue;
    const value = part.slice(separator + 1).trim();
    if (value.length === 0) return undefined;
    try {
      return decodeURIComponent(value);
    } catch {
      return undefined;
    }
  }
  return undefined;
}
