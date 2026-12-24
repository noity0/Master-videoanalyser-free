# VideoMind AI — Video Chat & Master Analysis

## Overview
- **Focused Chat-Only Interface**: Opens straight into the Video Chat & Master Analysis app (`src/pages/ChatPage.tsx`). Upload or drag-and-drop any MP4, MOV, or WebM video directly in chat, play it with clickable timestamp seeking, ask questions in any language, and run Master Deep Analysis, Scenes, Audio, Objects, or Report modes.
- **Single AI Secret & Fixed Model**: Uses only the server-side `GEMINI_API_KEY` secret with **`gemini-3.5-flash-lite`** via the `@google/genai` Files API and Interactions API (`server/gemini.ts`). No separate model override, upload size limit, max video duration limit, or email system is configured in the app.
- **Firebase Kept Configured**: `firebase-applet-config.json`, `src/lib/firebase.ts`, `src/lib/db.ts`, `firestore.rules` (locked to authenticated owners), `firebase-blueprint.json`, and `storage.rules` remain intact for future use.

## Environment Variables (`.env.example`)
- `GEMINI_API_KEY`: Required server-side Gemini API key (configured via Secrets panel).
- `APP_URL`: Hosted app URL.

## Run & Build
- Dev / Start: `npm start` (`tsx server.ts` on port `3000`)
- Production build: `npm run build`
