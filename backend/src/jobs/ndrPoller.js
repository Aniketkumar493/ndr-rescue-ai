import cron from "node-cron";
import prisma from "../utils/db.js";
import { tmsRequest } from "../services/tmsClient.js";
import { getOrCreateDefaultTenant, upsertNdrShipmentsBatch } from "../services/ndrSyncService.js";
import { sendSingleReminder } from "../services/conversationService.js";

/**
 * Poll TMS for open NDRs page-by-page and batch-sync into PostgreSQL.
 */
export async function syncOpenNdrsOnce({ onProgress } = {}) {
  const apiKey = process.env.TMS_API_KEY;
  if (!apiKey || !process.env.DATABASE_URL) {
    return { skipped: true, reason: "Missing TMS_API_KEY or DATABASE_URL" };
  }

  const tenant = await getOrCreateDefaultTenant();
  let page = 1;
  let synced = 0;
  let created = 0;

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

    if (onProgress) {
      onProgress({ page, total: res?.total || null, synced, created });
    }

    if (!res?.next_page) {
      break;
    }
    page = res.next_page;
  }

  return { skipped: false, synced, created };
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
    } catch (error) {
      console.error("NDR poller error:", error.message);
    }
  });

  return task;
}
