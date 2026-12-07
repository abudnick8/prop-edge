import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";

import type { RequestHandler } from "express";

const JWT_SECRET = process.env.JWT_SECRET?.trim() ? process.env.JWT_SECRET : undefined;
if (!JWT_SECRET) console.error("[Auth] JWT_SECRET missing; sign-in disabled.");
else if (JWT_SECRET.length < 32) console.warn("[Auth] Use a random JWT_SECRET of at least 32 characters.");

export const requireSigningKey: RequestHandler = (_req, res, next) => {
  if (!JWT_SECRET) {
    res.status(503).json({ error: "Sign-in temporarily unavailable" });
    return;
  }
  next();
};
const JWT_EXPIRES = "30d";
const BCRYPT_ROUNDS = 10;

// ── JWT ──────────────────────────────────────────────────────────────────────

export interface JWTPayload {
  userId: number;
  email: string;
  tier: string | null;
  isOwner: boolean;
}

export function signJWT(payload: JWTPayload): string {
  if (!JWT_SECRET) throw new Error("Sign-in temporarily unavailable");
  return jwt.sign(payload, JWT_SECRET, { expiresIn: JWT_EXPIRES });
}

export function verifyJWT(token: string): JWTPayload | null {
  if (!JWT_SECRET) return null;
  try {
    return jwt.verify(token, JWT_SECRET) as JWTPayload;
  } catch {
    return null;
  }
}

// ── PIN hashing ───────────────────────────────────────────────────────────────

export async function hashPIN(pin: string): Promise<string> {
  return bcrypt.hash(pin.toUpperCase(), BCRYPT_ROUNDS);
}

export async function checkPIN(pin: string, hash: string): Promise<boolean> {
  return bcrypt.compare(pin.toUpperCase(), hash);
}

// ── PIN validation ────────────────────────────────────────────────────────────

export function isValidPIN(pin: string): boolean {
  // 4 characters, alphanumeric only
  return /^[A-Za-z0-9]{4}$/.test(pin);
}

export function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}
