import type { AnalysisMode, PlanId, StructuredAIResponse, TimelineEvent } from '../shared/constants';
import type {
  AnalysisDoc,
  AppConfigDoc,
  ConversationDoc,
  CreditTxDoc,
  HealthInfo,
  JobDoc,
  MessageDoc,
  UsageLogDoc,
  UserProfile,
  VideoDoc,
} from './types';

function friendlyHttpError(status: number, rawText: string): string {
  const trimmed = (rawText || '').trim();
  const isHtml = trimmed.startsWith('<') || /<html[\s>]/i.test(trimmed) || /<!doctype html/i.test(trimmed);

  if (status === 413) {
    return 'This video file is larger than the hosting proxy allows for a single upload. Please compress or trim the video and try again.';
  }
  if (status === 502 || status === 503 || status === 504) {
    return 'The server was temporarily restarting or timed out while processing. Please retry in a few seconds.';
  }
  if (status === 429) {
    return 'Too many requests right now. Please wait a moment and try again.';
  }
  if (status === 404 && isHtml) {
    return 'The requested server endpoint was not found. Please refresh the app and retry.';
  }
  if (isHtml || !trimmed) {
    return `Server returned an unexpected response (HTTP ${status}). Please retry.`;
  }
  return trimmed.slice(0, 280);
}

function parseJsonSafe<T>(rawText: string, status: number): T {
  const trimmed = (rawText || '').trim();
  if (!trimmed) {
    throw new Error(friendlyHttpError(status, ''));
  }
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    throw new Error(friendlyHttpError(status, trimmed));
  }
}

async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      ...init,
      headers: {
        Accept: 'application/json',
        ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
        ...(init?.headers || {}),
      },
    });
  } catch (networkErr) {
    const msg = networkErr instanceof Error ? networkErr.message : 'Network error';
    throw new Error(`Unable to reach the server (${msg}). Please check your connection and retry.`);
  }

  const rawText = await res.text();
  if (!res.ok) {
    try {
      const parsed = JSON.parse(rawText) as { error?: string; code?: string };
      const err = new Error(parsed.error || friendlyHttpError(res.status, rawText)) as Error & { code?: string };
      err.code = parsed.code;
      throw err;
    } catch (inner) {
      if (inner instanceof Error && inner.name !== 'SyntaxError') {
        throw inner;
      }
      throw new Error(friendlyHttpError(res.status, rawText));
    }
  }

  return parseJsonSafe<T>(rawText, res.status);
}

export async function fetchHealth(): Promise<HealthInfo> {
  return apiJson<HealthInfo>('/api/health');
}

export async function fetchWorkspaceProfile(): Promise<{ profile: UserProfile; appConfig: AppConfigDoc }> {
  return apiJson<{ profile: UserProfile; appConfig: AppConfigDoc }>('/api/workspace/profile');
}

export async function updateWorkspaceProfile(patch: {
  displayName?: string;
  retentionDays?: number;
}): Promise<{ profile: UserProfile }> {
  return apiJson<{ profile: UserProfile }>('/api/workspace/profile', {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

export async function resetWorkspaceAllData(): Promise<{ ok: boolean; profile: UserProfile }> {
  return apiJson<{ ok: boolean; profile: UserProfile }>('/api/workspace/data', { method: 'DELETE' });
}

export async function listVideosApi(): Promise<VideoDoc[]> {
  const data = await apiJson<{ videos: VideoDoc[] }>('/api/workspace/videos');
  return data.videos;
}

export async function renameVideoApi(
  videoId: string,
  patch: { title?: string; description?: string }
): Promise<VideoDoc> {
  const data = await apiJson<{ video: VideoDoc }>(`/api/workspace/videos/${encodeURIComponent(videoId)}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
  return data.video;
}

export interface UploadVideoResponse {
  videoId: string;
  video: VideoDoc;
  storageBackend: 'server_private';
  storageKey: string;
  sizeBytes: number;
  mimeType: 'video/mp4' | 'video/quicktime' | 'video/webm';
  geminiFileName?: string;
  geminiFileUri?: string;
  geminiFileState: 'NONE' | 'PROCESSING' | 'ACTIVE' | 'FAILED';
  geminiUploadError?: string;
  streamToken: string;
}

export async function uploadVideoWithProgress(params: {
  file: File;
  videoId: string;
  title: string;
  description?: string;
  durationSeconds: number;
  width?: number;
  height?: number;
  onProgress: (percent: number) => void;
  signal: AbortSignal;
}): Promise<UploadVideoResponse> {
  return new Promise<UploadVideoResponse>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/videos/upload', true);
    xhr.timeout = 10 * 60 * 1000;
    xhr.setRequestHeader('Accept', 'application/json');

    const onAbort = () => {
      xhr.abort();
      reject(new DOMException('Upload canceled by user.', 'AbortError'));
    };
    params.signal.addEventListener('abort', onAbort, { once: true });

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && ev.total > 0) {
        params.onProgress(Math.round((ev.loaded / ev.total) * 100));
      }
    };

    xhr.onload = () => {
      params.signal.removeEventListener('abort', onAbort);
      const rawText = xhr.responseText || '';
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          resolve(parseJsonSafe<UploadVideoResponse>(rawText, xhr.status));
        } catch (err) {
          reject(err instanceof Error ? err : new Error('Invalid upload response from server.'));
        }
        return;
      }

      try {
        const parsed = JSON.parse(rawText) as { error?: string };
        reject(new Error(parsed.error || friendlyHttpError(xhr.status, rawText)));
      } catch {
        reject(new Error(friendlyHttpError(xhr.status, rawText)));
      }
    };

    xhr.ontimeout = () => {
      params.signal.removeEventListener('abort', onAbort);
      reject(new Error('Upload timed out. Please try again with a stable connection or smaller clip.'));
    };

    xhr.onerror = () => {
      params.signal.removeEventListener('abort', onAbort);
      reject(new Error('Network error during upload. Please retry.'));
    };

    const form = new FormData();
    form.append('videoId', params.videoId);
    form.append('title', params.title);
    if (params.description) form.append('description', params.description);
    form.append('durationSeconds', String(params.durationSeconds || 0));
    if (params.width) form.append('width', String(params.width));
    if (params.height) form.append('height', String(params.height));
    form.append('video', params.file);
    xhr.send(form);
  });
}

export async function getPrivateStreamUrl(videoId: string): Promise<{
  streamUrl: string;
  geminiFileState: string;
}> {
  return apiJson<{ streamUrl: string; geminiFileState: string }>(
    `/api/videos/${encodeURIComponent(videoId)}/stream-token`,
    { method: 'POST' }
  );
}

export async function deleteServerVideo(videoId: string): Promise<void> {
  await apiJson(`/api/videos/${encodeURIComponent(videoId)}`, { method: 'DELETE' });
}

export async function listAnalysesApi(videoId?: string): Promise<AnalysisDoc[]> {
  const q = videoId ? `?videoId=${encodeURIComponent(videoId)}` : '';
  const data = await apiJson<{ analyses: AnalysisDoc[] }>(`/api/workspace/analyses${q}`);
  return data.analyses;
}

export async function deleteAnalysisApi(analysisId: string): Promise<void> {
  await apiJson(`/api/workspace/analyses/${encodeURIComponent(analysisId)}`, { method: 'DELETE' });
}

export async function listConversationsApi(videoId?: string): Promise<ConversationDoc[]> {
  const q = videoId ? `?videoId=${encodeURIComponent(videoId)}` : '';
  const data = await apiJson<{ conversations: ConversationDoc[] }>(`/api/workspace/conversations${q}`);
  return data.conversations;
}

export async function createConversationApi(videoId: string, title: string): Promise<ConversationDoc> {
  const data = await apiJson<{ conversation: ConversationDoc }>('/api/workspace/conversations', {
    method: 'POST',
    body: JSON.stringify({ videoId, title }),
  });
  return data.conversation;
}

export async function renameConversationApi(convId: string, title: string): Promise<ConversationDoc> {
  const data = await apiJson<{ conversation: ConversationDoc }>(
    `/api/workspace/conversations/${encodeURIComponent(convId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify({ title }),
    }
  );
  return data.conversation;
}

export async function deleteConversationApi(convId: string): Promise<void> {
  await apiJson(`/api/workspace/conversations/${encodeURIComponent(convId)}`, { method: 'DELETE' });
}

export async function listConversationMessagesApi(convId: string): Promise<MessageDoc[]> {
  const data = await apiJson<{ messages: MessageDoc[] }>(
    `/api/workspace/conversations/${encodeURIComponent(convId)}/messages`
  );
  return data.messages;
}

export async function fetchCreditsApi(): Promise<{
  transactions: CreditTxDoc[];
  jobs: JobDoc[];
  usageLogs: UsageLogDoc[];
}> {
  return apiJson('/api/workspace/credits');
}

export interface AnalyzeApiResponse {
  ok: boolean;
  latencyMs: number;
  geminiFileName: string;
  geminiFileUri: string;
  geminiFileState: 'PROCESSING' | 'ACTIVE' | 'FAILED';
  result: StructuredAIResponse;
  analysis?: AnalysisDoc;
  profile: UserProfile;
}

export async function runAnalyzeApi(payload: {
  videoId: string;
  secondaryVideoId?: string;
  durationSeconds: number;
  mode: AnalysisMode;
  skillId?: string;
  prompt: string;
  title?: string;
  conversationId?: string;
  saveAnalysis?: boolean;
  cachedEvents?: TimelineEvent[];
  cachedSummary?: string;
  history?: Array<{ role: 'user' | 'assistant'; content: string }>;
}): Promise<AnalyzeApiResponse> {
  return apiJson<AnalyzeApiResponse>('/api/analyze', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function fetchAdminOverview(): Promise<{
  modelId: string;
  geminiConfigured: boolean;
  firebaseConfigured: boolean;
  firebaseProjectId: string | null;
  authEnabled: boolean;
  storage: { totalFiles: number; totalBytes: number };
  serverUptimeSeconds: number;
  dataset: {
    users: UserProfile[];
    videos: VideoDoc[];
    jobs: JobDoc[];
    usageLogs: UsageLogDoc[];
    appConfig: AppConfigDoc;
  };
}> {
  return apiJson('/api/admin/overview');
}

export async function saveAdminConfigApi(
  config: Omit<AppConfigDoc, 'updatedAt'>
): Promise<{ appConfig: AppConfigDoc }> {
  return apiJson('/api/admin/config', {
    method: 'PUT',
    body: JSON.stringify(config),
  });
}

export async function adjustAdminUserApi(
  uid: string,
  plan: PlanId,
  creditDelta: number
): Promise<{ user: UserProfile }> {
  return apiJson(`/api/admin/users/${encodeURIComponent(uid)}`, {
    method: 'POST',
    body: JSON.stringify({ plan, creditDelta }),
  });
}
