import express from "express";
import { getOrCreateDefaultTenant, upsertNdrShipment } from "../services/ndrSyncService.js";

const router = express.Router();

/**
 * POST /api/webhooks/tms
 * Receives ndr.created webhook events from Dellivery TMS.
 */
router.post("/tms", async (req, res) => {
  try {
    const payload = req.body?.data || req.body;
    if (!payload?.awb) {
      return res.status(400).json({ error: "Missing awb in webhook payload" });
    }

    const tenant = await getOrCreateDefaultTenant();
    const shipment = await upsertNdrShipment(tenant.id, payload);

    return res.status(200).json({
      status: "ok",
      shipmentId: shipment.id,
      awb: shipment.awb,
    });
  } catch (error) {
    console.error("Webhook processing error:", error.message);
    return res.status(500).json({ error: "Failed to process webhook" });
  }
});

export default router;
