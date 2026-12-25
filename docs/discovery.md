# Discovery Note — NDR Rescue AI (Dellivery Pilot)

## 1. Problem Statement
About 18% of Dellivery's Cash-on-Delivery (COD) shipments fail on the first delivery attempt, generating a Non-Delivery Report (NDR). Currently, a 40-person NDR desk in Gurugram calls customers manually from spreadsheets, reaching only ~35% of them—often after the courier has already marked the shipment for Return-to-Origin (RTO). Each RTO costs brands INR 150–200 in two-way freight, driving brand churn (current pilot RTO rate: 31%).

## 2. Users & Stakeholders
- **COD Customers:** Receive failed-delivery outreach on WhatsApp-style chat in English, Hindi, Hinglish, or Tamil; need a fast, low-friction way to reschedule, fix an address, switch to prepaid, or cancel/opt out.
- **NDR Desk Agents (led by Fatima):** Monitor live conversations, handle escalated non-responders (after 1 reminder) or complex cases, and use **Human Takeover** when manual intervention is needed.
- **Head of Last-Mile Operations (Ritu Malhotra):** Tracks pilot KPIs—RTO reduction, rescue rate, median resolution time, and AI cost per rescued shipment (< INR 10).
- **Couriers (via Dellivery TMS):** Rely on accurate, non-duplicated re-attempt slots, verified pincodes/addresses, and updated payment modes on their next run.

## 3. Current vs. Target Workflow
- **Current:** Courier logs NDR in TMS -> ops exports spreadsheet -> 40 agents call manually -> ~35% reached -> late/missed updates or double-booked re-attempts -> 31% RTO.
- **Target:** System polls TMS (`GET /v1/ndr`) + listens to webhooks -> triggers AI chat within minutes in the customer's language -> identifies issue & collects structured resolution -> validates constraints (date/slot rules, pincode serviceability) -> confirms with customer -> performs idempotent write-back to TMS -> records timeline & updates Ops Console in real time.

## 4. Success Metrics (4-Week Pilot Targets)
| Metric | Baseline | Target |
|---|---|---|
| Pilot Brand RTO Rate | 31% | < 24% |
| Re-attempt Delivery Success | ~35% reached | > 70% |
| Median Time to Resolve | Hours / Next Day | < 2 hours |
| First Customer Outreach | Manual / Late | < 30 minutes |
| Cost per Rescued Shipment | Manual desk overhead | < INR 10 |

## 5. Scope (In-Scope)
1. **TMS Integration (M2):** Authenticated client with 30 req/min rate limiting, exponential backoff retries on `5xx`/`429`, paginated NDR polling + webhook ingestion, pincode serviceability check, and persistent `Idempotency-Key` write-backs with lost-response verification.
2. **Multilingual AI Conversation Agent (M3):** Supports English, Hindi, Hinglish, and Tamil across all 5 NDR reason codes (`CUSTOMER_NOT_REACHABLE`, `ADDRESS_ISSUE`, `COD_NOT_READY`, `CUSTOMER_REFUSED`, `FUTURE_DELIVERY_REQUESTED`). Enforces slot rules (today to +3 days IST, no Sundays; morning/afternoon/evening), confirmation before write-back, single reminder for no-reply, and graceful handling of `STOP`, abuse, refusal, and off-topic messages.
3. **Write-back & Timeline (M4):** Verified TMS updates (`reattempt`, `address`, `payment-mode`, `rto`, `opt-out`) and full event timeline logging.
4. **Ops Console (M5):** Live shipment list, filters, WhatsApp-style chat viewer/simulator, human takeover, and ops metrics dashboard.
5. **Safety & Privacy (M6):** PII masking (phone, address) before LLM calls and in logs; strict no-refund/no-discount guardrails; immediate `STOP` opt-out; untrusted input handling.
6. **Automated Evaluation API:** Isolated `POST /api/eval/conversations` and `POST /api/eval/conversations/{id}/messages` gated by `ENABLE_EVAL`.

## 6. Non-Scope (Out of Scope)
- Direct Meta WhatsApp Business API provisioning, template approval, or BSP billing (simulated via WhatsApp-style web chat for the pilot).
- Hosting payment checkout pages (TMS generates/sends the prepaid payment link when switched to `prepaid`).
- Offering or processing refunds, discounts, or free-delivery waivers.
- Automated outbound voice/IVR calling or modifying the courier mobile app UI.

## 7. Key Risks & Mitigations
| Risk | Impact | Mitigation |
|---|---|---|
| **Flaky TMS & Rate Limits** (30 req/min, `5xx`, dropped webhooks) | Missed NDRs or failed updates | `Bottleneck` rate limiter (30 rpm), `5xx` exponential backoff, `Retry-After` handling, and cron polling fallback. |
| **Double-Booking Couriers** (lost write responses) | Courier penalties & wasted runs | Persistent `Idempotency-Key` log in PostgreSQL + `GET /v1/shipments/{awb}` verification before retrying or reporting success. |
| **PII Leakage to LLM / Logs** | Legal/compliance breach | Mask phone numbers and street addresses in a dedicated `piiMasker` before Gemini calls and logging; store real values securely in DB for TMS writes. |
| **Unauthorized Promises / Prompt Injection** | Brand billing disputes | Treat customer text as untrusted input; enforce structured JSON schemas + system rules forbidding refunds/discounts; verify all outputs before write-back. |
| **Customer Harassment / Opt-out Violation** | Legal risk & brand damage | Send at most 1 reminder on no-reply; immediately call `POST /v1/shipments/{awb}/opt-out` on `STOP` and block further messages. |
