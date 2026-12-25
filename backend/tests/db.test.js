import { describe, it, expect } from "vitest";
import { hashApiKey, encryptSecret, decryptSecret } from "../src/utils/crypto.js";
import prisma from "../src/utils/db.js";

describe("Database & Crypto Helpers", () => {
  it("exports a valid PrismaClient instance with expected models", () => {
    expect(prisma).toBeDefined();
    expect(prisma.tenant).toBeDefined();
    expect(prisma.shipment).toBeDefined();
    expect(prisma.conversation).toBeDefined();
    expect(prisma.message).toBeDefined();
    expect(prisma.tmsWriteLog).toBeDefined();
    expect(prisma.timelineEvent).toBeDefined();
  });

  it("hashes API keys deterministically without returning raw key", () => {
    const hash1 = hashApiKey("tms_test_key_123");
    const hash2 = hashApiKey("tms_test_key_123");
    const hash3 = hashApiKey("tms_other_key_456");

    expect(hash1).toBe(hash2);
    expect(hash1).not.toBe(hash3);
    expect(hash1).not.toContain("tms_test_key_123");
    expect(hash1).toHaveLength(64);
  });

  it("encrypts and decrypts secrets round-trip", () => {
    const secret = "eval_tms_key_secret_abc";
    const encrypted = encryptSecret(secret);
    expect(encrypted).not.toContain(secret);
    expect(decryptSecret(encrypted)).toBe(secret);
  });
});
