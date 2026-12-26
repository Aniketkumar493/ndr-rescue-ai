import cron from "node-cron";
import prisma from "../utils/db.js";
import { tmsRequest, executeIdempotentWrite } from "../services/tmsClient.js";
import { getOrCreateDefaultTenant, upsertNdrShipmentsBatch } from "../services/ndrSyncService.js";
import { sendSingleReminder } from "../services/conversationService.js";

let isSyncRunning = false;

/**
 * Poll TMS for open NDRs page-by-page and batch-sync into PostgreSQL.
 * Supports maxPages (e.g., 1 for fast UI response) and prevents overlapping runs.
 */
export async function syncOpenNdrsOnce({ onProgress, maxPages = Infinity } = {}) {
  const apiKey = process.env.TMS_API_KEY;
  if (!apiKey || !process.env.DATABASE_URL) {
    return { skipped: true, reason: "Missing TMS_API_KEY or DATABASE_URL" };
  }

  if (isSyncRunning && maxPages === Infinity) {
    return { skipped: true, reason: "Full sync already in progress" };
  }

  if (maxPages === Infinity) {
    isSyncRunning = true;
  }

  const tenant = await getOrCreateDefaultTenant();
  let page = 1;
  let pagesFetched = 0;
  let synced = 0;
  let created = 0;

  try {
    while (true) {
      const res = await tmsRequest({
        method: "GET",
        path: "/v1/ndr",
        params: { status: "open", page, per_page: 50 },
        apiKey,
      });

      const items = Array.isArray(res?.items)
        ? res.items
        : Array.isArray(res?.data)
        ? res.data
        : Array.isArray(res)
        ? res
        : [];

      const batch = await upsertNdrShipmentsBatch(tenant.id, items);
      synced += items.length;
      created += batch.created;
      pagesFetched++;

      if (onProgress) {
        onProgress({ page, total: res?.total || null, synced, created });
      }

      if (!res?.next_page || pagesFetched >= maxPages) {
        break;
      }
      page = res.next_page;
    }

    return { skipped: false, synced, created };
  } finally {
    if (maxPages === Infinity) {
      isSyncRunning = false;
    }
  }
}

/**
 * Send at most one reminder for silent non-eval conversations older than 30 minutes.
 */
export async function runReminderSweep() {
  if (!process.env.DATABASE_URL) return { skipped: true };

  const cutoff = new Date(Date.now() - 30 * 60 * 1000);
  const candidates = await prisma.conversation.findMany({
    where: {
      status: "active",
      humanTakeover: false,
      reminderCount: 0,
      updatedAt: { lt: cutoff },
      tenant: { isEval: false },
    },
    take: 20,
  });

  let reminded = 0;
  for (const conv of candidates) {
    const res = await sendSingleReminder(conv.id);
    if (res.sent) reminded++;
  }

  return { skipped: false, reminded };
}

/**
 * Safely retry failed TMS opt-out writes using their original idempotencyKey.
 */
export async function retryFailedOptOuts() {
  const apiKey = process.env.TMS_API_KEY;
  if (!apiKey || !process.env.DATABASE_URL) return { skipped: true };

  const failedOptOuts = await prisma.tmsWriteLog.findMany({
    where: { action: "opt-out", status: "failed" },
    include: { shipment: { select: { awb: true } } },
    take: 10,
  });

  let retried = 0;
  for (const log of failedOptOuts) {
    try {
      await executeIdempotentWrite({
        tenantId: log.tenantId,
        shipmentId: log.shipmentId,
        awb: log.shipment.awb,
        action: "opt-out",
        payload: log.payload || {},
        apiKey,
        idempotencyKey: log.idempotencyKey,
      });
      retried++;
    } catch {
      // Keep status failed for next cycle
    }
  }
  return { skipped: false, retried };
}

/**
 * Start a background cron job to poll TMS every 2 minutes and run reminder sweeps.
 * Webhooks can drop events, so polling ensures nothing is missed.
 */
export function startNdrPoller() {
  if (!process.env.TMS_API_KEY || !process.env.DATABASE_URL) {
    console.log("NDR poller disabled (TMS_API_KEY or DATABASE_URL not set)");
    return null;
  }

  const task = cron.schedule("*/2 * * * *", async () => {
    try {
      const result = await syncOpenNdrsOnce();
      if (!result.skipped) {
        console.log(`NDR poller synced ${result.synced} open NDRs`);
      }
      await runReminderSweep();
      await retryFailedOptOuts();
    } catch (error) {
      console.error("NDR poller error:", error.message);
    }
  });

  return task;
}
