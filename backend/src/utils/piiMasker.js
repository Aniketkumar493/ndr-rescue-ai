/**
 * Mask phone numbers and street-level address details before sending text
 * to third-party LLMs or writing to application logs.
 */
export function maskPII(text) {
  if (!text || typeof text !== "string") return "";

  let masked = text;

  // Mask Indian mobile numbers (+91 optional, 10 digits starting with 6-9)
  masked = masked.replace(/(?:\+91[\s-]?)?[6-9]\d{9}\b/g, "[PHONE_MASKED]");

  // Mask generic long digit sequences (8+ digits) that could be phone numbers
  masked = masked.replace(/\b\d{8,12}\b/g, "[PHONE_MASKED]");

  // Mask explicit Flat/House/Plot/Door numbers if present
  masked = masked.replace(
    /\b(?:Flat|House|Plot|Door|H\.?\s*No\.?)\s*[:#-]?\s*[A-Za-z0-9/-]+/gi,
    "[HOUSE_MASKED]"
  );

  return masked;
}

/**
 * Create a PII-safe summary of a shipment for LLM prompts and logs.
 * Keeps city, pincode, brand, reasonCode, and payment info; removes phone & street line1.
 */
export function maskShipmentForLLM(shipment) {
  if (!shipment) return {};
  const firstName = String(shipment.customerName || "Customer").split(" ")[0];

  return {
    awb: shipment.awb,
    brand: shipment.brand || "Dellivery Partner",
    reasonCode: shipment.reasonCode,
    courierRemark: maskPII(shipment.courierRemark || ""),
    attemptNo: shipment.attemptNo,
    paymentMode: shipment.paymentMode,
    codAmount: shipment.codAmount,
    customerFirstName: firstName,
    customerPhone: "[PHONE_MASKED]",
    addressLine1: "[ADDRESS_MASKED]",
    city: shipment.city,
    pincode: shipment.pincode,
  };
}
