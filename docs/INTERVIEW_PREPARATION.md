# Interview Preparation Guide — NDR Rescue AI

This guide prepares you for Round 2 Forward Deployed Engineer (FDE) technical and product interviews on **NDR Rescue AI**.

---

## 1. Elevator Pitch (30 Seconds)
> "Dellivery loses INR 150–200 per RTO on failed COD deliveries because a 40-person desk can only reach ~35% of customers via manual calls. I built **NDR Rescue AI**—a multilingual (English, Hindi, Hinglish, Tamil) WhatsApp-style recovery agent powered by Gemini 2.5 Flash, backed by PostgreSQL/Prisma and an idempotent, rate-limited TMS client. It collects and confirms structured resolutions, validates pincodes, masks PII before LLM calls, and gives ops agents a live SaaS dashboard with human takeover."

---

## 2. Top Technical & FDE Interview Questions

### Q1. How do you prevent double-booking a courier when the TMS drops a response?
- **Answer:** Before calling `POST /v1/shipments/{awb}/reattempt`, we persist a `TmsWriteLog` row in PostgreSQL with a unique `idempotencyKey` (`<convId>:<action>:<awb>`) and `status: "pending"`.
- We send that `Idempotency-Key` header to the TMS.
- If the HTTP response times out or returns `5xx` after retries, `executeIdempotentWrite()` queries `GET /v1/shipments/{awb}` to check if the TMS already applied the change before marking `TmsWriteLog` as `"verified"`.

### Q2. How do you respect the 30 requests/minute TMS rate limit when evaluators send their own keys?
- **Answer:** `getLimiterForKey(apiKey)` maintains a `Map` of `Bottleneck` instances keyed by `SHA-256(apiKey)` (`reservoir: 30`, `reservoirRefreshInterval: 60000`).
- Each evaluator key gets its own isolated 30 rpm bucket, and `429` responses honor the `Retry-After` header.

### Q3. How do you protect customer PII from leaking to Gemini or logs?
- **Answer:** `piiMasker.js` strips 10-digit phone numbers and house/flat numbers (`[PHONE_MASKED]`, `[HOUSE_MASKED]`) before sending conversation history or shipment context to Gemini.
- We store the real address securely in PostgreSQL only for validated `POST /v1/shipments/{awb}/address` write-backs.

### Q4. How do you prevent prompt injection or unauthorized discount promises?
- **Answer:**
  1. Customer messages are wrapped in `<customer_message>` tags and treated as untrusted data.
  2. Gemini must return strict JSON validated by `zod`.
  3. Deterministic JavaScript guardrails run *after* the LLM: blocking `confirmed: true` if no `pendingAction` existed, blocking discount/refund promises, and handling `STOP` opt-outs before any LLM call.

### Q5. How is "Rescued Percentage" defined in your Ops Console?
- **Answer:** `Rescued % = (Resolved NDRs with verified reattempt/address/prepaid action) / (Contacted NDRs) * 100`.
- We explicitly distinguish **scheduled reattempts** from **confirmed successful deliveries** (`Shipment.status` is `"resolved"`, never `"delivered"` upon scheduling).

### Q6. Why did you poll `GET /v1/ndr` if webhooks exist?
- **Answer:** In the kickoff call, Karan noted that TMS webhooks sometimes drop events. Combining `POST /api/webhooks/tms` with a 2-minute `node-cron` poller ensures zero missed NDRs.
