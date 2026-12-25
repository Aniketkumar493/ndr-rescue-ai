import { describe, it, expect, vi, beforeEach } from "vitest";
import request from "supertest";

const mockPrisma = {
  tenant: { upsert: vi.fn() },
  shipment: { count: vi.fn(), findMany: vi.fn(), findUnique: vi.fn() },
  conversation: { findUnique: vi.fn(), update: vi.fn() },
  timelineEvent: { create: vi.fn(), findMany: vi.fn() },
};

vi.mock("../src/utils/db.js", () => ({
  default: mockPrisma,
}));

const { default: app } = await import("../src/app.js");

describe("Ops Console API Routes (M5)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPrisma.tenant.upsert.mockResolvedValue({ id: "default-tenant", isEval: false });
  });

  it("GET /api/ops/shipments masks customer phone numbers", async () => {
    mockPrisma.shipment.count.mockResolvedValue(1);
    mockPrisma.shipment.findMany.mockResolvedValue([
      {
        id: "s1",
        awb: "DLV100",
        customerName: "Kavya Sharma",
        customerPhone: "9167021521",
        reasonCode: "ADDRESS_ISSUE",
        status: "open",
        conversations: [],
      },
    ]);

    const res = await request(app).get("/api/ops/shipments");
    expect(res.status).toBe(200);
    expect(res.body.shipments[0].customerPhone).toBe("******1521");
  });

  it("GET /api/ops/metrics computes contacted, resolved, rescuedPercent, and median time", async () => {
    const now = new Date("2026-12-25T10:00:00Z");
    const earlier = new Date("2026-12-25T09:30:00Z");

    mockPrisma.timelineEvent.findMany.mockResolvedValue([]);
    mockPrisma.shipment.findMany.mockResolvedValue([
      {
        id: "s1",
        status: "resolved",
        reasonCode: "COD_NOT_READY",
        createdAt: earlier,
        resolvedAt: now,
        conversations: [{ id: "c1", aiCostInr: 0.04 }],
      },
      {
        id: "s2",
        status: "open",
        reasonCode: "ADDRESS_ISSUE",
        createdAt: earlier,
        resolvedAt: null,
        conversations: [{ id: "c2", aiCostInr: 0.02 }],
      },
    ]);

    const res = await request(app).get("/api/ops/metrics");
    expect(res.status).toBe(200);
    expect(res.body.totalShipments).toBe(2);
    expect(res.body.contacted).toBe(2);
    expect(res.body.resolved).toBe(1);
    expect(res.body.rescuedPercent).toBe(50);
    expect(res.body.medianTimeToResolveMinutes).toBe(30);
    expect(res.body.avgAiCostInr).toBe(0.06);
  });

  it("POST /api/ops/conversations/:id/takeover toggles humanTakeover", async () => {
    mockPrisma.conversation.findUnique.mockResolvedValue({
      id: "conv-1",
      shipmentId: "s1",
      humanTakeover: false,
    });
    mockPrisma.conversation.update.mockResolvedValue({
      id: "conv-1",
      humanTakeover: true,
    });

    const res = await request(app)
      .post("/api/ops/conversations/conv-1/takeover")
      .send({ humanTakeover: true });

    expect(res.status).toBe(200);
    expect(res.body.conversation.humanTakeover).toBe(true);
  });
});
