# Tutor Q 2.0 — Full-screen Chat + Artifacts + Tools + Models + Flashcards SR + Branching

**Decisions:** H5P = embed URLs + HTML artifact · HTML sandbox = inline JS allowed, network blocked · UI style အတိုင်း · Tools = Web search + Calculator + Run JavaScript + Bank lookup · pe: စနစ်က fallback · Flashcard SM-2 + Conversation branching ပါ

## Phase A — Full-screen Chat (`/banks/:bankId/chat`)

- `App.tsx` full-screen route အသစ် (ReviewDrillRoute pattern) — bank + questions load ပြီး **new `ChatFullscreenView`** render; back → study workspace tutor
- **ChatGPT layout**: left sidebar = ရှိပြီးသား `StudyChatThreadsRail` (search/rename/delete/export အကုန်ပါ, `study-chat-open-thread` event နဲ့ panel auto-sync)၊ main = `StudyChatPanel` `variant="fullscreen"` prop အသစ် (message column `max-w-3xl` center, composer ကျယ်)။ Mobile = sidebar overlay drawer
- Study workspace tutor pane မှာ "Open full chat ⤢" switch button; exam practice chat မပြောင်း (question-anchored)
- Feature အကုန်မပျက်: streaming, attachments, model picker, spend cap, checkpoints, follow-up chips, learner memory

## Phase B — Artifact Preview (canvas-style)

- **`ArtifactPreviewContext`**: widget card တိုင်းမှာ expand button → preview pane (fullscreen = right split ~45% collapsible; panel = `ModalDialog` overlay) — playground, steps, diagram, checkpoint, quiz, flashcards, eli5, formulas, code_runner, html, embed
- **`pe:quiz` chat ထဲ ဖွင့်**: `LessonQuiz` render + serialCode→stats/SM-2 (`recordLessonAnswer` ကို `src/lib/lessonProgress.ts` ခွဲထုတ် shared)
- **New `pe:html`**: `{title, html}` (24k cap) — `<iframe srcDoc sandbox="allow-scripts">` + CSP inject (`default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:`) = inline JS/CSS လည်, network ပိတ်; Code/Preview toggle
- **New `pe:embed`**: `{title, url}` — https-only (javascript:/http: reject), sandboxed iframe — H5P.com/GeoGebra/YouTube embeds
- Worker prompt: နှစ် block အသစ် spec + rules

## Phase C — Tool Calling (ChatGPT/Claude-style)

**Client-driven agentic loop** (client မှာ key/bank/sandbox ရှိပြီးသား):
1. Worker stream: OpenRouter `tool_calls` delta → `{type:'tool_calls', calls:[...]}` frame pass-through; tool schemas request ထဲ ထည့်
2. Client loop: tool_calls frame → chip ပြ → tool run → `{role:'tool', tool_call_id, content}` append → re-POST (max 3 rounds) → final stream
3. **Tools**: `web_search` → new `POST /api/chat-tool/search` (ရှိပြီးသား GitHub/StackExchange/Wikipedia logic reuse, key မလို, rate-limited) · `calculator` → `evaluateFormula` reuse · `run_javascript` → new `src/lib/jsSandbox.ts` (Blob-URL Web Worker, 5s timeout, no DOM, console capture) · `lookup_bank` → IndexedDB search · `create_artifact` → artifact preview တန်းဖွင့် (Claude-style)
4. **UI chips**: "🔍 Searched — 3 sources" / "🧮 Calculated" / "⚡ Ran JavaScript" / "📚 Searched your bank" — collapsible; `StoredChatMessage.toolCalls?` additive field (persist + export)
5. **Safety**: `modelSupportsTools` check (live catalog) → မsupportရင် pe: fence fallback; max 3 rounds; spend cap ထဲ ရေတွက်; search rate limit

## Phase D — Model Catalog Refresh (Nov 2026)

- စခင် live catalog (`openrouter.ai/api/v1/models` + rankings) နဲ့ exact ID confirm
- Curated list + defaults update: current top tool-capable models (Gemini 4 family, GPT-6/5.6 series, Claude Opus/Haiku latest, value picks GLM-5/Kimi K2.5/Gemini 3 Flash/DeepSeek latest)
- Default chat model upgrade + `modelRecommender.ts` + shared-key `ALLOWED_MODELS` (wrangler.toml) + capability flags live catalog ကနေ auto

## Phase E — Flashcard SM-2 + Conversation Branching

**E1. Flashcard spaced repetition (SM-2 အပြည့်အစုံ):**
- New Dexie v5 store `flashcards`: `{id, bankId, front, back, topic, source: 'chat'|'bank'|'manual', questionId?, createdAt, ease, intervalDays, repetitions, dueAt, lastResult, lastAttemptedAt}` — SM-2 fields က ရှိပြီးသား `applyReviewResult` ပြန်သုံး (module header က ဒီအတွက် ရေးထားတယ်)
- localStorage deck migration → Dexie (one-time, import on first run)
- FlashcardsPane မှာ **Review mode**: due badge → flip card → Again (=wrong) / Good (=correct) → SM-2 schedule; chat-saved cards က တန်း queue ရောက်
- Bank-derived cards မှာ "Add to review deck" action

**E2. Conversation branching (ChatGPT-style tree):**
- `StoredChatMessage` gains `parentId?`; thread gains `activeLeafId?` — messages က tree ဖြစ်, active path ပဲ render
- chatStore migration: ရှိပြီးသား linear threads → ချိတ်ဆက် (first=null, next=previous); record shape က additive မို့ DB version bump မလို
- **UI**: sibling ရှိတဲ့ message မှာ "< 2/3 >" arrows; edit-and-resend = sibling user message (အောက်က အဖြေမပျက်တော့); regenerate = sibling assistant message
- Replay/export/thread-size guard (120) က active path အပေါ် အလုပ်လုပ်; tool calls/artifacts branch နဲ့ သဟဇာတ
- အသေးစိတ်ဆုံး phase — streaming/replay/persistence နဲ့ ထိတွေ့မှုများလို့ tests အားဖြည့်

## Tests & Guardrails
- Parser tests (pe:html/pe:embed caps + https enforcement) · jsSandbox unit test (timeout/console) · worker stream tool_calls frame test · tool loop integration (mock OpenRouter) · branching tree tests (sibling creation, active path replay, migration of linear threads) · flashcard scheduler tests (reuse SM-2 math tests)
- Bundle: dependency အသစ်မလို; Pyodide (Python exec) နောက် phase ချန်
- Invariants: exam practice chat unchanged, answer-reveal anti-cheat unchanged, per-thread write queues unchanged

**စဉ်:** A (fullscreen) → B (artifacts) → C (tools) → D (models) → E (flashcards + branching) — တစ် phase ချင်း independently shippable။