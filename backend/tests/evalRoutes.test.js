import { describe, it, expect, vi, beforeEach } from "vitest";
import request from "supertest";
import { encryptSecret } from "../src/utils/crypto.js";

const mockPrisma = {
  tenant: { upsert: vi.fn() },
  shipment: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
  conversation: { create: vi.fn(), findUnique: vi.fn(), update: vi.fn() },
  message: { create: vi.fn() },
  timelineEvent: { create: vi.fn() },
  tmsWriteLog: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
};

vi.mock("../src/utils/db.js", () => ({
  default: mockPrisma,
}));

const mockFetchNdrByAwb = vi.fn();
const mockGetShipment = vi.fn();
const mockCheckPincode = vi.fn();
const mockExecuteIdempotentWrite = vi.fn();

vi.mock("../src/services/tmsClient.js", () => ({
  fetchNdrByAwb: (...args) => mockFetchNdrByAwb(...args),
  getShipment: (...args) => mockGetShipment(...args),
  checkPincode: (...args) => mockCheckPincode(...args),
  executeIdempotentWrite: (...args) => mockExecuteIdempotentWrite(...args),
}));

const mockRunNdrAgent = vi.fn();
vi.mock("../src/agents/ndrAgent.js", () => ({
  runNdrAgent: (...args) => mockRunNdrAgent(...args),
}));

const { default: app } = await import("../src/app.js");

describe("Automated Eval Endpoints (M4 + Eval)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.ENABLE_EVAL = "true";
  });

  it("returns 404 when ENABLE_EVAL is not true", async () => {
    process.env.ENABLE_EVAL = "false";
    const res = await request(app)
      .post("/api/eval/conversations")
      .send({ awb: "DLV1", tms_api_key: "eval_key" });

    expect(res.status).toBe(404);
  });

  it("POST /api/eval/conversations uses evaluator key and returns exact shape", async () => {
    mockPrisma.tenant.upsert.mockResolvedValue({
      id: "eval-tenant-1",
      isEval: true,
    });
    mockFetchNdrByAwb.mockResolvedValue({
      awb: "DLV_EVAL_1",
      reason_code: "COD_NOT_READY",
      brand: "boAt",
      customer: { name: "Amit Kumar", phone: "9999999999", preferred_language: "en" },
      address: { line1: "10 MG Road", city: "Pune", pincode: "411001" },
    });
    mockPrisma.shipment.findUnique.mockResolvedValue(null);
    mockPrisma.shipment.create.mockResolvedValue({
      id: "ship-1",
      awb: "DLV_EVAL_1",
      reasonCode: "COD_NOT_READY",
      brand: "boAt",
      customerName: "Amit Kumar",
      preferredLanguage: "en",
    });
    mockPrisma.conversation.create.mockResolvedValue({ id: "conv-eval-1" });

    const res = await request(app)
      .post("/api/eval/conversations")
      .send({ awb: "DLV_EVAL_1", tms_api_key: "secret_eval_key_1" });

    expect(res.status).toBe(200);
    expect(mockFetchNdrByAwb).toHaveBeenCalledWith("DLV_EVAL_1", "secret_eval_key_1");
    expect(res.body.conversation_id).toBe("conv-eval-1");
    expect(res.body.messages).toHaveLength(1);
    expect(res.body.messages[0].text).toContain("prepaid");
  });

  it("POST /api/eval/conversations/:id/messages awaits TMS write-back on confirmation", async () => {
    const encrypted = encryptSecret("secret_eval_key_2");
    mockPrisma.conversation.findUnique
      .mockResolvedValueOnce({
        id: "conv-eval-2",
        tenantId: "eval-tenant-2",
        tenant: { isEval: true, encryptedTmsKey: encrypted },
      })
      .mockResolvedValueOnce({
        id: "conv-eval-2",
        tenantId: "eval-tenant-2",
        shipmentId: "ship-2",
        language: "en",
        status: "awaiting_confirmation",
        humanTakeover: false,
        pendingAction: { intent: "prepaid" },
        shipment: {
          id: "ship-2",
          awb: "DLV_EVAL_2",
          city: "Delhi",
          pincode: "110001",
        },
        messages: [],
      });

    mockRunNdrAgent.mockResolvedValue({
      reply: "Great! Switched your order to prepaid.",
      language: "en",
      intent: "prepaid",
      needsConfirmation: false,
      confirmed: true,
      extracted: {},
      aiCostInr: 0.01,
    });

    mockExecuteIdempotentWrite.mockResolvedValue({
      writeLog: { status: "verified" },
    });

    const res = await request(app)
      .post("/api/eval/conversations/conv-eval-2/messages")
      .send({ text: "Yes, correct" });

    expect(res.status).toBe(200);
    expect(mockExecuteIdempotentWrite).toHaveBeenCalledWith(
      expect.objectContaining({
        awb: "DLV_EVAL_2",
        action: "payment-mode",
        payload: { mode: "prepaid" },
        apiKey: "secret_eval_key_2",
      })
    );
    expect(res.body).toEqual({
      messages: [{ text: "Great! Switched your order to prepaid." }],
    });
  });
});
