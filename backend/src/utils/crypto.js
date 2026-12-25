import crypto from "crypto";

const ALGORITHM = "aes-256-gcm";

/**
 * Derive a 32-byte key from an environment secret.
 * Used only to encrypt/decrypt evaluator TMS keys at rest.
 */
function getEncryptionKey() {
  const secret =
    process.env.EVAL_ENCRYPTION_SECRET ||
    process.env.TMS_API_KEY ||
    "ndr-rescue-local-dev-secret";
  return crypto.createHash("sha256").update(secret).digest();
}

/**
 * One-way SHA-256 hash for looking up tenants by TMS API key
 * without storing or logging the raw key.
 */
export function hashApiKey(apiKey) {
  return crypto.createHash("sha256").update(apiKey).digest("hex");
}

/**
 * Encrypt a sensitive string (e.g. evaluator TMS API key) using AES-256-GCM.
 */
export function encryptSecret(plainText) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALGORITHM, getEncryptionKey(), iv);
  const encrypted = Buffer.concat([
    cipher.update(plainText, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("hex")}:${tag.toString("hex")}:${encrypted.toString("hex")}`;
}

/**
 * Decrypt a string encrypted with encryptSecret.
 */
export function decryptSecret(cipherText) {
  const [ivHex, tagHex, dataHex] = cipherText.split(":");
  const decipher = crypto.createDecipheriv(
    ALGORITHM,
    getEncryptionKey(),
    Buffer.from(ivHex, "hex")
  );
  decipher.setAuthTag(Buffer.from(tagHex, "hex"));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataHex, "hex")),
    decipher.final(),
  ]);
  return decrypted.toString("utf8");
}
