# VoiceFlow

VoiceFlow turns short recordings or uploaded audio into editable Chinese transcripts. It uses AI Builder Space speech recognition followed by the intake cleaning approach: preserve the original wording, remove hesitation-only fillers and immediately repeated sentences, correct names and terminology from a user-supplied list, and produce a matching change list.

## Features

- Microphone recording, file selection, and drag-and-drop upload
- Real processing-stage updates, cancellation, and retry with the original audio
- Editable cleaned transcript with auto-growing text and a copy button
- Original cleaned output and the current edited version saved as one updating pair when the user copies
- User-managed names and terminology on a separate settings page
- Save / no-save mode, JSON export, and local data deletion
- Server-side AI credentials and an independent access key with explicit verification

## Privacy model

Audio, raw recognition transcripts, and user-supplied names are sent to AI Builder Space for speech recognition and text correction. VoiceFlow does not run a content database. Names, cleaned originals, change lists, edited text, and save timestamps are persistently stored in the current browser only when save mode is enabled.

In no-save mode, names are kept in session storage until the tab closes and new pairs are not written. Existing saved pairs remain available until the user clears them on the settings page. The access key is kept in session storage. If browser storage is unavailable, VoiceFlow uses page-local memory and tells the user that changes are not persistent.

Audio is limited to 3 MB per request. Supported inputs include M4A, MP3, WAV, AAC, OGG, FLAC, and WebM, subject to browser support.

## Run locally

Requirements: Node.js 22 or later and access to a Vercel account for `vercel dev`.

```bash
npm install
cp .env.example .env.local
npx vercel dev
```

Set these values in `.env.local` or the deployment environment:

- `AI_BUILDER_TOKEN`: the AI Builder Space server-side credential. `AI_BUILDER_API_KEY` and `AI_BUILDER_KEY` are also accepted.
- `VOICEFLOW_ACCESS_KEY`: the separate password users enter in the web interface. It must contain at least 16 characters. Generate one with `openssl rand -base64 36`.
- `VOICEFLOW_CORRECTION_MODEL`: optional; defaults to `deepseek-v4-flash`.

The browser never receives the AI Builder Space credential. The application rejects deployments where the access key is shorter than 16 characters or identical to any configured AI credential.

## Test

```bash
npm run check
npm test
```

The tests are offline and use synthetic text and audio bytes. They cover API authorization and access-key verification, request validation, streamed processing stages, client-disconnect cancellation, ASR and correction parsing, change-list coverage and deletion boundaries, the exact public file allowlist, browser credential isolation, copy-triggered pair persistence and deduplication, and no-save behavior.

## Deploy

```bash
npx vercel
npx vercel env add AI_BUILDER_TOKEN production
npx vercel env add VOICEFLOW_ACCESS_KEY production
npx vercel --prod
```

The production URL is served over HTTPS so microphone access and the Clipboard API are available. Add the same environment variables to preview environments if preview deployments will be used for end-to-end testing.

The function includes per-instance IP throttling for failed passwords and accepted requests. For a public deployment, also configure Vercel WAF rate limits, an AI Builder Space usage quota, and cost alerts; serverless instances do not share their in-memory counters.

## Source layout

- `api/transcribe.js`: same-origin checks, access control, request limits, and the serverless endpoint
- `server/intake.js`: AI Builder Space requests, intake cleaning rules, and output parsing
- `public/`: recording, editing, settings, local storage, and styles
- `tests/`: offline Node.js tests

Do not commit `.env`, `.env.local`, recordings, transcripts, exported pairs, user names, or deployment-local files.
