# Culinary Block — Claude Code Guide

## Stack
- **Framework:** Next.js 16 App Router, React 19, TypeScript, Tailwind v4
- **Database/Auth:** Supabase
- **AI:** Vercel AI SDK v6 (`ai`, `@ai-sdk/react`, `@ai-sdk/google`), Gemini 2.5 Flash
- **PDF:** `pdf-lib` (text stamped onto a flat PDF, browser-only)
- **Build:** Turbopack (production)

## Key Constraint: Turbopack + pdf-lib
Turbopack resolves **all** imports (static and dynamic) at build time for server routes.
`pdf-lib` cannot be used in any server-side module — not even with `await import("pdf-lib")`.
**Solution:** Generate PDFs entirely in the browser. See `lib/catering-permit-pdf.ts`.

- `serverExternalPackages` is webpack-only — does NOT work with Turbopack.

## Catering Permit Feature
AI-guided chat that fills the Santa Clara County DEH **Caterer packet** (`public/assets/catering-packet-2025-08-25.pdf`, 15 Letter pages, no form fields: text is drawn on top of the page).

**Files:**
- `app/apply/catering-permit/page.tsx` — server component; reads `?resume=<sessionId>` and passes the saved session to the wizard
- `components/catering-permit/permit-wizard.tsx` — full UI (intake, chat, voice, language selector, save link, start over, PDF download)
- `app/api/catering-permit/chat/route.ts` — Gemini 2.5 Flash streaming chat (Node runtime). Saves the full UI message history to `permit_chat_sessions` in `onFinish`. Free tier has a low request limit (~20/min); quota errors return 429 and a user-friendly message in the UI.
- `app/actions/permit.ts` — Server Actions: `startPermitSession`, `savePermitProgress` (stores chat + emails the resume link), `loadPermitSession`, `notifyPermitSession`
- `lib/catering-permit.ts` — Zod schemas, `CateringPermitData`, `DEFAULT_PERMIT_DATA`, `mergePermitData`, `sanitizePermitMessages`, `extractPermitUpdatesFromMessages`
- `lib/catering-permit-pdf.ts` — **client-only** PDF generation. Loads `pdf-lib` as a browser script from `/vendor/pdf-lib-1.17.1.min.js` (self-hosted; unpkg is only a fallback). Must be loaded only via **dynamic** `import("@/lib/catering-permit-pdf")`, never a static import, or Turbopack will try to resolve `pdf-lib` at build time and the Vercel build will fail.
- `components/emails/PermitResumeLink.tsx` — "continue your application" email
- `scripts/measure-permit-pdf.py` — prints the labels, lines and checkbox centres of a packet page (PyMuPDF). Use it to re-measure coordinates when DEH publishes a new packet.
- `scripts/test-pdf-fill.ts` — smoke test: `npx tsx scripts/test-pdf-fill.ts` writes a filled PDF to `/tmp`

**How tool calls update the form:**
The AI calls `update_permit_data` tool; `extractPermitUpdatesFromMessages` reads `tool-update_permit_data` parts from message history and merges them into `permitData` state. The answers are never stored separately: they are rebuilt from the chat history, so saving the chat saves the application.

**Saving and resuming:**
- Every finished answer is saved twice: in the browser (`localStorage`, key `permit-wizard-messages-v1`) and on the server (`permit_chat_sessions.messages`, as AI SDK `UIMessage[]`).
- "Save progress & get link" returns `/apply/catering-permit?resume=<sessionId>` and emails it. The session UUID is the only key, so the link must be treated like a password.
- `sanitizePermitMessages` drops unfinished tool calls (e.g. a reload mid-answer) before saving or sending history to the model; an unfinished tool call in history breaks every later request.

**PDF coordinates:**
All positions in `lib/catering-permit-pdf.ts` were measured from the packet with `scripts/measure-permit-pdf.py` (baselines of the printed underlines, centres of the printed checkboxes). Do not guess coordinates. pdf-lib's origin is bottom-left; PyMuPDF's is top-left (`y_pdf = 792 - y_mupdf`). The standard Helvetica font only prints WinAnsi (Latin) characters: `toPdfSafeText` converts or drops everything else and the UI warns the user.

**PDF download flow:**
`generatePermitPdf(permitData, { onUnsupportedText })` is called directly in the browser (no API route). Returns `Uint8Array`. Wrap as `new Blob([bytes.buffer as ArrayBuffer], { type: "application/pdf" })` for download.

## Hydration Pattern
Never read browser APIs (`window`, `navigator`, etc.) in component render body.
Use `useState(false)` + `useEffect` to set after mount. See `speechSupported` in `permit-wizard.tsx`.

## URL Paths
- Catering permit: `/apply/catering-permit`
- Chat API: `/api/catering-permit/chat`

## Pending Work
- Stripe payment wall ($100 fee) before PDF download — `permit_purchases` Supabase table needed
