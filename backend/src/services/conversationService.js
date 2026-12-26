import prisma from "../utils/db.js";
import { maskPII } from "../utils/piiMasker.js";
import {
  getOpeningMessage,
  getReminderMessage,
  isStopCommand,
} from "../utils/deliveryRules.js";
import { runNdrAgent } from "../agents/ndrAgent.js";
import {
  verifyAndExecuteWriteback,
  verifyPincodeServiceable,
} from "./writebackService.js";

const WRITEBACK_INTENTS = new Set([
  "reattempt",
  "address_update",
  "prepaid",
  "rto",
  "opt_out",
]);

/**
 * Start a new AI conversation for an NDR shipment and save the opening message.
 */
export async function startConversationForShipment({ tenantId, shipment }) {
  const language = ["en", "hi", "hinglish", "ta"].includes(
    shipment.preferredLanguage
  )
    ? shipment.preferredLanguage
    : "en";

  const conversation = await prisma.conversation.create({
    data: {
      tenantId,
      shipmentId: shipment.id,
      language,
      status: "active",
    },
  });

  const openingText = getOpeningMessage({
    reasonCode: shipment.reasonCode,
    language,
    shipment,
  });

  await prisma.message.create({
    data: {
      conversationId: conversation.id,
      sender: "agent",
      text: openingText,
      maskedText: maskPII(openingText),
    },
  });

  await prisma.timelineEvent.create({
    data: {
      shipmentId: shipment.id,
      eventType: "agent_message",
      description: `Started ${language} conversation for ${shipment.reasonCode}`,
    },
  });

  return {
    conversation,
    messages: [{ text: openingText }],
  };
}

/**
 * Process an incoming customer message, run the AI agent, execute any
 * confirmed TMS write-back (waiting for verification), and return the reply.
 */
export async function handleCustomerMessage({
  conversationId,
  customerText,
  apiKey,
  aiClient = null,
}) {
  const conversation = await prisma.conversation.findUnique({
    where: { id: conversationId },
    include: {
      shipment: true,
      messages: { orderBy: { createdAt: "asc" } },
    },
  });

  if (!conversation) {
    throw new Error("Conversation not found");
  }

  // Never message an opted-out customer again
  if (conversation.status === "opted_out") {
    return { messages: [] };
  }

  const shipment = conversation.shipment;

  // Save incoming customer message
  await prisma.message.create({
    data: {
      conversationId: conversation.id,
      sender: "customer",
      text: customerText,
      maskedText: maskPII(customerText),
    },
  });

  await prisma.timelineEvent.create({
    data: {
      shipmentId: shipment.id,
      eventType: "customer_message",
      description: `Customer replied (${maskPII(customerText).slice(0, 80)})`,
    },
  });

  // Legal/safety invariant: STOP works immediately even during human takeover
  if (isStopCommand(customerText)) {
    const agentResult = await runNdrAgent({
      shipment,
      conversation,
      history: conversation.messages,
      customerText,
      aiClient,
    });

    const writeOutcome = await verifyAndExecuteWriteback({
      tenantId: conversation.tenantId,
      shipment,
      conversation,
      actionType: "opt_out",
      extracted: {},
      apiKey,
    });

    // Always enforce local opt-out even if external TMS write failed
    await prisma.shipment.update({
      where: { id: shipment.id },
      data: { optedOut: true, optedOutAt: new Date(), status: "opted_out" },
    });
    await prisma.conversation.update({
      where: { id: conversation.id },
      data: { status: "opted_out", pendingAction: null },
    });
    await prisma.message.create({
      data: {
        conversationId: conversation.id,
        sender: "agent",
        text: agentResult.reply,
        maskedText: maskPII(agentResult.reply),
      },
    });
    if (!writeOutcome.ok) {
      await prisma.timelineEvent.create({
        data: {
          shipmentId: shipment.id,
          eventType: "opt_out_local_enforced",
          description: "Customer opted out locally; TMS opt-out queued for retry",
        },
      });
    }

    return { messages: [{ text: agentResult.reply }] };
  }

  // If a human ops agent has taken over, do not auto-reply with AI
  if (conversation.humanTakeover) {
    return { messages: [], humanTakeover: true };
  }

  const agentResult = await runNdrAgent({
    shipment,
    conversation,
    history: conversation.messages,
    customerText,
    aiClient,
  });

  let finalReply = agentResult.reply;
  let nextPendingAction = conversation.pendingAction;
  let nextStatus = conversation.status;

  // Update AI cost and detected language
  await prisma.conversation.update({
    where: { id: conversation.id },
    data: {
      language: agentResult.language,
      aiCostInr: { increment: agentResult.aiCostInr || 0 },
    },
  });

  // Pre-check pincode serviceability when customer provides a new address
  if (
    agentResult.intent === "address_update" &&
    agentResult.extracted?.pincode &&
    !agentResult.confirmed
  ) {
    const check = await verifyPincodeServiceable(
      agentResult.extracted.pincode,
      apiKey,
      shipment.id
    );
    if (!check.serviceable) {
      finalReply = `Sorry, pincode ${agentResult.extracted.pincode} is not serviceable. Please share a valid 6-digit serviceable pincode along with your address.`;
      nextPendingAction = null;
    } else if (agentResult.needsConfirmation) {
      nextPendingAction = {
        intent: "address_update",
        ...agentResult.extracted,
      };
      nextStatus = "awaiting_confirmation";
    }
  } else if (agentResult.confirmed && WRITEBACK_INTENTS.has(agentResult.intent)) {
    const mergedExtracted = {
      ...(conversation.pendingAction || {}),
      ...(agentResult.extracted || {}),
    };

    const writeOutcome = await verifyAndExecuteWriteback({
      tenantId: conversation.tenantId,
      shipment,
      conversation,
      actionType: agentResult.intent,
      extracted: mergedExtracted,
      apiKey,
    });

    if (!writeOutcome.ok) {
      if (agentResult.intent === "opt_out") {
        // Legal/safety invariant: ALWAYS opt out locally even if TMS is temporarily 500
        await prisma.shipment.update({
          where: { id: shipment.id },
          data: { optedOut: true, optedOutAt: new Date(), status: "opted_out" },
        });
        nextStatus = "opted_out";
        finalReply = agentResult.reply;
      } else if (writeOutcome.reason === "unserviceable_pincode") {
        finalReply = `Sorry, pincode ${writeOutcome.pincode} is not serviceable. Please share a valid serviceable pincode.`;
      } else {
        finalReply =
          "We could not verify the update with our delivery system right now. Our support team will follow up shortly.";
      }
      nextPendingAction = null;
    } else {
      nextPendingAction = null;
      nextStatus = agentResult.intent === "opt_out" ? "opted_out" : "resolved";
    }
  } else if (agentResult.needsConfirmation && WRITEBACK_INTENTS.has(agentResult.intent)) {
    nextPendingAction = {
      intent: agentResult.intent,
      ...(agentResult.extracted || {}),
    };
    nextStatus = "awaiting_confirmation";
  } else if (agentResult.intent === "close_politely") {
    nextStatus = "escalated";
    nextPendingAction = null;
    await prisma.shipment.update({
      where: { id: shipment.id },
      data: { status: "escalated" },
    });
  }

  await prisma.conversation.update({
    where: { id: conversation.id },
    data: {
      pendingAction: nextPendingAction,
      status: nextStatus,
    },
  });

  await prisma.message.create({
    data: {
      conversationId: conversation.id,
      sender: "agent",
      text: finalReply,
      maskedText: maskPII(finalReply),
    },
  });

  return {
    messages: [{ text: finalReply }],
  };
}

/**
 * Send at most ONE reminder for a silent customer; otherwise escalate to ops.
 */
export async function sendSingleReminder(conversationId) {
  const conversation = await prisma.conversation.findUnique({
    where: { id: conversationId },
    include: { shipment: true },
  });

  if (!conversation || conversation.status === "opted_out") {
    return { sent: false, reason: "Not eligible" };
  }

  if (conversation.reminderCount >= 1) {
    await prisma.conversation.update({
      where: { id: conversation.id },
      data: { status: "escalated" },
    });
    await prisma.shipment.update({
      where: { id: conversation.shipmentId },
      data: { status: "escalated" },
    });
    await prisma.timelineEvent.create({
      data: {
        shipmentId: conversation.shipmentId,
        eventType: "escalated_to_ops",
        description: "No reply after 1 reminder; handed to ops desk",
      },
    });
    return { sent: false, escalated: true };
  }

  const text = getReminderMessage(
    conversation.language,
    conversation.shipment.awb
  );

  await prisma.message.create({
    data: {
      conversationId: conversation.id,
      sender: "agent",
      text,
      maskedText: maskPII(text),
    },
  });

  await prisma.conversation.update({
    where: { id: conversation.id },
    data: { reminderCount: { increment: 1 } },
  });

  await prisma.timelineEvent.create({
    data: {
      shipmentId: conversation.shipmentId,
      eventType: "reminder_sent",
      description: "Sent single follow-up reminder",
    },
  });

  return { sent: true, text };
}
