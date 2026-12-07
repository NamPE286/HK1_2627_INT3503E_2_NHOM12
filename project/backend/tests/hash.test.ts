import { describe, expect, test } from "bun:test";
import { UUID_RE, sha256Hex } from "../src/lib/hash";

describe("hash helpers", () => {
    test("SHA-256 emits lowercase hex for known inputs", async () => {
        expect(await sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
        expect(await sha256Hex("")).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    });

    test("workspace UUID syntax accepts hex in either case and rejects malformed input", () => {
        expect(UUID_RE.test("5f2c8b10-7c4d-4d62-a2b4-1d4e7f9012ab")).toBe(true);
        expect(UUID_RE.test("5F2C8B10-7C4D-4D62-A2B4-1D4E7F9012AB")).toBe(true);
        expect(UUID_RE.test("5f2c8b10-7c4d-4d62-a2b4-1d4e7f9012ag")).toBe(false);
        expect(UUID_RE.test("5f2c8b107c4d4d62a2b41d4e7f9012ab")).toBe(false);
    });
});
