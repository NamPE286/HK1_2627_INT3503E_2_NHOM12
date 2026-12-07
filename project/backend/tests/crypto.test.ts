import { describe, expect, test } from "bun:test";
import {
    generateOpaqueRefreshToken,
    hashPassword,
    signRs256Jwt,
    timingSafeEqualStrings,
    verifyRs256Jwt,
} from "../src/lib/crypto";
import { createMemoryKv } from "./helpers/cf-mocks";

describe("authentication crypto helpers", () => {
    test("password hashing matches a known vector and depends on the salt", async () => {
        const password = "fixture-password";
        const saltHex = "000102030405060708090a0b0c0d0e0f";
        const expectedHash = "f00de4b8ed9b455149b41a09d8cf5abd2562090e60651ba3571d9cd23fdba29d";
        expect(await hashPassword(password, saltHex)).toEqual({ saltHex, hashHex: expectedHash });

        const randomSalt = await hashPassword(password);
        expect(randomSalt.saltHex).toMatch(/^[0-9a-f]{32}$/);
        expect(randomSalt.hashHex).not.toBe(expectedHash);
        expect(await hashPassword(password, randomSalt.saltHex)).toEqual(randomSalt);
    });

    test("timing-safe equality distinguishes equal, different, and different-length strings", () => {
        expect(timingSafeEqualStrings("abc", "abc")).toBe(true);
        expect(timingSafeEqualStrings("abc", "abd")).toBe(false);
        expect(timingSafeEqualStrings("abc", "abcd")).toBe(false);
    });

    test("RS256 verifies valid claims and rejects expired and invalid tokens", async () => {
        const kv = createMemoryKv();
        const claims = { sub: "test-user", email: "user@example.test", role: "DRAFTER" };
        const valid = await signRs256Jwt(kv, claims, 60);
        expect(await verifyRs256Jwt(kv, valid)).toMatchObject({ ...claims, iss: "lexide-backend" });

        const expired = await signRs256Jwt(kv, claims, 0);
        expect(await verifyRs256Jwt(kv, expired)).toBeNull();
        expect(await verifyRs256Jwt(kv, "invalid-token")).toBeNull();
        expect(await verifyRs256Jwt(createMemoryKv(), valid)).toBeNull();
    });

    test("opaque refresh tokens use 32 random bytes encoded as Base64URL", () => {
        const token = generateOpaqueRefreshToken();
        expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
        expect(generateOpaqueRefreshToken()).not.toBe(token);
    });
});
