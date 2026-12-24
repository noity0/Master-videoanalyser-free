import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { NextFunction, Request, Response } from 'express';

export interface AuthedUser {
  uid: string;
  isAdmin: boolean;
  name?: string;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthedUser;
    }
  }
}

export const GUEST_WORKSPACE_USER: AuthedUser = {
  uid: 'guest_workspace',
  isAdmin: true,
  name: 'VideoMind Workspace',
};

function loadFirebaseProjectId(): string | null {
  try {
    const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (!fs.existsSync(cfgPath)) return null;
    const raw = JSON.parse(fs.readFileSync(cfgPath, 'utf-8')) as { projectId?: string };
    if (!raw.projectId || raw.projectId === 'remixed-project-id') return null;
    return raw.projectId;
  } catch {
    return null;
  }
}

const projectId = loadFirebaseProjectId();

/**
 * Consistent single-workspace identity while sign-in is paused.
 * Prevents stale browser Firebase Auth tokens from splitting videos/chats
 * across different ownerIds.
 */
export function attachWorkspaceUser(req: Request, _res: Response, next: NextFunction): void {
  req.user = GUEST_WORKSPACE_USER;
  next();
}

export function isFirebaseConfigured(): boolean {
  return Boolean(projectId);
}

export function getFirebaseProjectId(): string | null {
  return projectId;
}

// Ephemeral HMAC key for short-lived private <video> stream tokens
const STREAM_SECRET = process.env.STREAM_TOKEN_SECRET || crypto.randomBytes(32).toString('hex');

export function createStreamToken(videoId: string, ownerId: string, ttlSeconds = 3600): string {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const payload = `${videoId}.${ownerId}.${exp}`;
  const sig = crypto.createHmac('sha256', STREAM_SECRET).update(payload).digest('base64url');
  return `${exp}.${sig}`;
}

export function verifyStreamToken(videoId: string, ownerId: string, token: string): boolean {
  if (!token || typeof token !== 'string') return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [expStr, sig] = parts;
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) return false;
  const payload = `${videoId}.${ownerId}.${exp}`;
  const expected = crypto.createHmac('sha256', STREAM_SECRET).update(payload).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length) return false;
  return crypto.timingSafeEqual(sigBuf, expBuf);
}
