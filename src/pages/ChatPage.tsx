import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import {
  AlertCircle,
  Check,
  Copy,
  Download,
  Eye,
  Film,
  Layers,
  Loader2,
  Menu,
  MessageSquare,
  Paperclip,
  PanelRightClose,
  PanelRightOpen,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  Search,
  Send,
  SlidersHorizontal,
  Trash2,
  Upload,
  Volume2,
  X,
} from 'lucide-react';
import { BrandMark } from '../components/BrandMark';
import { MarkdownView } from '../components/MarkdownView';
import {
  createConversationApi,
  deleteConversationApi,
  deleteServerVideo,
  getPrivateStreamUrl,
  listAnalysesApi,
  listConversationMessagesApi,
  listConversationsApi,
  listVideosApi,
  renameConversationApi,
  runAnalyzeApi,
  uploadVideoWithProgress,
} from '../lib/api';
import type { AnalysisDoc, ConversationDoc, MessageDoc, VideoDoc } from '../lib/types';
import {
  ANALYSIS_SKILLS,
  SKILL_CATEGORIES,
  type AnalysisSkill,
  type SkillCategory,
} from '../shared/analysisSkills';
import {
  ANALYSIS_MODE_META,
  ALLOWED_VIDEO_MIME_TYPES,
  DEFAULT_MODEL_ID,
  formatBytes,
  formatTimestamp,
  type AnalysisMode,
  type TimelineEvent,
} from '../shared/constants';

type ChatMode = 'qa' | 'deep' | 'scenes' | 'audio' | 'objects' | 'report';

function modeForSkill(skill: AnalysisSkill): ChatMode {
  if (skill.mode === 'timestamp') return 'qa';
  if (skill.mode === 'compare') return 'deep';
  return skill.mode;
}

const CHAT_MODES: Array<{ id: ChatMode; label: string; hint: string }> = [
  { id: 'qa', label: 'Ask', hint: 'Ask any specific question about this video' },
  { id: 'deep', label: 'Master Analysis', hint: 'Full visual, audio, scene, and insight breakdown' },
  { id: 'scenes', label: 'Scenes', hint: 'Scene-by-scene timeline breakdown' },
  { id: 'audio', label: 'Audio', hint: 'Spoken dialogue and sound cues' },
  { id: 'objects', label: 'Objects', hint: 'Visible objects, people, and actions' },
  { id: 'report', label: 'Report', hint: 'Structured executive report' },
];

const QUICK_ACTIONS: Array<{ mode: ChatMode; title: string; desc: string }> = [
  {
    mode: 'deep',
    title: 'Master Deep Analysis',
    desc: 'Complete breakdown of scenes, visuals, audio, pacing, and key insights.',
  },
  {
    mode: 'scenes',
    title: 'Scene-by-Scene Timeline',
    desc: 'Detect every scene transition with exact clickable timestamps.',
  },
  {
    mode: 'audio',
    title: 'Audio & Dialogue',
    desc: 'Transcribe spoken highlights and distinguish sound cues from visuals.',
  },
  {
    mode: 'objects',
    title: 'Objects & On-Screen Details',
    desc: 'Catalog people, tools, objects, actions, and readable text.',
  },
];

function makeVideoId(): string {
  return `vid_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
}

function inferMimeType(file: File): 'video/mp4' | 'video/quicktime' | 'video/webm' | null {
  if ((ALLOWED_VIDEO_MIME_TYPES as readonly string[]).includes(file.type)) {
    return file.type as 'video/mp4' | 'video/quicktime' | 'video/webm';
  }
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.mp4') || lower.endsWith('.m4v')) return 'video/mp4';
  if (lower.endsWith('.mov')) return 'video/quicktime';
  if (lower.endsWith('.webm')) return 'video/webm';
  return null;
}

function extractVideoMetadata(file: File): Promise<{ durationSeconds: number; width?: number; height?: number }> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const el = document.createElement('video');
    el.preload = 'metadata';
    const done = (meta: { durationSeconds: number; width?: number; height?: number }) => {
      URL.revokeObjectURL(url);
      el.removeAttribute('src');
      el.load();
      resolve(meta);
    };
    const timer = window.setTimeout(() => done({ durationSeconds: 0 }), 5000);
    el.onloadedmetadata = () => {
      window.clearTimeout(timer);
      done({
        durationSeconds: Number.isFinite(el.duration) ? Math.round(el.duration * 10) / 10 : 0,
        width: el.videoWidth || undefined,
        height: el.videoHeight || undefined,
      });
    };
    el.onerror = () => {
      window.clearTimeout(timer);
      done({ durationSeconds: 0 });
    };
    el.src = url;
  });
}

function exportMessageMarkdown(title: string, msg: MessageDoc) {
  const lines = [
    `# ${title}`,
    '',
    msg.content,
    '',
    ...(msg.events && msg.events.length > 0
      ? [
          '## Timestamps',
          ...msg.events.map(
            (e) =>
              `- [${formatTimestamp(e.start_seconds)}–${formatTimestamp(e.end_seconds)}] (${e.evidence_type}) ${e.description}`
          ),
          '',
        ]
      : []),
    ...(msg.limitations && msg.limitations.length > 0
      ? ['## Limitations', ...msg.limitations.map((l) => `- ${l}`)]
      : []),
  ];
  const blob = new Blob([lines.join('\n')], { type: 'text/markdown' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 48) || 'video-analysis'}.md`;
  a.click();
  URL.revokeObjectURL(url);
}

export function ChatPage() {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const inlineVideoRef = useRef<HTMLVideoElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const uploadAbortRef = useRef<AbortController | null>(null);
  const dragDepthRef = useRef(0);

  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [playerOpen, setPlayerOpen] = useState(true);
  const [isDragging, setIsDragging] = useState(false);

  const [videos, setVideos] = useState<VideoDoc[]>([]);
  const [loadingVideos, setLoadingVideos] = useState(true);
  const [selectedVideoId, setSelectedVideoId] = useState('');
  const [conversations, setConversations] = useState<ConversationDoc[]>([]);
  const [activeConvId, setActiveConvId] = useState('');
  const [messages, setMessages] = useState<MessageDoc[]>([]);
  const [cachedAnalyses, setCachedAnalyses] = useState<AnalysisDoc[]>([]);
  const [streamUrl, setStreamUrl] = useState<string | null>(null);

  const [mode, setMode] = useState<ChatMode>('qa');
  const [selectedSkill, setSelectedSkill] = useState<AnalysisSkill | null>(null);
  const [skillsOpen, setSkillsOpen] = useState(false);
  const [skillQuery, setSkillQuery] = useState('');
  const [skillCategory, setSkillCategory] = useState<SkillCategory | 'All'>('All');
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [sendingLabel, setSendingLabel] = useState('Watching video and preparing answer...');
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [momentFilter, setMomentFilter] = useState<'all' | 'visual' | 'audio'>('all');

  const [renamingConvId, setRenamingConvId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState('');
  const [confirmDeleteVideoId, setConfirmDeleteVideoId] = useState<string | null>(null);

  const [uploadState, setUploadState] = useState<{
    fileName: string;
    sizeBytes: number;
    percent: number;
    phase: 'uploading' | 'processing';
  } | null>(null);

  const selectedVideo = useMemo(
    () => videos.find((v) => v.id === selectedVideoId) || null,
    [videos, selectedVideoId]
  );

  const filteredSkills = useMemo(() => {
    const q = skillQuery.trim().toLowerCase();
    return ANALYSIS_SKILLS.filter((skill) => {
      if (skillCategory !== 'All' && skill.category !== skillCategory) return false;
      if (!q) return true;
      return (
        skill.label.toLowerCase().includes(q) ||
        skill.category.toLowerCase().includes(q) ||
        skill.prompt.toLowerCase().includes(q) ||
        skill.keywords.some((k) => k.toLowerCase().includes(q))
      );
    });
  }, [skillCategory, skillQuery]);

  useEffect(() => {
    if (!skillsOpen) return;
    const onKey = (ev: globalThis.KeyboardEvent) => {
      if (ev.key === 'Escape') setSkillsOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [skillsOpen]);

  // Merge unique timeline events from saved analyses & conversation messages for the right panel
  const timelineMoments = useMemo(() => {
    const all: TimelineEvent[] = [];
    const seen = new Set<string>();
    const push = (ev: TimelineEvent) => {
      const key = `${Math.round(ev.start_seconds)}-${ev.description.slice(0, 32)}`;
      if (seen.has(key)) return;
      seen.add(key);
      all.push(ev);
    };
    messages.forEach((m) => {
      if (m.role === 'assistant' && m.events) m.events.forEach(push);
    });
    cachedAnalyses.forEach((a) => a.events.forEach(push));
    return all
      .filter((e) => {
        if (momentFilter === 'all') return true;
        if (momentFilter === 'audio') return e.evidence_type === 'audio' || e.evidence_type === 'multimodal';
        return e.evidence_type === 'visual' || e.evidence_type === 'multimodal';
      })
      .sort((a, b) => a.start_seconds - b.start_seconds);
  }, [messages, cachedAnalyses, momentFilter]);

  const loadVideos = useCallback(async () => {
    setLoadingVideos(true);
    try {
      const list = await listVideosApi();
      setVideos(list);
      setSelectedVideoId((prev) => {
        if (prev && list.some((v) => v.id === prev)) return prev;
        return list[0]?.id || '';
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load videos.');
    } finally {
      setLoadingVideos(false);
    }
  }, []);

  useEffect(() => {
    void loadVideos();
  }, [loadVideos]);

  // Load stream URL, cached analyses, and conversations when switching video
  useEffect(() => {
    if (!selectedVideoId) {
      setConversations([]);
      setActiveConvId('');
      setMessages([]);
      setCachedAnalyses([]);
      setStreamUrl(null);
      return;
    }

    let cancelled = false;
    setError(null);

    getPrivateStreamUrl(selectedVideoId)
      .then((r) => {
        if (!cancelled) setStreamUrl(r.streamUrl);
      })
      .catch(() => {
        if (!cancelled) setStreamUrl(null);
      });

    listAnalysesApi(selectedVideoId)
      .then((a) => {
        if (!cancelled) setCachedAnalyses(a);
      })
      .catch(() => {});

    listConversationsApi(selectedVideoId)
      .then((list) => {
        if (cancelled) return;
        setConversations(list);
        setActiveConvId((prev) => (list.some((c) => c.id === prev) ? prev : list[0]?.id || ''));
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [selectedVideoId]);

  useEffect(() => {
    if (!activeConvId) {
      setMessages([]);
      return;
    }
    let cancelled = false;
    listConversationMessagesApi(activeConvId)
      .then((list) => {
        if (!cancelled) {
          setMessages(list);
          requestAnimationFrame(() => bottomRef.current?.scrollIntoView({ behavior: 'auto' }));
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activeConvId]);

  // Auto-grow textarea height smoothly up to 160px
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [input]);

  const seekVideo = (seconds: number) => {
    const target = Math.max(0, seconds);
    const candidates = [videoRef.current, inlineVideoRef.current].filter(
      (el): el is HTMLVideoElement => Boolean(el)
    );
    const visible = candidates.find((el) => el.offsetParent !== null) || candidates[0];
    if (visible) {
      visible.currentTime = target;
      visible.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      visible.play().catch(() => {});
      return;
    }
    if (selectedVideo) {
      setPlayerOpen(true);
      setTimeout(() => {
        const nextCandidates = [videoRef.current, inlineVideoRef.current].filter(
          (el): el is HTMLVideoElement => Boolean(el)
        );
        const nextVisible = nextCandidates.find((el) => el.offsetParent !== null) || nextCandidates[0];
        if (nextVisible) {
          nextVisible.currentTime = target;
          nextVisible.play().catch(() => {});
        }
      }, 150);
    }
  };

  const handleVideoFile = async (file: File) => {
    setError(null);
    const mime = inferMimeType(file);
    if (!mime) {
      setError('Unsupported format. Please choose an MP4, MOV, or WebM video.');
      return;
    }

    const controller = new AbortController();
    uploadAbortRef.current = controller;
    setUploadState({ fileName: file.name, sizeBytes: file.size, percent: 0, phase: 'uploading' });
    setSidebarOpen(false);

    try {
      const meta = await extractVideoMetadata(file);
      const videoId = makeVideoId();
      const title = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim() || file.name;

      // Wrap File with inferred MIME if browser didn't supply one
      const typedFile =
        file.type === mime ? file : new File([file], file.name, { type: mime });

      const uploaded = await uploadVideoWithProgress({
        file: typedFile,
        videoId,
        title,
        durationSeconds: meta.durationSeconds,
        width: meta.width,
        height: meta.height,
        onProgress: (percent) => {
          setUploadState((prev) =>
            prev
              ? { ...prev, percent, phase: percent >= 100 ? 'processing' : 'uploading' }
              : null
          );
        },
        signal: controller.signal,
      });

      const newVideo = uploaded.video;
      setVideos((prev) => [newVideo, ...prev.filter((v) => v.id !== newVideo.id)]);
      setSelectedVideoId(newVideo.id);
      setPlayerOpen(true);

      const conv = await createConversationApi(newVideo.id, newVideo.title.slice(0, 60));
      setConversations([conv]);
      setActiveConvId(conv.id);
      setMessages([]);
      setCachedAnalyses([]);

      if (uploaded.geminiUploadError) {
        setError(`Video uploaded, but Gemini preparation reported: ${uploaded.geminiUploadError}`);
      }
      textareaRef.current?.focus();
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setError(null);
      } else {
        setError(err instanceof Error ? err.message : 'Video upload failed. Please retry.');
      }
    } finally {
      uploadAbortRef.current = null;
      setUploadState(null);
    }
  };

  const handleCancelUpload = () => {
    uploadAbortRef.current?.abort();
  };

  const handleNewChat = async () => {
    setError(null);
    if (!selectedVideo) {
      fileInputRef.current?.click();
      return;
    }
    try {
      const conv = await createConversationApi(selectedVideo.id, `New chat — ${selectedVideo.title.slice(0, 48)}`);
      setConversations((prev) => [conv, ...prev]);
      setActiveConvId(conv.id);
      setMessages([]);
      setSidebarOpen(false);
      textareaRef.current?.focus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start a new chat.');
    }
  };

  const handleRenameConv = async (convId: string) => {
    const clean = renameText.trim();
    if (!clean) {
      setRenamingConvId(null);
      return;
    }
    try {
      await renameConversationApi(convId, clean);
      setConversations((prev) => prev.map((c) => (c.id === convId ? { ...c, title: clean } : c)));
    } catch {
      // ignore
    } finally {
      setRenamingConvId(null);
    }
  };

  const handleDeleteConv = async (convId: string) => {
    try {
      await deleteConversationApi(convId);
      const remaining = conversations.filter((c) => c.id !== convId);
      setConversations(remaining);
      if (activeConvId === convId) setActiveConvId(remaining[0]?.id || '');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete chat.');
    }
  };

  const handleDeleteVideo = async (vid: string) => {
    try {
      await deleteServerVideo(vid);
      const remaining = videos.filter((v) => v.id !== vid);
      setVideos(remaining);
      setConfirmDeleteVideoId(null);
      if (selectedVideoId === vid) {
        setSelectedVideoId(remaining[0]?.id || '');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete video.');
    }
  };

  const sendMessage = async (
    promptText: string,
    runMode: ChatMode = mode,
    skillOverride?: AnalysisSkill | null
  ) => {
    if (!selectedVideo) {
      setError('Attach or drop a video first so I can watch and analyze it.');
      fileInputRef.current?.click();
      return;
    }
    const clean = promptText.trim();
    if (!clean || sending) return;

    const activeSkill = skillOverride === undefined ? selectedSkill : skillOverride;
    const apiMode: AnalysisMode = activeSkill ? activeSkill.mode : (runMode as AnalysisMode);

    setError(null);
    setSending(true);
    setSendingLabel(
      activeSkill
        ? `Running ${activeSkill.label}...`
        : runMode === 'deep'
        ? 'Watching full video and building master analysis...'
        : runMode === 'scenes'
        ? 'Detecting scenes and transitions...'
        : runMode === 'audio'
        ? 'Inspecting spoken dialogue and audio cues...'
        : runMode === 'objects'
        ? 'Cataloging visible objects and actions...'
        : runMode === 'report'
        ? 'Compiling structured report...'
        : 'Checking video timeline and answering your question...'
    );

    let convId = activeConvId;
    try {
      if (!convId) {
        const created = await createConversationApi(selectedVideo.id, clean.slice(0, 60));
        convId = created.id;
        setConversations((prev) => [created, ...prev]);
        setActiveConvId(convId);
      } else if (messages.length === 0) {
        const shortTitle = (activeSkill ? `${activeSkill.label} — ${selectedVideo.title}` : clean).slice(0, 56);
        renameConversationApi(convId, shortTitle)
          .then(() => {
            setConversations((prev) => prev.map((c) => (c.id === convId ? { ...c, title: shortTitle } : c)));
          })
          .catch(() => {});
      }

      // Optimistic user bubble
      const tempUserMsg: MessageDoc = {
        id: `temp_${Date.now()}`,
        ownerId: 'guest_workspace',
        conversationId: convId,
        videoId: selectedVideo.id,
        role: 'user',
        content: clean,
        creditsCharged: 0,
        status: 'complete',
        createdAt: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, tempUserMsg]);
      setInput('');
      setSelectedSkill(null);
      requestAnimationFrame(() => bottomRef.current?.scrollIntoView({ behavior: 'smooth' }));

      const history = messages.slice(-8).map((m) => ({ role: m.role, content: m.content }));
      const cachedEvents = cachedAnalyses.flatMap((a) => a.events).slice(0, 50);

      const res = await runAnalyzeApi({
        videoId: selectedVideo.id,
        durationSeconds: selectedVideo.durationSeconds,
        mode: apiMode,
        skillId: activeSkill?.id,
        prompt: clean,
        title: activeSkill
          ? `${activeSkill.label} — ${selectedVideo.title}`
          : runMode === 'deep'
          ? `Master Analysis — ${selectedVideo.title}`
          : undefined,
        conversationId: convId,
        saveAnalysis: runMode !== 'qa' || Boolean(activeSkill),
        cachedEvents,
        cachedSummary: cachedAnalyses[0]?.answer?.slice(0, 1200),
        history,
      });

      if (res.analysis) {
        setCachedAnalyses((prev) => [res.analysis!, ...prev]);
      }

      const refreshed = await listConversationMessagesApi(convId);
      setMessages(refreshed);
      setTimeout(() => bottomRef.current?.scrollIntoView({ behavior: 'smooth' }), 60);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to analyze video. Please retry.');
      if (convId) {
        const refreshed = await listConversationMessagesApi(convId).catch(() => null);
        if (refreshed) setMessages(refreshed);
      }
    } finally {
      setSending(false);
    }
  };

  const handleSelectSkill = (skill: AnalysisSkill) => {
    setSelectedSkill(skill);
    setMode(modeForSkill(skill));
    setSkillsOpen(false);
    requestAnimationFrame(() => textareaRef.current?.focus());
  };

  const handleRunSkill = (skill: AnalysisSkill) => {
    setSkillsOpen(false);
    setSelectedSkill(null);
    setMode(modeForSkill(skill));
    void sendMessage(skill.prompt, modeForSkill(skill), skill);
  };

  const submitCurrentInput = () => {
    if (!input.trim() && selectedSkill && selectedVideo) {
      void sendMessage(selectedSkill.prompt, modeForSkill(selectedSkill), selectedSkill);
      return;
    }
    if (!input.trim() && mode !== 'qa' && selectedVideo) {
      void sendMessage(ANALYSIS_MODE_META[mode].defaultPrompt, mode);
      return;
    }
    void sendMessage(input, mode);
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    submitCurrentInput();
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      submitCurrentInput();
    }
  };

  // Drag-and-drop across entire chat window
  const handleDragEnter = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    dragDepthRef.current += 1;
    if (e.dataTransfer.types.includes('Files')) setIsDragging(true);
  };
  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
  };
  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setIsDragging(false);
  };
  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    dragDepthRef.current = 0;
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void handleVideoFile(file);
  };

  const sidebarContent = (
    <div className="flex flex-col h-full bg-[#0D1016] border-r border-white/[0.07]">
      <div className="h-14 px-4 flex items-center justify-between border-b border-white/[0.06] shrink-0">
        <BrandMark />
        <button
          type="button"
          onClick={() => setSidebarOpen(false)}
          aria-label="Close sidebar"
          className="lg:hidden p-1.5 text-slate-400 hover:text-white rounded-md"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="p-3 space-y-2 shrink-0">
        <button
          type="button"
          onClick={() => void handleNewChat()}
          className="w-full h-9 px-3 flex items-center justify-center gap-2 text-xs font-semibold bg-cyan-500 text-slate-950 rounded-lg hover:bg-cyan-400 transition-colors whitespace-nowrap"
        >
          <Plus className="w-3.5 h-3.5" />
          New Chat
        </button>
        <button
          type="button"
          disabled={Boolean(uploadState)}
          onClick={() => fileInputRef.current?.click()}
          className="w-full h-9 px-3 flex items-center justify-center gap-2 text-xs font-medium text-slate-200 bg-white/[0.04] border border-white/[0.08] rounded-lg hover:bg-white/[0.08] transition-colors disabled:opacity-50 whitespace-nowrap"
        >
          <Upload className="w-3.5 h-3.5 text-cyan-400" />
          Upload Video
        </button>
      </div>

      <div className="flex-1 overflow-y-auto vm-scrollbar px-3 pb-4 space-y-5">
        {/* Videos Section */}
        <section>
          <h2 className="px-2 mb-1.5 text-[11px] font-medium text-slate-500">Videos</h2>
          {loadingVideos ? (
            <div className="space-y-1.5 px-2">
              <div className="h-8 bg-white/[0.04] rounded-md animate-pulse" />
              <div className="h-8 bg-white/[0.04] rounded-md animate-pulse" />
            </div>
          ) : videos.length === 0 ? (
            <p className="px-2 text-xs text-slate-500">No videos yet. Drop or upload a clip to start.</p>
          ) : (
            <div className="space-y-1">
              {videos.map((v) => {
                const isSelected = v.id === selectedVideoId;
                return confirmDeleteVideoId === v.id ? (
                  <div
                    key={v.id}
                    className="px-2.5 py-2 rounded-lg bg-rose-500/10 border border-rose-500/25 flex items-center justify-between gap-2 text-[11px]"
                  >
                    <span className="text-rose-200 truncate">Delete video?</span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteVideoId(null)}
                        className="text-slate-400 hover:text-white"
                      >
                        No
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteVideo(v.id)}
                        className="px-1.5 py-0.5 bg-rose-500 text-white rounded font-medium"
                      >
                        Yes
                      </button>
                    </div>
                  </div>
                ) : (
                  <div
                    key={v.id}
                    className={`group flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs transition-colors ${
                      isSelected
                        ? 'bg-cyan-500/12 text-white'
                        : 'text-slate-400 hover:text-slate-200 hover:bg-white/[0.04]'
                    }`}
                  >
                    <Film className={`w-3.5 h-3.5 shrink-0 ${isSelected ? 'text-cyan-400' : 'text-slate-500'}`} />
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedVideoId(v.id);
                        setSidebarOpen(false);
                      }}
                      className="flex-1 min-w-0 text-left"
                    >
                      <div className="truncate font-medium">{v.title}</div>
                      <div className="text-[10px] font-mono tabular-nums text-slate-500">
                        {formatTimestamp(v.durationSeconds)} · {formatBytes(v.sizeBytes)}
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteVideoId(v.id)}
                      aria-label="Delete video"
                      className="p-1 text-slate-500 opacity-0 group-hover:opacity-100 hover:text-rose-400 transition-opacity shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Conversations for active video */}
        {selectedVideo && (
          <section>
            <h2 className="px-2 mb-1.5 text-[11px] font-medium text-slate-500">Chats</h2>
            {conversations.length === 0 ? (
              <p className="px-2 text-xs text-slate-500">Send a message to save this chat.</p>
            ) : (
              <div className="space-y-0.5">
                {conversations.map((c) => {
                  const active = c.id === activeConvId;
                  return (
                    <div
                      key={c.id}
                      className={`group flex items-center gap-1.5 px-2.5 py-2 rounded-lg text-xs transition-colors ${
                        active ? 'bg-white/[0.07] text-white' : 'text-slate-400 hover:text-slate-200 hover:bg-white/[0.04]'
                      }`}
                    >
                      <MessageSquare className="w-3.5 h-3.5 shrink-0 text-slate-500" />
                      {renamingConvId === c.id ? (
                        <input
                          value={renameText}
                          onChange={(e) => setRenameText(e.target.value)}
                          onBlur={() => void handleRenameConv(c.id)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') void handleRenameConv(c.id);
                            if (e.key === 'Escape') setRenamingConvId(null);
                          }}
                          autoFocus
                          className="flex-1 min-w-0 bg-[#090B0E] border border-cyan-500/50 rounded px-1.5 py-0.5 text-xs text-white focus:outline-none"
                        />
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setActiveConvId(c.id);
                            setSidebarOpen(false);
                          }}
                          className="flex-1 min-w-0 text-left truncate"
                        >
                          {c.title}
                        </button>
                      )}
                      <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 shrink-0 transition-opacity">
                        <button
                          type="button"
                          onClick={() => {
                            setRenamingConvId(c.id);
                            setRenameText(c.title);
                          }}
                          aria-label="Rename chat"
                          className="p-1 text-slate-500 hover:text-white"
                        >
                          <Pencil className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteConv(c.id)}
                          aria-label="Delete chat"
                          className="p-1 text-slate-500 hover:text-rose-400"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}
      </div>

      <div className="px-4 py-3 border-t border-white/[0.06] text-[11px] text-slate-500 shrink-0 space-y-0.5">
        <div className="font-mono text-slate-400 truncate">{DEFAULT_MODEL_ID}</div>
        <div>MP4 · MOV · WebM</div>
      </div>
    </div>
  );

  return (
    <div
      className="h-dvh w-full bg-[#090B0E] text-[#F1F5F9] flex overflow-hidden relative"
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {/* Hidden global video input */}
      <input
        ref={fileInputRef}
        type="file"
        accept="video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void handleVideoFile(file);
        }}
      />

      {/* Drag & drop overlay */}
      {isDragging && (
        <div className="fixed inset-0 z-50 bg-[#090B0E]/85 backdrop-blur-sm flex items-center justify-center p-6 pointer-events-none">
          <div className="w-full max-w-md border-2 border-dashed border-cyan-400/80 rounded-2xl bg-[#11151C] p-10 text-center space-y-3">
            <Upload className="w-10 h-10 text-cyan-400 mx-auto" />
            <p className="text-base font-semibold text-white">Drop your video to analyze</p>
            <p className="text-xs text-slate-400">MP4, MOV, or WebM · uploads right into your chat</p>
          </div>
        </div>
      )}

      {/* Desktop Left Sidebar */}
      <aside className="hidden lg:block w-[268px] shrink-0 h-full">{sidebarContent}</aside>

      {/* Mobile Left Sidebar Drawer */}
      {sidebarOpen && (
        <div className="lg:hidden fixed inset-0 z-40 flex">
          <div className="fixed inset-0 bg-black/70" onClick={() => setSidebarOpen(false)} />
          <div className="relative w-[280px] max-w-[85vw] h-full z-10">{sidebarContent}</div>
        </div>
      )}

      {/* Main Chat Column */}
      <div className="flex-1 min-w-0 flex flex-col h-full">
        {/* Minimal single-row top bar */}
        <header className="h-14 px-4 sm:px-5 border-b border-white/[0.07] bg-[#090B0E]/90 backdrop-blur-md flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              aria-label="Open menu"
              className="lg:hidden p-1.5 -ml-1.5 text-slate-400 hover:text-white rounded-md shrink-0"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="min-w-0 flex items-baseline gap-2.5">
              <h1 className="text-sm font-semibold text-white truncate">
                {selectedVideo ? selectedVideo.title : 'VideoMind AI Chat'}
              </h1>
              {selectedVideo && (
                <span className="hidden sm:inline text-xs font-mono tabular-nums text-slate-500 whitespace-nowrap shrink-0">
                  {formatTimestamp(selectedVideo.durationSeconds)}
                  {selectedVideo.width && selectedVideo.height ? ` · ${selectedVideo.width}×${selectedVideo.height}` : ''}
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={Boolean(uploadState)}
              onClick={() => fileInputRef.current?.click()}
              className="h-8 px-3 inline-flex items-center gap-1.5 text-xs font-medium text-slate-200 bg-white/[0.05] border border-white/[0.09] rounded-lg hover:bg-white/[0.1] transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Paperclip className="w-3.5 h-3.5 text-cyan-400" />
              <span>Attach Video</span>
            </button>
            {selectedVideo && (
              <button
                type="button"
                onClick={() => setPlayerOpen((p) => !p)}
                aria-label={playerOpen ? 'Hide video player' : 'Show video player'}
                className="h-8 px-2.5 inline-flex items-center gap-1.5 text-xs text-slate-300 bg-white/[0.04] border border-white/[0.08] rounded-lg hover:bg-white/[0.09] transition-colors whitespace-nowrap shrink-0"
              >
                {playerOpen ? (
                  <PanelRightClose className="w-4 h-4 text-cyan-400" />
                ) : (
                  <PanelRightOpen className="w-4 h-4" />
                )}
                <span className="hidden sm:inline">Video</span>
              </button>
            )}
          </div>
        </header>

        {/* Middle Split: Chat Thread + Optional Right Video/Moments Panel */}
        <div className="flex-1 min-h-0 flex">
          {/* Chat Thread */}
          <main className="flex-1 min-w-0 flex flex-col h-full">
            <div className="flex-1 overflow-y-auto vm-scrollbar">
              <div className="max-w-3xl mx-auto px-4 sm:px-6 py-6 space-y-6">
                {error && (
                  <div className="flex items-start justify-between gap-3 p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/25 text-xs text-rose-200">
                    <div className="flex items-start gap-2.5">
                      <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                      <span>{error}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setError(null)}
                      className="text-rose-300 hover:text-white shrink-0"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                {/* Upload progress card */}
                {uploadState && (
                  <div className="bg-[#11151C] border border-cyan-500/30 rounded-xl p-4 space-y-2.5">
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Loader2 className="w-4 h-4 text-cyan-400 animate-spin shrink-0" />
                        <div className="min-w-0">
                          <p className="text-xs font-medium text-white truncate">{uploadState.fileName}</p>
                          <p className="text-[11px] text-slate-400">
                            {uploadState.phase === 'uploading'
                              ? `Uploading · ${uploadState.percent}% · ${formatBytes(uploadState.sizeBytes)}`
                              : 'Syncing video with Gemini 3.5 Flash-Lite...'}
                          </p>
                        </div>
                      </div>
                      {uploadState.phase === 'uploading' && (
                        <button
                          type="button"
                          onClick={handleCancelUpload}
                          className="text-xs text-slate-400 hover:text-white shrink-0"
                        >
                          Cancel
                        </button>
                      )}
                    </div>
                    <div className="h-1.5 bg-white/[0.07] rounded-full overflow-hidden">
                      <div
                        className="h-full bg-cyan-400 transition-[width] duration-200"
                        style={{ width: `${Math.max(4, uploadState.percent)}%` }}
                      />
                    </div>
                  </div>
                )}

                {/* Empty State: No videos yet */}
                {!loadingVideos && !selectedVideo && !uploadState && (
                  <div className="pt-8 sm:pt-16 pb-8 text-center space-y-6">
                    <div className="space-y-2.5 max-w-xl mx-auto">
                      <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-white [text-wrap:balance]">
                        Drop any video. Ask anything. Get master analysis.
                      </h2>
                      <p className="text-sm text-slate-400 leading-relaxed">
                        Attach an MP4, MOV, or WebM clip right inside the chat. VideoMind AI watches the scenes and listens to the audio to answer questions and deliver deep timestamped analysis.
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="w-full max-w-lg mx-auto block border border-dashed border-white/[0.16] hover:border-cyan-400/60 bg-[#0F131A] hover:bg-[#131923] rounded-2xl p-8 sm:p-10 transition-colors group"
                    >
                      <Upload className="w-7 h-7 text-cyan-400 mx-auto mb-3 group-hover:-translate-y-0.5 transition-transform" />
                      <span className="block text-sm font-semibold text-white">Choose or drop a video here</span>
                      <span className="block text-xs text-slate-400 mt-1.5">
                        MP4, MOV, WebM · private server processing
                      </span>
                    </button>
                  </div>
                )}

                {/* Compact video player for screens below xl when toggled open during an active conversation */}
                {selectedVideo && streamUrl && messages.length > 0 && playerOpen && (
                  <div className="xl:hidden bg-black border border-white/[0.08] rounded-xl overflow-hidden aspect-video">
                    <video
                      ref={inlineVideoRef}
                      src={streamUrl}
                      controls
                      className="w-full h-full object-contain bg-black"
                    />
                  </div>
                )}

                {/* Empty Chat State for selected video */}
                {selectedVideo && messages.length === 0 && !sending && (
                  <div className="space-y-6 pt-2">
                    {/* Inline player preview when right panel is hidden or below xl */}
                    {streamUrl && (
                      <div className={playerOpen ? 'xl:hidden' : ''}>
                        <div className="bg-black border border-white/[0.08] rounded-xl overflow-hidden aspect-video">
                          <video
                            ref={inlineVideoRef}
                            src={streamUrl}
                            controls
                            className="w-full h-full object-contain bg-black"
                          />
                        </div>
                      </div>
                    )}

                    <div className="space-y-1.5">
                      <h2 className="text-lg font-semibold text-white">{selectedVideo.title}</h2>
                      <p className="text-xs text-slate-400">
                        Ready for questions and master analysis. Pick a quick analysis below or ask in English, Urdu, or Roman Urdu.
                      </p>
                    </div>

                    <div className="grid sm:grid-cols-2 gap-3">
                      {QUICK_ACTIONS.map((item) => (
                        <button
                          key={item.mode}
                          type="button"
                          onClick={() => {
                            setSelectedSkill(null);
                            setMode(item.mode);
                            void sendMessage(ANALYSIS_MODE_META[item.mode].defaultPrompt, item.mode, null);
                          }}
                          className="text-left p-4 rounded-xl bg-[#11151C] border border-white/[0.08] hover:border-cyan-500/45 hover:bg-[#141A24] transition-colors space-y-1"
                        >
                          <div className="text-sm font-medium text-white">{item.title}</div>
                          <div className="text-xs text-slate-400 leading-relaxed">{item.desc}</div>
                        </button>
                      ))}
                    </div>

                    <div className="flex justify-center pt-1">
                      <button
                        type="button"
                        onClick={() => setSkillsOpen(true)}
                        className="h-9 px-4 inline-flex items-center gap-2 text-xs font-medium text-slate-200 bg-white/[0.04] border border-white/[0.1] hover:border-cyan-500/45 hover:bg-white/[0.07] rounded-lg transition-colors whitespace-nowrap"
                      >
                        <SlidersHorizontal className="w-3.5 h-3.5 text-cyan-400" />
                        Browse all {ANALYSIS_SKILLS.length} analysis skills
                      </button>
                    </div>
                  </div>
                )}

                {/* Message Thread */}
                {messages.map((m) => (
                  <div
                    key={m.id}
                    className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}
                  >
                    {m.role === 'user' ? (
                      <div className="max-w-[85%] space-y-1 flex flex-col items-end">
                        <div className="bg-[#161D29] border border-white/[0.09] text-white rounded-2xl rounded-br-sm px-4 py-2.5 text-sm leading-relaxed whitespace-pre-wrap">
                          {m.content}
                        </div>
                        <button
                          type="button"
                          disabled={sending}
                          onClick={() => void sendMessage(m.content, mode)}
                          className="text-[11px] text-slate-500 hover:text-slate-300 inline-flex items-center gap-1 pr-1"
                        >
                          <RotateCcw className="w-3 h-3" />
                          Retry
                        </button>
                      </div>
                    ) : (
                      <div className="w-full space-y-3 py-1">
                        <MarkdownView content={m.content} />

                        {m.events && m.events.length > 0 && (
                          <div className="pt-1 flex flex-wrap gap-2">
                            {m.events.map((ev, i) => (
                              <button
                                key={`${ev.start_seconds}-${i}`}
                                type="button"
                                onClick={() => seekVideo(ev.start_seconds)}
                                title={ev.description}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] bg-[#11151C] border border-white/[0.08] hover:border-cyan-500/45 text-slate-200 rounded-lg transition-colors max-w-full"
                              >
                                <Play className="w-3 h-3 text-cyan-400 shrink-0" />
                                <span className="font-mono tabular-nums text-cyan-300 shrink-0">
                                  {formatTimestamp(ev.start_seconds)}
                                </span>
                                <span className="truncate max-w-[200px] text-slate-300">
                                  {ev.label || ev.description}
                                </span>
                              </button>
                            ))}
                          </div>
                        )}

                        {m.limitations && m.limitations.length > 0 && (
                          <details className="text-xs text-slate-400">
                            <summary className="cursor-pointer hover:text-slate-200 select-none">
                              Notes &amp; limitations ({m.limitations.length})
                            </summary>
                            <ul className="mt-1.5 space-y-1 list-disc list-inside text-slate-400">
                              {m.limitations.map((l, idx) => (
                                <li key={idx}>{l}</li>
                              ))}
                            </ul>
                          </details>
                        )}

                        <div className="flex items-center gap-4 text-[11px] text-slate-500 pt-0.5">
                          {m.confidence && m.confidence !== 'none' && (
                            <span className="capitalize">{m.confidence} confidence</span>
                          )}
                          <button
                            type="button"
                            onClick={async () => {
                              await navigator.clipboard.writeText(m.content);
                              setCopiedId(m.id);
                              setTimeout(() => setCopiedId(null), 1500);
                            }}
                            className="inline-flex items-center gap-1 hover:text-slate-200 transition-colors"
                          >
                            {copiedId === m.id ? (
                              <Check className="w-3.5 h-3.5 text-emerald-400" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                            Copy
                          </button>
                          {m.content.length > 350 && (
                            <button
                              type="button"
                              onClick={() => exportMessageMarkdown(selectedVideo?.title || 'video-analysis', m)}
                              className="inline-flex items-center gap-1 hover:text-slate-200 transition-colors"
                            >
                              <Download className="w-3.5 h-3.5" />
                              Export
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                ))}

                {sending && (
                  <div className="flex items-center gap-2.5 text-xs text-slate-300 py-2">
                    <Loader2 className="w-4 h-4 animate-spin text-cyan-400 shrink-0" />
                    <span>{sendingLabel}</span>
                  </div>
                )}

                <div ref={bottomRef} />
              </div>
            </div>

            {/* Bottom Composer */}
            <div className="border-t border-white/[0.07] bg-[#090B0E] px-4 sm:px-6 pt-2.5 pb-4 shrink-0">
              <div className="max-w-3xl mx-auto space-y-2">
                {/* Compact Mode Switcher */}
                <div className="flex items-center gap-1 overflow-x-auto vm-scrollbar pb-0.5">
                  {CHAT_MODES.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => {
                        setSelectedSkill(null);
                        setMode(m.id);
                      }}
                      title={m.hint}
                      className={`px-2.5 py-1 text-xs rounded-md transition-colors whitespace-nowrap shrink-0 ${
                        mode === m.id && !selectedSkill
                          ? 'bg-cyan-500/15 text-cyan-300 font-medium'
                          : 'text-slate-400 hover:text-slate-200 hover:bg-white/[0.04]'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                  <span className="h-3.5 w-px bg-white/[0.1] mx-1 shrink-0" />
                  <button
                    type="button"
                    onClick={() => setSkillsOpen(true)}
                    className={`px-2.5 py-1 text-xs rounded-md inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                      selectedSkill || skillsOpen
                        ? 'bg-cyan-500/15 text-cyan-300 font-medium'
                        : 'text-slate-300 hover:text-white hover:bg-white/[0.05]'
                    }`}
                  >
                    <SlidersHorizontal className="w-3 h-3 shrink-0" />
                    <span>Skills ({ANALYSIS_SKILLS.length})</span>
                  </button>
                </div>

                {selectedSkill && (
                  <div className="flex items-center justify-between gap-2 px-1 text-xs text-slate-300">
                    <span className="truncate">
                      Focus: <span className="text-cyan-300 font-medium">{selectedSkill.label}</span>
                      <span className="text-slate-500"> · add an optional question or press Send</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => setSelectedSkill(null)}
                      aria-label="Clear selected skill"
                      className="inline-flex items-center gap-1 text-slate-400 hover:text-white shrink-0"
                    >
                      <X className="w-3.5 h-3.5" />
                      Clear
                    </button>
                  </div>
                )}

                <form
                  onSubmit={handleSubmit}
                  className="bg-[#11151C] border border-white/[0.1] focus-within:border-cyan-500/60 rounded-2xl p-2 flex items-end gap-2 transition-colors"
                >
                  <button
                    type="button"
                    disabled={Boolean(uploadState)}
                    onClick={() => fileInputRef.current?.click()}
                    title="Attach video (MP4, MOV, WebM)"
                    aria-label="Attach video"
                    className="h-9 w-9 rounded-xl flex items-center justify-center text-slate-400 hover:text-cyan-300 hover:bg-white/[0.05] transition-colors shrink-0 disabled:opacity-50"
                  >
                    <Paperclip className="w-4 h-4" />
                  </button>

                  <textarea
                    ref={textareaRef}
                    rows={1}
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    onKeyDown={handleKeyDown}
                    maxLength={2000}
                    disabled={sending}
                    placeholder={
                      selectedVideo
                        ? selectedSkill
                          ? `Optional note for ${selectedSkill.label} (or press Send)...`
                          : mode === 'qa'
                          ? `Ask anything about "${selectedVideo.title}"...`
                          : `Optional focus note for ${CHAT_MODES.find((x) => x.id === mode)?.label} (or press Send)...`
                        : 'Attach a video first, then ask any question...'
                    }
                    className="flex-1 min-w-0 bg-transparent py-2 px-1 text-sm text-white placeholder:text-slate-500 focus:outline-none resize-none max-h-40 disabled:opacity-60"
                  />

                  <button
                    type="submit"
                    disabled={
                      sending ||
                      !selectedVideo ||
                      (mode === 'qa' && !selectedSkill && !input.trim())
                    }
                    aria-label="Send message"
                    className="h-9 w-9 rounded-xl bg-cyan-500 text-slate-950 hover:bg-cyan-400 flex items-center justify-center transition-colors shrink-0 disabled:opacity-35 disabled:hover:bg-cyan-500"
                  >
                    <Send className="w-4 h-4" />
                  </button>
                </form>
              </div>
            </div>
          </main>

          {/* Collapsible Right Video & Timeline Moments Panel */}
          {selectedVideo && playerOpen && (
            <aside className="hidden xl:flex flex-col w-[380px] shrink-0 h-full border-l border-white/[0.07] bg-[#0D1016]">
              <div className="p-4 border-b border-white/[0.06] space-y-2.5 shrink-0">
                <div className="bg-black border border-white/[0.08] rounded-xl overflow-hidden aspect-video">
                  {streamUrl ? (
                    <video
                      ref={videoRef}
                      src={streamUrl}
                      controls
                      className="w-full h-full object-contain bg-black"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-xs text-slate-500 px-4 text-center">
                      Video stream unavailable. Re-upload this clip to play.
                    </div>
                  )}
                </div>
                <div className="text-[11px] text-slate-500 font-mono tabular-nums truncate">
                  {selectedVideo.originalFileName} · {formatBytes(selectedVideo.sizeBytes)}
                </div>
              </div>

              <div className="flex-1 min-h-0 flex flex-col">
                <div className="px-4 py-3 flex items-center justify-between border-b border-white/[0.06] shrink-0">
                  <span className="text-xs font-semibold text-white">
                    Timeline Moments
                  </span>
                  <div className="flex items-center gap-0.5 p-0.5 bg-[#090B0E] border border-white/[0.07] rounded-lg">
                    {(['all', 'visual', 'audio'] as const).map((f) => (
                      <button
                        key={f}
                        type="button"
                        onClick={() => setMomentFilter(f)}
                        className={`px-2 py-0.5 text-[11px] rounded capitalize transition-colors ${
                          momentFilter === f ? 'bg-white/[0.1] text-white' : 'text-slate-500 hover:text-slate-300'
                        }`}
                      >
                        {f}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex-1 overflow-y-auto vm-scrollbar p-3 space-y-1.5">
                  {timelineMoments.length === 0 ? (
                    <p className="px-2 py-6 text-center text-xs text-slate-500 leading-relaxed">
                      Run Master Analysis or ask a question to populate clickable video timestamps here.
                    </p>
                  ) : (
                    timelineMoments.map((ev, i) => {
                      const Icon =
                        ev.evidence_type === 'audio'
                          ? Volume2
                          : ev.evidence_type === 'multimodal'
                          ? Layers
                          : Eye;
                      return (
                        <button
                          key={`${ev.start_seconds}-${i}`}
                          type="button"
                          onClick={() => seekVideo(ev.start_seconds)}
                          className="w-full text-left p-2.5 rounded-lg hover:bg-white/[0.05] transition-colors flex items-start gap-2.5"
                        >
                          <span className="font-mono tabular-nums text-[11px] text-cyan-300 shrink-0 pt-0.5">
                            {formatTimestamp(ev.start_seconds)}
                          </span>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 text-xs font-medium text-slate-200">
                              <Icon className="w-3 h-3 text-slate-500 shrink-0" />
                              <span className="truncate">{ev.label || 'Moment'}</span>
                            </div>
                            <p className="text-[11px] text-slate-400 leading-relaxed line-clamp-2 mt-0.5">
                              {ev.description}
                            </p>
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            </aside>
          )}
        </div>
      </div>
      {/* Searchable 32 Analysis Skills Modal */}
      {skillsOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Video analysis skills"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6"
        >
          <div
            className="fixed inset-0 bg-black/75 backdrop-blur-[2px]"
            onClick={() => setSkillsOpen(false)}
          />
          <div className="relative z-10 w-full max-w-4xl max-h-[85vh] flex flex-col bg-[#0F131A] border border-white/[0.1] rounded-2xl overflow-hidden">
            {/* Header */}
            <div className="px-5 py-4 border-b border-white/[0.07] flex items-center justify-between gap-4 shrink-0">
              <div className="min-w-0">
                <h2 className="text-base font-semibold text-white">
                  Video Analysis Skills ({ANALYSIS_SKILLS.length})
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Select a focus to pair with your question, or run it directly on the video.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSkillsOpen(false)}
                aria-label="Close skills picker"
                className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-white/[0.06] shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Search & Category Filters */}
            <div className="px-5 py-3 border-b border-white/[0.07] space-y-3 shrink-0">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  autoFocus
                  value={skillQuery}
                  onChange={(e) => setSkillQuery(e.target.value)}
                  placeholder="Search OCR, dialogue, sports, traffic signs, camera movement..."
                  className="w-full h-9 pl-9 pr-8 bg-[#090B0E] border border-white/[0.09] focus:border-cyan-500/60 rounded-lg text-xs text-white placeholder:text-slate-500 focus:outline-none"
                />
                {skillQuery && (
                  <button
                    type="button"
                    onClick={() => setSkillQuery('')}
                    aria-label="Clear search"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-white"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div className="flex items-center gap-1 overflow-x-auto vm-scrollbar">
                {(['All', ...SKILL_CATEGORIES] as const).map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setSkillCategory(cat)}
                    className={`px-2.5 py-1 text-xs rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      skillCategory === cat
                        ? 'bg-cyan-500/15 text-cyan-300 font-medium'
                        : 'text-slate-400 hover:text-slate-200 hover:bg-white/[0.04]'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            </div>

            {/* Skills Grid */}
            <div className="flex-1 overflow-y-auto vm-scrollbar p-5">
              {filteredSkills.length === 0 ? (
                <div className="py-12 text-center space-y-2">
                  <p className="text-sm text-slate-300">No skills match &ldquo;{skillQuery}&rdquo;.</p>
                  <button
                    type="button"
                    onClick={() => {
                      setSkillQuery('');
                      setSkillCategory('All');
                    }}
                    className="text-xs text-cyan-300 hover:text-cyan-200"
                  >
                    Reset filters
                  </button>
                </div>
              ) : (
                <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {filteredSkills.map((skill) => {
                    const isSelected = selectedSkill?.id === skill.id;
                    return (
                      <div
                        key={skill.id}
                        className={`flex flex-col justify-between p-3.5 rounded-xl border transition-colors ${
                          isSelected
                            ? 'bg-cyan-500/10 border-cyan-500/45'
                            : 'bg-[#11151C] border-white/[0.07] hover:border-white/[0.18]'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => handleSelectSkill(skill)}
                          className="text-left space-y-1.5 flex-1"
                        >
                          <div className="text-[10px] font-medium text-slate-500 tracking-wide">
                            {skill.category}
                          </div>
                          <div className="text-xs font-semibold text-white leading-snug">
                            {skill.label}
                          </div>
                          <p className="text-[11px] text-slate-400 leading-relaxed line-clamp-2">
                            {skill.prompt}
                          </p>
                        </button>

                        <div className="mt-3 pt-2.5 border-t border-white/[0.06] flex items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => handleSelectSkill(skill)}
                            className="text-[11px] text-slate-400 hover:text-white whitespace-nowrap"
                          >
                            {isSelected ? 'Selected' : 'Select'}
                          </button>
                          <button
                            type="button"
                            disabled={!selectedVideo || sending}
                            onClick={() => handleRunSkill(skill)}
                            className="px-2.5 py-1 text-[11px] font-medium text-slate-950 bg-cyan-500 hover:bg-cyan-400 rounded-md transition-colors disabled:opacity-35 disabled:hover:bg-cyan-500 whitespace-nowrap"
                          >
                            Run now
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
