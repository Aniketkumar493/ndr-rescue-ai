import prisma from "../utils/db.js";
import { hashApiKey } from "../utils/crypto.js";

/**
 * Find or create the default sandbox tenant for background polling and Ops console.
 */
export async function getOrCreateDefaultTenant() {
  const apiKey = process.env.TMS_API_KEY || "default-sandbox-key";
  const tmsApiKeyHash = hashApiKey(apiKey);

  return prisma.tenant.upsert({
    where: { tmsApiKeyHash },
    update: {},
    create: {
      name: "Default Sandbox Tenant",
      isEval: false,
      tmsApiKeyHash,
    },
  });
}

/**
 * Upsert an NDR event from TMS into our PostgreSQL Shipment table
 * and record an initial timeline event if newly created.
 */
export async function upsertNdrShipment(tenantId, ndr) {
  const awb = ndr.awb;
  if (!awb) {
    throw new Error("NDR event is missing awb");
  }

  const existing = await prisma.shipment.findUnique({
    where: { tenantId_awb: { tenantId, awb } },
  });

  const data = {
    ndrId: ndr.ndr_id || existing?.ndrId || null,
    brand: ndr.brand || existing?.brand || "Unknown",
    reasonCode: ndr.reason_code || existing?.reasonCode || "CUSTOMER_NOT_REACHABLE",
    courierRemark: ndr.courier_remark || existing?.courierRemark || null,
    attemptNo: Number(ndr.attempt_no || existing?.attemptNo || 1),
    paymentMode: ndr.payment_mode || existing?.paymentMode || "COD",
    codAmount: Number(ndr.cod_amount ?? existing?.codAmount ?? 0),
    customerName: ndr.customer?.name || ndr.customer_name || existing?.customerName || "Customer",
    customerPhone: ndr.customer?.phone || existing?.customerPhone || "0000000000",
    preferredLanguage:
      ndr.customer?.preferred_language || ndr.language || existing?.preferredLanguage || null,
    addressLine1: ndr.address?.line1 || existing?.addressLine1 || "Address unavailable",
    landmark: ndr.address?.landmark || existing?.landmark || null,
    city: ndr.address?.city || existing?.city || "Unknown",
    pincode: String(ndr.address?.pincode || existing?.pincode || "000000"),
    attemptedAt: ndr.attempted_at ? new Date(ndr.attempted_at) : existing?.attemptedAt || null,
  };

  if (existing) {
    return prisma.shipment.update({
      where: { id: existing.id },
      data,
    });
  }

  const shipment = await prisma.shipment.create({
    data: {
      tenantId,
      awb,
      status: "open",
      ...data,
    },
  });

  await prisma.timelineEvent.create({
    data: {
      shipmentId: shipment.id,
      eventType: "ndr_ingested",
      description: `NDR ingested (${shipment.reasonCode}, attempt #${shipment.attemptNo})`,
      metadata: { ndrId: shipment.ndrId, brand: shipment.brand },
    },
  });

  return shipment;
}

/**
 * Fast, duplicate-safe batch sync for a page of NDR events (avoids N+1 cloud DB round-trips).
 */
export async function upsertNdrShipmentsBatch(tenantId, events = []) {
  const validEvents = events.filter((e) => e?.awb);
  if (validEvents.length === 0) return { created: 0, skipped: 0 };

  const awbs = validEvents.map((e) => e.awb);
  const existing = await prisma.shipment.findMany({
    where: { tenantId, awb: { in: awbs } },
    select: { awb: true },
  });
  const existingSet = new Set(existing.map((s) => s.awb));

  const toCreate = validEvents.filter((e) => !existingSet.has(e.awb));
  if (toCreate.length === 0) {
    return { created: 0, skipped: validEvents.length };
  }

  await prisma.shipment.createMany({
    data: toCreate.map((ndr) => ({
      tenantId,
      awb: ndr.awb,
      ndrId: ndr.ndr_id || null,
      brand: ndr.brand || "Unknown",
      reasonCode: ndr.reason_code || "CUSTOMER_NOT_REACHABLE",
      courierRemark: ndr.courier_remark || null,
      attemptNo: Number(ndr.attempt_no || 1),
      paymentMode: ndr.payment_mode || "COD",
      codAmount: Number(ndr.cod_amount ?? 0),
      customerName: ndr.customer?.name || ndr.customer_name || "Customer",
      customerPhone: ndr.customer?.phone || "0000000000",
      preferredLanguage: ndr.customer?.preferred_language || ndr.language || null,
      addressLine1: ndr.address?.line1 || "Address unavailable",
      landmark: ndr.address?.landmark || null,
      city: ndr.address?.city || "Unknown",
      pincode: String(ndr.address?.pincode || "000000"),
      attemptedAt: ndr.attempted_at ? new Date(ndr.attempted_at) : null,
      status: "open",
    })),
    skipDuplicates: true,
  });

  const createdRows = await prisma.shipment.findMany({
    where: { tenantId, awb: { in: toCreate.map((e) => e.awb) } },
    select: { id: true, ndrId: true, brand: true, reasonCode: true, attemptNo: true },
  });

  if (createdRows.length > 0) {
    await prisma.timelineEvent.createMany({
      data: createdRows.map((s) => ({
        shipmentId: s.id,
        eventType: "ndr_ingested",
        description: `NDR ingested (${s.reasonCode}, attempt #${s.attemptNo})`,
        metadata: { ndrId: s.ndrId, brand: s.brand },
      })),
    });
  }

  return {
    created: createdRows.length,
    skipped: validEvents.length - createdRows.length,
  };
}
