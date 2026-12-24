import { GoogleGenAI } from '@google/genai';
import { DEFAULT_MODEL_ID, type AnalysisMode, type StructuredAIResponse, type TimelineEvent, type ToolTraceEntry } from '../src/shared/constants.ts';
import { detectRelevantSkills, findSkillById } from '../src/shared/analysisSkills.ts';
import type { StoredVideoRecord } from './storage.ts';
import { resolveSafeVideoPath } from './storage.ts';

export class VideoMindApiError extends Error {
  status: number;
  code: string;

  constructor(message: string, status = 500, code = 'INTERNAL_ERROR') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function getConfiguredModelId(): string {
  return DEFAULT_MODEL_ID;
}

export function hasGeminiKey(): boolean {
  return Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim().length > 10);
}

function getClient(): GoogleGenAI {
  if (!hasGeminiKey()) {
    throw new VideoMindApiError(
      'GEMINI_API_KEY is not configured on the server. Add it in Settings > Secrets to run video analysis.',
      503,
      'API_KEY_MISSING'
    );
  }
  return new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function mapGeminiError(err: unknown, modelId: string): VideoMindApiError {
  if (err instanceof VideoMindApiError) return err;
  const rawMessage = err instanceof Error ? err.message : String(err);
  const upper = rawMessage.toUpperCase();

  if (upper.includes('API_KEY_INVALID') || upper.includes('PERMISSION_DENIED') || upper.includes('403')) {
    return new VideoMindApiError(
      'Gemini API denied access. Please check your GEMINI_API_KEY in Settings > Secrets.',
      403,
      'API_KEY_INVALID'
    );
  }
  if (upper.includes('NOT_FOUND') || upper.includes('404')) {
    return new VideoMindApiError(
      `The configured model "${modelId}" was not found or is unavailable for this API key. VideoMind AI never silently substitutes another model.`,
      404,
      'MODEL_UNAVAILABLE'
    );
  }
  if (upper.includes('RESOURCE_EXHAUSTED') || upper.includes('429') || upper.includes('QUOTA')) {
    return new VideoMindApiError(
      'Gemini API rate limit or quota exceeded. Please retry shortly or check your API billing tier.',
      429,
      'QUOTA_EXCEEDED'
    );
  }
  if (upper.includes('TIMEOUT') || upper.includes('DEADLINE')) {
    return new VideoMindApiError('Video inspection timed out. Try a shorter prompt or retry.', 504, 'TIMEOUT');
  }
  return new VideoMindApiError(`Gemini request failed: ${rawMessage}`, 502, 'UPSTREAM_ERROR');
}

export interface UploadedGeminiFile {
  name: string;
  uri: string;
  state: 'PROCESSING' | 'ACTIVE' | 'FAILED';
}

export async function uploadVideoToGeminiFiles(record: StoredVideoRecord): Promise<UploadedGeminiFile> {
  const ai = getClient();
  const absPath = resolveSafeVideoPath(record.relativePath);
  const modelId = getConfiguredModelId();

  try {
    let uploaded = await ai.files.upload({
      file: absPath,
      config: {
        mimeType: record.mimeType,
        displayName: record.originalFileName.slice(0, 120),
      },
    });

    const maxWaitMs = 90_000;
    const start = Date.now();
    while (uploaded.state === 'PROCESSING' && Date.now() - start < maxWaitMs) {
      await new Promise((r) => setTimeout(r, 2500));
      if (!uploaded.name) break;
      uploaded = await ai.files.get({ name: uploaded.name });
    }

    if (!uploaded.name || !uploaded.uri) {
      throw new VideoMindApiError('Gemini Files API did not return a valid file URI.', 502, 'FILES_API_ERROR');
    }

    if (uploaded.state === 'FAILED') {
      throw new VideoMindApiError(
        'Gemini could not decode this video file. Ensure it is a valid MP4, MOV, or WebM stream.',
        422,
        'VIDEO_DECODE_FAILED'
      );
    }

    return {
      name: uploaded.name,
      uri: uploaded.uri,
      state: uploaded.state === 'ACTIVE' ? 'ACTIVE' : 'PROCESSING',
    };
  } catch (err) {
    throw mapGeminiError(err, modelId);
  }
}

export async function deleteGeminiFileBestEffort(fileName?: string): Promise<void> {
  if (!fileName || !hasGeminiKey()) return;
  try {
    const ai = getClient();
    await ai.files.delete({ name: fileName });
  } catch {
    // Ignore expired or already-deleted remote file
  }
}

export async function ensureGeminiFileActive(record: StoredVideoRecord): Promise<UploadedGeminiFile> {
  const ai = getClient();
  const modelId = getConfiguredModelId();

  if (record.geminiFileName && record.geminiFileUri) {
    try {
      const existing = await ai.files.get({ name: record.geminiFileName });
      if (existing.state === 'ACTIVE' && existing.uri && existing.name) {
        return { name: existing.name, uri: existing.uri, state: 'ACTIVE' };
      }
      if (existing.state === 'PROCESSING' && existing.name && existing.uri) {
        const start = Date.now();
        let polled = existing;
        while (polled.state === 'PROCESSING' && Date.now() - start < 60_000) {
          await new Promise((r) => setTimeout(r, 2000));
          polled = await ai.files.get({ name: polled.name! });
        }
        if (polled.state === 'ACTIVE' && polled.uri && polled.name) {
          return { name: polled.name, uri: polled.uri, state: 'ACTIVE' };
        }
      }
    } catch {
      // File may have expired on Gemini Files API (48h TTL) -> re-upload from private server storage
    }
  }

  return uploadVideoToGeminiFiles(record);
}

const STRUCTURED_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    answer: {
      type: 'string',
      description: 'Direct, thorough, well-structured answer in Markdown grounded strictly in observed video/audio evidence.',
    },
    events: {
      type: 'array',
      description: 'Relevant chronological timestamps directly observed in the video. Never invent timestamps.',
      items: {
        type: 'object',
        properties: {
          start_seconds: { type: 'number', description: 'Start time in seconds (>= 0).' },
          end_seconds: { type: 'number', description: 'End time in seconds (>= start_seconds).' },
          description: { type: 'string', description: 'Concrete observation of what is seen or heard.' },
          evidence_type: { type: 'string', enum: ['visual', 'audio', 'multimodal'] },
          label: { type: 'string', description: 'Short 2-5 word event label.' },
        },
        required: ['start_seconds', 'end_seconds', 'description', 'evidence_type'],
      },
    },
    confidence: {
      type: 'string',
      enum: ['high', 'medium', 'low'],
    },
    limitations: {
      type: 'array',
      items: { type: 'string' },
      description: 'Explicit caveats such as silent video, low light, obscured view, or uncertain audio.',
    },
  },
  required: ['answer', 'events', 'confidence', 'limitations'],
};

function sanitizeStructuredPayload(
  rawText: string | undefined,
  videoDurationSeconds: number,
  modelId: string,
  toolTrace: ToolTraceEntry[],
  interactionId?: string
): StructuredAIResponse {
  const cleaned = (rawText || '').trim();
  let parsed: Record<string, unknown> | null = null;
  if (cleaned) {
    try {
      parsed = JSON.parse(cleaned) as Record<string, unknown>;
    } catch {
      const startIdx = cleaned.indexOf('{');
      const endIdx = cleaned.lastIndexOf('}');
      if (startIdx >= 0 && endIdx > startIdx) {
        try {
          parsed = JSON.parse(cleaned.slice(startIdx, endIdx + 1)) as Record<string, unknown>;
        } catch {
          parsed = null;
        }
      }
    }
  }

  if (!parsed) {
    return {
      answer: cleaned || 'No textual response was returned by the model.',
      events: [],
      confidence: 'low',
      limitations: ['Response could not be parsed as strict JSON; timestamps were not extracted.'],
      toolTrace,
      modelId,
      interactionId,
    };
  }

  const rawEvents = Array.isArray(parsed.events) ? parsed.events : [];
  const events: TimelineEvent[] = rawEvents
    .slice(0, 60)
    .map((item) => {
      if (!item || typeof item !== 'object') return null;
      const obj = item as Record<string, unknown>;
      const startRaw = Number(obj.start_seconds);
      const endRaw = Number(obj.end_seconds);
      if (!Number.isFinite(startRaw) || startRaw < 0) return null;
      const clampedStart = videoDurationSeconds > 0 ? Math.min(startRaw, videoDurationSeconds) : startRaw;
      const clampedEnd = Number.isFinite(endRaw)
        ? Math.max(clampedStart, videoDurationSeconds > 0 ? Math.min(endRaw, videoDurationSeconds) : endRaw)
        : clampedStart;
      const evType =
        obj.evidence_type === 'audio' || obj.evidence_type === 'multimodal' ? obj.evidence_type : 'visual';
      const description = typeof obj.description === 'string' ? obj.description.slice(0, 600) : '';
      if (!description) return null;
      const event: TimelineEvent = {
        start_seconds: Math.round(clampedStart * 10) / 10,
        end_seconds: Math.round(clampedEnd * 10) / 10,
        description,
        evidence_type: evType,
      };
      if (typeof obj.label === 'string' && obj.label.trim()) {
        event.label = obj.label.trim().slice(0, 64);
      }
      return event;
    })
    .filter((v): v is TimelineEvent => v !== null);

  const confidence =
    parsed.confidence === 'high' || parsed.confidence === 'low' ? parsed.confidence : 'medium';

  const limitations = Array.isArray(parsed.limitations)
    ? parsed.limitations
        .filter((l): l is string => typeof l === 'string' && l.trim().length > 0)
        .slice(0, 20)
        .map((l) => l.slice(0, 300))
    : [];

  return {
    answer: typeof parsed.answer === 'string' && parsed.answer.trim() ? parsed.answer : 'Analysis completed.',
    events,
    confidence,
    limitations,
    toolTrace,
    modelId,
    interactionId,
  };
}

export interface RunAnalysisParams {
  primaryVideo: StoredVideoRecord;
  secondaryVideo?: StoredVideoRecord;
  durationSeconds: number;
  mode: AnalysisMode;
  skillId?: string;
  prompt: string;
  cachedEvents?: TimelineEvent[];
  cachedSummary?: string;
  previousInteractionId?: string;
  history?: Array<{ role: 'user' | 'assistant'; content: string }>;
}

const INSPECTION_TOOLS = [
  {
    type: 'function' as const,
    name: 'search_timeline',
    description: 'Search cached timeline events and scene descriptions from earlier analysis using keywords or a time window.',
    parameters: {
      type: 'object',
      properties: {
        keywords: { type: 'string', description: 'Space-separated terms to look for.' },
        start_seconds: { type: 'number', description: 'Optional lower time bound in seconds.' },
        end_seconds: { type: 'number', description: 'Optional upper time bound in seconds.' },
      },
      required: ['keywords'],
    },
  },
  {
    type: 'function' as const,
    name: 'get_scene_details',
    description: 'Retrieve cached scene records overlapping a specific timestamp in seconds.',
    parameters: {
      type: 'object',
      properties: {
        timestamp_seconds: { type: 'number', description: 'Timestamp in seconds.' },
      },
      required: ['timestamp_seconds'],
    },
  },
  {
    type: 'function' as const,
    name: 'inspect_video',
    description: 'Request focused visual inspection context for a specific video time interval.',
    parameters: {
      type: 'object',
      properties: {
        start_seconds: { type: 'number' },
        end_seconds: { type: 'number' },
        focus: { type: 'string', description: 'What visual details, objects, or actions to verify.' },
      },
      required: ['start_seconds', 'end_seconds', 'focus'],
    },
  },
  {
    type: 'function' as const,
    name: 'inspect_audio',
    description: 'Request focused audio/dialogue inspection for a specific video time interval.',
    parameters: {
      type: 'object',
      properties: {
        start_seconds: { type: 'number' },
        end_seconds: { type: 'number' },
        focus: { type: 'string', description: 'Spoken words or sound cues to verify.' },
      },
      required: ['start_seconds', 'end_seconds', 'focus'],
    },
  },
  {
    type: 'function' as const,
    name: 'compare_segments',
    description: 'Compare two intervals within the cached timeline metadata.',
    parameters: {
      type: 'object',
      properties: {
        segment_a_start: { type: 'number' },
        segment_a_end: { type: 'number' },
        segment_b_start: { type: 'number' },
        segment_b_end: { type: 'number' },
      },
      required: ['segment_a_start', 'segment_a_end', 'segment_b_start', 'segment_b_end'],
    },
  },
];

function executeValidatedInspectionTool(
  name: string,
  argsRaw: unknown,
  cachedEvents: TimelineEvent[],
  durationSeconds: number
): { result: Record<string, unknown>; summary: string } {
  const args = argsRaw && typeof argsRaw === 'object' ? (argsRaw as Record<string, unknown>) : {};

  if (name === 'search_timeline') {
    const keywords = typeof args.keywords === 'string' ? args.keywords.toLowerCase().split(/\s+/).filter(Boolean) : [];
    const start = typeof args.start_seconds === 'number' ? Math.max(0, args.start_seconds) : 0;
    const end = typeof args.end_seconds === 'number' ? args.end_seconds : Number.MAX_SAFE_INTEGER;
    const matches = cachedEvents.filter((ev) => {
      const overlaps = ev.end_seconds >= start && ev.start_seconds <= end;
      if (!overlaps) return false;
      if (keywords.length === 0) return true;
      const hay = `${ev.label || ''} ${ev.description} ${ev.evidence_type}`.toLowerCase();
      return keywords.some((kw) => hay.includes(kw));
    });
    return {
      result: { matched_count: matches.length, events: matches.slice(0, 15) },
      summary: `Matched ${matches.length} cached timeline event(s)`,
    };
  }

  if (name === 'get_scene_details') {
    const ts = typeof args.timestamp_seconds === 'number' ? Math.max(0, args.timestamp_seconds) : 0;
    const matches = cachedEvents.filter((ev) => ev.start_seconds <= ts + 2 && ev.end_seconds >= Math.max(0, ts - 2));
    return {
      result: { timestamp_seconds: ts, matching_scenes: matches.slice(0, 10) },
      summary: `Checked scenes near ${ts.toFixed(1)}s (${matches.length} found)`,
    };
  }

  if (name === 'inspect_video' || name === 'inspect_audio') {
    const start = typeof args.start_seconds === 'number' ? Math.max(0, args.start_seconds) : 0;
    const end = typeof args.end_seconds === 'number' ? Math.max(start, Math.min(args.end_seconds, durationSeconds || 36000)) : start + 10;
    const focus = typeof args.focus === 'string' ? args.focus.slice(0, 200) : 'general evidence';
    return {
      result: {
        modality: name === 'inspect_audio' ? 'audio' : 'visual',
        interval: { start_seconds: start, end_seconds: end },
        focus,
        instruction:
          'Directly examine the attached full video file within this exact time window and cite only verified visual/audio observations.',
      },
      summary: `Prepared ${name === 'inspect_audio' ? 'audio' : 'visual'} focus window ${start.toFixed(1)}s–${end.toFixed(1)}s`,
    };
  }

  if (name === 'compare_segments') {
    const aStart = Number(args.segment_a_start) || 0;
    const aEnd = Number(args.segment_a_end) || aStart;
    const bStart = Number(args.segment_b_start) || 0;
    const bEnd = Number(args.segment_b_end) || bStart;
    const segA = cachedEvents.filter((e) => e.end_seconds >= aStart && e.start_seconds <= aEnd);
    const segB = cachedEvents.filter((e) => e.end_seconds >= bStart && e.start_seconds <= bEnd);
    return {
      result: { segment_a: segA.slice(0, 10), segment_b: segB.slice(0, 10) },
      summary: `Compared ${aStart.toFixed(0)}s–${aEnd.toFixed(0)}s vs ${bStart.toFixed(0)}s–${bEnd.toFixed(0)}s`,
    };
  }

  return {
    result: { error: `Tool "${name}" is not allowed.` },
    summary: `Blocked disallowed tool "${name}"`,
  };
}

export async function runVideoIntelligence(params: RunAnalysisParams): Promise<{
  response: StructuredAIResponse;
  primaryGeminiFile: UploadedGeminiFile;
  secondaryGeminiFile?: UploadedGeminiFile;
}> {
  const ai = getClient();
  const modelId = getConfiguredModelId();
  const toolTrace: ToolTraceEntry[] = [];

  const fileStart = Date.now();
  const primaryGeminiFile = await ensureGeminiFileActive(params.primaryVideo);
  toolTrace.push({
    tool: 'inspect_video_source',
    status: 'ok',
    summary: `Verified video stream in Gemini Files API (${primaryGeminiFile.state})`,
    durationMs: Date.now() - fileStart,
  });

  let secondaryGeminiFile: UploadedGeminiFile | undefined;
  if (params.mode === 'compare' && params.secondaryVideo) {
    const secStart = Date.now();
    secondaryGeminiFile = await ensureGeminiFileActive(params.secondaryVideo);
    toolTrace.push({
      tool: 'load_comparison_video',
      status: 'ok',
      summary: `Verified second video in Gemini Files API (${secondaryGeminiFile.state})`,
      durationMs: Date.now() - secStart,
    });
  }

  const cachedEvents = params.cachedEvents ?? [];
  const durationHint =
    params.durationSeconds > 0
      ? `Total video duration: ${params.durationSeconds.toFixed(1)} seconds. Never return timestamps beyond this duration.`
      : 'Never invent timestamps beyond the actual video length.';

  const cachedContextText =
    cachedEvents.length > 0
      ? `Previously extracted timeline events (${cachedEvents.length}):\n${cachedEvents
          .slice(0, 30)
          .map((e) => `- [${e.start_seconds}s–${e.end_seconds}s] (${e.evidence_type}) ${e.description}`)
          .join('\n')}`
      : 'No prior cached timeline analysis exists yet for this video.';

  const historyText =
    params.history && params.history.length > 0
      ? `Recent conversation context:\n${params.history
          .slice(-8)
          .map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.content.slice(0, 600)}`)
          .join('\n')}`
      : '';

  const explicitSkill = findSkillById(params.skillId);
  const autoSkills = explicitSkill ? [explicitSkill] : detectRelevantSkills(params.prompt, 2);
  const skillGuidance =
    autoSkills.length > 0
      ? [
          'Specialized verification focus:',
          ...autoSkills.map((s) => `- ${s.label}: ${s.serverFocus}`),
        ].join('\n')
      : '';

  const masterGuidance =
    params.mode === 'deep' || params.mode === 'report' || explicitSkill
      ? [
          'Deliver a precise, thorough, master-level analysis in crisp Markdown grounded directly in the video:',
          '## Overview — concise summary of what the video actually shows, setting, participants, and purpose.',
          '## Detailed Breakdown — exact observations matching the user\'s request or skill focus in chronological order with MM:SS timestamps.',
          '## Visual & On-Screen Evidence — objects, actions, expressions, camera work, environment, and verbatim on-screen text (OCR).',
          '## Audio & Spoken Evidence — spoken dialogue/quotes, speakers, and notable background sounds (explicitly state if silent or inaudible).',
          '## Key Takeaways & Verification Notes — conclusions strictly backed by observed evidence, plus any unclear/ambiguous points.',
          '(Omit a section only when genuinely not relevant to a narrow specific question.)',
        ].join('\n')
      : 'Provide a direct, exact, thorough Markdown answer grounded strictly in what you watch and hear in the video, citing exact MM:SS timestamps.';

  const systemInstruction = [
    'You are VideoMind AI, a deep-watching multimodal video intelligence master.',
    'TRUTH & DEEP-WATCH PROTOCOL:',
    '1. Carefully watch the ENTIRE video from 00:00 to the very end before answering—do not skip the middle or ending.',
    '2. Answer EVERY question strictly from directly observed visual frames and spoken/audio evidence. Never invent, guess, or assume unseen events, dialogue, names, counts, or timestamps.',
    '3. Separate Visual Evidence (frames, objects, actions, facial cues, camera movement, environment, OCR text) from Audio Evidence (speech, dialogue, speakers, music, background SFX).',
    '4. When quoting speech or reading on-screen text (OCR), reproduce exact wording verbatim and mark unclear parts as [inaudible] or [unclear].',
    '5. When something requested by the user is absent, silent, blurry, off-screen, or unverifiable, state that clearly and honestly in both the answer and `limitations`.',
    '6. Match the user\'s language naturally (if the user writes in Roman Urdu, Urdu, Hindi, or English, reply naturally in that same language while keeping verbatim quotes/OCR faithful and timestamps in MM:SS format).',
    `Analysis mode: ${params.mode}.`,
    skillGuidance,
    masterGuidance,
    durationHint,
    'Always return valid JSON matching the requested schema.',
  ]
    .filter(Boolean)
    .join('\n');

  const inputBlocks: Array<Record<string, unknown>> = [
    {
      type: 'video',
      mime_type: params.primaryVideo.mimeType,
      uri: primaryGeminiFile.uri,
    },
  ];

  if (secondaryGeminiFile && params.secondaryVideo) {
    inputBlocks.push({
      type: 'video',
      mime_type: params.secondaryVideo.mimeType,
      uri: secondaryGeminiFile.uri,
    });
  }

  const promptParts = [
    explicitSkill ? `Selected Analysis Skill: ${explicitSkill.label}` : '',
    params.prompt,
    params.cachedSummary ? `Prior analysis summary:\n${params.cachedSummary.slice(0, 1500)}` : '',
    cachedContextText,
    historyText,
  ].filter(Boolean);

  inputBlocks.push({
    type: 'text',
    text: promptParts.join('\n\n'),
  });

  // Always use thorough reasoning for deep analysis, reports, scenes, audio, objects, or specialized skills
  const thinkingLevel = 'medium';

  try {
    // Dynamic Video Inspection Agent step when answering follow-ups or timestamp queries with existing context
    const useAgenticTools =
      (params.mode === 'qa' || params.mode === 'timestamp' || params.mode === 'audio') &&
      cachedEvents.length > 0;

    if (useAgenticTools) {
      const turn1Start = Date.now();
      const firstTurn = await ai.interactions.create({
        model: modelId,
        input: inputBlocks as never,
        system_instruction: `${systemInstruction}\nIf useful, call search_timeline, get_scene_details, inspect_video, inspect_audio, or compare_segments before producing your final answer.`,
        tools: INSPECTION_TOOLS as never,
        generation_config: { thinking_level: thinkingLevel },
        store: false,
      });

      const functionCalls = (firstTurn.steps ?? []).filter(
        (step): step is Extract<typeof step, { type: 'function_call' }> => step.type === 'function_call'
      );

      if (functionCalls.length > 0) {
        const resultSteps = functionCalls.slice(0, 6).map((call) => {
          const t0 = Date.now();
          const { result, summary } = executeValidatedInspectionTool(
            call.name || '',
            call.arguments,
            cachedEvents,
            params.durationSeconds
          );
          toolTrace.push({
            tool: call.name || 'unknown',
            status: 'ok',
            summary,
            durationMs: Date.now() - t0,
          });
          return {
            type: 'function_result' as const,
            call_id: call.id,
            name: call.name,
            result: JSON.stringify(result),
          };
        });

        const turn2Start = Date.now();
        const secondTurn = await ai.interactions.create({
          model: modelId,
          input: [
            { type: 'user_input', content: inputBlocks },
            ...(firstTurn.steps ?? []),
            ...resultSteps,
            {
              type: 'user_input',
              content: [
                {
                  type: 'text',
                  text: 'Now synthesize your verified observations and tool results into the exact JSON schema requested.',
                },
              ],
            },
          ] as never,
          system_instruction: systemInstruction,
          tools: INSPECTION_TOOLS as never,
          generation_config: { thinking_level: thinkingLevel },
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: STRUCTURED_RESPONSE_SCHEMA,
          } as never,
          store: false,
        });

        toolTrace.push({
          tool: 'answer_question',
          status: 'ok',
          summary: `Synthesized timestamp-grounded JSON answer (${Date.now() - turn2Start}ms)`,
          durationMs: Date.now() - turn1Start,
        });

        return {
          response: sanitizeStructuredPayload(
            secondTurn.output_text,
            params.durationSeconds,
            modelId,
            toolTrace,
            secondTurn.id
          ),
          primaryGeminiFile,
          secondaryGeminiFile,
        };
      }
    }

    const genStart = Date.now();
    const interaction = await ai.interactions.create({
      model: modelId,
      input: inputBlocks as never,
      system_instruction: systemInstruction,
      generation_config: { thinking_level: thinkingLevel },
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: STRUCTURED_RESPONSE_SCHEMA,
      } as never,
      store: false,
    });

    toolTrace.push({
      tool: params.mode === 'report' ? 'generate_report' : params.mode === 'qa' ? 'answer_question' : 'inspect_video',
      status: 'ok',
      summary: `Completed ${params.mode} analysis with ${modelId}`,
      durationMs: Date.now() - genStart,
    });

    return {
      response: sanitizeStructuredPayload(
        interaction.output_text,
        params.durationSeconds,
        modelId,
        toolTrace,
        interaction.id
      ),
      primaryGeminiFile,
      secondaryGeminiFile,
    };
  } catch (err) {
    throw mapGeminiError(err, modelId);
  }
}
