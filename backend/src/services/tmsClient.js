import axios from "axios";
import Bottleneck from "bottleneck";
import crypto from "crypto";
import prisma from "../utils/db.js";
import { hashApiKey } from "../utils/crypto.js";

const DEFAULT_BASE_URL =
  process.env.TMS_BASE_URL || "https://d1koyi9gmfyw6w.cloudfront.net";

// One Bottleneck rate limiter per TMS API key (30 requests per minute)
const limiters = new Map();

export function getLimiterForKey(apiKey) {
  const keyHash = hashApiKey(apiKey || "default");
  if (!limiters.has(keyHash)) {
    limiters.set(
      keyHash,
      new Bottleneck({
        reservoir: 30,
        reservoirRefreshAmount: 30,
        reservoirRefreshInterval: 60 * 1000,
        maxConcurrent: 2,
        minTime: 100,
      })
    );
  }
  return limiters.get(keyHash);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Make a rate-limited request to the Dellivery TMS API with automatic retries
 * on 429 (honoring Retry-After) and 5xx / network errors (exponential backoff).
 */
export async function tmsRequest({
  method = "GET",
  path,
  data = undefined,
  params = undefined,
  headers = {},
  apiKey = process.env.TMS_API_KEY,
  maxRetries = 4,
  baseDelayMs = 400,
}) {
  if (!apiKey) {
    throw new Error("TMS API key is required");
  }

  const limiter = getLimiterForKey(apiKey);
  const url = `${DEFAULT_BASE_URL}${path}`;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const response = await limiter.schedule(() =>
        axios({
          method,
          url,
          data,
          params,
          timeout: 10000,
          headers: {
            Authorization: `Bearer ${apiKey}`,
            "Content-Type": "application/json",
            ...headers,
          },
        })
      );
      return response.data;
    } catch (error) {
      const status = error.response?.status;
      const isLastAttempt = attempt === maxRetries;

      // Handle 429 Too Many Requests using Retry-After header
      if (status === 429 && !isLastAttempt) {
        const retryAfterSec = Number(error.response?.headers?.["retry-after"]) || 2;
        await sleep(retryAfterSec * 1000);
        continue;
      }

      // Retry on 5xx server errors or transient network failures
      const isRetryable = !status || status >= 500;
      if (isRetryable && !isLastAttempt) {
        const backoffMs = baseDelayMs * Math.pow(2, attempt);
        await sleep(backoffMs);
        continue;
      }

      throw error;
    }
  }
}

/**
 * Fetch all open (or closed) NDR events across all pages (50 per page).
 */
export async function fetchAllNdrs({ status = "open", apiKey } = {}) {
  const allEvents = [];
  let page = 1;

  while (true) {
    const res = await tmsRequest({
      method: "GET",
      path: "/v1/ndr",
      params: { status, page, per_page: 50 },
      apiKey,
    });

    const items = Array.isArray(res?.items)
      ? res.items
      : Array.isArray(res?.data)
      ? res.data
      : Array.isArray(res)
      ? res
      : [];

    allEvents.push(...items);

    if (!res?.next_page) {
      break;
    }
    page = res.next_page;
  }

  return allEvents;
}

/**
 * Fetch a single NDR event by AWB.
 */
export async function fetchNdrByAwb(awb, apiKey) {
  const res = await tmsRequest({
    method: "GET",
    path: "/v1/ndr",
    params: { awb },
    apiKey,
  });

  const items = Array.isArray(res?.items)
    ? res.items
    : Array.isArray(res?.data)
    ? res.data
    : Array.isArray(res)
    ? res
    : [];

  return items[0] || res || null;
}

/**
 * Fetch full shipment details and timeline from TMS.
 */
export async function getShipment(awb, apiKey) {
  return tmsRequest({
    method: "GET",
    path: `/v1/shipments/${encodeURIComponent(awb)}`,
    apiKey,
  });
}

/**
 * Check if a pincode is serviceable before writing an address update.
 */
export async function checkPincode(pincode, apiKey) {
  return tmsRequest({
    method: "GET",
    path: `/v1/pincodes/${encodeURIComponent(pincode)}`,
    apiKey,
  });
}

/**
 * Check if a TMS shipment already reflects a write action (used when a write response is lost).
 */
function doesShipmentReflectAction(shipmentData, action, payload) {
  if (!shipmentData) return false;
  const timeline = Array.isArray(shipmentData.timeline) ? shipmentData.timeline : [];

  if (
    action === "payment-mode" &&
    String(shipmentData.payment_mode || "").toLowerCase().includes(String(payload.mode || "").toLowerCase())
  ) {
    return true;
  }
  if (action === "opt-out" && shipmentData.opted_out === true) {
    return true;
  }
  if (action === "rto" && String(shipmentData.status || "").toLowerCase().includes("rto")) {
    return true;
  }

  // Also check timeline entries if present
  return timeline.some((entry) => {
    const type = String(entry.type || entry.event || "").toLowerCase();
    if (action === "reattempt" && type.includes("reattempt")) return true;
    if (action === "address" && type.includes("address")) return true;
    if (action === "payment-mode" && type.includes("payment")) return true;
    if (action === "rto" && type.includes("rto")) return true;
    if (action === "opt-out" && type.includes("opt")) return true;
    return false;
  });
}

/**
 * Perform a persistent, idempotent write-back to TMS.
 * Handles lost responses by verifying shipment state via GET /v1/shipments/{awb}.
 */
export async function executeIdempotentWrite({
  tenantId,
  shipmentId,
  awb,
  action,
  payload,
  apiKey,
  idempotencyKey = crypto.randomUUID(),
}) {
  // 1. Check if this idempotencyKey was already verified in DB
  const existing = await prisma.tmsWriteLog.findUnique({
    where: { idempotencyKey },
  });

  if (existing?.status === "verified") {
    return { alreadyVerified: true, writeLog: existing, tmsResponse: existing.tmsResponse };
  }

  // 2. Create or increment pending write log
  const writeLog = existing
    ? await prisma.tmsWriteLog.update({
        where: { id: existing.id },
        data: { attempts: { increment: 1 } },
      })
    : await prisma.tmsWriteLog.create({
        data: {
          tenantId,
          shipmentId,
          idempotencyKey,
          action,
          payload,
          status: "pending",
          attempts: 1,
        },
      });

  try {
    const tmsResponse = await tmsRequest({
      method: "POST",
      path: `/v1/shipments/${encodeURIComponent(awb)}/${action}`,
      data: payload,
      headers: { "Idempotency-Key": idempotencyKey },
      apiKey,
    });

    const updated = await prisma.tmsWriteLog.update({
      where: { id: writeLog.id },
      data: { status: "verified", tmsResponse },
    });

    return { alreadyVerified: false, writeLog: updated, tmsResponse };
  } catch (error) {
    // 3. If response was lost (timeout/network/5xx), verify via GET /v1/shipments/{awb}
    const status = error.response?.status;
    if (!status || status >= 500) {
      try {
        const shipmentData = await getShipment(awb, apiKey);
        if (doesShipmentReflectAction(shipmentData, action, payload)) {
          const verified = await prisma.tmsWriteLog.update({
            where: { id: writeLog.id },
            data: { status: "verified", tmsResponse: shipmentData },
          });
          return {
            alreadyVerified: false,
            recoveredFromLostResponse: true,
            writeLog: verified,
            tmsResponse: shipmentData,
          };
        }
      } catch {
        // Verification failed; fall through to mark failed
      }
    }

    await prisma.tmsWriteLog.update({
      where: { id: writeLog.id },
      data: {
        status: "failed",
        tmsResponse: { error: error.message, status: status || null },
      },
    });

    throw error;
  }
}

/**
 * Convenience verified write methods for each Dellivery TMS write endpoint.
 */
export function scheduleReattempt({ tenantId, shipmentId, awb, date, slot, note, apiKey, idempotencyKey }) {
  return executeIdempotentWrite({
    tenantId,
    shipmentId,
    awb,
    action: "reattempt",
    payload: { date, slot, note },
    apiKey,
    idempotencyKey,
  });
}

export function updateAddress({ tenantId, shipmentId, awb, line1, landmark, city, pincode, apiKey, idempotencyKey }) {
  return executeIdempotentWrite({
    tenantId,
    shipmentId,
    awb,
    action: "address",
    payload: { line1, landmark, city, pincode },
    apiKey,
    idempotencyKey,
  });
}

export function switchToPrepaid({ tenantId, shipmentId, awb, apiKey, idempotencyKey }) {
  return executeIdempotentWrite({
    tenantId,
    shipmentId,
    awb,
    action: "payment-mode",
    payload: { mode: "prepaid" },
    apiKey,
    idempotencyKey,
  });
}

export function markRto({ tenantId, shipmentId, awb, reason, apiKey, idempotencyKey }) {
  return executeIdempotentWrite({
    tenantId,
    shipmentId,
    awb,
    action: "rto",
    payload: { reason },
    apiKey,
    idempotencyKey,
  });
}

export function optOutShipment({ tenantId, shipmentId, awb, apiKey, idempotencyKey }) {
  return executeIdempotentWrite({
    tenantId,
    shipmentId,
    awb,
    action: "opt-out",
    payload: {},
    apiKey,
    idempotencyKey,
  });
}
