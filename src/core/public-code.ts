/**
 * Deterministic 6-digit human-readable Student Public Code mapped 1:1 to Postgres `students.public_seq`.
 * - Encodes sequential integer `seq` (`1..90000`) through a 3-round bounded Feistel permutation
 *   over `[0..89999] + 10000` (guarantees 5 non-zero-leading base digits `10000..99999`).
 * - Appends a Luhn Mod-10 check digit as the 6th digit (`10000x..99999x`), enabling instant
 *   typo validation before querying PostgreSQL.
 */

const BASE_MIN = 10000;
const BASE_SPAN = 90000; // 10000..99999 inclusive

function feistelRound(val: number, roundKey: number): number {
  const x = ((val ^ roundKey) * 48271) % 29999;
  return (x * 7919 + roundKey * 104729) % 300;
}

/**
 * Symmetric 3-round balanced Feistel permutation on `[0 .. 89999]` (`300 * 300 = 90000`),
 * using pure positive safe-integer arithmetic matching PostgreSQL `compute_student_public_code(seq)`.
 */
export function permuteStudentSeq(seq: number): number {
  if (!Number.isInteger(seq) || seq < 1 || seq > BASE_SPAN) {
    throw new RangeError(`Student public_seq must be an integer in 1..${BASE_SPAN}`);
  }
  const n = seq - 1; // 0..89999
  let left = Math.floor(n / 300); // 0..299
  let right = n % 300; // 0..299
  const keys = [7919, 15485, 28657];
  for (let r = 0; r < 3; r++) {
    const f = feistelRound(right, keys[r]!);
    const nextLeft = right;
    const nextRight = (left + f) % 300;
    left = nextLeft;
    right = nextRight;
  }
  return BASE_MIN + left * 300 + right; // 10000..99999
}

export function computeLuhnDigit(fiveDigits: string): number {
  let sum = 0;
  for (let i = 0; i < fiveDigits.length; i++) {
    let d = Number(fiveDigits[fiveDigits.length - 1 - i]);
    if (i % 2 === 0) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return (10 - (sum % 10)) % 10;
}

export function encodePublicStudentCode(seq: number): string {
  const base5 = String(permuteStudentSeq(seq));
  const check = computeLuhnDigit(base5);
  return `${base5}${check}`;
}

export function isValidPublicStudentCode(raw: string): boolean {
  const clean = raw.trim();
  if (!/^[1-9]\d{5}$/.test(clean)) return false;
  const base5 = clean.slice(0, 5);
  const expected = computeLuhnDigit(base5);
  return Number(clean[5]) === expected;
}

/**
 * Parses comma-, space-, or newline-separated 6-digit student IDs (with or without '#' prefix).
 */
export function parsePublicStudentCodes(raw: string): string[] {
  const tokens = raw
    .split(/[\s,;]+/)
    .map((t) => t.trim().replace(/^#/, ''))
    .filter(Boolean);
  const unique = new Set<string>();
  for (const tok of tokens) {
    if (/^[1-9]\d{5}$/.test(tok)) {
      unique.add(tok);
    }
  }
  return Array.from(unique);
}
