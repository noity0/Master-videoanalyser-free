export const DEFAULT_MODEL_ID = 'gemini-3.5-flash-lite';

export const ID_PATTERN = /^[a-zA-Z0-9_-]+$/;
export const MAX_ID_LENGTH = 128;
export const MAX_TITLE_LENGTH = 160;
export const MAX_CONVERSATION_TITLE_LENGTH = 140;
export const MAX_PROMPT_LENGTH = 2000;

export const ALLOWED_VIDEO_MIME_TYPES = [
  'video/mp4',
  'video/quicktime',
  'video/webm',
] as const;

export type AllowedVideoMimeType = (typeof ALLOWED_VIDEO_MIME_TYPES)[number];

export type PlanId = 'free' | 'pro' | 'ultra';

export interface PlanDefinition {
  id: PlanId;
  name: string;
  tagline: string;
  monthlyPriceUsd: number;
  monthlyCredits: number;
  maxSavedVideos: number;
  dailyRequestLimit: number;
  features: string[];
}

export const DEFAULT_PLANS: Record<PlanId, PlanDefinition> = {
  free: {
    id: 'free',
    name: 'Free',
    tagline: 'For evaluating video intelligence',
    monthlyPriceUsd: 0,
    monthlyCredits: 20,
    maxSavedVideos: 3,
    dailyRequestLimit: 15,
    features: [
      '20 monthly analysis credits',
      'Up to 3 saved private videos',
      'Deep & scene-by-scene analysis',
      'Basic timestamp search',
    ],
  },
  pro: {
    id: 'pro',
    name: 'Pro',
    tagline: 'For creators, analysts, and researchers',
    monthlyPriceUsd: 5.99,
    monthlyCredits: 300,
    maxSavedVideos: 25,
    dailyRequestLimit: 120,
    features: [
      '300 monthly analysis credits',
      'Up to 25 saved private videos',
      'Full dynamic inspection agent',
      'Persistent follow-up chat & reports',
    ],
  },
  ultra: {
    id: 'ultra',
    name: 'Ultra',
    tagline: 'For teams processing heavy video libraries',
    monthlyPriceUsd: 12.99,
    monthlyCredits: 1000,
    maxSavedVideos: 100,
    dailyRequestLimit: 400,
    features: [
      '1,000 monthly analysis credits',
      'Up to 100 saved private videos',
      'Multi-video comparison mode',
      'Priority queue & structured exports',
    ],
  },
};

export type AnalysisMode =
  | 'deep'
  | 'scenes'
  | 'audio'
  | 'timestamp'
  | 'objects'
  | 'qa'
  | 'compare'
  | 'report';

export const CREDIT_COSTS: Record<AnalysisMode, number> = {
  deep: 4,
  scenes: 3,
  audio: 3,
  timestamp: 2,
  objects: 2,
  qa: 1,
  compare: 5,
  report: 4,
};

export const ANALYSIS_MODE_META: Record<
  AnalysisMode,
  { label: string; description: string; defaultPrompt: string }
> = {
  deep: {
    label: 'Deep Video Analysis',
    description: 'Comprehensive chronological breakdown of visuals, speech, and event transitions.',
    defaultPrompt:
      'Perform a comprehensive chronological deep analysis of this video. Identify key scenes, actions, spoken content, audio cues, transitions, and relationships between events with exact timestamps.',
  },
  scenes: {
    label: 'Scene-by-Scene Analysis',
    description: 'Detect meaningful scene boundaries with visual descriptions and timestamps.',
    defaultPrompt:
      'Break this video down scene by scene. For each meaningful scene transition, provide exact start_seconds, end_seconds, evidence_type, and a concise visual description.',
  },
  audio: {
    label: 'Audio Intelligence',
    description: 'Separate spoken dialogue and ambient sound cues from visual observations.',
    defaultPrompt:
      'Analyze the spoken dialogue and notable audio events in this video. Clearly distinguish audio observations from visual context and cite exact timestamps.',
  },
  timestamp: {
    label: 'Timestamp Intelligence',
    description: 'Locate exact moments, quotes, appearances, or actions on the timeline.',
    defaultPrompt:
      'Identify the most notable key moments and exact timestamp intervals across this video.',
  },
  objects: {
    label: 'Objects & Actions',
    description: 'Catalog visible objects, tools, participants, and key physical actions.',
    defaultPrompt:
      'List the significant visible objects, people, environment details, and physical actions observed in this video along with the timestamps where they appear.',
  },
  qa: {
    label: 'Video Question Answering',
    description: 'Ask natural-language questions grounded in inspected video evidence.',
    defaultPrompt: 'What are the most important events that happen in this video?',
  },
  compare: {
    label: 'Multi-Video Comparison',
    description: 'Compare pacing, visuals, audio, and key moments against another library video.',
    defaultPrompt:
      'Compare this video with the selected reference video, highlighting shared events, differences in pacing, visual composition, and spoken content.',
  },
  report: {
    label: 'Structured Report',
    description: 'Generate an executive-ready, exportable structured intelligence report.',
    defaultPrompt:
      'Generate a structured executive analysis report covering overview, chronological key events, visual findings, audio findings, open questions, and limitations.',
  },
};

export interface TimelineEvent {
  start_seconds: number;
  end_seconds: number;
  description: string;
  evidence_type: 'visual' | 'audio' | 'multimodal';
  label?: string;
}

export interface ToolTraceEntry {
  tool: string;
  status: 'ok' | 'error';
  summary: string;
  durationMs: number;
}

export interface StructuredAIResponse {
  answer: string;
  events: TimelineEvent[];
  confidence: 'high' | 'medium' | 'low';
  limitations: string[];
  toolTrace?: ToolTraceEntry[];
  modelId: string;
  interactionId?: string;
  usage?: {
    inputTokens?: number;
    outputTokens?: number;
  };
}

export function formatTimestamp(seconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (hrs > 0) {
    return `${hrs}:${pad(mins)}:${pad(secs)}`;
  }
  return `${pad(mins)}:${pad(secs)}`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const exp = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / 1024 ** exp).toFixed(exp === 0 ? 0 : 1)} ${units[exp]}`;
}
