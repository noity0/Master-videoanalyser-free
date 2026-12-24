import type { AnalysisMode, PlanId, TimelineEvent, ToolTraceEntry } from '../shared/constants';

export interface UserProfile {
  uid: string;
  displayName: string;
  role: 'user' | 'admin';
  plan: PlanId;
  creditBalance: number;
  monthlyCreditsAllowance: number;
  savedVideoCount: number;
  dailyRequestsUsed?: number;
  dailyResetKey?: string;
  retentionDays: number;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface VideoDoc {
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
  sceneCount?: number;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface AnalysisDoc {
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
  toolTrace?: ToolTraceEntry[];
  creditsCharged: number;
  errorMessage?: string;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface ConversationDoc {
  id: string;
  ownerId: string;
  videoId: string;
  title: string;
  lastInteractionId?: string;
  messageCount: number;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface MessageDoc {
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
  createdAt: string | null;
}

export interface JobDoc {
  id: string;
  ownerId: string;
  videoId: string;
  type: AnalysisMode | 'upload';
  status: 'queued' | 'running' | 'completed' | 'failed';
  modelId: string;
  creditsReserved: number;
  creditsRefunded: number;
  errorMessage?: string;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface CreditTxDoc {
  id: string;
  ownerId: string;
  type: 'grant' | 'reserve' | 'deduct' | 'refund' | 'plan_reset' | 'admin_adjust';
  amount: number;
  balanceAfter: number;
  reason: string;
  relatedJobId?: string;
  relatedVideoId?: string;
  createdAt: string | null;
}

export interface UsageLogDoc {
  id: string;
  ownerId: string;
  videoId?: string;
  operation: string;
  modelId: string;
  creditsUsed: number;
  latencyMs: number;
  status: 'ok' | 'error';
  errorCode?: string;
  createdAt: string | null;
}

export interface AppConfigDoc {
  freeMonthlyCredits: number;
  proMonthlyCredits: number;
  ultraMonthlyCredits: number;
  updatedAt: string | null;
}

export interface HealthInfo {
  ok: boolean;
  modelId: string;
  geminiConfigured: boolean;
  firebaseConfigured: boolean;
  firebaseProjectId: string | null;
  authEnabled: boolean;
  storageBackend: string;
  allowedMimeTypes: string[];
}
