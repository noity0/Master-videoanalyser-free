import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import express, { type NextFunction, type Request, type Response } from 'express';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import multer from 'multer';
import { z } from 'zod';
import { createServer as createViteServer } from 'vite';
import {
  ALLOWED_VIDEO_MIME_TYPES,
  CREDIT_COSTS,
  type AnalysisMode,
  type PlanId,
  type TimelineEvent,
} from './src/shared/constants.ts';
import {
  attachWorkspaceUser,
  createStreamToken,
  getFirebaseProjectId,
  isFirebaseConfigured,
  verifyStreamToken,
} from './server/auth.ts';
import {
  assertSafeId,
  cleanupExpiredTempFiles,
  deleteStoredVideo,
  extensionForMime,
  getStorageStats,
  getStoredVideo,
  getUploadBaseDir,
  registerStoredVideo,
  resolveSafeVideoPath,
  streamVideoWithRanges,
  updateStoredVideo,
  validateVideoMagicBytes,
} from './server/storage.ts';
import {
  deleteGeminiFileBestEffort,
  getConfiguredModelId,
  hasGeminiKey,
  runVideoIntelligence,
  uploadVideoToGeminiFiles,
  VideoMindApiError,
} from './server/gemini.ts';
import {
  adminAdjustUser,
  appendConversationMessage,
  completeJob,
  createWorkspaceConversation,
  createWorkspaceVideo,
  deleteWorkspaceAnalysis,
  deleteWorkspaceConversation,
  deleteWorkspaceVideo,
  ensureWorkspaceUser,
  getAdminDataset,
  getAppConfig,
  listConversationMessages,
  listCreditTransactions,
  listJobs,
  listUsageLogs,
  listWorkspaceAnalyses,
  listWorkspaceConversations,
  listWorkspaceVideos,
  refundJob,
  renameWorkspaceConversation,
  reserveJob,
  resetWorkspaceData,
  saveWorkspaceAnalysis,
  updateAppConfig,
  updateWorkspaceUser,
  updateWorkspaceVideo,
} from './server/workspaceStore.ts';

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

const app = express();
app.set('trust proxy', 1);

const allowedOrigins = new Set(
  [process.env.APP_URL, 'http://localhost:3000', 'http://127.0.0.1:3000']
    .filter((v): v is string => Boolean(v))
    .map((v) => v.replace(/\/$/, ''))
);

app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin || allowedOrigins.has(origin.replace(/\/$/, ''))) {
        callback(null, true);
        return;
      }
      callback(null, false);
    },
    credentials: false,
  })
);

app.use(express.json({ limit: '2mb' }));

const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests. Please slow down and try again shortly.', code: 'RATE_LIMITED' },
});

const aiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 25,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'AI analysis rate limit reached. Please wait a minute before retrying.', code: 'AI_RATE_LIMITED' },
});

app.use('/api', apiLimiter);
app.use('/api', attachWorkspaceUser);

// Secure multer storage confined strictly under getUploadBaseDir()
const multerStorage = multer.diskStorage({
  destination: (req, _file, cb) => {
    try {
      const uid = assertSafeId(req.user?.uid || 'guest_workspace');
      const userDir = path.join(getUploadBaseDir(), uid);
      if (!userDir.startsWith(getUploadBaseDir() + path.sep)) {
        cb(new Error('Invalid upload destination'), '');
        return;
      }
      fs.mkdirSync(userDir, { recursive: true, mode: 0o700 });
      cb(null, userDir);
    } catch (err) {
      cb(err instanceof Error ? err : new Error('Failed to create user upload dir'), '');
    }
  },
  filename: (req, file, cb) => {
    try {
      const rawId = typeof req.body?.videoId === 'string' ? req.body.videoId : '';
      const safeId = rawId && /^[a-zA-Z0-9_-]{4,128}$/.test(rawId) ? rawId : `vid_${Date.now()}`;
      const ext = extensionForMime(file.mimetype);
      cb(null, `${safeId}${ext}`);
    } catch (err) {
      cb(err instanceof Error ? err : new Error('Invalid filename'), '');
    }
  },
});

const upload = multer({
  storage: multerStorage,
  limits: { files: 1 },
  fileFilter: (_req, file, cb) => {
    if ((ALLOWED_VIDEO_MIME_TYPES as readonly string[]).includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error('Unsupported video format. Please upload MP4, MOV, or WebM.'));
    }
  },
});

// Public health & configuration overview (never returns secret keys)
app.get('/api/health', (_req: Request, res: Response) => {
  res.json({
    ok: true,
    modelId: getConfiguredModelId(),
    geminiConfigured: hasGeminiKey(),
    firebaseConfigured: isFirebaseConfigured(),
    firebaseProjectId: getFirebaseProjectId(),
    authEnabled: false,
    storageBackend: 'server_private',
    allowedMimeTypes: ALLOWED_VIDEO_MIME_TYPES,
  });
});

// --- Workspace Profile & Settings ---
app.get('/api/workspace/profile', (req: Request, res: Response) => {
  const user = ensureWorkspaceUser(req.user!.uid, req.user!.name);
  res.json({ profile: user, appConfig: getAppConfig() });
});

app.patch('/api/workspace/profile', (req: Request, res: Response) => {
  const schema = z.object({
    displayName: z.string().min(1).max(100).optional(),
    retentionDays: z.number().min(1).max(3650).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid profile update.' });
    return;
  }
  const updated = updateWorkspaceUser(req.user!.uid, parsed.data);
  res.json({ profile: updated });
});

app.delete('/api/workspace/data', async (req: Request, res: Response) => {
  const uid = req.user!.uid;
  const videos = listWorkspaceVideos(uid);
  for (const v of videos) {
    const removed = deleteStoredVideo(v.id, uid, true);
    if (removed?.geminiFileName) await deleteGeminiFileBestEffort(removed.geminiFileName);
  }
  resetWorkspaceData(uid);
  const fresh = ensureWorkspaceUser(uid, req.user!.name);
  res.json({ ok: true, profile: fresh });
});

// --- Videos CRUD + Upload + Streaming ---
app.get('/api/workspace/videos', (req: Request, res: Response) => {
  res.json({ videos: listWorkspaceVideos(req.user!.uid) });
});

app.patch('/api/workspace/videos/:videoId', (req: Request, res: Response) => {
  const schema = z.object({
    title: z.string().min(1).max(160).optional(),
    description: z.string().max(1000).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid video update.' });
    return;
  }
  const updated = updateWorkspaceVideo(req.user!.uid, String(req.params.videoId), parsed.data);
  if (!updated) {
    res.status(404).json({ error: 'Video not found.' });
    return;
  }
  res.json({ video: updated });
});

app.post('/api/videos/upload', (req: Request, res: Response) => {
  upload.single('video')(req, res, async (multerErr: unknown) => {
    if (multerErr) {
      const msg = multerErr instanceof Error ? multerErr.message : 'Upload failed.';
      res.status(400).json({ error: msg, code: 'UPLOAD_ERROR' });
      return;
    }

    const file = req.file;
    if (!file || !req.user) {
      res.status(400).json({ error: 'No video file was provided.', code: 'FILE_REQUIRED' });
      return;
    }

    const mimeType = file.mimetype as 'video/mp4' | 'video/quicktime' | 'video/webm';
    const rawVideoId = typeof req.body?.videoId === 'string' ? req.body.videoId.trim() : '';
    let videoId: string;
    try {
      videoId = rawVideoId ? assertSafeId(rawVideoId) : assertSafeId(path.parse(file.filename).name);
    } catch {
      try { fs.unlinkSync(file.path); } catch { /* ignore */ }
      res.status(400).json({ error: 'Invalid videoId format.', code: 'INVALID_ID' });
      return;
    }

    if (!validateVideoMagicBytes(file.path, mimeType)) {
      try { fs.unlinkSync(file.path); } catch { /* ignore */ }
      res.status(400).json({
        error: 'The uploaded file content does not match a valid MP4, MOV, or WebM container.',
        code: 'INVALID_CONTAINER',
      });
      return;
    }

    const relativePath = path.relative(getUploadBaseDir(), file.path);
    try {
      resolveSafeVideoPath(relativePath);
    } catch {
      res.status(400).json({ error: 'Storage path verification failed.', code: 'INVALID_PATH' });
      return;
    }

    const record = registerStoredVideo({
      videoId,
      ownerId: req.user.uid,
      originalFileName: file.originalname.slice(0, 200),
      mimeType,
      sizeBytes: file.size,
      relativePath,
      geminiFileState: 'NONE',
      createdAt: new Date().toISOString(),
    });

    const streamToken = createStreamToken(videoId, req.user.uid);
    let geminiUploadError: string | undefined;
    let geminiFileName: string | undefined;
    let geminiFileUri: string | undefined;
    let geminiFileState: 'NONE' | 'PROCESSING' | 'ACTIVE' | 'FAILED' = 'NONE';

    if (hasGeminiKey()) {
      try {
        const uploaded = await uploadVideoToGeminiFiles(record);
        geminiFileName = uploaded.name;
        geminiFileUri = uploaded.uri;
        geminiFileState = uploaded.state;
        updateStoredVideo(videoId, { geminiFileName, geminiFileUri, geminiFileState });
      } catch (err) {
        geminiFileState = 'FAILED';
        geminiUploadError = err instanceof Error ? err.message : 'Gemini Files upload failed.';
        updateStoredVideo(videoId, { geminiFileState });
      }
    } else {
      geminiUploadError = 'GEMINI_API_KEY is not configured yet on the server.';
    }

    const title = typeof req.body?.title === 'string' && req.body.title.trim() ? req.body.title.trim() : file.originalname;
    const description = typeof req.body?.description === 'string' ? req.body.description.trim() : undefined;
    const durationSeconds = Number(req.body?.durationSeconds) || 0;
    const width = Number(req.body?.width) || undefined;
    const height = Number(req.body?.height) || undefined;

    const videoDoc = createWorkspaceVideo(req.user.uid, {
      id: videoId,
      title,
      description,
      originalFileName: file.originalname.slice(0, 200),
      mimeType,
      sizeBytes: file.size,
      durationSeconds,
      width,
      height,
      storageBackend: 'server_private',
      storageKey: `private/${req.user.uid}/${videoId}`,
      geminiFileName,
      geminiFileUri,
      geminiFileState,
      status: geminiFileState === 'ACTIVE' ? 'ready' : geminiUploadError ? 'uploaded' : 'processing',
      errorMessage: geminiUploadError,
    });

    res.status(201).json({
      videoId,
      video: videoDoc,
      storageBackend: 'server_private',
      storageKey: videoDoc.storageKey,
      sizeBytes: file.size,
      mimeType,
      geminiFileName,
      geminiFileUri,
      geminiFileState,
      geminiUploadError,
      streamToken,
    });
  });
});

app.post('/api/videos/:videoId/stream-token', (req: Request, res: Response) => {
  const videoId = String(req.params.videoId || '');
  const record = getStoredVideo(videoId);
  if (!record) {
    res.status(404).json({ error: 'Private video file is no longer cached on the server.', code: 'FILE_MISSING' });
    return;
  }
  const token = createStreamToken(videoId, record.ownerId, 3600);
  res.json({
    streamUrl: `/api/videos/${encodeURIComponent(videoId)}/stream?token=${encodeURIComponent(token)}`,
    expiresInSeconds: 3600,
    geminiFileState: record.geminiFileState || 'NONE',
  });
});

app.get('/api/videos/:videoId/stream', (req: Request, res: Response) => {
  const videoId = String(req.params.videoId || '');
  const token = typeof req.query.token === 'string' ? req.query.token : '';
  const record = getStoredVideo(videoId);
  if (!record) {
    res.status(404).json({ error: 'Video not found.', code: 'FILE_MISSING' });
    return;
  }
  if (!verifyStreamToken(videoId, record.ownerId, token)) {
    res.status(403).json({ error: 'Invalid or expired stream token.', code: 'FORBIDDEN' });
    return;
  }
  streamVideoWithRanges(req, res, record);
});

app.delete('/api/videos/:videoId', async (req: Request, res: Response) => {
  const videoId = String(req.params.videoId || '');
  const removed = deleteStoredVideo(videoId, req.user!.uid, req.user!.isAdmin);
  if (removed?.geminiFileName) {
    await deleteGeminiFileBestEffort(removed.geminiFileName);
  }
  deleteWorkspaceVideo(req.user!.uid, videoId);
  res.json({ deleted: true, videoId });
});

// --- Analyses & Reports ---
app.get('/api/workspace/analyses', (req: Request, res: Response) => {
  const videoId = typeof req.query.videoId === 'string' ? req.query.videoId : undefined;
  res.json({ analyses: listWorkspaceAnalyses(req.user!.uid, videoId) });
});

app.delete('/api/workspace/analyses/:analysisId', (req: Request, res: Response) => {
  deleteWorkspaceAnalysis(req.user!.uid, String(req.params.analysisId));
  res.json({ deleted: true });
});

// --- Conversations & Messages ---
app.get('/api/workspace/conversations', (req: Request, res: Response) => {
  const videoId = typeof req.query.videoId === 'string' ? req.query.videoId : undefined;
  res.json({ conversations: listWorkspaceConversations(req.user!.uid, videoId) });
});

app.post('/api/workspace/conversations', (req: Request, res: Response) => {
  const schema = z.object({
    videoId: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/),
    title: z.string().min(1).max(140),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid conversation payload.' });
    return;
  }
  const conversation = createWorkspaceConversation(req.user!.uid, parsed.data.videoId, parsed.data.title);
  res.status(201).json({ conversation });
});

app.patch('/api/workspace/conversations/:convId', (req: Request, res: Response) => {
  const schema = z.object({ title: z.string().min(1).max(140) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid title.' });
    return;
  }
  const conversation = renameWorkspaceConversation(req.user!.uid, String(req.params.convId), parsed.data.title);
  if (!conversation) {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }
  res.json({ conversation });
});

app.delete('/api/workspace/conversations/:convId', (req: Request, res: Response) => {
  deleteWorkspaceConversation(req.user!.uid, String(req.params.convId));
  res.json({ deleted: true });
});

app.get('/api/workspace/conversations/:convId/messages', (req: Request, res: Response) => {
  res.json({ messages: listConversationMessages(req.user!.uid, String(req.params.convId)) });
});

// --- Credits & Jobs ---
app.get('/api/workspace/credits', (req: Request, res: Response) => {
  const uid = req.user!.uid;
  ensureWorkspaceUser(uid, req.user!.name);
  res.json({
    transactions: listCreditTransactions(uid),
    jobs: listJobs(uid),
    usageLogs: listUsageLogs(uid),
  });
});

// --- Gemini 3.5 Flash-Lite Analysis Endpoint (with server-side credit reservation & auto-refund) ---
const timelineEventSchema = z.object({
  start_seconds: z.number().min(0),
  end_seconds: z.number().min(0),
  description: z.string().max(600),
  evidence_type: z.enum(['visual', 'audio', 'multimodal']),
  label: z.string().max(64).optional(),
});

const analyzeBodySchema = z.object({
  videoId: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/),
  secondaryVideoId: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/).optional(),
  durationSeconds: z.number().min(0).default(0),
  mode: z.enum(['deep', 'scenes', 'audio', 'timestamp', 'objects', 'qa', 'compare', 'report']),
  skillId: z.string().regex(/^[a-z0-9_]{1,64}$/).optional(),
  prompt: z.string().min(1).max(2000),
  title: z.string().max(200).optional(),
  conversationId: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/).optional(),
  saveAnalysis: z.boolean().optional(),
  cachedEvents: z.array(timelineEventSchema).max(100).optional(),
  cachedSummary: z.string().max(4000).optional(),
  history: z
    .array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().max(4000) }))
    .max(12)
    .optional(),
});

app.post('/api/analyze', aiLimiter, async (req: Request, res: Response) => {
  const parsed = analyzeBodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: 'Invalid analysis request payload.',
      details: parsed.error.flatten().fieldErrors,
      code: 'INVALID_REQUEST',
    });
    return;
  }

  const input = parsed.data;
  const uid = req.user!.uid;
  const primary = getStoredVideo(input.videoId);
  if (!primary) {
    res.status(404).json({
      error: 'This video binary is not available on the server. Please re-upload it to run new AI inspections.',
      code: 'VIDEO_BINARY_MISSING',
    });
    return;
  }

  const secondary =
    input.mode === 'compare' && input.secondaryVideoId
      ? getStoredVideo(input.secondaryVideoId) || undefined
      : undefined;

  const modelId = getConfiguredModelId();
  const cost = CREDIT_COSTS[input.mode as AnalysisMode];
  const startedAt = Date.now();
  let jobId = '';

  try {
    const job = reserveJob({
      ownerId: uid,
      videoId: input.videoId,
      type: input.mode as AnalysisMode,
      modelId,
      cost,
    });
    jobId = job.id;

    if (input.conversationId) {
      appendConversationMessage(uid, input.conversationId, {
        videoId: input.videoId,
        role: 'user',
        content: input.prompt,
        creditsCharged: 0,
        status: 'complete',
      });
    }

    const { response, primaryGeminiFile, secondaryGeminiFile } = await runVideoIntelligence({
      primaryVideo: primary,
      secondaryVideo: secondary,
      durationSeconds: input.durationSeconds,
      mode: input.mode as AnalysisMode,
      skillId: input.skillId,
      prompt: input.prompt,
      cachedEvents: input.cachedEvents as TimelineEvent[] | undefined,
      cachedSummary: input.cachedSummary,
      history: input.history,
    });

    const latencyMs = Date.now() - startedAt;

    updateStoredVideo(primary.videoId, {
      geminiFileName: primaryGeminiFile.name,
      geminiFileUri: primaryGeminiFile.uri,
      geminiFileState: primaryGeminiFile.state,
    });
    updateWorkspaceVideo(uid, primary.videoId, {
      status: 'ready',
      geminiFileName: primaryGeminiFile.name,
      geminiFileUri: primaryGeminiFile.uri,
      geminiFileState: primaryGeminiFile.state,
      sceneCount: response.events.length,
    });
    if (secondary && secondaryGeminiFile) {
      updateStoredVideo(secondary.videoId, {
        geminiFileName: secondaryGeminiFile.name,
        geminiFileUri: secondaryGeminiFile.uri,
        geminiFileState: secondaryGeminiFile.state,
      });
    }

    let savedAnalysis;
    if (input.saveAnalysis !== false && input.mode !== 'qa') {
      savedAnalysis = saveWorkspaceAnalysis(uid, {
        videoId: input.videoId,
        mode: input.mode as AnalysisMode,
        title: input.title || `${input.mode} analysis`,
        prompt: input.prompt,
        modelId: response.modelId,
        answer: response.answer,
        confidence: response.confidence,
        events: response.events,
        limitations: response.limitations,
        toolTrace: response.toolTrace || [],
        creditsCharged: cost,
      });
    }

    if (input.conversationId) {
      appendConversationMessage(uid, input.conversationId, {
        videoId: input.videoId,
        role: 'assistant',
        content: response.answer,
        confidence: response.confidence,
        events: response.events,
        limitations: response.limitations,
        toolTrace: response.toolTrace || [],
        modelId: response.modelId,
        creditsCharged: cost,
        status: 'complete',
        lastInteractionId: response.interactionId,
      });
    }

    completeJob({
      ownerId: uid,
      jobId,
      videoId: input.videoId,
      operation: input.mode,
      modelId: response.modelId,
      creditsUsed: cost,
      latencyMs,
    });

    res.json({
      ok: true,
      latencyMs,
      geminiFileName: primaryGeminiFile.name,
      geminiFileUri: primaryGeminiFile.uri,
      geminiFileState: primaryGeminiFile.state,
      result: response,
      analysis: savedAnalysis,
      profile: ensureWorkspaceUser(uid, req.user!.name),
    });
  } catch (err) {
    const latencyMs = Date.now() - startedAt;
    const message =
      err instanceof VideoMindApiError ? err.message : err instanceof Error ? err.message : 'Unexpected server error.';
    const code = err instanceof VideoMindApiError ? err.code : 'INTERNAL_ERROR';
    const status = err instanceof VideoMindApiError ? err.status : 500;
    if (jobId) {
      refundJob({
        ownerId: uid,
        jobId,
        videoId: input.videoId,
        operation: input.mode,
        modelId,
        refundAmount: cost,
        errorMessage: message,
        errorCode: code,
        latencyMs,
      });
    }
    res.status(status).json({ error: `${message}${jobId ? ' Reserved credits were refunded.' : ''}`, code, latencyMs });
  }
});

// --- Admin Overview & Config ---
app.get('/api/admin/overview', (_req: Request, res: Response) => {
  res.json({
    ok: true,
    modelId: getConfiguredModelId(),
    geminiConfigured: hasGeminiKey(),
    firebaseConfigured: isFirebaseConfigured(),
    firebaseProjectId: getFirebaseProjectId(),
    authEnabled: false,
    storage: getStorageStats(),
    serverUptimeSeconds: Math.round(process.uptime()),
    dataset: getAdminDataset(),
  });
});

app.put('/api/admin/config', (req: Request, res: Response) => {
  const schema = z.object({
    freeMonthlyCredits: z.number().min(0).max(100000),
    proMonthlyCredits: z.number().min(0).max(100000),
    ultraMonthlyCredits: z.number().min(0).max(100000),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid configuration values.' });
    return;
  }
  res.json({ appConfig: updateAppConfig(parsed.data) });
});

app.post('/api/admin/users/:uid', (req: Request, res: Response) => {
  const schema = z.object({
    plan: z.enum(['free', 'pro', 'ultra']),
    creditDelta: z.number().min(-10000).max(10000),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid user adjustment.' });
    return;
  }
  const updated = adminAdjustUser(String(req.params.uid), parsed.data.plan as PlanId, parsed.data.creditDelta);
  if (!updated) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  res.json({ user: updated });
});

// Periodic temp-file cleanup (every 6 hours)
setInterval(() => {
  cleanupExpiredTempFiles(72);
}, 6 * 3600 * 1000).unref();

// Ensure unknown /api/* routes always return JSON (never Vite HTML)
app.all('/api/*', (_req: Request, res: Response) => {
  res.status(404).json({ error: 'API route not found.', code: 'NOT_FOUND' });
});

// Ensure Express middleware errors (malformed JSON, body-parser, multer, etc.) always return JSON
app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
  if (!req.path.startsWith('/api/')) {
    next(err);
    return;
  }
  if (res.headersSent) {
    next(err);
    return;
  }
  const e = err as { status?: number; statusCode?: number; type?: string; message?: string; code?: string };
  if (e?.type === 'entity.parse.failed') {
    res.status(400).json({ error: 'Invalid JSON request body.', code: 'INVALID_JSON' });
    return;
  }
  if (e?.type === 'entity.too.large') {
    res.status(413).json({ error: 'Request payload is too large.', code: 'PAYLOAD_TOO_LARGE' });
    return;
  }
  const status = typeof e?.status === 'number' ? e.status : typeof e?.statusCode === 'number' ? e.statusCode : 500;
  const message = typeof e?.message === 'string' && e.message.trim() ? e.message : 'Unexpected server error.';
  res.status(status).json({ error: message, code: e?.code || 'INTERNAL_ERROR' });
});

async function startServer(): Promise<void> {
  if (!isProduction) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(
      `VideoMind AI server listening on http://localhost:${PORT} (model: ${getConfiguredModelId()}, geminiKey: ${hasGeminiKey()}, firebase: ${isFirebaseConfigured()}, auth: paused)`
    );
  });
  // Allow generous time for large video uploads and deep video analysis
  server.requestTimeout = 10 * 60 * 1000;
  server.headersTimeout = 10 * 60 * 1000;
  server.keepAliveTimeout = 65 * 1000;
}

startServer().catch((err) => {
  console.error('Failed to start VideoMind AI server:', err);
  process.exit(1);
});
