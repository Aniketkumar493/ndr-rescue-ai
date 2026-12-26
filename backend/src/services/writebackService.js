import prisma from "../utils/db.js";
import { checkPincode, executeIdempotentWrite } from "./tmsClient.js";
import { resolveReattemptDate, isValidSlot } from "../utils/deliveryRules.js";

/**
 * Validate pincode serviceability against TMS.
 * Returns { serviceable: boolean, details?: object }.
 */
export async function verifyPincodeServiceable(pincode, apiKey, shipmentId) {
  if (!/^\d{6}$/.test(String(pincode || ""))) {
    return { serviceable: false, reason: "Invalid 6-digit pincode format" };
  }

  try {
    const res = await checkPincode(pincode, apiKey);
    const serviceable = res?.serviceable !== false;

    if (shipmentId) {
      await prisma.timelineEvent.create({
        data: {
          shipmentId,
          eventType: serviceable ? "pincode_checked" : "pincode_rejected",
          description: serviceable
            ? `Pincode ${pincode} verified as serviceable`
            : `Pincode ${pincode} is not serviceable`,
          metadata: { pincode, serviceable },
        },
      });
    }

    return { serviceable, details: res };
  } catch (error) {
    // 400 or 404 from TMS pincode endpoint means unserviceable/unknown pincode
    const status = error.response?.status;
    if (status === 400 || status === 404) {
      if (shipmentId) {
        await prisma.timelineEvent.create({
          data: {
            shipmentId,
            eventType: "pincode_rejected",
            description: `Pincode ${pincode} rejected by TMS (HTTP ${status})`,
            metadata: { pincode, serviceable: false },
          },
        });
      }
      return { serviceable: false, reason: "Pincode not serviceable" };
    }
    throw error;
  }
}

/**
 * Execute a confirmed outcome against the Dellivery TMS, verify completion,
 * update Shipment/Conversation state, and record TimelineEvent.
 */
export async function verifyAndExecuteWriteback({
  tenantId,
  shipment,
  conversation,
  actionType,
  extracted = {},
  apiKey,
}) {
  let tmsAction;
  let payload;
  let nextShipmentStatus = "resolved";
  let nextConvStatus = "resolved";

  if (actionType === "reattempt") {
    const slot = String(extracted.slot || "").toLowerCase();
    if (!isValidSlot(slot)) {
      return { ok: false, reason: "Invalid delivery slot" };
    }
    const date =
      extracted.date || resolveReattemptDate(extracted.day_offset ?? 1).date;

    tmsAction = "reattempt";
    payload = {
      date,
      slot,
      note: "Confirmed by customer via NDR Rescue AI",
    };
  } else if (actionType === "address_update") {
    const pincode = String(extracted.pincode || shipment.pincode || "").trim();
    const pincodeCheck = await verifyPincodeServiceable(
      pincode,
      apiKey,
      shipment.id
    );
    if (!pincodeCheck.serviceable) {
      return {
        ok: false,
        reason: "unserviceable_pincode",
        pincode,
      };
    }

    tmsAction = "address";
    payload = {
      line1: extracted.line1 || shipment.addressLine1,
      landmark: extracted.landmark || shipment.landmark || "",
      city: shipment.city,
      pincode,
    };
  } else if (actionType === "prepaid") {
    tmsAction = "payment-mode";
    payload = { mode: "prepaid" };
  } else if (actionType === "rto") {
    tmsAction = "rto";
    payload = {
      reason: extracted.reason || "Customer requested cancellation / RTO",
    };
    nextShipmentStatus = "rto";
  } else if (actionType === "opt_out") {
    tmsAction = "opt-out";
    payload = {};
    nextShipmentStatus = "opted_out";
    nextConvStatus = "opted_out";
  } else {
    return { ok: false, reason: `Unsupported write-back action: ${actionType}` };
  }

  const idempotencyKey = `${conversation.id}:${tmsAction}:${shipment.awb}`;

  // Record confirmation + attempted action in timeline before calling TMS
  await prisma.timelineEvent.create({
    data: {
      shipmentId: shipment.id,
      eventType: "tms_write_attempted",
      description: `Customer confirmed ${actionType}; attempting TMS ${tmsAction}`,
      metadata: { action: tmsAction, idempotencyKey },
    },
  });

  let writeResult;
  try {
    writeResult = await executeIdempotentWrite({
      tenantId,
      shipmentId: shipment.id,
      awb: shipment.awb,
      action: tmsAction,
      payload,
      apiKey,
      idempotencyKey,
    });
  } catch (error) {
    await prisma.timelineEvent.create({
      data: {
        shipmentId: shipment.id,
        eventType: "tms_write_failed",
        description: `TMS write failed for ${tmsAction}: ${error.message}`,
        metadata: { action: tmsAction },
      },
    });
    return { ok: false, reason: "TMS write failed" };
  }

  if (writeResult.writeLog?.status !== "verified") {
    await prisma.timelineEvent.create({
      data: {
        shipmentId: shipment.id,
        eventType: "tms_write_failed",
        description: `TMS write verification failed for ${tmsAction}`,
        metadata: { action: tmsAction },
      },
    });
    return { ok: false, reason: "TMS write could not be verified" };
  }

  // Update local Shipment & Conversation only AFTER verified TMS write
  await prisma.shipment.update({
    where: { id: shipment.id },
    data: {
      status: nextShipmentStatus,
      resolvedAction: actionType,
      resolvedAt: new Date(),
      ...(actionType === "address_update"
        ? {
            addressLine1: payload.line1,
            landmark: payload.landmark,
            pincode: payload.pincode,
          }
        : {}),
      ...(actionType === "prepaid" ? { paymentMode: "PREPAID" } : {}),
    },
  });

  await prisma.conversation.update({
    where: { id: conversation.id },
    data: {
      status: nextConvStatus,
      pendingAction: null,
    },
  });

  await prisma.timelineEvent.create({
    data: {
      shipmentId: shipment.id,
      eventType: "tms_write_verified",
      description: `TMS ${tmsAction} verified and recorded`,
      metadata: {
        action: tmsAction,
        idempotencyKey,
        recoveredFromLostResponse: Boolean(writeResult.recoveredFromLostResponse),
      },
    },
  });

  return { ok: true, action: tmsAction, writeResult };
}
