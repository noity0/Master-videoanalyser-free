import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import {
  DEFAULT_PLANS,
  MAX_CONVERSATION_TITLE_LENGTH,
  MAX_TITLE_LENGTH,
  type AnalysisMode,
  type PlanId,
  type TimelineEvent,
  type ToolTraceEntry,
} from '../shared/constants';
import { db, handleFirestoreError, OperationType } from './firebase';
import type {
  AnalysisDoc,
  AppConfigDoc,
  ConversationDoc,
  CreditTxDoc,
  JobDoc,
  MessageDoc,
  UsageLogDoc,
  UserProfile,
  VideoDoc,
} from './types';

function makeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

function todayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

export async function ensureUserProfile(user: User): Promise<UserProfile> {
  const userPath = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      return snap.data() as UserProfile;
    }

    const displayName = (user.displayName || 'VideoMind User').slice(0, 100);
    const newProfile = {
      uid: user.uid,
      displayName,
      ...(user.photoURL ? { photoURL: user.photoURL.slice(0, 512) } : {}),
      role: 'user' as const,
      plan: 'free' as PlanId,
      creditBalance: DEFAULT_PLANS.free.monthlyCredits,
      monthlyCreditsAllowance: DEFAULT_PLANS.free.monthlyCredits,
      savedVideoCount: 0,
      dailyRequestsUsed: 0,
      dailyResetKey: todayKey(),
      retentionDays: 90,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    const txId = makeId('tx');
    const txRef = doc(db, 'creditTransactions', txId);

    const batch = writeBatch(db);
    batch.set(ref, newProfile);
    batch.set(txRef, {
      id: txId,
      ownerId: user.uid,
      type: 'grant',
      amount: DEFAULT_PLANS.free.monthlyCredits,
      balanceAfter: DEFAULT_PLANS.free.monthlyCredits,
      reason: 'Initial free monthly credit allowance',
      createdAt: serverTimestamp(),
    });
    await batch.commit();

    const created = await getDoc(ref);
    return created.data() as UserProfile;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, userPath);
  }
}

export async function updateUserSettings(
  uid: string,
  patch: { displayName?: string; retentionDays?: number }
): Promise<void> {
  const path = `users/${uid}`;
  try {
    const clean: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (patch.displayName !== undefined) {
      clean.displayName = patch.displayName.trim().slice(0, 100) || 'VideoMind User';
    }
    if (patch.retentionDays !== undefined) {
      clean.retentionDays = Math.max(1, Math.min(3650, Math.round(patch.retentionDays)));
    }
    await updateDoc(doc(db, 'users', uid), clean);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function loadUserProfile(uid: string): Promise<UserProfile | null> {
  try {
    const snap = await getDoc(doc(db, 'users', uid));
    return snap.exists() ? (snap.data() as UserProfile) : null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `users/${uid}`);
  }
}

// --- Videos ---
export async function createVideoRecord(
  ownerId: string,
  data: {
    id: string;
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
    status: 'uploaded' | 'processing' | 'ready' | 'error';
    errorMessage?: string;
  }
): Promise<void> {
  const path = `videos/${data.id}`;
  try {
    await runTransaction(db, async (tx) => {
      const userRef = doc(db, 'users', ownerId);
      const userSnap = await tx.get(userRef);
      const prevCount = userSnap.exists() ? Number((userSnap.data() as UserProfile).savedVideoCount || 0) : 0;

      const payload: Record<string, unknown> = {
        id: data.id,
        ownerId,
        title: data.title.trim().slice(0, MAX_TITLE_LENGTH) || 'Untitled video',
        originalFileName: data.originalFileName.slice(0, 200),
        mimeType: data.mimeType,
        sizeBytes: Math.max(0, Math.round(data.sizeBytes)),
        durationSeconds: Math.max(0, Number(data.durationSeconds.toFixed(1))),
        storageBackend: data.storageBackend,
        status: data.status,
        geminiFileState: data.geminiFileState || 'NONE',
        sceneCount: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (data.description) payload.description = data.description.slice(0, 1000);
      if (data.width) payload.width = Math.round(data.width);
      if (data.height) payload.height = Math.round(data.height);
      if (data.storageKey) payload.storageKey = data.storageKey.slice(0, 256);
      if (data.geminiFileName) payload.geminiFileName = data.geminiFileName.slice(0, 256);
      if (data.geminiFileUri) payload.geminiFileUri = data.geminiFileUri.slice(0, 512);
      if (data.errorMessage) payload.errorMessage = data.errorMessage.slice(0, 500);

      tx.set(doc(db, 'videos', data.id), payload);
      if (userSnap.exists()) {
        tx.update(userRef, {
          savedVideoCount: prevCount + 1,
          updatedAt: serverTimestamp(),
        });
      }
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateVideoRecord(
  videoId: string,
  patch: Partial<
    Pick<
      VideoDoc,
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
): Promise<void> {
  const path = `videos/${videoId}`;
  try {
    const clean: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (patch.title !== undefined) clean.title = patch.title.trim().slice(0, MAX_TITLE_LENGTH) || 'Untitled video';
    if (patch.description !== undefined) clean.description = patch.description.slice(0, 1000);
    if (patch.status !== undefined) clean.status = patch.status;
    if (patch.geminiFileName !== undefined) clean.geminiFileName = patch.geminiFileName.slice(0, 256);
    if (patch.geminiFileUri !== undefined) clean.geminiFileUri = patch.geminiFileUri.slice(0, 512);
    if (patch.geminiFileState !== undefined) clean.geminiFileState = patch.geminiFileState;
    if (patch.errorMessage !== undefined) clean.errorMessage = patch.errorMessage.slice(0, 500);
    if (patch.durationSeconds !== undefined) clean.durationSeconds = Math.max(0, patch.durationSeconds);
    if (patch.width !== undefined) clean.width = patch.width;
    if (patch.height !== undefined) clean.height = patch.height;
    if (patch.sceneCount !== undefined) clean.sceneCount = patch.sceneCount;
    await updateDoc(doc(db, 'videos', videoId), clean);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function loadUserVideos(ownerId: string, maxItems = 50): Promise<VideoDoc[]> {
  try {
    const q = query(
      collection(db, 'videos'),
      where('ownerId', '==', ownerId),
      orderBy('createdAt', 'desc'),
      limit(maxItems)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as VideoDoc);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'videos');
  }
}

export async function loadVideoById(videoId: string): Promise<VideoDoc | null> {
  try {
    const snap = await getDoc(doc(db, 'videos', videoId));
    return snap.exists() ? (snap.data() as VideoDoc) : null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `videos/${videoId}`);
  }
}

export async function deleteVideoCascade(ownerId: string, videoId: string): Promise<void> {
  try {
    const analysesSnap = await getDocs(
      query(collection(db, 'analyses'), where('ownerId', '==', ownerId), where('videoId', '==', videoId), limit(100))
    );
    const convSnap = await getDocs(
      query(collection(db, 'conversations'), where('ownerId', '==', ownerId), where('videoId', '==', videoId), limit(50))
    );
    for (const cDoc of convSnap.docs) {
      const msgSnap = await getDocs(query(collection(db, 'conversations', cDoc.id, 'messages'), limit(200)));
      const msgBatch = writeBatch(db);
      msgSnap.docs.forEach((m) => msgBatch.delete(m.ref));
      if (!msgSnap.empty) await msgBatch.commit();
    }

    const batch = writeBatch(db);
    analysesSnap.docs.forEach((d) => batch.delete(d.ref));
    convSnap.docs.forEach((d) => batch.delete(d.ref));
    batch.delete(doc(db, 'videos', videoId));
    await batch.commit();

    // Decrement saved video count safely
    await runTransaction(db, async (tx) => {
      const userRef = doc(db, 'users', ownerId);
      const snap = await tx.get(userRef);
      if (snap.exists()) {
        const count = Number((snap.data() as UserProfile).savedVideoCount || 0);
        tx.update(userRef, {
          savedVideoCount: Math.max(0, count - 1),
          updatedAt: serverTimestamp(),
        });
      }
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `videos/${videoId}`);
  }
}

// --- Transactional Credit Engine ---
export async function reserveCreditsForJob(params: {
  ownerId: string;
  videoId: string;
  type: AnalysisMode;
  modelId: string;
  cost: number;
  dailyLimit: number;
}): Promise<{ jobId: string; balanceAfter: number }> {
  const jobId = makeId('job');
  const txId = makeId('tx');
  try {
    const result = await runTransaction(db, async (tx) => {
      const userRef = doc(db, 'users', params.ownerId);
      const userSnap = await tx.get(userRef);
      if (!userSnap.exists()) {
        throw new Error('User profile not found.');
      }
      const userData = userSnap.data() as UserProfile;
      const balance = Number(userData.creditBalance || 0);
      const today = todayKey();
      const usedToday = userData.dailyResetKey === today ? Number(userData.dailyRequestsUsed || 0) : 0;

      if (usedToday >= params.dailyLimit) {
        throw new Error(`Daily request limit (${params.dailyLimit}) reached for your ${userData.plan} plan.`);
      }
      if (balance < params.cost) {
        throw new Error(
          `Insufficient credits: this operation requires ${params.cost} credit(s), but your balance is ${balance}.`
        );
      }

      const balanceAfter = balance - params.cost;
      tx.update(userRef, {
        creditBalance: balanceAfter,
        dailyRequestsUsed: usedToday + 1,
        dailyResetKey: today,
        updatedAt: serverTimestamp(),
      });

      tx.set(doc(db, 'jobs', jobId), {
        id: jobId,
        ownerId: params.ownerId,
        videoId: params.videoId,
        type: params.type,
        status: 'running',
        modelId: params.modelId.slice(0, 100),
        creditsReserved: params.cost,
        creditsRefunded: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      tx.set(doc(db, 'creditTransactions', txId), {
        id: txId,
        ownerId: params.ownerId,
        type: 'reserve',
        amount: -params.cost,
        balanceAfter,
        reason: `Reserved for ${params.type} analysis`,
        relatedJobId: jobId,
        relatedVideoId: params.videoId,
        createdAt: serverTimestamp(),
      });

      return { jobId, balanceAfter };
    });
    return result;
  } catch (error) {
    if (error instanceof Error && (error.message.includes('Insufficient credits') || error.message.includes('Daily request limit'))) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, `jobs/${jobId}`);
  }
}

export async function finalizeJobSuccess(params: {
  ownerId: string;
  jobId: string;
  videoId: string;
  operation: string;
  modelId: string;
  creditsUsed: number;
  latencyMs: number;
}): Promise<void> {
  const logId = makeId('log');
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'jobs', params.jobId), {
      status: 'completed',
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'usageLogs', logId), {
      id: logId,
      ownerId: params.ownerId,
      videoId: params.videoId,
      operation: params.operation.slice(0, 64),
      modelId: params.modelId.slice(0, 100),
      creditsUsed: params.creditsUsed,
      latencyMs: Math.max(0, Math.round(params.latencyMs)),
      status: 'ok',
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `jobs/${params.jobId}`);
  }
}

export async function refundFailedJob(params: {
  ownerId: string;
  jobId: string;
  videoId: string;
  operation: string;
  modelId: string;
  refundAmount: number;
  errorMessage: string;
  errorCode?: string;
  latencyMs: number;
}): Promise<void> {
  const txId = makeId('tx');
  const logId = makeId('log');
  try {
    await runTransaction(db, async (tx) => {
      const userRef = doc(db, 'users', params.ownerId);
      const userSnap = await tx.get(userRef);
      const currentBal = userSnap.exists() ? Number((userSnap.data() as UserProfile).creditBalance || 0) : 0;
      const allowance = userSnap.exists() ? Number((userSnap.data() as UserProfile).monthlyCreditsAllowance || 20) : 20;
      const balanceAfter = Math.min(allowance, currentBal + params.refundAmount);

      if (userSnap.exists()) {
        tx.update(userRef, {
          creditBalance: balanceAfter,
          updatedAt: serverTimestamp(),
        });
      }

      tx.update(doc(db, 'jobs', params.jobId), {
        status: 'failed',
        creditsRefunded: params.refundAmount,
        errorMessage: params.errorMessage.slice(0, 500),
        updatedAt: serverTimestamp(),
      });

      tx.set(doc(db, 'creditTransactions', txId), {
        id: txId,
        ownerId: params.ownerId,
        type: 'refund',
        amount: params.refundAmount,
        balanceAfter,
        reason: `Refund: ${params.operation} failed`,
        relatedJobId: params.jobId,
        relatedVideoId: params.videoId,
        createdAt: serverTimestamp(),
      });

      tx.set(doc(db, 'usageLogs', logId), {
        id: logId,
        ownerId: params.ownerId,
        videoId: params.videoId,
        operation: params.operation.slice(0, 64),
        modelId: params.modelId.slice(0, 100),
        creditsUsed: 0,
        latencyMs: Math.max(0, Math.round(params.latencyMs)),
        status: 'error',
        errorCode: (params.errorCode || 'FAILED').slice(0, 100),
        createdAt: serverTimestamp(),
      });
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `jobs/${params.jobId}`);
  }
}

// --- Analyses ---
export async function saveAnalysisRecord(params: {
  ownerId: string;
  videoId: string;
  mode: AnalysisMode;
  title: string;
  prompt: string;
  modelId: string;
  answer: string;
  confidence: 'high' | 'medium' | 'low';
  events: TimelineEvent[];
  limitations: string[];
  toolTrace?: ToolTraceEntry[];
  creditsCharged: number;
}): Promise<string> {
  const id = makeId('an');
  try {
    await setDoc(doc(db, 'analyses', id), {
      id,
      ownerId: params.ownerId,
      videoId: params.videoId,
      mode: params.mode,
      title: params.title.trim().slice(0, 200) || 'Analysis',
      prompt: params.prompt.slice(0, 2000),
      modelId: params.modelId.slice(0, 100),
      status: 'completed',
      answer: params.answer.slice(0, 20000),
      confidence: params.confidence,
      events: params.events.slice(0, 100),
      limitations: params.limitations.slice(0, 30),
      toolTrace: (params.toolTrace || []).slice(0, 30),
      creditsCharged: params.creditsCharged,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `analyses/${id}`);
  }
}

export async function loadUserAnalyses(ownerId: string, videoId?: string, maxItems = 60): Promise<AnalysisDoc[]> {
  try {
    const constraints = [where('ownerId', '==', ownerId)];
    if (videoId) constraints.push(where('videoId', '==', videoId));
    const q = query(collection(db, 'analyses'), ...constraints, orderBy('createdAt', 'desc'), limit(maxItems));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as AnalysisDoc);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'analyses');
  }
}

export async function deleteAnalysisRecord(analysisId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'analyses', analysisId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `analyses/${analysisId}`);
  }
}

// --- Conversations & Messages ---
export async function createConversation(ownerId: string, videoId: string, title: string): Promise<ConversationDoc> {
  const id = makeId('conv');
  try {
    const ref = doc(db, 'conversations', id);
    await setDoc(ref, {
      id,
      ownerId,
      videoId,
      title: title.trim().slice(0, MAX_CONVERSATION_TITLE_LENGTH) || 'New video chat',
      messageCount: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    const snap = await getDoc(ref);
    return snap.data() as ConversationDoc;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `conversations/${id}`);
  }
}

export async function renameConversation(conversationId: string, title: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'conversations', conversationId), {
      title: title.trim().slice(0, MAX_CONVERSATION_TITLE_LENGTH) || 'Untitled chat',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `conversations/${conversationId}`);
  }
}

export async function deleteConversationCascade(conversationId: string): Promise<void> {
  try {
    const msgs = await getDocs(query(collection(db, 'conversations', conversationId, 'messages'), limit(200)));
    const batch = writeBatch(db);
    msgs.docs.forEach((m) => batch.delete(m.ref));
    batch.delete(doc(db, 'conversations', conversationId));
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `conversations/${conversationId}`);
  }
}

export async function loadUserConversations(ownerId: string, videoId?: string): Promise<ConversationDoc[]> {
  try {
    const constraints = [where('ownerId', '==', ownerId)];
    if (videoId) constraints.push(where('videoId', '==', videoId));
    const q = query(collection(db, 'conversations'), ...constraints, orderBy('updatedAt', 'desc'), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as ConversationDoc);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'conversations');
  }
}

export async function loadConversationMessages(conversationId: string): Promise<MessageDoc[]> {
  try {
    const q = query(
      collection(db, 'conversations', conversationId, 'messages'),
      orderBy('createdAt', 'asc'),
      limit(150)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as MessageDoc);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, `conversations/${conversationId}/messages`);
  }
}

export async function addConversationMessage(params: {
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
  lastInteractionId?: string;
}): Promise<string> {
  const id = makeId('msg');
  try {
    await runTransaction(db, async (tx) => {
      const convRef = doc(db, 'conversations', params.conversationId);
      const convSnap = await tx.get(convRef);
      const prevCount = convSnap.exists() ? Number((convSnap.data() as ConversationDoc).messageCount || 0) : 0;

      const msgPayload: Record<string, unknown> = {
        id,
        ownerId: params.ownerId,
        conversationId: params.conversationId,
        videoId: params.videoId,
        role: params.role,
        content: params.content.slice(0, 20000),
        creditsCharged: params.creditsCharged,
        status: params.status,
        createdAt: serverTimestamp(),
      };
      if (params.confidence) msgPayload.confidence = params.confidence;
      if (params.events) msgPayload.events = params.events.slice(0, 60);
      if (params.limitations) msgPayload.limitations = params.limitations.slice(0, 30);
      if (params.toolTrace) msgPayload.toolTrace = params.toolTrace.slice(0, 30);
      if (params.modelId) msgPayload.modelId = params.modelId.slice(0, 100);

      tx.set(doc(db, 'conversations', params.conversationId, 'messages', id), msgPayload);

      const convPatch: Record<string, unknown> = {
        messageCount: prevCount + 1,
        updatedAt: serverTimestamp(),
      };
      if (params.lastInteractionId) {
        convPatch.lastInteractionId = params.lastInteractionId.slice(0, 256);
      }
      if (convSnap.exists()) {
        tx.update(convRef, convPatch);
      }
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `conversations/${params.conversationId}/messages/${id}`);
  }
}

// --- Credits, Jobs, Logs ---
export async function loadUserCreditTransactions(ownerId: string, maxItems = 60): Promise<CreditTxDoc[]> {
  try {
    const q = query(
      collection(db, 'creditTransactions'),
      where('ownerId', '==', ownerId),
      orderBy('createdAt', 'desc'),
      limit(maxItems)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as CreditTxDoc);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'creditTransactions');
  }
}

export async function loadUserJobs(ownerId: string, maxItems = 40): Promise<JobDoc[]> {
  try {
    const q = query(
      collection(db, 'jobs'),
      where('ownerId', '==', ownerId),
      orderBy('createdAt', 'desc'),
      limit(maxItems)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as JobDoc);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'jobs');
  }
}

export async function loadUserUsageLogs(ownerId: string, maxItems = 40): Promise<UsageLogDoc[]> {
  try {
    const q = query(
      collection(db, 'usageLogs'),
      where('ownerId', '==', ownerId),
      orderBy('createdAt', 'desc'),
      limit(maxItems)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as UsageLogDoc);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'usageLogs');
  }
}

// --- App Config & Admin ---
export async function loadAppConfig(): Promise<AppConfigDoc> {
  try {
    const snap = await getDoc(doc(db, 'appConfig', 'platform'));
    if (snap.exists()) return snap.data() as AppConfigDoc;
  } catch {
    // Public config falls back cleanly to defaults if not seeded yet
  }
  return {
    freeMonthlyCredits: DEFAULT_PLANS.free.monthlyCredits,
    proMonthlyCredits: DEFAULT_PLANS.pro.monthlyCredits,
    ultraMonthlyCredits: DEFAULT_PLANS.ultra.monthlyCredits,
    updatedAt: null,
  };
}

export async function saveAppConfig(config: Omit<AppConfigDoc, 'updatedAt'>): Promise<void> {
  try {
    await setDoc(doc(db, 'appConfig', 'platform'), {
      ...config,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'appConfig/platform');
  }
}

export async function loadAdminDataset(): Promise<{
  users: UserProfile[];
  videos: VideoDoc[];
  jobs: JobDoc[];
  usageLogs: UsageLogDoc[];
}> {
  try {
    const [usersSnap, videosSnap, jobsSnap, logsSnap] = await Promise.all([
      getDocs(query(collection(db, 'users'), limit(100))),
      getDocs(query(collection(db, 'videos'), orderBy('createdAt', 'desc'), limit(100))),
      getDocs(query(collection(db, 'jobs'), orderBy('createdAt', 'desc'), limit(100))),
      getDocs(query(collection(db, 'usageLogs'), orderBy('createdAt', 'desc'), limit(100))),
    ]);
    return {
      users: usersSnap.docs.map((d) => d.data() as UserProfile),
      videos: videosSnap.docs.map((d) => d.data() as VideoDoc),
      jobs: jobsSnap.docs.map((d) => d.data() as JobDoc),
      usageLogs: logsSnap.docs.map((d) => d.data() as UsageLogDoc),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'admin/dataset');
  }
}

export async function adminUpdateUserCreditsAndPlan(params: {
  targetUid: string;
  plan: PlanId;
  creditBalance: number;
  monthlyCreditsAllowance: number;
}): Promise<void> {
  const txId = makeId('tx');
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'users', params.targetUid), {
      plan: params.plan,
      creditBalance: Math.max(0, Math.round(params.creditBalance)),
      monthlyCreditsAllowance: Math.max(0, Math.round(params.monthlyCreditsAllowance)),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'creditTransactions', txId), {
      id: txId,
      ownerId: params.targetUid,
      type: 'admin_adjust',
      amount: 0,
      balanceAfter: Math.max(0, Math.round(params.creditBalance)),
      reason: `Admin updated plan to ${params.plan} and balance to ${params.creditBalance}`,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${params.targetUid}`);
  }
}

export async function deleteAllUserData(ownerId: string): Promise<void> {
  try {
    const [videos, analyses, convs, jobs, txs, logs] = await Promise.all([
      getDocs(query(collection(db, 'videos'), where('ownerId', '==', ownerId), limit(100))),
      getDocs(query(collection(db, 'analyses'), where('ownerId', '==', ownerId), limit(100))),
      getDocs(query(collection(db, 'conversations'), where('ownerId', '==', ownerId), limit(100))),
      getDocs(query(collection(db, 'jobs'), where('ownerId', '==', ownerId), limit(100))),
      getDocs(query(collection(db, 'creditTransactions'), where('ownerId', '==', ownerId), limit(100))),
      getDocs(query(collection(db, 'usageLogs'), where('ownerId', '==', ownerId), limit(100))),
    ]);

    for (const cDoc of convs.docs) {
      const mSnap = await getDocs(query(collection(db, 'conversations', cDoc.id, 'messages'), limit(200)));
      const mb = writeBatch(db);
      mSnap.docs.forEach((m) => mb.delete(m.ref));
      if (!mSnap.empty) await mb.commit();
    }

    const batch = writeBatch(db);
    videos.docs.forEach((d) => batch.delete(d.ref));
    analyses.docs.forEach((d) => batch.delete(d.ref));
    convs.docs.forEach((d) => batch.delete(d.ref));
    jobs.docs.forEach((d) => batch.delete(d.ref));
    txs.docs.forEach((d) => batch.delete(d.ref));
    logs.docs.forEach((d) => batch.delete(d.ref));
    batch.delete(doc(db, 'users', ownerId));
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${ownerId}`);
  }
}
