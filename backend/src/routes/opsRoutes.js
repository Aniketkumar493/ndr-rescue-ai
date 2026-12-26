import express from "express";
import { z } from "zod";
import prisma from "../utils/db.js";
import { maskPII } from "../utils/piiMasker.js";
import { getOrCreateDefaultTenant } from "../services/ndrSyncService.js";
import { syncOpenNdrsOnce } from "../jobs/ndrPoller.js";
import {
  startConversationForShipment,
  handleCustomerMessage,
  sendSingleReminder,
} from "../services/conversationService.js";

const router = express.Router();

function maskPhoneLast4(phone) {
  const str = String(phone || "");
  if (str.length <= 4) return "****";
  return `${"*".repeat(str.length - 4)}${str.slice(-4)}`;
}

/**
 * GET /api/ops/shipments
 * List non-eval shipments with optional filters and pagination.
 */
router.get("/shipments", async (req, res) => {
  try {
    const tenant = await getOrCreateDefaultTenant();
    const { status, reasonCode, language, search } = req.query;
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 15));

    const where = {
      tenantId: tenant.id,
      ...(status ? { status: String(status) } : {}),
      ...(reasonCode ? { reasonCode: String(reasonCode) } : {}),
      ...(language ? { preferredLanguage: String(language) } : {}),
      ...(search
        ? {
            OR: [
              { awb: { contains: String(search), mode: "insensitive" } },
              { customerName: { contains: String(search), mode: "insensitive" } },
              { brand: { contains: String(search), mode: "insensitive" } },
            ],
          }
        : {}),
    };

    const [total, shipments] = await Promise.all([
      prisma.shipment.count({ where }),
      prisma.shipment.findMany({
        where,
        orderBy: { updatedAt: "desc" },
        skip: (page - 1) * limit,
        take: limit,
        include: {
          conversations: {
            orderBy: { updatedAt: "desc" },
            take: 1,
          },
        },
      }),
    ]);

    const sanitized = shipments.map((s) => ({
      ...s,
      customerPhone: maskPhoneLast4(s.customerPhone),
    }));

    return res.json({
      shipments: sanitized,
      total,
      page,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    });
  } catch (error) {
    console.error("Ops list shipments error:", error.message);
    return res.status(500).json({ error: "Failed to load shipments" });
  }
});

/**
 * POST /api/ops/shipments/sync
 * Syncs page 1 immediately for instant UI feedback, then continues full sync asynchronously.
 */
router.post("/shipments/sync", async (req, res) => {
  try {
    const quick = await syncOpenNdrsOnce({ maxPages: 1 });
    if (!quick.skipped) {
      // Continue syncing remaining pages in the background without blocking HTTP
      syncOpenNdrsOnce().catch((err) =>
        console.error("Background NDR sync error:", err.message)
      );
    }
    return res.json({
      ...quick,
      backgroundSyncStarted: !quick.skipped,
    });
  } catch (error) {
    const status = error.response?.status;
    console.error("Manual NDR sync error:", status || error.message);
    return res.status(500).json({
      error: status
        ? `TMS sync failed with HTTP ${status}`
        : "Failed to sync NDRs from TMS",
    });
  }
});

/**
 * GET /api/ops/shipments/:id
 * Get shipment details, conversation history, and timeline events.
 */
router.get("/shipments/:id", async (req, res) => {
  try {
    const shipment = await prisma.shipment.findUnique({
      where: { id: req.params.id },
      include: {
        conversations: {
          orderBy: { createdAt: "desc" },
          include: {
            messages: { orderBy: { createdAt: "asc" } },
          },
        },
        timelineEvents: { orderBy: { createdAt: "asc" } },
      },
    });

    if (!shipment) {
      return res.status(404).json({ error: "Shipment not found" });
    }

    return res.json({
      shipment: {
        ...shipment,
        customerPhone: maskPhoneLast4(shipment.customerPhone),
      },
    });
  } catch (error) {
    console.error("Ops shipment detail error:", error.message);
    return res.status(500).json({ error: "Failed to load shipment details" });
  }
});

/**
 * POST /api/ops/shipments/:id/start-chat
 * Start an AI WhatsApp conversation for a shipment.
 */
router.post("/shipments/:id/start-chat", async (req, res) => {
  try {
    const shipment = await prisma.shipment.findUnique({
      where: { id: req.params.id },
    });
    if (!shipment) {
      return res.status(404).json({ error: "Shipment not found" });
    }

    const started = await startConversationForShipment({
      tenantId: shipment.tenantId,
      shipment,
    });

    return res.json(started);
  } catch (error) {
    console.error("Start chat error:", error.message);
    return res.status(500).json({ error: "Failed to start conversation" });
  }
});

/**
 * POST /api/ops/conversations/:id/takeover
 * Toggle human takeover for a conversation.
 */
router.post("/conversations/:id/takeover", async (req, res) => {
  try {
    const conv = await prisma.conversation.findUnique({
      where: { id: req.params.id },
    });
    if (!conv) {
      return res.status(404).json({ error: "Conversation not found" });
    }

    const nextValue =
      typeof req.body?.humanTakeover === "boolean"
        ? req.body.humanTakeover
        : !conv.humanTakeover;

    const updated = await prisma.conversation.update({
      where: { id: conv.id },
      data: { humanTakeover: nextValue },
    });

    await prisma.timelineEvent.create({
      data: {
        shipmentId: conv.shipmentId,
        eventType: "human_takeover",
        description: nextValue
          ? "Human ops agent took over conversation"
          : "Returned conversation to AI agent",
      },
    });

    return res.json({ conversation: updated });
  } catch (error) {
    console.error("Takeover error:", error.message);
    return res.status(500).json({ error: "Failed to toggle human takeover" });
  }
});

/**
 * POST /api/ops/conversations/:id/reply
 * Send a manual reply from a human ops agent.
 */
router.post("/conversations/:id/reply", async (req, res) => {
  try {
    const parsed = z.object({ text: z.string().min(1) }).safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Reply text is required" });
    }

    const conv = await prisma.conversation.findUnique({
      where: { id: req.params.id },
    });
    if (!conv) {
      return res.status(404).json({ error: "Conversation not found" });
    }
    if (conv.status === "opted_out") {
      return res.status(400).json({ error: "Customer has opted out (STOP)" });
    }

    const message = await prisma.message.create({
      data: {
        conversationId: conv.id,
        sender: "human_ops",
        text: parsed.data.text,
        maskedText: maskPII(parsed.data.text),
      },
    });

    await prisma.conversation.update({
      where: { id: conv.id },
      data: { humanTakeover: true },
    });

    await prisma.timelineEvent.create({
      data: {
        shipmentId: conv.shipmentId,
        eventType: "human_ops_message",
        description: "Human ops agent sent a reply",
      },
    });

    return res.json({ message });
  } catch (error) {
    console.error("Human reply error:", error.message);
    return res.status(500).json({ error: "Failed to send reply" });
  }
});

/**
 * POST /api/ops/conversations/:id/customer-message
 * Simulate a customer message in the WhatsApp-style web chat UI.
 */
router.post("/conversations/:id/customer-message", async (req, res) => {
  try {
    const parsed = z.object({ text: z.string().min(1) }).safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Message text is required" });
    }

    const result = await handleCustomerMessage({
      conversationId: req.params.id,
      customerText: parsed.data.text,
      apiKey: process.env.TMS_API_KEY,
    });

    return res.json(result);
  } catch (error) {
    console.error("Customer simulator message error:", error.message);
    return res.status(500).json({ error: "Failed to process message" });
  }
});

/**
 * POST /api/ops/conversations/:id/reminder
 * Send at most one follow-up reminder or escalate to ops.
 */
router.post("/conversations/:id/reminder", async (req, res) => {
  try {
    const result = await sendSingleReminder(req.params.id);
    return res.json(result);
  } catch (error) {
    console.error("Reminder error:", error.message);
    return res.status(500).json({ error: "Failed to send reminder" });
  }
});

/**
 * GET /api/ops/conversations/:id/public
 * Customer-safe conversation view (no PII phone/address or internal ops fields).
 */
router.get("/conversations/:id/public", async (req, res) => {
  try {
    const conv = await prisma.conversation.findUnique({
      where: { id: req.params.id },
      include: {
        shipment: { select: { awb: true, brand: true, reasonCode: true } },
        messages: {
          orderBy: { createdAt: "asc" },
          select: { id: true, sender: true, text: true, createdAt: true },
        },
      },
    });
    if (!conv) {
      return res.status(404).json({ error: "Conversation not found" });
    }
    return res.json({
      conversation: {
        id: conv.id,
        status: conv.status,
        language: conv.language,
        awb: conv.shipment.awb,
        brand: conv.shipment.brand,
        reasonCode: conv.shipment.reasonCode,
        messages: conv.messages,
      },
    });
  } catch (error) {
    console.error("Public conversation error:", error.message);
    return res.status(500).json({ error: "Failed to load conversation" });
  }
});

/**
 * GET /api/ops/metrics
 * Return live ops KPIs, outcome analytics, and recent activity for the default tenant.
 */
router.get("/metrics", async (req, res) => {
  try {
    const tenant = await getOrCreateDefaultTenant();
    const [shipments, recentEvents] = await Promise.all([
      prisma.shipment.findMany({
        where: { tenantId: tenant.id },
        include: {
          conversations: {
            select: { id: true, aiCostInr: true },
          },
        },
      }),
      prisma.timelineEvent.findMany({
        where: { shipment: { tenantId: tenant.id } },
        orderBy: { createdAt: "desc" },
        take: 8,
        include: { shipment: { select: { awb: true } } },
      }),
    ]);

    const totalShipments = shipments.length;
    const contacted = shipments.filter((s) => s.conversations.length > 0).length;
    const resolved = shipments.filter((s) => s.status === "resolved").length;
    const rto = shipments.filter((s) => s.status === "rto").length;
    const optedOut = shipments.filter((s) => s.status === "opted_out").length;
    const escalated = shipments.filter((s) => s.status === "escalated").length;

    // Rescued % = shipments with verified recovery actions (reattempt/address/prepaid) / contacted
    // Note: Scheduled reattempts are NOT confirmed deliveries until courier completes delivery.
    const rescuedPercent =
      contacted > 0 ? Number(((resolved / contacted) * 100).toFixed(1)) : 0;

    const resolveDurations = shipments
      .filter((s) => s.resolvedAt && s.createdAt)
      .map((s) => (new Date(s.resolvedAt) - new Date(s.createdAt)) / 60000)
      .sort((a, b) => a - b);

    const avgTimeToResolveMinutes =
      resolveDurations.length > 0
        ? Number(
            (
              resolveDurations.reduce((a, b) => a + b, 0) /
              resolveDurations.length
            ).toFixed(1)
          )
        : 0;

    let medianTimeToResolveMinutes = 0;
    if (resolveDurations.length > 0) {
      const mid = Math.floor(resolveDurations.length / 2);
      medianTimeToResolveMinutes =
        resolveDurations.length % 2 === 0
          ? Number(((resolveDurations[mid - 1] + resolveDurations[mid]) / 2).toFixed(1))
          : Number(resolveDurations[mid].toFixed(1));
    }

    const totalAiCost = shipments.reduce(
      (sum, s) =>
        sum + s.conversations.reduce((cSum, c) => cSum + (c.aiCostInr || 0), 0),
      0
    );
    const avgAiCostInr =
      resolved > 0 ? Number((totalAiCost / resolved).toFixed(2)) : 0;

    const reasonCounts = {};
    const statusCounts = {};
    const outcomeCounts = {};
    for (const s of shipments) {
      reasonCounts[s.reasonCode] = (reasonCounts[s.reasonCode] || 0) + 1;
      statusCounts[s.status] = (statusCounts[s.status] || 0) + 1;
      const outcomeKey = s.resolvedAction || "pending";
      outcomeCounts[outcomeKey] = (outcomeCounts[outcomeKey] || 0) + 1;
    }

    return res.json({
      totalShipments,
      contacted,
      resolved,
      rto,
      optedOut,
      escalated,
      rescuedPercent,
      avgTimeToResolveMinutes,
      medianTimeToResolveMinutes,
      avgAiCostInr,
      byReason: Object.entries(reasonCounts).map(([name, count]) => ({ name, count })),
      byStatus: Object.entries(statusCounts).map(([name, count]) => ({ name, count })),
      byOutcome: Object.entries(outcomeCounts).map(([name, count]) => ({ name, count })),
      recentActivity: recentEvents.map((ev) => ({
        id: ev.id,
        awb: ev.shipment?.awb,
        eventType: ev.eventType,
        description: ev.description,
        createdAt: ev.createdAt,
      })),
    });
  } catch (error) {
    console.error("Ops metrics error:", error.message);
    return res.status(500).json({ error: "Failed to load metrics" });
  }
});

export default router;
