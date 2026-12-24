import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import {
  DEFAULT_PLANS,
  type AnalysisMode,
  type PlanId,
  type TimelineEvent,
  type ToolTraceEntry,
} from '../src/shared/constants.ts';
import { getUploadBaseDir } from './storage.ts';

export interface WsUser {
  uid: string;
  displayName: string;
  role: 'user' | 'admin';
  plan: PlanId;
  creditBalance: number;
  monthlyCreditsAllowance: number;
  savedVideoCount: number;
  dailyRequestsUsed: number;
  dailyResetKey: string;
  retentionDays: number;
  createdAt: string;
  updatedAt: string;
}

export interface WsVideo {
  id: string;
  ownerId: string;
  title: string;
  description?: string;
  originalFileName: string;
  mimeType: 'video/mp4' | 'video/quicktime' | 'video/webm';
  sizeBytes: number;
  durationSeconds: number;
  width?: number;
  height?: number;
  storageBackend: 'server_private' | 'firebase_storage';
  storageKey?: string;
  geminiFileName?: string;
  geminiFileUri?: string;
  geminiFileState?: 'NONE' | 'PROCESSING' | 'ACTIVE' | 'FAILED';
  status: 'uploaded' | 'processing' | 'ready' | 'error' | 'deleted';
  errorMessage?: string;
  sceneCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface WsAnalysis {
  id: string;
  ownerId: string;
  videoId: string;
  mode: AnalysisMode;
  title: string;
  prompt?: string;
  modelId: string;
  status: 'pending' | 'completed' | 'failed';
  answer: string;
  confidence: 'high' | 'medium' | 'low';
  events: TimelineEvent[];
  limitations: string[];
  toolTrace: ToolTraceEntry[];
  creditsCharged: number;
  errorMessage?: string;
  createdAt: string;
  updatedAt: string;
}

export interface WsConversation {
  id: string;
  ownerId: string;
  videoId: string;
  title: string;
  lastInteractionId?: string;
  messageCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface WsMessage {
  id: string;
  ownerId: string;
  conversationId: string;
  videoId: string;
  role: 'user' | 'assistant';
  content: string;
  confidence?: 'high' | 'medium' | 'low' | 'none';
  events?: TimelineEvent[];
  limitations?: string[];
  toolTrace?: ToolTraceEntry[];
  modelId?: string;
  creditsCharged: number;
  status: 'complete' | 'error';
  createdAt: string;
}

export interface WsJob {
  id: string;
  ownerId: string;
  videoId: string;
  type: AnalysisMode | 'upload';
  status: 'queued' | 'running' | 'completed' | 'failed';
  modelId: string;
  creditsReserved: number;
  creditsRefunded: number;
  errorMessage?: string;
  createdAt: string;
  updatedAt: string;
}

export interface WsCreditTx {
  id: string;
  ownerId: string;
  type: 'grant' | 'reserve' | 'deduct' | 'refund' | 'plan_reset' | 'admin_adjust';
  amount: number;
  balanceAfter: number;
  reason: string;
  relatedJobId?: string;
  relatedVideoId?: string;
  createdAt: string;
}

export interface WsUsageLog {
  id: string;
  ownerId: string;
  videoId?: string;
  operation: string;
  modelId: string;
  creditsUsed: number;
  latencyMs: number;
  status: 'ok' | 'error';
  errorCode?: string;
  createdAt: string;
}

export interface WsAppConfig {
  freeMonthlyCredits: number;
  proMonthlyCredits: number;
  ultraMonthlyCredits: number;
  updatedAt: string;
}

interface WorkspaceDatabase {
  users: Record<string, WsUser>;
  videos: Record<string, WsVideo>;
  analyses: Record<string, WsAnalysis>;
  conversations: Record<string, WsConversation>;
  messages: Record<string, WsMessage[]>;
  jobs: Record<string, WsJob>;
  creditTransactions: WsCreditTx[];
  usageLogs: WsUsageLog[];
  appConfig: WsAppConfig;
}

const STORE_FILE = path.join(getUploadBaseDir(), '_workspace.json');

function makeId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
}

function todayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

function defaultConfig(): WsAppConfig {
  return {
    freeMonthlyCredits: DEFAULT_PLANS.free.monthlyCredits,
    proMonthlyCredits: DEFAULT_PLANS.pro.monthlyCredits,
    ultraMonthlyCredits: DEFAULT_PLANS.ultra.monthlyCredits,
    updatedAt: new Date().toISOString(),
  };
}

function readDb(): WorkspaceDatabase {
  if (!fs.existsSync(STORE_FILE)) {
    return {
      users: {},
      videos: {},
      analyses: {},
      conversations: {},
      messages: {},
      jobs: {},
      creditTransactions: [],
      usageLogs: [],
      appConfig: defaultConfig(),
    };
  }
  try {
    const raw = JSON.parse(fs.readFileSync(STORE_FILE, 'utf-8')) as Partial<WorkspaceDatabase>;
    const cleanUsers: Record<string, WsUser> = {};
    for (const [k, u] of Object.entries(raw.users || {})) {
      const { email: _ignoredEmail, ...restUser } = u as WsUser & { email?: string };
      void _ignoredEmail;
      cleanUsers[k] = restUser;
    }
    const rawCfg = (raw.appConfig || defaultConfig()) as WsAppConfig & {
      defaultModelId?: string;
      maxUploadMb?: number;
      maxDurationSeconds?: number;
    };
    const {
      defaultModelId: _ignoredModel,
      maxUploadMb: _ignoredSize,
      maxDurationSeconds: _ignoredDuration,
      ...cleanCfg
    } = rawCfg;
    void _ignoredModel;
    void _ignoredSize;
    void _ignoredDuration;

    const normalizeOwner = <T extends { ownerId: string }>(obj: Record<string, T> | undefined): Record<string, T> => {
      const out: Record<string, T> = {};
      for (const [id, item] of Object.entries(obj || {})) {
        out[id] = { ...item, ownerId: 'guest_workspace' };
      }
      return out;
    };

    const cleanMessages: Record<string, WsMessage[]> = {};
    for (const [cid, list] of Object.entries(raw.messages || {})) {
      cleanMessages[cid] = Array.isArray(list) ? list.map((m) => ({ ...m, ownerId: 'guest_workspace' })) : [];
    }

    return {
      users: cleanUsers,
      videos: normalizeOwner(raw.videos),
      analyses: normalizeOwner(raw.analyses),
      conversations: normalizeOwner(raw.conversations),
      messages: cleanMessages,
      jobs: normalizeOwner(raw.jobs),
      creditTransactions: Array.isArray(raw.creditTransactions)
        ? raw.creditTransactions.map((t) => ({ ...t, ownerId: 'guest_workspace' }))
        : [],
      usageLogs: Array.isArray(raw.usageLogs)
        ? raw.usageLogs.map((l) => ({ ...l, ownerId: 'guest_workspace' }))
        : [],
      appConfig: {
        freeMonthlyCredits: cleanCfg.freeMonthlyCredits ?? DEFAULT_PLANS.free.monthlyCredits,
        proMonthlyCredits: cleanCfg.proMonthlyCredits ?? DEFAULT_PLANS.pro.monthlyCredits,
        ultraMonthlyCredits: cleanCfg.ultraMonthlyCredits ?? DEFAULT_PLANS.ultra.monthlyCredits,
        updatedAt: cleanCfg.updatedAt || new Date().toISOString(),
      },
    };
  } catch {
    return {
      users: {},
      videos: {},
      analyses: {},
      conversations: {},
      messages: {},
      jobs: {},
      creditTransactions: [],
      usageLogs: [],
      appConfig: defaultConfig(),
    };
  }
}

function writeDb(db: WorkspaceDatabase): void {
  const tmp = `${STORE_FILE}.${crypto.randomBytes(5).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, STORE_FILE);
}

export function ensureWorkspaceUser(uid: string, name?: string): WsUser {
  const db = readDb();
  const existing = db.users[uid];
  if (existing) return existing;
  const now = new Date().toISOString();
  const user: WsUser = {
    uid,
    displayName: (name || 'VideoMind Workspace').slice(0, 100),
    role: 'admin',
    plan: 'ultra',
    creditBalance: db.appConfig.ultraMonthlyCredits || 1000,
    monthlyCreditsAllowance: db.appConfig.ultraMonthlyCredits || 1000,
    savedVideoCount: 0,
    dailyRequestsUsed: 0,
    dailyResetKey: todayKey(),
    retentionDays: 90,
    createdAt: now,
    updatedAt: now,
  };
  db.users[uid] = user;
  db.creditTransactions.unshift({
    id: makeId('tx'),
    ownerId: uid,
    type: 'grant',
    amount: user.creditBalance,
    balanceAfter: user.creditBalance,
    reason: 'Workspace credit allowance',
    createdAt: now,
  });
  writeDb(db);
  return user;
}

export function updateWorkspaceUser(uid: string, patch: { displayName?: string; retentionDays?: number }): WsUser {
  const user = ensureWorkspaceUser(uid);
  const db = readDb();
  const target = db.users[uid] || user;
  if (patch.displayName !== undefined) {
    target.displayName = patch.displayName.trim().slice(0, 100) || 'VideoMind Workspace';
  }
  if (patch.retentionDays !== undefined) {
    target.retentionDays = Math.max(1, Math.min(3650, Math.round(patch.retentionDays)));
  }
  target.updatedAt = new Date().toISOString();
  db.users[uid] = target;
  writeDb(db);
  return target;
}

export function createWorkspaceVideo(
  ownerId: string,
  input: Omit<WsVideo, 'ownerId' | 'sceneCount' | 'createdAt' | 'updatedAt'>
): WsVideo {
  ensureWorkspaceUser(ownerId);
  const db = readDb();
  const now = new Date().toISOString();
  const record: WsVideo = {
    ...input,
    ownerId,
    title: input.title.trim().slice(0, 160) || 'Untitled video',
    sceneCount: 0,
    createdAt: now,
    updatedAt: now,
  };
  db.videos[record.id] = record;
  if (db.users[ownerId]) {
    db.users[ownerId].savedVideoCount = Object.values(db.videos).filter((v) => v.ownerId === ownerId).length;
    db.users[ownerId].updatedAt = now;
  }
  writeDb(db);
  return record;
}

export function listWorkspaceVideos(ownerId: string): WsVideo[] {
  const db = readDb();
  return Object.values(db.videos)
    .filter((v) => v.ownerId === ownerId)
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

export function updateWorkspaceVideo(
  ownerId: string,
  videoId: string,
  patch: Partial<
    Pick<
      WsVideo,
      | 'title'
      | 'description'
      | 'status'
      | 'geminiFileName'
      | 'geminiFileUri'
      | 'geminiFileState'
      | 'errorMessage'
      | 'durationSeconds'
      | 'width'
      | 'height'
      | 'sceneCount'
    >
  >
): WsVideo | null {
  const db = readDb();
  const v = db.videos[videoId];
  if (!v || v.ownerId !== ownerId) return null;
  Object.assign(v, patch, { updatedAt: new Date().toISOString() });
  db.videos[videoId] = v;
  writeDb(db);
  return v;
}

export function deleteWorkspaceVideo(ownerId: string, videoId: string): void {
  const db = readDb();
  const v = db.videos[videoId];
  if (!v || v.ownerId !== ownerId) return;
  delete db.videos[videoId];
  for (const [aid, an] of Object.entries(db.analyses)) {
    if (an.ownerId === ownerId && an.videoId === videoId) delete db.analyses[aid];
  }
  for (const [cid, conv] of Object.entries(db.conversations)) {
    if (conv.ownerId === ownerId && conv.videoId === videoId) {
      delete db.conversations[cid];
      delete db.messages[cid];
    }
  }
  if (db.users[ownerId]) {
    db.users[ownerId].savedVideoCount = Object.values(db.videos).filter((x) => x.ownerId === ownerId).length;
    db.users[ownerId].updatedAt = new Date().toISOString();
  }
  writeDb(db);
}

export function reserveJob(params: {
  ownerId: string;
  videoId: string;
  type: AnalysisMode;
  modelId: string;
  cost: number;
}): WsJob {
  ensureWorkspaceUser(params.ownerId);
  const db = readDb();
  const user = db.users[params.ownerId];
  const now = new Date().toISOString();
  const today = todayKey();
  user.creditBalance = Math.max(0, user.creditBalance - params.cost);
  user.dailyRequestsUsed = user.dailyResetKey === today ? user.dailyRequestsUsed + 1 : 1;
  user.dailyResetKey = today;
  user.updatedAt = now;

  const job: WsJob = {
    id: makeId('job'),
    ownerId: params.ownerId,
    videoId: params.videoId,
    type: params.type,
    status: 'running',
    modelId: params.modelId,
    creditsReserved: params.cost,
    creditsRefunded: 0,
    createdAt: now,
    updatedAt: now,
  };
  db.jobs[job.id] = job;
  db.creditTransactions.unshift({
    id: makeId('tx'),
    ownerId: params.ownerId,
    type: 'reserve',
    amount: -params.cost,
    balanceAfter: user.creditBalance,
    reason: `Reserved for ${params.type} analysis`,
    relatedJobId: job.id,
    relatedVideoId: params.videoId,
    createdAt: now,
  });
  db.creditTransactions = db.creditTransactions.slice(0, 250);
  writeDb(db);
  return job;
}

export function completeJob(params: {
  ownerId: string;
  jobId: string;
  videoId: string;
  operation: string;
  modelId: string;
  creditsUsed: number;
  latencyMs: number;
}): void {
  const db = readDb();
  const now = new Date().toISOString();
  const job = db.jobs[params.jobId];
  if (job) {
    job.status = 'completed';
    job.updatedAt = now;
  }
  db.usageLogs.unshift({
    id: makeId('log'),
    ownerId: params.ownerId,
    videoId: params.videoId,
    operation: params.operation,
    modelId: params.modelId,
    creditsUsed: params.creditsUsed,
    latencyMs: Math.max(0, Math.round(params.latencyMs)),
    status: 'ok',
    createdAt: now,
  });
  db.usageLogs = db.usageLogs.slice(0, 250);
  writeDb(db);
}

export function refundJob(params: {
  ownerId: string;
  jobId: string;
  videoId: string;
  operation: string;
  modelId: string;
  refundAmount: number;
  errorMessage: string;
  errorCode?: string;
  latencyMs: number;
}): void {
  const db = readDb();
  const now = new Date().toISOString();
  const user = db.users[params.ownerId];
  if (user) {
    user.creditBalance = Math.min(user.monthlyCreditsAllowance, user.creditBalance + params.refundAmount);
    user.updatedAt = now;
  }
  const job = db.jobs[params.jobId];
  if (job) {
    job.status = 'failed';
    job.creditsRefunded = params.refundAmount;
    job.errorMessage = params.errorMessage.slice(0, 500);
    job.updatedAt = now;
  }
  db.creditTransactions.unshift({
    id: makeId('tx'),
    ownerId: params.ownerId,
    type: 'refund',
    amount: params.refundAmount,
    balanceAfter: user?.creditBalance ?? 0,
    reason: `Refund: ${params.operation} failed`,
    relatedJobId: params.jobId,
    relatedVideoId: params.videoId,
    createdAt: now,
  });
  db.usageLogs.unshift({
    id: makeId('log'),
    ownerId: params.ownerId,
    videoId: params.videoId,
    operation: params.operation,
    modelId: params.modelId,
    creditsUsed: 0,
    latencyMs: Math.max(0, Math.round(params.latencyMs)),
    status: 'error',
    errorCode: (params.errorCode || 'FAILED').slice(0, 100),
    createdAt: now,
  });
  db.creditTransactions = db.creditTransactions.slice(0, 250);
  db.usageLogs = db.usageLogs.slice(0, 250);
  writeDb(db);
}

export function saveWorkspaceAnalysis(
  ownerId: string,
  input: Omit<WsAnalysis, 'id' | 'ownerId' | 'status' | 'createdAt' | 'updatedAt'>
): WsAnalysis {
  const db = readDb();
  const now = new Date().toISOString();
  const record: WsAnalysis = {
    ...input,
    id: makeId('an'),
    ownerId,
    status: 'completed',
    createdAt: now,
    updatedAt: now,
  };
  db.analyses[record.id] = record;
  writeDb(db);
  return record;
}

export function listWorkspaceAnalyses(ownerId: string, videoId?: string): WsAnalysis[] {
  const db = readDb();
  return Object.values(db.analyses)
    .filter((a) => a.ownerId === ownerId && (!videoId || a.videoId === videoId))
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

export function deleteWorkspaceAnalysis(ownerId: string, analysisId: string): void {
  const db = readDb();
  if (db.analyses[analysisId]?.ownerId === ownerId) {
    delete db.analyses[analysisId];
    writeDb(db);
  }
}

export function createWorkspaceConversation(ownerId: string, videoId: string, title: string): WsConversation {
  const db = readDb();
  const now = new Date().toISOString();
  const conv: WsConversation = {
    id: makeId('conv'),
    ownerId,
    videoId,
    title: title.trim().slice(0, 140) || 'New video chat',
    messageCount: 0,
    createdAt: now,
    updatedAt: now,
  };
  db.conversations[conv.id] = conv;
  db.messages[conv.id] = [];
  writeDb(db);
  return conv;
}

export function listWorkspaceConversations(ownerId: string, videoId?: string): WsConversation[] {
  const db = readDb();
  return Object.values(db.conversations)
    .filter((c) => c.ownerId === ownerId && (!videoId || c.videoId === videoId))
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
}

export function renameWorkspaceConversation(ownerId: string, convId: string, title: string): WsConversation | null {
  const db = readDb();
  const conv = db.conversations[convId];
  if (!conv || conv.ownerId !== ownerId) return null;
  conv.title = title.trim().slice(0, 140) || 'Untitled chat';
  conv.updatedAt = new Date().toISOString();
  writeDb(db);
  return conv;
}

export function deleteWorkspaceConversation(ownerId: string, convId: string): void {
  const db = readDb();
  if (db.conversations[convId]?.ownerId === ownerId) {
    delete db.conversations[convId];
    delete db.messages[convId];
    writeDb(db);
  }
}

export function listConversationMessages(ownerId: string, convId: string): WsMessage[] {
  const db = readDb();
  if (db.conversations[convId]?.ownerId !== ownerId) return [];
  return db.messages[convId] || [];
}

export function appendConversationMessage(
  ownerId: string,
  convId: string,
  msg: Omit<WsMessage, 'id' | 'ownerId' | 'conversationId' | 'createdAt'> & { lastInteractionId?: string }
): WsMessage {
  const db = readDb();
  const conv = db.conversations[convId];
  if (!conv || conv.ownerId !== ownerId) {
    throw new Error('Conversation not found.');
  }
  const now = new Date().toISOString();
  const { lastInteractionId, ...rest } = msg;
  const record: WsMessage = {
    ...rest,
    id: makeId('msg'),
    ownerId,
    conversationId: convId,
    createdAt: now,
  };
  if (!db.messages[convId]) db.messages[convId] = [];
  db.messages[convId].push(record);
  conv.messageCount = db.messages[convId].length;
  conv.updatedAt = now;
  if (lastInteractionId) conv.lastInteractionId = lastInteractionId;
  writeDb(db);
  return record;
}

export function listCreditTransactions(ownerId: string): WsCreditTx[] {
  const db = readDb();
  return db.creditTransactions.filter((t) => t.ownerId === ownerId);
}

export function listJobs(ownerId: string): WsJob[] {
  const db = readDb();
  return Object.values(db.jobs)
    .filter((j) => j.ownerId === ownerId)
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

export function listUsageLogs(ownerId: string): WsUsageLog[] {
  const db = readDb();
  return db.usageLogs.filter((l) => l.ownerId === ownerId);
}

export function getAppConfig(): WsAppConfig {
  return readDb().appConfig;
}

export function updateAppConfig(patch: Partial<Omit<WsAppConfig, 'updatedAt'>>): WsAppConfig {
  const db = readDb();
  db.appConfig = {
    ...db.appConfig,
    ...patch,
    updatedAt: new Date().toISOString(),
  };
  writeDb(db);
  return db.appConfig;
}

export function adminAdjustUser(
  targetUid: string,
  plan: PlanId,
  creditDelta: number
): WsUser | null {
  const db = readDb();
  const target = db.users[targetUid];
  if (!target) return null;
  const allowance =
    plan === 'ultra'
      ? db.appConfig.ultraMonthlyCredits
      : plan === 'pro'
      ? db.appConfig.proMonthlyCredits
      : db.appConfig.freeMonthlyCredits;
  target.plan = plan;
  target.monthlyCreditsAllowance = allowance;
  target.creditBalance = Math.max(0, target.creditBalance + creditDelta);
  target.updatedAt = new Date().toISOString();
  db.creditTransactions.unshift({
    id: makeId('tx'),
    ownerId: targetUid,
    type: 'admin_adjust',
    amount: creditDelta,
    balanceAfter: target.creditBalance,
    reason: `Admin adjusted plan to ${plan}`,
    createdAt: target.updatedAt,
  });
  writeDb(db);
  return target;
}

export function getAdminDataset() {
  const db = readDb();
  return {
    users: Object.values(db.users),
    videos: Object.values(db.videos),
    jobs: Object.values(db.jobs).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)),
    usageLogs: db.usageLogs,
    appConfig: db.appConfig,
  };
}

export function resetWorkspaceData(ownerId: string): void {
  const db = readDb();
  for (const [id, v] of Object.entries(db.videos)) {
    if (v.ownerId === ownerId) delete db.videos[id];
  }
  for (const [id, a] of Object.entries(db.analyses)) {
    if (a.ownerId === ownerId) delete db.analyses[id];
  }
  for (const [id, c] of Object.entries(db.conversations)) {
    if (c.ownerId === ownerId) {
      delete db.conversations[id];
      delete db.messages[id];
    }
  }
  for (const [id, j] of Object.entries(db.jobs)) {
    if (j.ownerId === ownerId) delete db.jobs[id];
  }
  db.creditTransactions = db.creditTransactions.filter((t) => t.ownerId !== ownerId);
  db.usageLogs = db.usageLogs.filter((l) => l.ownerId !== ownerId);
  delete db.users[ownerId];
  writeDb(db);
}
