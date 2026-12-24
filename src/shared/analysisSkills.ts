import type { AnalysisMode } from './constants';

export type SkillCategory =
  | 'Vision & Tracking'
  | 'Audio & Speech'
  | 'Events & Reasoning'
  | 'Media & Action'
  | 'Learning & Real-World';

export interface AnalysisSkill {
  id: string;
  label: string;
  category: SkillCategory;
  mode: AnalysisMode;
  prompt: string;
  serverFocus: string;
  keywords: string[];
}

export const SKILL_CATEGORIES: SkillCategory[] = [
  'Vision & Tracking',
  'Audio & Speech',
  'Events & Reasoning',
  'Media & Action',
  'Learning & Real-World',
];

export const ANALYSIS_SKILLS: AnalysisSkill[] = [
  // Vision & Tracking
  {
    id: 'object_recognition',
    label: 'Object Recognition',
    category: 'Vision & Tracking',
    mode: 'objects',
    prompt: 'Identify and catalog all visible objects, items, tools, props, and recurring visual elements in this video with exact timestamps and locations in frame.',
    serverFocus: 'Examine frames across the entire clip. Name only clearly visible objects, note approximate positions, counts when certain, and exact appearance/disappearance timestamps. Flag occluded or blurry objects.',
    keywords: ['object', 'item', 'thing', 'prop', 'tool', 'holding', 'table', 'see', 'cheez', 'nazar'],
  },
  {
    id: 'human_action_recognition',
    label: 'Human Action Recognition',
    category: 'Vision & Tracking',
    mode: 'objects',
    prompt: 'Detect and describe every human action, gesture, interaction, and physical task performed throughout the video in chronological order with exact timestamps.',
    serverFocus: 'Track each person\'s concrete physical actions (walking, lifting, pointing, typing, running, waving, handing over objects). Separate observed actions from assumed intent.',
    keywords: ['action', 'doing', 'kar raha', 'kar rahi', 'gesture', 'hand', 'walk', 'run', 'activity'],
  },
  {
    id: 'facial_expression_analysis',
    label: 'Facial Expression Analysis',
    category: 'Vision & Tracking',
    mode: 'deep',
    prompt: 'Analyze visible facial expressions, gaze direction, eyebrow/mouth cues, and apparent reactions across the video with timestamps. Only describe observable cues.',
    serverFocus: 'Describe observable facial muscle movements (smiling, frowning, squinting, surprised widened eyes, looking away, nodding). Never claim certainty about internal feelings—state observable expression cues and confidence limits.',
    keywords: ['face', 'facial', 'expression', 'smile', 'angry', 'sad', 'happy', 'emotion', 'reaction', 'chehra'],
  },
  {
    id: 'ocr_text_recognition',
    label: 'On-Screen Text Recognition (OCR)',
    category: 'Vision & Tracking',
    mode: 'objects',
    prompt: 'Extract and transcribe all readable on-screen text verbatim (titles, subtitles, captions, slides, signs, labels, UI text, numbers, URLs) with exact timestamps.',
    serverFocus: 'Read visible text verbatim exactly as shown—preserve capitalization, numbers, spelling, and language. Mark partially illegible or blurred text as [unclear] instead of guessing.',
    keywords: ['text', 'ocr', 'read', 'written', 'likha', 'subtitle', 'caption', 'slide', 'title', 'label', 'screen text', 'number'],
  },
  {
    id: 'image_frame_comparison',
    label: 'Image and Frame Comparison',
    category: 'Vision & Tracking',
    mode: 'deep',
    prompt: 'Compare key frames and visual states across the video (beginning vs middle vs end, before vs after changes), listing exact differences and timestamps.',
    serverFocus: 'Explicitly compare distinct timestamps side by side: what stayed identical, what moved, appeared, disappeared, or changed in lighting, layout, or state.',
    keywords: ['compare', 'difference', 'before', 'after', 'change', 'frame', 'farak', 'tabdeeli'],
  },
  {
    id: 'human_movement_analysis',
    label: 'Human Movement Analysis',
    category: 'Vision & Tracking',
    mode: 'objects',
    prompt: 'Analyze posture, gait, body mechanics, movement speed, direction, balance, and coordination of people appearing in the video with timestamps.',
    serverFocus: 'Describe observable body alignment, stride, joint orientation, directional trajectory, tempo changes, and balance cues without diagnosing medical conditions.',
    keywords: ['movement', 'posture', 'body', 'gait', 'pose', 'form', 'biomechanics', 'speed', 'direction'],
  },
  {
    id: 'camera_movement_analysis',
    label: 'Camera Movement Analysis',
    category: 'Vision & Tracking',
    mode: 'scenes',
    prompt: 'Analyze camera work across every scene: static vs handheld, pan, tilt, zoom, dolly/tracking, framing (wide/medium/close-up), cuts, and transitions with timestamps.',
    serverFocus: 'Identify shot framing, camera angle (high/eye/low), motion (pan, tilt, dolly, whip, zoom, drone/aerial, handheld shake), cut cadence, and focus shifts strictly from visual perspective cues.',
    keywords: ['camera', 'pan', 'tilt', 'zoom', 'shot', 'angle', 'framing', 'cinematography', 'transition', 'cut'],
  },
  {
    id: 'environment_recognition',
    label: 'Environment Recognition',
    category: 'Vision & Tracking',
    mode: 'scenes',
    prompt: 'Identify the setting(s), indoor/outdoor location type, architecture, lighting, weather cues, time of day, and spatial layout visible in this video.',
    serverFocus: 'Ground location claims strictly in visible visual evidence (furniture, signage, vegetation, sky, shadows, reflections). Never invent a specific city or building name unless shown in text/landmarks.',
    keywords: ['environment', 'location', 'place', 'setting', 'background', 'room', 'weather', 'jagah', 'indoor', 'outdoor'],
  },
  {
    id: 'multiple_person_tracking',
    label: 'Multiple Person Tracking',
    category: 'Vision & Tracking',
    mode: 'objects',
    prompt: 'Track every visible person/character consistently throughout the video by distinguishing visual traits (clothing, position), noting entrances, exits, movements, and interactions.',
    serverFocus: 'Assign consistent labels (e.g., Person A — blue jacket) based on visible appearance. Track each person across scene cuts, noting overlaps, exits, re-entries, and interactions with accurate timestamps.',
    keywords: ['track', 'people', 'multiple', 'count', 'how many', 'person', 'character', 'kitne log', 'who'],
  },

  // Audio & Speech
  {
    id: 'audio_analysis',
    label: 'Audio Analysis',
    category: 'Audio & Speech',
    mode: 'audio',
    prompt: 'Perform a full audio analysis covering speech presence, music, sound effects, volume/pace shifts, silence segments, and ambient audio quality with timestamps.',
    serverFocus: 'Inspect the audio track directly. Explicitly separate audio findings from visuals. Clearly state if the video has no audio track or is silent.',
    keywords: ['audio', 'sound', 'music', 'voice', 'noise', 'awaz', 'volume', 'silence', 'tone'],
  },
  {
    id: 'speech_recognition',
    label: 'Speech Recognition',
    category: 'Audio & Speech',
    mode: 'audio',
    prompt: 'Detect and summarize all spoken language in the video: languages spoken, clarity, main statements, keywords, and exact timestamps for each spoken segment.',
    serverFocus: 'Listen carefully to spoken words across the clip. Preserve the original spoken language accurately, note accents/muffled segments honestly, and mark inaudible words as [inaudible].',
    keywords: ['speech', 'say', 'said', 'bol', 'bola', 'boli', 'keh raha', 'keh rahi', 'talking', 'spoken'],
  },
  {
    id: 'dialogue_transcription',
    label: 'Dialogue Transcription',
    category: 'Audio & Speech',
    mode: 'audio',
    prompt: 'Produce an accurate timestamped dialogue transcript of everything spoken in this video, preserving exact wording and separating speakers clearly.',
    serverFocus: 'Transcribe verbatim with [MM:SS] timestamps per turn and speaker labels (e.g., Speaker 1, Speaker 2). Never fabricate missing lines—mark unclear words [inaudible]. Note if no speech is present.',
    keywords: ['transcript', 'transcribe', 'dialogue', 'script', 'subtitles', 'exact words', 'verbatim'],
  },
  {
    id: 'speaker_identification',
    label: 'Speaker Identification',
    category: 'Audio & Speech',
    mode: 'audio',
    prompt: 'Identify distinct speakers/voices throughout the video, map each speaker to visible people when verified, and log turn-taking timestamps.',
    serverFocus: 'Distinguish voices consistently (Speaker 1, Speaker 2, Off-screen narrator). Only assign a real name if visibly stated on screen or spoken in the video.',
    keywords: ['speaker', 'who is speaking', 'voice', 'kon bol', 'kaun bol', 'narrator', 'turn'],
  },
  {
    id: 'background_sound_detection',
    label: 'Background Sound Detection',
    category: 'Audio & Speech',
    mode: 'audio',
    prompt: 'Detect and list all non-speech background sounds (ambient noise, vehicles, birds, footsteps, machinery, UI clicks, music beds, applause, alarms) with timestamps.',
    serverFocus: 'Focus on subtle ambient beds, SFX, impacts, environmental audio, and musical transitions. Distinguish confirmed sounds from uncertain muffled audio.',
    keywords: ['background', 'ambient', 'sfx', 'sound effect', 'footsteps', 'alarm', 'applause', 'noise'],
  },

  // Events & Reasoning
  {
    id: 'event_detection',
    label: 'Event Detection',
    category: 'Events & Reasoning',
    mode: 'timestamp',
    prompt: 'Detect all significant events, state changes, key actions, entrances, reveals, and turning points in this video with precise start/end timestamps.',
    serverFocus: 'Log every meaningful event chronologically with exact start_seconds and end_seconds, specifying whether the event is visual, audio, or multimodal.',
    keywords: ['event', 'happen', 'hua', 'moment', 'when', 'kab', 'key moment', 'turning point'],
  },
  {
    id: 'event_sequence_understanding',
    label: 'Event Sequence Understanding',
    category: 'Events & Reasoning',
    mode: 'deep',
    prompt: 'Explain the complete cause-and-effect timeline: what happened first, what triggered each subsequent event, and how the sequence resolves, with exact timestamps.',
    serverFocus: 'Verify strict chronological order across the full video from 00:00 to end. Explain causal links strictly supported by observed events without speculating beyond evidence.',
    keywords: ['sequence', 'order', 'first', 'then', 'before', 'after', 'timeline', 'story', 'kahani', 'why'],
  },
  {
    id: 'anomaly_detection',
    label: 'Anomaly Detection',
    category: 'Events & Reasoning',
    mode: 'timestamp',
    prompt: 'Inspect the video carefully for unusual events, visual/audio glitches, errors, safety hazards, unexpected objects, sudden interruptions, or out-of-place behavior with exact timestamps.',
    serverFocus: 'Check every segment for deviations from the video\'s baseline pattern (sudden motion, errors, unexpected intrusions, flicker, clipping, missing items, mistakes). Explicitly state if no anomaly is found.',
    keywords: ['anomaly', 'unusual', 'weird', 'error', 'mistake', 'glitch', 'hazard', 'wrong', 'galti', 'ajeeb'],
  },

  // Media & Action
  {
    id: 'sports_analysis',
    label: 'Sports Analysis',
    category: 'Media & Action',
    mode: 'deep',
    prompt: 'Analyze the sports footage: plays, scoring moments, athlete positioning, technique/form, tactical patterns, fouls/turnovers, and key highlights with exact timestamps.',
    serverFocus: 'Read visible scoreboards/timers verbatim if legible, describe player positioning, ball/object trajectories, offensive/defensive transitions, and exact play timestamps.',
    keywords: ['sport', 'match', 'goal', 'cricket', 'football', 'soccer', 'basketball', 'player', 'score', 'game play'],
  },
  {
    id: 'gaming_gameplay_analysis',
    label: 'Gaming Gameplay Analysis',
    category: 'Media & Action',
    mode: 'deep',
    prompt: 'Analyze this gameplay video: HUD/metrics, objectives, player decisions, combat/mechanics, key plays, mistakes, and strategic improvement tips with exact timestamps.',
    serverFocus: 'Read visible HUD elements (health, ammo, score, timer, minimap, notifications), track player actions/reactions, highlight turning points, and cite concrete frame evidence.',
    keywords: ['gaming', 'gameplay', 'game', 'hud', 'kill', 'win', 'boss', 'strategy', 'level'],
  },
  {
    id: 'movie_scene_analysis',
    label: 'Movie Scene Analysis',
    category: 'Media & Action',
    mode: 'deep',
    prompt: 'Analyze this movie/film scene like a film critic: narrative beats, blocking, cinematography, lighting, color mood, editing rhythm, sound design, and dialogue subtext with timestamps.',
    serverFocus: 'Ground every cinematic observation in visible shots, lighting contrast, camera angles, cut pacing, music/SFX cues, and spoken lines.',
    keywords: ['movie', 'film', 'cinema', 'scene', 'lighting', 'blocking', 'directing', 'sound design'],
  },
  {
    id: 'documentary_analysis',
    label: 'Documentary Analysis',
    category: 'Media & Action',
    mode: 'report',
    prompt: 'Analyze this documentary segment: central thesis, factual claims presented, interviewees/narration, B-roll/archival evidence, visual graphics, and timestamps.',
    serverFocus: 'Clearly separate claims narrated/spoken in the video from independently visible evidence. Transcribe lower-thirds and dates verbatim when visible.',
    keywords: ['documentary', 'facts', 'claims', 'archival', 'narration', 'history', 'topic'],
  },
  {
    id: 'animation_analysis',
    label: 'Animation Analysis',
    category: 'Media & Action',
    mode: 'deep',
    prompt: 'Analyze this animated video (2D/3D/motion graphics): art style, character designs, animation timing, key story beats, physics/effects, camera choreography, and audio sync with timestamps.',
    serverFocus: 'Identify animated characters distinctly by visual design (color, shape, proportions), note transitions, expressions, VFX, lighting, and voice/SFX synchronization across the full runtime.',
    keywords: ['animation', 'animated', '3d', '2d', 'cartoon', 'vfx', 'render', 'character', 'motion graphics'],
  },

  // Learning & Real-World
  {
    id: 'educational_video_analysis',
    label: 'Educational Video Analysis',
    category: 'Learning & Real-World',
    mode: 'report',
    prompt: 'Break down this educational video into clear structured study notes: main topic, key concepts, definitions, formulas/on-screen diagrams, examples, and summary takeaways with timestamps.',
    serverFocus: 'Extract formulas, terms, diagrams, and step explanations accurately from both speech and visible slides/boards. Highlight any potential ambiguity or skipped steps.',
    keywords: ['educational', 'lecture', 'lesson', 'learn', 'study', 'notes', 'explain', 'samjhao', 'course'],
  },
  {
    id: 'science_experiment_analysis',
    label: 'Science Experiment Analysis',
    category: 'Learning & Real-World',
    mode: 'deep',
    prompt: 'Analyze this science experiment: apparatus/materials, hypothesis/goal, step-by-step procedure, observed chemical/physical reactions, measurements shown, safety cues, and conclusions with timestamps.',
    serverFocus: 'Record visible equipment, exact colors/state changes, instrument readings/text verbatim, and chronological procedural steps. Distinguish observed results from expected theory.',
    keywords: ['science', 'experiment', 'lab', 'reaction', 'chemical', 'physics', 'apparatus', 'measurement'],
  },
  {
    id: 'cooking_video_analysis',
    label: 'Cooking Video Analysis',
    category: 'Learning & Real-World',
    mode: 'deep',
    prompt: 'Analyze this cooking video into a structured recipe: visible ingredients & quantities (only if stated/shown), cookware/tools, step-by-step cooking actions, heat/timing cues, and plating with timestamps.',
    serverFocus: 'List exact ingredients visibly seen or spoken, transcribe on-screen measurements verbatim, and mark unshown quantities as "amount not specified" rather than guessing.',
    keywords: ['cooking', 'recipe', 'food', 'ingredient', 'kitchen', 'khana', 'cook', 'bake', 'dish'],
  },
  {
    id: 'driving_video_analysis',
    label: 'Driving Video Analysis',
    category: 'Learning & Real-World',
    mode: 'deep',
    prompt: 'Analyze this driving/dashcam video: road conditions, lane behavior, speed/distance cues, traffic flow, intersections, pedestrian activity, maneuvers, and notable safety observations with timestamps.',
    serverFocus: 'Track road geometry, lane markings, weather/visibility, braking/merging events, surrounding vehicles, and exact timestamps for any near-miss or hazard.',
    keywords: ['driving', 'dashcam', 'road', 'highway', 'lane', 'traffic', 'driver', 'car'],
  },
  {
    id: 'traffic_sign_recognition',
    label: 'Traffic Sign Recognition',
    category: 'Learning & Real-World',
    mode: 'objects',
    prompt: 'Detect and catalog every visible traffic sign, road signal, lane marking, and street signage in this video with exact timestamps and meaning.',
    serverFocus: 'Record traffic light states (red/yellow/green), speed limits, stop/yield/warning/directional signs verbatim when legible, marking partially unreadable signs explicitly.',
    keywords: ['traffic sign', 'signal', 'red light', 'stop sign', 'speed limit', 'road sign', 'board'],
  },
  {
    id: 'vehicle_detection',
    label: 'Vehicle Detection',
    category: 'Learning & Real-World',
    mode: 'objects',
    prompt: 'Detect, classify, and track visible vehicles (cars, trucks, buses, motorcycles, bicycles, trains, emergency vehicles), noting colors, positions, movement directions, and timestamps.',
    serverFocus: 'Differentiate vehicle types and colors accurately, estimate counts only when clearly countable, and note readable plates/logos only if crisply visible.',
    keywords: ['vehicle', 'car', 'truck', 'bus', 'bike', 'motorcycle', 'gaadi', 'train'],
  },
  {
    id: 'presentation_analysis',
    label: 'Presentation Analysis',
    category: 'Learning & Real-World',
    mode: 'report',
    prompt: 'Analyze this presentation/talk: key thesis, slide-by-slide summary (transcribing visible slide text/charts), speaker delivery cues, strongest arguments, and takeaways with timestamps.',
    serverFocus: 'Pair exact visible slide headings/data points with what the presenter says at each timestamp. Flag illegible slide charts honestly.',
    keywords: ['presentation', 'keynote', 'pitch', 'slides', 'deck', 'presenter', 'talk'],
  },
  {
    id: 'tutorial_analysis',
    label: 'Tutorial Analysis',
    category: 'Learning & Real-World',
    mode: 'deep',
    prompt: 'Turn this tutorial into a crisp step-by-step guide: prerequisites/tools shown, exact sequence of steps, settings/commands/UI clicks visible, common pitfalls noted, and final outcome with timestamps.',
    serverFocus: 'Capture exact menu names, code, commands, numbers, or parameters shown on screen verbatim. Include timestamps for each step so users can jump straight there.',
    keywords: ['tutorial', 'how to', 'guide', 'step by step', 'walkthrough', 'kaise', 'sikhao'],
  },
  {
    id: 'meeting_analysis',
    label: 'Meeting Analysis',
    category: 'Learning & Real-World',
    mode: 'report',
    prompt: 'Summarize this meeting accurately: agenda/topics discussed, speaker contributions, key decisions made, unresolved questions, and concrete action items with owners (only when named) and timestamps.',
    serverFocus: 'Ground every decision and action item directly in spoken dialogue or shared screen text. Never invent assignees or deadlines that were not stated.',
    keywords: ['meeting', 'agenda', 'decision', 'action item', 'call', 'zoom', 'discussion'],
  },
  {
    id: 'interview_analysis',
    label: 'Interview Analysis',
    category: 'Learning & Real-World',
    mode: 'report',
    prompt: 'Analyze this interview: participants, each question asked, concise accurate summary of each answer, notable direct quotes, follow-up moments, and key takeaways with timestamps.',
    serverFocus: 'Preserve speaker turns clearly, quote decisive phrases verbatim with timestamps, and note non-verbal cues strictly as observable facts.',
    keywords: ['interview', 'podcast', 'q&a', 'question asked', 'guest', 'host', 'sawal'],
  },
];

export function findSkillById(skillId?: string): AnalysisSkill | undefined {
  if (!skillId) return undefined;
  return ANALYSIS_SKILLS.find((s) => s.id === skillId);
}

/**
 * Lightweight keyword detection so even free-form questions automatically get
 * domain-specific verification guidance during deep watching.
 */
export function detectRelevantSkills(prompt: string, max = 2): AnalysisSkill[] {
  const lower = prompt.toLowerCase();
  const scored = ANALYSIS_SKILLS.map((skill) => {
    let score = 0;
    for (const kw of skill.keywords) {
      if (lower.includes(kw)) score += kw.length > 5 ? 2 : 1;
    }
    return { skill, score };
  })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score);
  return scored.slice(0, max).map((entry) => entry.skill);
}
