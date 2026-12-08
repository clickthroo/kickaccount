import { describe, expect, it } from "vitest";
import { MIN_PASSWORD_LENGTH, temporaryPassword } from "./passwords";

describe("temporaryPassword", () => {
  it("makes long, unambiguous, different passwords", () => {
    const a = temporaryPassword();
    expect(a).toMatch(/^[a-hjkmnp-z2-9]{4}(-[a-hjkmnp-z2-9]{4}){3}$/);
    expect(a.length).toBeGreaterThanOrEqual(MIN_PASSWORD_LENGTH);
    expect(new Set(Array.from({ length: 50 }, () => temporaryPassword())).size).toBe(50);
  });
});
