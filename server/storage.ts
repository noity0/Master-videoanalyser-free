import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import type { Request, Response } from 'express';

export interface StoredVideoRecord {
  videoId: string;
  ownerId: string;
  originalFileName: string;
  mimeType: 'video/mp4' | 'video/quicktime' | 'video/webm';
  sizeBytes: number;
  relativePath: string;
  geminiFileName?: string;
  geminiFileUri?: string;
  geminiFileState?: 'NONE' | 'PROCESSING' | 'ACTIVE' | 'FAILED';
  createdAt: string;
}

const BASE_DIR = path.resolve(process.env.UPLOAD_TEMP_DIR || '/tmp/videomind_uploads');
const INDEX_FILE = path.join(BASE_DIR, '_registry.json');
const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

function ensureBaseDir(): void {
  if (!fs.existsSync(BASE_DIR)) {
    fs.mkdirSync(BASE_DIR, { recursive: true, mode: 0o700 });
  }
}

function readIndex(): Record<string, StoredVideoRecord> {
  ensureBaseDir();
  if (!fs.existsSync(INDEX_FILE)) return {};
  try {
    const raw = fs.readFileSync(INDEX_FILE, 'utf-8');
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, StoredVideoRecord>;
    }
    return {};
  } catch {
    return {};
  }
}

function writeIndex(map: Record<string, StoredVideoRecord>): void {
  ensureBaseDir();
  const tmp = `${INDEX_FILE}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(map, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, INDEX_FILE);
}

export function getUploadBaseDir(): string {
  ensureBaseDir();
  return BASE_DIR;
}

export function resolveSafeVideoPath(relativePath: string): string {
  ensureBaseDir();
  const resolved = path.resolve(BASE_DIR, relativePath);
  if (!resolved.startsWith(BASE_DIR + path.sep)) {
    throw new Error('Invalid storage path outside private upload root.');
  }
  return resolved;
}

export function assertSafeId(id: string): string {
  if (!SAFE_ID_RE.test(id)) {
    throw new Error('Invalid identifier format.');
  }
  return id;
}

export function extensionForMime(mimeType: string): string {
  if (mimeType === 'video/quicktime') return '.mov';
  if (mimeType === 'video/webm') return '.webm';
  return '.mp4';
}

export function validateVideoMagicBytes(filePath: string, mimeType: string): boolean {
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.alloc(16);
    const read = fs.readSync(fd, buf, 0, 16, 0);
    if (read < 4) return false;
    // WebM/EBML signature: 1A 45 DF A3
    if (mimeType === 'video/webm') {
      return buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3;
    }
    // MP4 / MOV ISO BMFF boxes contain 'ftyp', 'moov', 'mdat', 'wide', or 'free' at offset 4
    const boxType = buf.subarray(4, 8).toString('ascii');
    return ['ftyp', 'moov', 'mdat', 'wide', 'free', 'skip', 'pnot'].includes(boxType);
  } finally {
    fs.closeSync(fd);
  }
}

export function registerStoredVideo(record: StoredVideoRecord): StoredVideoRecord {
  const index = readIndex();
  index[record.videoId] = record;
  writeIndex(index);
  return record;
}

export function getStoredVideo(videoId: string): StoredVideoRecord | null {
  if (!SAFE_ID_RE.test(videoId)) return null;
  const index = readIndex();
  return index[videoId] || null;
}

export function updateStoredVideo(
  videoId: string,
  patch: Partial<Pick<StoredVideoRecord, 'geminiFileName' | 'geminiFileUri' | 'geminiFileState'>>
): StoredVideoRecord | null {
  if (!SAFE_ID_RE.test(videoId)) return null;
  const index = readIndex();
  const current = index[videoId];
  if (!current) return null;
  const updated: StoredVideoRecord = { ...current, ...patch };
  index[videoId] = updated;
  writeIndex(index);
  return updated;
}

export function deleteStoredVideo(videoId: string, ownerId: string, isAdmin: boolean): StoredVideoRecord | null {
  if (!SAFE_ID_RE.test(videoId)) return null;
  const index = readIndex();
  const current = index[videoId];
  if (!current) return null;
  if (current.ownerId !== ownerId && !isAdmin) return null;
  try {
    const absPath = resolveSafeVideoPath(current.relativePath);
    if (fs.existsSync(absPath)) {
      fs.unlinkSync(absPath);
    }
  } catch {
    // Best-effort file cleanup
  }
  delete index[videoId];
  writeIndex(index);
  return current;
}

export function streamVideoWithRanges(
  req: Request,
  res: Response,
  record: StoredVideoRecord
): void {
  const absPath = resolveSafeVideoPath(record.relativePath);
  if (!fs.existsSync(absPath)) {
    res.status(404).json({ error: 'Stored video file was not found on the server.', code: 'FILE_MISSING' });
    return;
  }

  const stat = fs.statSync(absPath);
  const fileSize = stat.size;
  const range = req.headers.range;

  res.setHeader('Content-Type', record.mimeType);
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Cache-Control', 'private, max-age=300');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  if (range) {
    const match = /^bytes=(\d+)-(\d*)$/.exec(range);
    if (!match) {
      res.status(416).setHeader('Content-Range', `bytes */${fileSize}`).end();
      return;
    }
    const start = Number(match[1]);
    const end = match[2] ? Math.min(Number(match[2]), fileSize - 1) : fileSize - 1;
    if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= fileSize) {
      res.status(416).setHeader('Content-Range', `bytes */${fileSize}`).end();
      return;
    }
    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${fileSize}`);
    res.setHeader('Content-Length', String(end - start + 1));
    fs.createReadStream(absPath, { start, end }).pipe(res);
  } else {
    res.status(200);
    res.setHeader('Content-Length', String(fileSize));
    fs.createReadStream(absPath).pipe(res);
  }
}

export function cleanupExpiredTempFiles(maxAgeHours = 72): number {
  const index = readIndex();
  const cutoff = Date.now() - maxAgeHours * 3600 * 1000;
  let removed = 0;
  for (const [id, rec] of Object.entries(index)) {
    const createdMs = Date.parse(rec.createdAt);
    if (Number.isFinite(createdMs) && createdMs < cutoff) {
      try {
        const absPath = resolveSafeVideoPath(rec.relativePath);
        if (fs.existsSync(absPath)) fs.unlinkSync(absPath);
      } catch {
        // Ignore cleanup failure
      }
      delete index[id];
      removed += 1;
    }
  }
  if (removed > 0) writeIndex(index);
  return removed;
}

export function getStorageStats(): { totalFiles: number; totalBytes: number; baseDirConfigured: boolean } {
  const index = readIndex();
  const entries = Object.values(index);
  return {
    totalFiles: entries.length,
    totalBytes: entries.reduce((sum, r) => sum + (Number.isFinite(r.sizeBytes) ? r.sizeBytes : 0), 0),
    baseDirConfigured: true,
  };
}
