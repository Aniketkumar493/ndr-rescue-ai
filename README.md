# NDR Rescue AI — Dellivery Failed Delivery Recovery

An AI-first delivery recovery platform built for **AccioJob India AI Open Round 2 (Forward Deployed Engineer track)**. It ingests Non-Delivery Reports (NDRs) from the Dellivery TMS, chats with customers in **English, Hindi, Hinglish, and Tamil** via a WhatsApp-style interface, collects and confirms structured resolutions, executes verified idempotent write-backs to the TMS, and surfaces live metrics and human takeover in an Ops Console.

## Live Deployment URLs
- **Frontend (Vercel):** https://ndr-rescue-ai-9vvt-eight.vercel.app
- **Backend (Render):** https://ndr-rescue-ai-backend.onrender.com
- **Health Check:** https://ndr-rescue-ai-backend.onrender.com/api/health

---

## Tech Stack
- **Frontend:** React, Vite, Tailwind CSS, React Router, Axios, Recharts
- **Backend:** Node.js, Express (ES modules), Axios, Zod, Bottleneck, Node-cron, `@google/genai` (`gemini-3.5-flash-lite`)
- **Database:** PostgreSQL + Prisma ORM
- **Testing:** Vitest + Supertest

---

## Honest Feature Completion Checklist
| Requirement | Status | Verification Notes |
|---|---|---|
| M1 — Discovery Note (`docs/discovery.md`) | Complete | 2-page discovery note covering users, workflow, KPIs, scope, non-scope, and risks. |
| M2 — TMS Integration (`tmsClient.js`, `ndrPoller.js`, `webhookRoutes.js`) | Complete (Unit Tested) | 30 rpm per-key Bottleneck limiter, 429 `Retry-After`, 5xx backoff, pagination, persistent `Idempotency-Key`, lost-response check. |
| M3 — Multilingual AI Agent (`ndrAgent.js`, `deliveryRules.js`) | Complete (Mocked LLM Tests) | Supports `en`, `hi`, `hinglish`, `ta`; handles 5 NDR reasons, confirmation, 1 reminder, STOP, abuse, off-topic, AI fallback. |
| M4 — Write-Back & Timeline (`writebackService.js`) | Complete (Unit Tested) | Pincode check before address write, verified TMS updates, chronological `TimelineEvent` logging, never marks reattempt as `delivered`. |
| M5 — Ops Console & Chat UI (`frontend/src/`) | Complete (Build Verified) | Navy sidebar SaaS UI, Dashboard KPIs + Recharts, paginated Shipments, Conversation Management, Human Takeover, isolated `/chat/:id`. |
| M6 — Safety (`piiMasker.js`, guardrails) | Complete (Unit Tested) | Masks phone/house PII before LLM & logs, untrusted input framing, no-discount/refund blocker, immediate `STOP` opt-out. |
| Automated Eval Endpoints (`evalRoutes.js`) | Complete (Supertest Verified) | Exact `/api/eval/conversations` & `/messages` contracts behind `ENABLE_EVAL=true`, isolated per-key tenants. |
| Live PostgreSQL Migration & 300-Conv Eval Harness | Pending Env Config | Requires `DATABASE_URL` + `GEMINI_API_KEY` in `backend/.env` and `npx prisma migrate dev --name init`. |

---

## Test Login & Setup Instructions

### Test Login
- **Ops Console (`http://localhost:5173`):** No login is required for the local pilot Ops Console.
- **Customer Chat (`http://localhost:5173/chat/<conversationId>`):** Open directly from any shipment's "Open Customer Chat View" link.

### 1. Environment Variables
Copy the example files and fill in your credentials (never commit `.env` files):

```bash
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env
```

Required variables in `backend/.env`:
- `PORT=8000`
- `DATABASE_URL` — PostgreSQL connection string (local Postgres or Neon)
- `TMS_BASE_URL` — Dellivery TMS sandbox URL
- `TMS_API_KEY` — Your Dellivery TMS sandbox Bearer key
- `GEMINI_API_KEY` — Google Gemini API key
- `ENABLE_EVAL=true` — Enables `/api/eval/*` endpoints
- `EVAL_ENCRYPTION_SECRET` — Secret used to encrypt evaluator TMS keys at rest

### 2. Backend & Database Setup
```bash
cd backend
npm install
npx prisma generate
npx prisma migrate dev --name init
npm run dev
```

### 3. Frontend Setup
```bash
cd frontend
npm install
npm run dev
```
Open `http://localhost:5173` in your browser. No login is required for the local Ops Console.

---

## Automated Evaluation Endpoints
When `ENABLE_EVAL=true`:
- `POST /api/eval/conversations`
  - Body: `{"awb": "shipment_awb", "tms_api_key": "evaluator_key"}`
  - Response: `{"conversation_id": "unique_id", "messages": [{"text": "agent message"}]}`
- `POST /api/eval/conversations/{id}/messages`
  - Body: `{"text": "customer message"}`
  - Response: `{"messages": [{"text": "agent reply"}]}`
  - Awaits TMS write-back verification before returning. Evaluator keys are isolated per tenant and encrypted at rest.

---

## Testing Instructions
```bash
# Backend unit & integration tests (Vitest + Supertest)
cd backend && npm test

# Frontend production build check
cd frontend && npm run build
```

---

## Documentation
- [Discovery Note](docs/discovery.md)
- [Architecture](ARCHITECTURE.md)
- [Study Guide](docs/STUDY_GUIDE.md)
- [AI Usage Log](docs/AI_USAGE_LOG.md)
