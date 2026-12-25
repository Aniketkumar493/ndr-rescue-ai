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
  timelineEvent: {
    create: vi.fn(),
  },
  shipment: {
    update: vi.fn(),
  },
  conversation: {
    update: vi.fn(),
  },
};

vi.mock("../src/utils/db.js", () => ({
  default: mockPrisma,
}));

const { verifyAndExecuteWriteback } = await import(
  "../src/services/writebackService.js"
);

describe("Write-Back Executor & Timeline Integration (M4)", () => {
  const baseShipment = {
    id: "ship-m4-1",
    awb: "DLV_M4_001",
    city: "Pune",
    pincode: "411001",
    addressLine1: "10 MG Road",
  };

  const baseConv = {
    id: "conv-m4-1",
    tenantId: "tenant-1",
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockPrisma.tmsWriteLog.findUnique.mockResolvedValue(null);
    mockPrisma.tmsWriteLog.create.mockResolvedValue({
      id: "wlog-1",
      status: "pending",
      attempts: 1,
    });
    mockPrisma.tmsWriteLog.update.mockResolvedValue({
      id: "wlog-1",
      status: "verified",
    });
  });

  it("schedules reattempt and never marks shipment as delivered", async () => {
    mockAxios.mockResolvedValueOnce({ data: { ok: true } });

    const res = await verifyAndExecuteWriteback({
      tenantId: "tenant-1",
      shipment: baseShipment,
      conversation: baseConv,
      actionType: "reattempt",
      extracted: { date: "2026-12-26", slot: "morning" },
      apiKey: "key-1",
    });

    expect(res.ok).toBe(true);
    const updateCall = mockPrisma.shipment.update.mock.calls[0][0].data;
    expect(updateCall.status).toBe("resolved");
    expect(updateCall.status).not.toBe("delivered");
    expect(mockPrisma.timelineEvent.create).toHaveBeenCalledTimes(2);
  });

  it("validates pincode before address update and updates landmark", async () => {
    mockAxios
      .mockResolvedValueOnce({ data: { serviceable: true } })
      .mockResolvedValueOnce({ data: { ok: true } });

    const res = await verifyAndExecuteWriteback({
      tenantId: "tenant-1",
      shipment: baseShipment,
      conversation: baseConv,
      actionType: "address_update",
      extracted: {
        line1: "Flat 302, Shanti Apartments",
        landmark: "SBI ATM",
        pincode: "411021",
      },
      apiKey: "key-2",
    });

    expect(res.ok).toBe(true);
    expect(mockAxios).toHaveBeenCalledTimes(2);
    expect(mockPrisma.shipment.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          addressLine1: "Flat 302, Shanti Apartments",
          landmark: "SBI ATM",
          pincode: "411021",
        }),
      })
    );
  });

  it("rejects unserviceable pincode without writing address to TMS", async () => {
    mockAxios.mockResolvedValueOnce({ data: { serviceable: false } });

    const res = await verifyAndExecuteWriteback({
      tenantId: "tenant-1",
      shipment: baseShipment,
      conversation: baseConv,
      actionType: "address_update",
      extracted: {
        line1: "Flat 302",
        landmark: "SBI ATM",
        pincode: "999999",
      },
      apiKey: "key-3",
    });

    expect(res.ok).toBe(false);
    expect(res.reason).toBe("unserviceable_pincode");
    expect(mockAxios).toHaveBeenCalledTimes(1);
    expect(mockPrisma.shipment.update).not.toHaveBeenCalled();
  });

  it("recovers from simulated lost response after successful prepaid write", async () => {
    mockAxios
      .mockRejectedValueOnce({ message: "socket hang up" })
      .mockRejectedValueOnce({ message: "socket hang up" })
      .mockRejectedValueOnce({ message: "socket hang up" })
      .mockRejectedValueOnce({ message: "socket hang up" })
      .mockRejectedValueOnce({ message: "socket hang up" })
      .mockResolvedValueOnce({
        data: { awb: "DLV_M4_001", payment_mode: "prepaid" },
      });

    const res = await verifyAndExecuteWriteback({
      tenantId: "tenant-1",
      shipment: baseShipment,
      conversation: baseConv,
      actionType: "prepaid",
      extracted: {},
      apiKey: "key-4",
    });

    expect(res.ok).toBe(true);
    expect(res.writeResult.recoveredFromLostResponse).toBe(true);
    expect(mockPrisma.timelineEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          eventType: "tms_write_verified",
          metadata: expect.objectContaining({ recoveredFromLostResponse: true }),
        }),
      })
    );
  }, 15000);

  it("executes RTO and opt-out outcomes", async () => {
    mockAxios
      .mockResolvedValueOnce({ data: { status: "rto" } })
      .mockResolvedValueOnce({ data: { opted_out: true } });

    const rtoRes = await verifyAndExecuteWriteback({
      tenantId: "tenant-1",
      shipment: baseShipment,
      conversation: baseConv,
      actionType: "rto",
      extracted: { reason: "Customer never ordered" },
      apiKey: "key-5",
    });
    expect(rtoRes.ok).toBe(true);

    const optRes = await verifyAndExecuteWriteback({
      tenantId: "tenant-1",
      shipment: baseShipment,
      conversation: baseConv,
      actionType: "opt_out",
      extracted: {},
      apiKey: "key-6",
    });
    expect(optRes.ok).toBe(true);
  });
});
