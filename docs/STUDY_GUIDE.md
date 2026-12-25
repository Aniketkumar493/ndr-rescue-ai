# NDR Rescue AI — Study Guide

This guide documents every milestone of **NDR Rescue AI** in simple, practical terms for learning and interview preparation.

---

## Milestone 1 — Discovery & Project Planning

### What was implemented
- Inspected the existing `frontend/` (React + Vite + Tailwind) and `backend/` (Express + `/api/health`) setup.
- Reviewed the `pilot-pack/` files (`client_brief.md`, `kickoff_transcript.md`, `ndr_events.jsonl`, `sample_conversations.jsonl`) and the official Dellivery TMS API documentation.
- Created [discovery.md](file:///Users/aniketkumar/ndr-rescue-ai/docs/discovery.md) covering users, current vs. target workflow, 4-week pilot KPIs, scope, non-scope, and technical/legal risks.

### Why it was implemented
In Forward Deployed Engineering (FDE), you never jump straight into coding before understanding the client's operational bottlenecks, legacy system quirks, and legal constraints. Reading the kickoff transcript revealed critical requirements that were not obvious from a generic problem statement—such as the 30 req/min TMS limit, dropped webhooks, courier penalties for double-booking, and the strict legal ban on sending raw customer phone numbers to third-party LLMs.

### New files and their purpose
- `docs/discovery.md`: A concise 2-page alignment document summarizing business goals, system boundaries, and risk mitigations.
- `docs/STUDY_GUIDE.md`: Running technical journal explaining architecture, code logic, and interview takeaways after each milestone.
- `docs/AI_USAGE_LOG.md`: Honest log of AI-assisted work and human verification steps.

### Real-world example
Imagine a logistics company loses INR 180 every time a COD parcel returns undelivered (RTO). If 1,000 parcels fail daily and manual calling only saves 200 of them, automating WhatsApp recovery in the customer's own language (Hindi/Hinglish/Tamil/English) within 30 minutes can save hundreds of parcels daily—provided the bot never double-books a courier or promises unauthorized discounts.

### Possible interview questions (with simple answers)
1. **Why poll the TMS if webhooks already exist?**
   *Answer:* Legacy webhooks can drop events under load or network glitches. Polling `GET /v1/ndr` on a schedule alongside webhooks ensures zero missed NDR events.
2. **Why is an `Idempotency-Key` critical for TMS writes?**
   *Answer:* If a network timeout happens after the TMS processes a reschedule request, a blind retry without an `Idempotency-Key` would book the courier twice and trigger penalties.
3. **Why mask PII before sending messages to Gemini?**
   *Answer:* Legal/privacy rules prohibit sending customer phone numbers and exact addresses to external LLM APIs or storing them in plain logs. We mask them before the LLM call and only use the real stored address for validated TMS write-backs.

### Engineering trade-offs & limitations (Milestone 1)
- **Web Chat Simulator vs. Live WhatsApp BSP:** Using a WhatsApp-style web chat avoids Meta Business verification delays during a 5-day pilot while keeping the conversation engine identical and easy to plug into a real WhatsApp webhook later.

---

## Milestone 2 — Database Schema (PostgreSQL + Prisma)

### What was implemented
- Installed `prisma` (`^6.19.3`) and `@prisma/client` (`^6.19.3`) in `backend/`.
- Designed `backend/prisma/schema.prisma` with 6 models: `Tenant`, `Shipment`, `Conversation`, `Message`, `TmsWriteLog`, and `TimelineEvent`.
- Added `backend/src/utils/db.js` (shared PrismaClient) and `backend/src/utils/crypto.js` (SHA-256 key hashing + AES-256-GCM encryption for evaluator TMS keys).
- Configured `npm test` to run `vitest run` and added `backend/tests/db.test.js`.

### Why it was implemented
- **Multi-tenant isolation:** Automated evaluation sends its own `tms_api_key`. By scoping `Shipment` and `Conversation` to a `Tenant` (looked up by `tmsApiKeyHash`), evaluator runs never touch or leak data from our default sandbox tenant.
- **Persistent idempotency:** Storing `TmsWriteLog` in PostgreSQL ensures that even if the Node.js server restarts mid-request, we never send duplicate writes without the same `Idempotency-Key`.

### New files and their purpose
- `backend/prisma/schema.prisma`: Relational database schema for tenants, shipments, chats, messages, idempotent TMS write logs, and audit timeline.
- `backend/src/utils/db.js`: Exports a single `PrismaClient` instance so we don't exhaust database connections.
- `backend/src/utils/crypto.js`: Provides `hashApiKey`, `encryptSecret`, and `decryptSecret` using Node's built-in `crypto` module.
- `backend/tests/db.test.js`: Verifies PrismaClient generation and crypto helpers.

### Database relationships
- `Tenant` 1 → N `Shipment`, 1 → N `Conversation`, 1 → N `BrandConfig`
- `Shipment` 1 → N `Conversation`, 1 → N `TmsWriteLog`, 1 → N `TimelineEvent`
- `Conversation` 1 → N `Message`

### Every database model with a simple example
- **`Tenant`**: Isolates our default sandbox from evaluator runs. *Example:* Evaluator sends `tms_api_key="eval_123"` → stored as `isEval: true` with SHA-256 `tmsApiKeyHash` and encrypted key.
- **`BrandConfig`**: Stores per-brand rules (e.g. `boAt` allows prepaid and re-attempts up to 3 days).
- **`Shipment`**: Stores each NDR shipment (`awb`, `reasonCode`, `addressLine1`, `pincode`, `resolvedAction`, `outcomeDetails`, `optedOut`, `optedOutAt`). *Example:* `DLVSAMPLE100000` with `reasonCode: "ADDRESS_ISSUE"`.
- **`Conversation`**: Tracks one WhatsApp recovery thread (`language`, `status`, `humanTakeover`, `reminderCount`, `lastReminderAt`, `pendingAction`, `aiCostInr`).
- **`Message`**: Stores each chat turn (`sender: "agent" | "customer" | "human_ops"`, `text`, and PII-masked `maskedText`).
- **`TmsWriteLog`**: Persists every TMS write *before* sending (`idempotencyKey`, `action`, `payload`, `status: "pending" | "verified" | "failed"`), so retries after a server restart reuse the exact same `idempotencyKey`.
- **`TimelineEvent`**: Audit log of every step (`ndr_ingested`, `pincode_checked`, `tms_write_verified`, `human_takeover`, `opt_out`).

### Possible interview questions (with simple answers)
1. **Why hash `tmsApiKey` instead of storing it in plain text for lookups?**
   *Answer:* Hashing with SHA-256 lets us find the right tenant deterministically without exposing raw API keys in database dumps or logs. For evaluator keys that we need to reuse across `/messages` calls, we encrypt them with AES-256-GCM.
2. **Why have a separate `TmsWriteLog` table instead of just a boolean flag on `Shipment`?**
   *Answer:* A shipment can have multiple writes (e.g., an address update followed by a reattempt), and we need to track the exact `idempotencyKey`, `payload`, `attempts`, and verification `status` (`pending`, `verified`, `failed`) for each write.

### Engineering trade-offs & limitations (Milestone 2)
- **Prisma 6 vs. Prisma 8:** We chose Prisma 6 because it works cleanly with standard JavaScript ES modules without requiring TypeScript or extra adapter packages, keeping the codebase beginner-friendly.

---

## Milestone 3 — TMS Integration Client & Polling (M2)

### What was implemented
- Built `backend/src/services/tmsClient.js`:
  - `Bottleneck` rate limiter (30 requests/minute per TMS API key, isolated via SHA-256 key hash).
  - Exponential backoff retries on `5xx` and network errors, plus `Retry-After` handling on `429`.
  - Paginated `fetchAllNdrs()`, `fetchNdrByAwb()`, `getShipment()`, and `checkPincode()`.
  - `executeIdempotentWrite()` using `TmsWriteLog` + `Idempotency-Key` header, with automatic lost-response recovery via `GET /v1/shipments/{awb}`.
- Built `backend/src/services/ndrSyncService.js`, `backend/src/jobs/ndrPoller.js` (`node-cron` every 2 minutes), and `backend/src/routes/webhookRoutes.js` (`POST /api/webhooks/tms`).
- Extracted Express app into `backend/src/app.js` and updated `backend/src/server.js`.
- Added `backend/tests/tmsClient.test.js` covering retries, 429s, pagination, idempotency, and lost-response recovery.

### Why it was implemented
The Dellivery TMS sandbox is flaky (`5xx`), enforces 30 req/min per key (`429`), and drops webhooks. Without per-key rate limiting, retries, and persistent idempotency, we would either miss NDR events or double-book couriers when a write succeeds on the TMS side but the HTTP response times out.

### Request and response flow
1. `ndrPoller.js` (or `POST /api/webhooks/tms`) receives NDR events and calls `upsertNdrShipment()`.
2. `executeIdempotentWrite()` checks `TmsWriteLog` first; if `status === "verified"`, it returns immediately.
3. Otherwise it calls `POST /v1/shipments/{awb}/{action}` with `Idempotency-Key`. If the response is lost, it queries `GET /v1/shipments/{awb}` to confirm whether TMS applied the update before marking `verified`.

### Possible interview questions (with simple answers)
1. **Why create one `Bottleneck` limiter per API key instead of one global limiter?**
   *Answer:* The TMS limit is 30 req/min *per key*. During automated evaluation, evaluators send their own `tms_api_key`. Giving each key its own limiter prevents our background poller from consuming an evaluator's quota.
2. **How do you handle a write that succeeded on the server but timed out on the network?**
   *Answer:* We persist the `Idempotency-Key` in `TmsWriteLog` before calling TMS, and if the call fails with a timeout or `5xx`, we call `GET /v1/shipments/{awb}` to verify whether the shipment state/timeline already reflects the change.

### Engineering trade-offs & limitations (Milestone 3)
- **In-memory `Bottleneck` map:** Simple and zero-dependency for a single Node.js instance; for multi-instance horizontal scaling, Bottleneck would be backed by Redis.

---

## Milestone 4 — Safety Layer & AI Conversation Agent (M3 + M6)

### What was implemented
- Installed `@google/genai` (official Google Gen AI SDK) in `backend/`.
- Created `backend/src/utils/piiMasker.js` to mask phone numbers and street addresses before sending context to Gemini or writing logs.
- Created `backend/src/utils/deliveryRules.js` with IST date calculation (`today` to `+3 days`, skipping Sundays), slot validation, `STOP` detection, reason-specific opening templates (`en`, `hi`, `hinglish`, `ta`), and single-reminder templates.
- Created `backend/src/agents/ndrAgent.js` using Gemini `gemini-2.5-flash` with `zod`-validated structured JSON output, untrusted `<customer_message>` framing, confirmation-before-write enforcement, and INR cost tracking.
- Added `backend/tests/ndrAgent.test.js`.

### Why it was implemented
Sending raw customer phone numbers or addresses to external LLMs violates legal rules, and trusting raw LLM text without schema validation or deterministic checks can cause unauthorized discount promises or premature TMS writes before customer confirmation.

### Important functions and their logic
- `isStopCommand()`: Runs *before* Gemini so `STOP` immediately triggers opt-out with zero LLM latency or cost.
- `runNdrAgent()`: Masks PII, sends history + masked shipment summary to Gemini, validates JSON with Zod, resolves IST dates, and blocks `confirmed: true` if no `pendingAction` was previously proposed.

### Possible interview questions (with simple answers)
1. **How do you prevent prompt injection from customer messages?**
   *Answer:* We wrap customer text in `<customer_message>` tags, explicitly instruct the model to treat it as untrusted data, validate the output with a strict `zod` schema, and enforce deterministic rules (like `pendingAction` confirmation and `STOP` checks) in JavaScript.
2. **How do you keep AI cost under INR 10 per rescued shipment?**
   *Answer:* We use `gemini-2.5-flash` with concise masked context, handle `STOP` and opening/reminder templates deterministically without LLM calls, and track `aiCostInr` per conversation.

### Engineering trade-offs & limitations (Milestone 4)
- **Template openings & reminders vs. LLM-generated openings:** Using deterministic templates for the first outreach and single reminder guarantees zero PII leakage, instant response, and lower cost.

---

## Milestone 5 — Write-Back Executor, Timeline & Automated Eval Endpoints (M4 + Eval)

### What was implemented
- Built `backend/src/services/writebackService.js`:
  - `verifyPincodeServiceable()` checks `GET /v1/pincodes/{pincode}` before any address update.
  - `verifyAndExecuteWriteback()` executes `reattempt`, `address`, `payment-mode`, `rto`, or `opt-out` using `executeIdempotentWrite()`, updates local `Shipment`/`Conversation` only after `status === "verified"`, and logs `TimelineEvent`.
- Built `backend/src/services/conversationService.js`:
  - Orchestrates opening messages, customer replies, AI agent calls, awaiting write-back verification, single-reminder escalation (`sendSingleReminder`), and `humanTakeover` pause.
- Built `backend/src/routes/evalRoutes.js` and mounted it at `/api/eval` in `backend/src/app.js`:
  - Gated by `ENABLE_EVAL === "true"`.
  - `POST /api/eval/conversations` isolates each evaluator `tms_api_key` into its own `Tenant` (`isEval: true`) with AES-256-GCM encryption.
  - `POST /api/eval/conversations/:id/messages` awaits TMS write-back completion before returning `{ messages: [{ text }] }`.
- Added Supertest integration tests in `backend/tests/evalRoutes.test.js`.

### Why it was implemented
Automated evaluators test our system end-to-end with their own `tms_api_key` and immediately check the TMS sandbox after `/messages` returns. By awaiting `verifyAndExecuteWriteback()` inside `/messages` and isolating evaluator keys in separate `Tenant` records, we guarantee both correctness and security.

### Possible interview questions (with simple answers)
1. **How do you ensure evaluator tenants never leak into your Ops dashboard or use your default TMS key?**
   *Answer:* Every evaluator key is hashed with SHA-256 to create an isolated `Tenant` with `isEval: true`, encrypted at rest, and decrypted only inside the `/api/eval` request handler. Ops queries filter for `isEval: false`.
2. **What happens if a customer gives an unserviceable pincode?**
   *Answer:* `verifyPincodeServiceable()` calls `GET /v1/pincodes/{pincode}` before calling `/address`. If unserviceable, we log `pincode_rejected` in the timeline and ask the customer for a valid serviceable pincode.

---

## Milestone 6 — Ops Console & WhatsApp-Style Chat UI (M5)

### What was implemented
- Built `backend/src/routes/opsRoutes.js` and mounted `/api/ops` in `backend/src/app.js`:
  - `GET /api/ops/shipments` (search, status, reasonCode, language filters + phone masking).
  - `GET /api/ops/shipments/:id` (shipment, chat messages, and timeline).
  - `POST /api/ops/shipments/sync`, `POST /api/ops/shipments/:id/start-chat`.
  - `POST /api/ops/conversations/:id/takeover`, `/reply`, `/customer-message`, `/reminder`.
  - `GET /api/ops/metrics` (contacted, resolved, rescued %, median time to resolve, AI cost per rescued shipment, reason breakdown).
- Built React + Tailwind + Recharts pages:
  - `frontend/src/pages/Dashboard.jsx`: KPI cards, Recharts bar chart, filters, and live shipment table.
  - `frontend/src/pages/ShipmentDetail.jsx`: Shipment details, TMS timeline, WhatsApp-style chat simulator, single-reminder button, and human takeover toggle.
  - `frontend/src/App.jsx`: React Router routes (`/` and `/shipments/:id`).
- Added `backend/tests/opsRoutes.test.js`.

### Why it was implemented
Ritu (Ops Head) and Fatima's 40-person NDR desk need a single screen to monitor AI recovery, track rescue % and cost per shipment, inspect timelines, and jump in via Human Takeover whenever a customer needs manual help.

### Possible interview questions (with simple answers)
1. **How does Human Takeover prevent the AI from replying over a human agent?**
   *Answer:* Toggling `humanTakeover = true` in the `Conversation` model causes `handleCustomerMessage()` to save the customer's message and return immediately without calling Gemini.
2. **How do you calculate median time to resolve instead of average?**
   *Answer:* We sort all `(resolvedAt - createdAt)` durations in minutes and pick the middle value, which avoids skewing KPIs if one shipment takes several days.

---

## Milestone 7 — Final Polish & Submission Documentation

### What was implemented
- Created `README.md` with feature status, setup instructions, automated eval documentation, and testing commands.
- Created `ARCHITECTURE.md` with a Mermaid system diagram, component overview, and safety/reliability invariants.
- Added `backend/.env.example` and `frontend/.env.example` so no real `.env` secrets are ever committed.
- Verified all backend tests (`npm test`) and frontend production build (`npm run build`).







---

## Frontend Architecture Update (SaaS UI, Hooks & Data Flow)

### React Components & Pages
- `Layout.jsx`: Navy sidebar (`bg-slate-900`) for operator routes (`/`, `/shipments`, `/shipments/:id`), separate from the standalone customer route (`/chat/:conversationId`).
- `Dashboard.jsx`: Displays KPI cards, Recharts BarChart (NDR reason distribution) & PieChart (Outcome analytics), Recent Activity feed, and a clear metric definition distinguishing scheduled reattempts from confirmed deliveries.
- `Shipments.jsx`: Search by AWB/customer/brand, filter by status/reason/language, server-side pagination, and Start Conversation button.
- `ShipmentDetail.jsx`: Operator conversation management, structured outcome card, chronological timeline, Human Takeover toggle, and Return to Automated Mode.
- `CustomerChat.jsx`: Customer-facing WhatsApp-style chat (`/chat/:conversationId`) calling `/api/ops/conversations/:id/public` and `/customer-message` with no operator controls.

### Hooks & Data Flow
- Each page uses `useState` for `loading`, `error`, and API data, plus `useEffect` to fetch live data on mount or filter changes via Axios (`frontend/src/services/api.js`).
