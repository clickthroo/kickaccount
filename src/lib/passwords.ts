import { randomInt } from "node:crypto";

// Letters and digits that can't be mistaken for each other when read out or
// typed from a message (no 0/o, 1/l/i).
const ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";

// A temporary password like "kq7m-x3vp-9tde-w2hc": about 79 bits of
// randomness, easy to pass on, and changed by the user at first sign-in.
export function temporaryPassword(groups = 4, size = 4): string {
  const out: string[] = [];
  for (let g = 0; g < groups; g++) {
    let s = "";
    for (let i = 0; i < size; i++) s += ALPHABET[randomInt(ALPHABET.length)];
    out.push(s);
  }
  return out.join("-");
}

export const MIN_PASSWORD_LENGTH = 12;
