import { describe, it, expect, vi, beforeEach } from "vitest";

const mockAxios = vi.fn();
vi.mock("axios", () => ({
  default: (...args) => mockAxios(...args),
}));

const mockPrisma = {
  tmsWriteLog: {
    findUnique: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
  },
};
vi.mock("../src/utils/db.js", () => ({
  default: mockPrisma,
}));

const { tmsRequest, fetchAllNdrs, executeIdempotentWrite, getLimiterForKey } = await import(
  "../src/services/tmsClient.js"
);

describe("TMS Client (M2)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("configures 30 req/min rate limiting per API key and isolates evaluator keys", async () => {
    const defaultLimiter = getLimiterForKey("default-sandbox-key");
    const evalLimiter = getLimiterForKey("evaluator-key-abc");

    expect(defaultLimiter).not.toBe(evalLimiter);
    expect(await defaultLimiter.currentReservoir()).toBe(30);
    expect(await evalLimiter.currentReservoir()).toBe(30);
  });

  it("retries 5xx errors with backoff and succeeds", async () => {
    mockAxios
      .mockRejectedValueOnce({ response: { status: 503 }, message: "Unavailable" })
      .mockRejectedValueOnce({ response: { status: 500 }, message: "Server Error" })
      .mockResolvedValueOnce({ data: { ok: true } });

    const res = await tmsRequest({
      method: "GET",
      path: "/v1/pincodes/560038",
      apiKey: "test-key-1",
      baseDelayMs: 5,
    });

    expect(res).toEqual({ ok: true });
    expect(mockAxios).toHaveBeenCalledTimes(3);
  });

  it("handles 429 rate limits using Retry-After", async () => {
    mockAxios
      .mockRejectedValueOnce({
        response: { status: 429, headers: { "retry-after": "0.01" } },
        message: "Too Many Requests",
      })
      .mockResolvedValueOnce({ data: { serviceable: true } });

    const res = await tmsRequest({
      method: "GET",
      path: "/v1/pincodes/110001",
      apiKey: "test-key-2",
      baseDelayMs: 5,
    });

    expect(res).toEqual({ serviceable: true });
    expect(mockAxios).toHaveBeenCalledTimes(2);
  });

  it("fetches all paginated NDR pages until next_page is null", async () => {
    mockAxios
      .mockResolvedValueOnce({
        data: { items: [{ awb: "AWB1" }], next_page: 2 },
      })
      .mockResolvedValueOnce({
        data: { items: [{ awb: "AWB2" }], next_page: null },
      });

    const events = await fetchAllNdrs({ status: "open", apiKey: "test-key-3" });
    expect(events).toEqual([{ awb: "AWB1" }, { awb: "AWB2" }]);
    expect(mockAxios).toHaveBeenCalledTimes(2);
  });

  it("skips duplicate write if idempotencyKey is already verified", async () => {
    mockPrisma.tmsWriteLog.findUnique.mockResolvedValueOnce({
      id: "log-1",
      status: "verified",
      tmsResponse: { status: "scheduled" },
    });

    const result = await executeIdempotentWrite({
      tenantId: "t1",
      shipmentId: "s1",
      awb: "AWB100",
      action: "reattempt",
      payload: { date: "2026-12-26", slot: "morning" },
      apiKey: "test-key-4",
      idempotencyKey: "idem-123",
    });

    expect(result.alreadyVerified).toBe(true);
    expect(mockAxios).not.toHaveBeenCalled();
  });

  it("recovers from a lost write response by verifying via GET /v1/shipments/{awb}", async () => {
    mockPrisma.tmsWriteLog.findUnique.mockResolvedValueOnce(null);
    mockPrisma.tmsWriteLog.create.mockResolvedValueOnce({
      id: "log-2",
      status: "pending",
      attempts: 1,
    });

    // Simulate POST failing 5 times (retries exhausted) with network timeout, then GET succeeds
    mockAxios
      .mockRejectedValueOnce({ message: "timeout" })
      .mockRejectedValueOnce({ message: "timeout" })
      .mockResolvedValueOnce({
        data: {
          awb: "AWB200",
          payment_mode: "prepaid",
          timeline: [{ type: "payment_mode_updated" }],
        },
      });

    // Reduce retries in test by mocking tmsRequest? Wait: executeIdempotentWrite uses default maxRetries=4 (5 calls)
    // Let's queue 3 more timeouts so all 5 POST attempts fail, then GET succeeds!
    mockAxios.mockReset();
    mockAxios
      .mockRejectedValueOnce({ message: "timeout" })
      .mockRejectedValueOnce({ message: "timeout" })
      .mockRejectedValueOnce({ message: "timeout" })
      .mockRejectedValueOnce({ message: "timeout" })
      .mockRejectedValueOnce({ message: "timeout" })
      .mockResolvedValueOnce({
        data: {
          awb: "AWB200",
          payment_mode: "prepaid",
          timeline: [{ type: "payment_mode_updated" }],
        },
      });

    mockPrisma.tmsWriteLog.update.mockResolvedValueOnce({
      id: "log-2",
      status: "verified",
    });

    const result = await executeIdempotentWrite({
      tenantId: "t1",
      shipmentId: "s2",
      awb: "AWB200",
      action: "payment-mode",
      payload: { mode: "prepaid" },
      apiKey: "test-key-5",
      idempotencyKey: "idem-lost-1",
    });

    expect(result.recoveredFromLostResponse).toBe(true);
    expect(result.writeLog.status).toBe("verified");
  }, 15000);
});
