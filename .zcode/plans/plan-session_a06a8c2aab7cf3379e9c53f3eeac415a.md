# Quality Loop Round 5 — animate-text + $impeccable audit loop + $improve loop (မပြီးမချင်း loop)

## Context

Quality pass ၄ ခု ပြီးသွားပြီ (UI 18.5/20, reading 17/20, DO migration, ExamClock)။ User request: (1) ကျန် item တွေ ဆက်ပြင်၊ (2) $impeccable နဲ့ UI/UX အကောင်းဆုံးဖြစ်အောင် audit → report → fix → re-audit loop၊ (3) $improve နဲ့ code အကောင်းဆုံးဖြစ်အောင် loop၊ (4) **animate-text skill** ကို အသေးစိတ်စစ်ပြီး လိုတဲ့နေရာတွေမှာ သုံး။ Explore က ရှာထားတဲ့ pre-vetted targets: **DO join/create RMW race** (နှစ်ခွက် RPC ကြားမှာ member ဆုံးနိုင် — ကျွန်တော့် migration ရဲ့ ကျန် gap), **katex 262kB eager** (chain ၂ ကြောင်း), **CORRECTNESS-09** (thread-switch stale repaint, S), **DEBT-07 slices** (translation hook S + compile runner M), animate-text vetted spots (landing hero entrance လုံးဝ မရှိသေး, exam score reveal count-up, exam parametric re-roll gap, **chat tutor response entry** — user ထည့်ချင်တာ)။ Working tree uncommitted ဆက်ထား (user ရွေးချယ်မှု)။

---

## Task 1 — animate-text (catalog ကနေ, dependency install မလုပ်, CSS keyframes in index.css)

Skill workflow အတိုင်း execution မှာ `references/catalog.md` + `assets/specs/<id>.json` ဖတ်ပြီး spec တိတိကျကျ ဘာသာပြန်မယ် (soft-blur-in, shared-axis-y, count-up family)။ ရှိပြီးသား `.roll-in` pattern (key-remount + one CSS block + motion-reduce guard) ကို လိုက်နာ။

1. **Landing hero entrance** (LandingView :149-199 — လက်ရှိမှာ animation သုည): h1 ကို soft-blur-in/line-reveal၊ subcopy/CTAs/SampleSheet ကို short stagger (one-shot on load; motion-reduce → opacity only)
2. **Exam review score reveal** (ExamReviewView :192-240 — fresh mount, one-shot): ကြီးမားတဲ့ "X / 8" score ကို count-up (rAF hook, motion-reduce → final value ချက်ချင်းပြ) + Correct/Missed/Flagged boxes ကို subtle stagger — "Final verified score" က booklet ရဲ့ authored moment
3. **Exam parametric re-roll gap** (ExamSessionView :831-847, :1300+): "New numbers" နှိပ်ရင် SampleSheet လို `key`-remount roll-in မရှိ — question container ကို remount-key နဲ့ ဖြည့်
4. **Chat tutor response entry** (user တောင်းဆိုချက်; StudyChatPanel bubble :315-325): assistant bubble **mount** မှာ soft-blur-in (one-shot, CSS animation) — streaming text ကို typewriter **မလုပ်ရ** (chunk flush တွေနဲ့ ပြိုင်နေရလို့; explorer confirmed); user bubble ကို subtle shared-axis rise; bubble key တည်ငြိမ်လို့ re-render မှာ animation မပြန်ဖြစ်ရ
5. **Motion-reduce gap fix**: animate-pulse ×4 + animate-spin ×1 (unguarded) → CSS guard block သို့ motion-safe နဲ့ ဖြည့်
6. **မဟုတ်ရာနေရာများ (confirmed no-go)**: timer per-second, KaTeX, OMR bubbles — ထိခိုက်မှုမရှိရ

## Task 2 — $impeccable Round 3 audit loop

- Full audit: detector (code + page-level, route ၇ ခု) + browser visual (desktop 1440 + mobile 390, အဓိက surfaces အားလုံး + animation အသစ်တွေစစ်) + 5 dimensions
- `reports/ui-audit-round-3.md` → fix batch → re-audit → **stop criterion: ≥18.5/20 + 0 detector findings + နောက် round မှာ P2 အသစ်မထွက် + visual clean** (max 3 audit rounds, residual ရိုးရိုးသားသား report)

## Task 3 — $improve Round 5 loop

Pre-vetted fixes (execute အရင်):
1. **DO atomic join/create** (correctness, S/M): join ရဲ့ get→check→put နဲ့ create ရဲ့ reuse RMW ကို RoomStoreDO ထဲ **atomic RPC methods** အဖြစ် ရွှေ့ (input-gate serialization က RMW တစ်ခုလုံးကို ဖုံး) — `joinMember(code, member, maxMembers, passwordVerify)` / `claimCode(...)` style; concurrent-interleave tests အသစ်
2. **CORRECTNESS-09** (S): thread-switch abort နောက် stale transcript repaint ပြင် (StudyChatPanel abort paths) + streaming test
3. **PERF-05 remainder** (M): katex ကို lazy နှစ်စည်းစည်း — MathText dynamic import (fallback: raw LaTeX flash မဖြစ်ရ) + paperExport ကနေ dynamic; verify vendor-math က modulepreload ကနေ ထွက်
4. **DEBT-07 slices**: `useOnDemandTranslations` hook extraction (S, ExamSessionView :447-646) — required; **compile runner** extraction (M, GeneratorStudioView ~765 lines) — stretch (gates မပျက်ရင်)
5. **exhaustive-deps triage** (S): justified ၅ ခုကို permanent disable + reason

ပြီးရင် fresh improve audit (standard) → new HIGH findings ရှိရင် plans + execute → **stop criterion: HIGH-confidence actionable finding မကျန်** (max 2 audit rounds) → plans/README round-5 record

## Loop & final

Task 1 → 2 → 3 အစီ; task တိုင်းမှာ `npm run verify` + lint 0 errors + detector 0; အဆုံးမှာ browser end-to-end (animation တွေ မြင်ရမယ် + reduce mode စစ်) + plans/README + reports + Burmese summary (loop ဘယ်နှစ်ခေါက် လည်ခဲ့တယ်၊ ဘာကျန်ခဲ့လဲ ရိုးသားစွာ)

**Key files:** `src/index.css` (keyframes), `src/components/LandingView.tsx`, `ExamReviewView.tsx`, `ExamSessionView.tsx`, `StudyChatPanel.tsx`, `ExamClockReadouts.tsx` (pulse guard), `ui/Spinner.tsx` (A) · `worker/tools/roomStore.do.ts` + `worker/index.ts` + tests (C1) · `StudyChatPanel.tsx` (C2) · `MathText.tsx`/`paperExport.ts`/`vite.config` (C3) · `reports/ui-audit-round-3.md`, `plans/README.md`

**Escape hatches:** animate-text spec တွေက booklet aesthetic နဲ့ မကိုက်ရင် tasteful subset သာ သုံးပြီး report မှာ ရှင်း; DO atomic method ရဲ့ password verify က hash ကို DO ထဲ ရောက်ရမယ် (client-side verify ထက် ပိုလုံစွာ — design note ထည့်); katex lazy က rendering ပျက်ရင် revert + record။