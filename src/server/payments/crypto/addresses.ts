import "server-only";
import { createHash } from "node:crypto";
import { keccak_256 } from "@noble/hashes/sha3.js";
import type { CryptoOptionMeta } from "@/lib/crypto-payments";

/*
 * Receiving-address validation (PAY-CRYPTO-01). An address is accepted only when its checksum verifies:
 *  - Bitcoin: Base58Check P2PKH (1…) or P2SH (3…), or a Bech32 (bc1q…) / Bech32m (bc1p…) SegWit address;
 *  - TRON: Base58Check with the 0x41 prefix (T…);
 *  - EVM (Ethereum, BNB Smart Chain): 0x + 40 hex digits; a mixed-case address must match its EIP-55 checksum.
 * A typo in a receiving address would send customers' money to nobody, so anything that doesn't verify is refused.
 */

export type AddressCheck = { ok: true; normalized: string; display: string } | { ok: false; reason: string };

const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest();

export function base58Decode(s: string): Uint8Array | null {
  if (!s || /[^1-9A-HJ-NP-Za-km-z]/.test(s)) return null;
  let n = BigInt(0);
  for (const c of s) n = n * BigInt(58) + BigInt(B58.indexOf(c));
  const bytes: number[] = [];
  while (n > BigInt(0)) {
    bytes.unshift(Number(n & BigInt(0xff)));
    n >>= BigInt(8);
  }
  for (const c of s) {
    if (c !== "1") break;
    bytes.unshift(0);
  }
  return Uint8Array.from(bytes);
}

/** Base58Check: the payload (version byte + data) when the 4-byte double-SHA256 checksum matches. */
export function base58CheckDecode(s: string): Uint8Array | null {
  const raw = base58Decode(s);
  if (!raw || raw.length < 5) return null;
  const payload = raw.slice(0, -4);
  const sum = sha256(sha256(payload)).subarray(0, 4);
  return Buffer.compare(Buffer.from(sum), Buffer.from(raw.slice(-4))) === 0 ? payload : null;
}

/* Bech32 / Bech32m (BIP-173, BIP-350) -------------------------------------- */

const BECH = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
function polymod(values: number[]) {
  const G = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  let chk = 1;
  for (const v of values) {
    const top = chk >>> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ v;
    for (let i = 0; i < 5; i++) if ((top >>> i) & 1) chk ^= G[i]!;
  }
  return chk >>> 0;
}
const hrpExpand = (hrp: string) => [...[...hrp].map((c) => c.charCodeAt(0) >> 5), 0, ...[...hrp].map((c) => c.charCodeAt(0) & 31)];
function convertBits(data: number[], from: number, to: number): number[] | null {
  let acc = 0;
  let bits = 0;
  const out: number[] = [];
  const max = (1 << to) - 1;
  for (const v of data) {
    acc = (acc << from) | v;
    bits += from;
    while (bits >= to) {
      bits -= to;
      out.push((acc >> bits) & max);
    }
  }
  if (bits >= from || ((acc << (to - bits)) & max)) return null;
  return out;
}

/** A mainnet SegWit address (bc1…): its witness version and program, or null if the checksum or format is wrong. */
export function decodeSegwit(addr: string): { version: number; program: number[] } | null {
  if (addr !== addr.toLowerCase() && addr !== addr.toUpperCase()) return null;
  const a = addr.toLowerCase();
  const pos = a.lastIndexOf("1");
  if (pos < 1 || pos + 7 > a.length || a.length > 90 || a.slice(0, pos) !== "bc") return null;
  const data = [...a.slice(pos + 1)].map((c) => BECH.indexOf(c));
  if (data.some((d) => d < 0)) return null;
  const check = polymod([...hrpExpand("bc"), ...data]);
  const version = data[0]!;
  const expected = version === 0 ? 1 : 0x2bc830a3;
  if (check !== expected) return null;
  const program = convertBits(data.slice(1, -6), 5, 8);
  if (!program || program.length < 2 || program.length > 40 || version > 16) return null;
  if (version === 0 && program.length !== 20 && program.length !== 32) return null;
  return { version, program };
}

/* EVM ---------------------------------------------------------------------- */

/** EIP-55 mixed-case checksum form of a 20-byte hex address. */
export function toChecksumAddress(address: string) {
  const lower = address.toLowerCase().replace(/^0x/, "");
  const hash = Buffer.from(keccak_256(new TextEncoder().encode(lower))).toString("hex");
  return `0x${[...lower].map((c, i) => (parseInt(hash[i]!, 16) >= 8 ? c.toUpperCase() : c)).join("")}`;
}

export function checkEvmAddress(raw: string): AddressCheck {
  const a = raw.trim();
  if (!/^0x[0-9a-fA-F]{40}$/.test(a)) return { ok: false, reason: "An Ethereum / BNB Smart Chain address is 0x followed by 40 hexadecimal characters." };
  const body = a.slice(2);
  if (/^0+$/.test(body)) return { ok: false, reason: "That's the zero address; nobody can receive funds there." };
  const mixed = body !== body.toLowerCase() && body !== body.toUpperCase();
  if (mixed && toChecksumAddress(a) !== a) return { ok: false, reason: "The address's upper/lower-case checksum (EIP-55) doesn't match. Copy it again from your wallet." };
  return { ok: true, normalized: `0x${body.toLowerCase()}`, display: toChecksumAddress(a) };
}

/* TRON --------------------------------------------------------------------- */

export function checkTronAddress(raw: string): AddressCheck {
  const a = raw.trim();
  const payload = /^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(a) ? base58CheckDecode(a) : null;
  if (!payload || payload.length !== 21 || payload[0] !== 0x41) return { ok: false, reason: "That isn't a valid TRON address (T… with a correct checksum). Copy it again from your wallet." };
  return { ok: true, normalized: a, display: a };
}

/** The 20-byte hex body of a TRON address (as used in TRC20 Transfer logs), lower-case, no prefix. */
export function tronHex20(address: string): string | null {
  const payload = base58CheckDecode(address);
  return payload && payload.length === 21 && payload[0] === 0x41 ? Buffer.from(payload.slice(1)).toString("hex") : null;
}

/* Bitcoin ------------------------------------------------------------------ */

export function checkBitcoinAddress(raw: string): AddressCheck {
  const a = raw.trim();
  if (/^bc1/i.test(a)) {
    const s = decodeSegwit(a);
    if (!s) return { ok: false, reason: "That bc1… address has an invalid checksum or format." };
    return { ok: true, normalized: a.toLowerCase(), display: a.toLowerCase() };
  }
  if (/^[13][1-9A-HJ-NP-Za-km-z]{25,34}$/.test(a)) {
    const payload = base58CheckDecode(a);
    if (payload && payload.length === 21 && (payload[0] === 0x00 || payload[0] === 0x05)) return { ok: true, normalized: a, display: a };
    return { ok: false, reason: "That Bitcoin address has an invalid checksum. Copy it again from your wallet." };
  }
  return { ok: false, reason: "That isn't a Bitcoin mainnet address (it should start with 1, 3 or bc1)." };
}

export function checkAddress(meta: Pick<CryptoOptionMeta, "addressKind">, raw: string): AddressCheck {
  if (typeof raw !== "string" || raw.length > 120) return { ok: false, reason: "Enter an address." };
  if (meta.addressKind === "evm") return checkEvmAddress(raw);
  if (meta.addressKind === "tron") return checkTronAddress(raw);
  return checkBitcoinAddress(raw);
}
