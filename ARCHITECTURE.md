# System Architecture — NDR Rescue AI

## 1. High-Level System Diagram

```mermaid
flowchart LR
    TMS["Dellivery TMS Sandbox"] -->|"Poll GET /v1/ndr (cron) + Webhooks"| Sync["NDR Sync Service"]
    Sync --> DB[("PostgreSQL + Prisma")]
    Ops["Ops Console (React + Recharts)"] <-->|"/api/ops/*"| API["Express Backend"]
    Cust["Customer Chat UI (/chat/:id)"] <-->|"/api/ops/conversations/:id/*"| API
    Eval["Automated Eval Harness"] <-->|"/api/eval/* (ENABLE_EVAL)"| API
    API <--> DB
    API -->|"PII-Masked Context"| Gemini["Gemini 3.5 Flash Lite"]
    API -->|"Rate-Limited + Idempotent Writes"| TMS
```

## 2. Confirmation & Idempotent Write-Back Sequence

```mermaid
sequenceDiagram
    participant C as Customer / Eval
    participant API as Express Backend
    participant AI as Gemini 3.5 Flash Lite
    participant DB as PostgreSQL (TmsWriteLog)
    participant TMS as Dellivery TMS

    C->>API: Send message ("Yes, correct")
    API->>AI: Masked history + <customer_message>
    AI-->>API: JSON { intent, confirmed: true, extracted }
    API->>DB: Create TmsWriteLog (status="pending", idempotencyKey)
    API->>TMS: POST /v1/shipments/{awb}/{action} + Idempotency-Key
    alt Response lost / 5xx
        API->>TMS: GET /v1/shipments/{awb}
        TMS-->>API: Shipment state reflects action
    end
    API->>DB: Update TmsWriteLog (status="verified") + TimelineEvent
    API-->>C: Final reply (only after verification)
```

## 3. Data Model (`backend/prisma/schema.prisma`)
- **`Tenant`**: Isolates default sandbox (`isEval: false`) from evaluator runs (`isEval: true`) via `tmsApiKeyHash` (SHA-256) and AES-256-GCM `encryptedTmsKey`.
- **`BrandConfig`**: Per-brand delivery rules (`allowPrepaid`, `allowReattempt`, `maxReattemptDays`).
- **`Shipment`**: NDR shipment (`awb`, `reasonCode`, `addressLine1`, `pincode`, `status`, `resolvedAction`, `outcomeDetails`, `optedOut`, `optedOutAt`), unique on `[tenantId, awb]`.
- **`Conversation`**: Chat session (`language`, `status`, `humanTakeover`, `takenOverAt`, `reminderCount`, `lastReminderAt`, `pendingAction`, `aiCostInr`).
- **`Message`**: Individual turns (`sender`, `text`, PII-masked `maskedText`).
- **`TmsWriteLog`**: Persistent `idempotencyKey`, `action`, `payload`, `attempts`, `status` (`pending`, `verified`, `failed`).
- **`TimelineEvent`**: Chronological audit log (`ndr_ingested`, `agent_message`, `customer_message`, `pincode_checked`, `tms_write_attempted`, `tms_write_verified`, `human_takeover`, `reminder_sent`).

## 4. Key Engineering Trade-offs
| Decision | Choice Made | Trade-off |
|---|---|---|
| **WhatsApp Channel** | WhatsApp-style web simulator | Avoids Meta BSP approval delays in a 5-day pilot; easy to swap in a Meta webhook adapter later. |
| **Rate Limiter Storage** | In-memory `Bottleneck` map per key | Zero-dependency for single-node deployment; would use Redis-backed Bottleneck for multi-instance horizontal scaling. |
| **Opening & Reminder Messages** | Deterministic 4-language templates | Guarantees zero PII leakage, instant response, and minimal LLM token cost (< INR 10/shipment). |
| **Prisma Version** | Prisma 6 (`^6.19.3`) | Pure JavaScript ES modules without TypeScript or extra adapter boilerplate. |
