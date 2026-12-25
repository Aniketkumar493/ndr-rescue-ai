import express from "express";
import { z } from "zod";
import prisma from "../utils/db.js";
import {
  hashApiKey,
  encryptSecret,
  decryptSecret,
} from "../utils/crypto.js";
import { fetchNdrByAwb, getShipment } from "../services/tmsClient.js";
import { upsertNdrShipment } from "../services/ndrSyncService.js";
import {
  startConversationForShipment,
  handleCustomerMessage,
} from "../services/conversationService.js";

const router = express.Router();

const StartEvalSchema = z.object({
  awb: z.string().min(1),
  tms_api_key: z.string().min(1),
});

const EvalMessageSchema = z.object({
  text: z.string().min(1),
});

// Gate all eval endpoints behind ENABLE_EVAL=true
router.use((req, res, next) => {
  if (process.env.ENABLE_EVAL !== "true") {
    return res.status(404).json({ error: "Evaluation endpoints are disabled" });
  }
  next();
});

/**
 * POST /api/eval/conversations
 * Request:  { "awb": "shipment_awb", "tms_api_key": "evaluator_key" }
 * Response: { "conversation_id": "unique_id", "messages": [{ "text": "agent message" }] }
 */
router.post("/conversations", async (req, res) => {
  try {
    const parsed = StartEvalSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid request payload" });
    }

    const { awb, tms_api_key } = parsed.data;
    const tmsApiKeyHash = hashApiKey(`eval:${tms_api_key}`);

    // Isolate evaluator tenant by hashed key; store encrypted key for follow-up turns
    const tenant = await prisma.tenant.upsert({
      where: { tmsApiKeyHash },
      update: { encryptedTmsKey: encryptSecret(tms_api_key) },
      create: {
        name: `Eval Tenant ${tmsApiKeyHash.slice(0, 8)}`,
        isEval: true,
        tmsApiKeyHash,
        encryptedTmsKey: encryptSecret(tms_api_key),
      },
    });

    // Fetch NDR / shipment details from TMS using the evaluator's key
    let ndrData = await fetchNdrByAwb(awb, tms_api_key);
    if (!ndrData || !ndrData.awb) {
      ndrData = await getShipment(awb, tms_api_key);
    }

    const shipment = await upsertNdrShipment(tenant.id, {
      ...ndrData,
      awb: ndrData?.awb || awb,
    });

    const started = await startConversationForShipment({
      tenantId: tenant.id,
      shipment,
    });

    return res.status(200).json({
      conversation_id: started.conversation.id,
      messages: started.messages,
    });
  } catch (error) {
    console.error("Eval start conversation error:", error.message);
    return res.status(500).json({ error: "Failed to start eval conversation" });
  }
});

/**
 * POST /api/eval/conversations/:id/messages
 * Request:  { "text": "customer message" }
 * Response: { "messages": [{ "text": "agent reply" }] }
 */
router.post("/conversations/:id/messages", async (req, res) => {
  try {
    const parsed = EvalMessageSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid message payload" });
    }

    const conversation = await prisma.conversation.findUnique({
      where: { id: req.params.id },
      include: { tenant: true },
    });

    if (!conversation || !conversation.tenant?.isEval || !conversation.tenant.encryptedTmsKey) {
      return res.status(404).json({ error: "Eval conversation not found" });
    }

    const evaluatorApiKey = decryptSecret(conversation.tenant.encryptedTmsKey);

    const result = await handleCustomerMessage({
      conversationId: conversation.id,
      customerText: parsed.data.text,
      apiKey: evaluatorApiKey,
    });

    return res.status(200).json({
      messages: result.messages,
    });
  } catch (error) {
    console.error("Eval message error:", error.message);
    return res.status(500).json({ error: "Failed to process eval message" });
  }
});

export default router;
