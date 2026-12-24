#!/usr/bin/env node
/**
 * Blocknance Wallet Recovery — read-only MCP server.
 *
 * ZERO-SECRET BY DESIGN. This server never accepts, stores, logs, or processes
 * private keys, seed phrases, or mnemonics. It works only with PUBLIC data:
 * extended public keys (xpub/ypub/zpub), raw public keys, and derivation-path
 * strings. Every tool refuses anything that looks like a secret.
 *
 * Tools:
 *   - derive_public_addresses   public addresses from an xpub (EVM/BTC/LTC/DOGE)
 *   - verify_derivation_path    validate BIP32/44/49/84/86 + SLIP-0010 paths
 *   - get_offline_recovery_info official offline-tool URL + SHA-256 verify steps
 *
 * Transport: stdio.  Node >= 18.
 */

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { HDKey } from "@scure/bip32";
import { secp256k1 } from "@noble/curves/secp256k1";
import { keccak_256 } from "@noble/hashes/sha3";
import { sha256 } from "@noble/hashes/sha256";
import { ripemd160 } from "@noble/hashes/ripemd160";
import { base58check } from "@scure/base";

/* ------------------------------------------------------------------ *
 * Official constants — point at the real repo / release.
 * ------------------------------------------------------------------ */
const REPO_URL = "https://github.com/Blocknance/wallet-recovery";
const PAGES_URL = "https://blocknance.github.io/wallet-recovery/";
const RELEASE_LATEST = `${REPO_URL}/releases/latest`;
const OFFLINE_FILE = `${REPO_URL}/releases/latest/download/blocknance-offline-wallet.html`;
const SUMS_FILE = `${REPO_URL}/releases/latest/download/SHA256SUMS.txt`;

/* Blocknance Wallet standard derivation paths (public reference). */
const BN_PATHS = {
  EVM: "m/44'/60'/0'/0/0",
  Bitcoin: "m/44'/0'/0'/0/0",
  Litecoin: "m/44'/2'/0'/0/0",
  Dogecoin: "m/44'/3'/0'/0/0",
  DigiByte: "m/44'/20'/0'/0/0",
  Solana: "m/44'/501'/0'/0'",
  Stellar: "m/44'/148'/0'",
};

/* Coin-type -> P2PKH version byte for secp256k1 UTXO chains. */
const UTXO = {
  BITCOIN: { name: "Bitcoin", p2pkh: 0x00 },
  BTC: { name: "Bitcoin", p2pkh: 0x00 },
  LITECOIN: { name: "Litecoin", p2pkh: 0x30 },
  LTC: { name: "Litecoin", p2pkh: 0x30 },
  DOGECOIN: { name: "Dogecoin", p2pkh: 0x1e },
  DOGE: { name: "Dogecoin", p2pkh: 0x1e },
  DIGIBYTE: { name: "DigiByte", p2pkh: 0x1e },
  DGB: { name: "DigiByte", p2pkh: 0x1e },
};

/* ------------------------------------------------------------------ *
 * Hard safety wall: refuse anything secret-looking.
 * ------------------------------------------------------------------ */
const WORDS12 = /\b([a-z]{3,8}\s+){11,}[a-z]{3,8}\b/i; // 12+ lowercase words
function rejectSecrets(value, field) {
  if (value == null) return;
  const s = String(value).trim();
  const lower = s.toLowerCase();
  if (/(^|[^a-z])(xprv|yprv|zprv|tprv|vprv|uprv)/.test(lower)) {
    throw secretError(field, "an extended PRIVATE key (xprv/yprv/zprv)");
  }
  if (/^(0x)?[0-9a-f]{64}$/i.test(s)) {
    throw secretError(field, "a 32-byte hex value that may be a private key");
  }
  if (/^[5KL][1-9A-HJ-NP-Za-km-z]{50,51}$/.test(s)) {
    throw secretError(field, "a WIF private key");
  }
  if (
    WORDS12.test(s) ||
    /\b(mnemonic|seed\s*phrase|recovery\s*phrase|private\s*key|secret\s*key|passphrase)\b/i.test(s)
  ) {
    throw secretError(field, "a seed phrase, mnemonic, or secret");
  }
}
function secretError(field, what) {
  return new Error(
    `Refused: "${field}" appears to contain ${what}. This server is zero-secret: it accepts only PUBLIC keys (xpub/zpub) or public-key hex, never private keys or seed phrases. To recover a wallet, use the offline tool: ${OFFLINE_FILE}`
  );
}

/* ------------------------------------------------------------------ *
 * Address helpers (public key -> address).
 * ------------------------------------------------------------------ */
function toHex(u8) {
  return Buffer.from(u8).toString("hex");
}
function evmChecksum(addrLowerNo0x) {
  const hash = toHex(keccak_256(Buffer.from(addrLowerNo0x, "ascii")));
  let out = "0x";
  for (let i = 0; i < addrLowerNo0x.length; i++) {
    out += parseInt(hash[i], 16) >= 8 ? addrLowerNo0x[i].toUpperCase() : addrLowerNo0x[i];
  }
  return out;
}
function evmAddressFromCompressed(compressed) {
  // Uncompress to 65-byte point, drop 0x04 prefix, keccak, last 20 bytes.
  const point = secp256k1.ProjectivePoint.fromHex(toHex(compressed));
  const unc = point.toRawBytes(false); // 65 bytes, 0x04 prefix
  const hash = keccak_256(unc.slice(1));
  const addr = toHex(hash.slice(-20));
  return evmChecksum(addr);
}
function p2pkhAddress(compressed, version) {
  const h160 = ripemd160(sha256(compressed));
  const payload = new Uint8Array(1 + h160.length);
  payload[0] = version;
  payload.set(h160, 1);
  return base58check(sha256).encode(payload);
}

/* ------------------------------------------------------------------ *
 * Tool: derive_public_addresses (secp256k1 chains from an xpub).
 * ------------------------------------------------------------------ */
function deriveFromXpub(xpub, chain, index) {
  rejectSecrets(xpub, "xpub");
  const c = String(chain || "EVM").toUpperCase();

  // ed25519 chains cannot be public-tree-derived — explain honestly.
  if (c === "SOL" || c === "SOLANA" || c === "STELLAR" || c === "XLM") {
    throw new Error(
      `${chain} uses ed25519 (SLIP-0010). ed25519 has no public-only child derivation, so addresses cannot be derived from an xpub without the private key. ` +
        `Recover ${chain} addresses with the offline tool from your recovery kit: ${OFFLINE_FILE} ` +
        `(paths: Solana ${BN_PATHS.Solana}, Stellar ${BN_PATHS.Stellar}).`
    );
  }

  let hd;
  try {
    hd = HDKey.fromExtendedKey(xpub);
  } catch (e) {
    throw new Error(
      `Could not parse the extended public key. Provide a valid xpub/ypub/zpub (public only). Parser said: ${e.message}`
    );
  }
  if (hd.privateKey) throw secretError("xpub", "an extended private key");

  const i = Number.isInteger(index) && index >= 0 ? index : 0;
  // account xpub -> external chain (0) -> address index
  const child = hd.deriveChild(0).deriveChild(i);
  const compressed = child.publicKey; // 33 bytes

  const result = {
    input: "extended public key (xpub) — no secrets used",
    index: i,
    publicKeyHex: toHex(compressed),
  };

  if (c === "EVM" || c === "ETH" || c === "ETHEREUM") {
    result.chain = "EVM";
    result.address = evmAddressFromCompressed(compressed);
    result.note =
      "EVM address is EIP-55 checksummed. Same address across Base, Polygon, Arbitrum, BNB, Ethereum, etc.";
  } else if (UTXO[c]) {
    result.chain = UTXO[c].name;
    result.address = p2pkhAddress(compressed, UTXO[c].p2pkh);
    result.note = "Legacy P2PKH (base58check) address, per the kit's listed BIP44 path.";
  } else {
    throw new Error(
      `Unsupported chain "${chain}". From an xpub this tool derives: EVM, Bitcoin, Litecoin, Dogecoin, DigiByte. Solana/Stellar are ed25519 and cannot be derived from an xpub.`
    );
  }
  return result;
}

/* ------------------------------------------------------------------ *
 * Tool: verify_derivation_path
 * ------------------------------------------------------------------ */
const HARDENED = 0x80000000;
function verifyPath(path) {
  rejectSecrets(path, "path");
  const raw = String(path || "").trim();
  if (!/^m(\/\d+'?)*$/.test(raw)) {
    return {
      valid: false,
      path: raw,
      reason: "Not a valid BIP32 path. Expected e.g. m/44'/60'/0'/0/0 (apostrophe = hardened).",
    };
  }
  const parts = raw.split("/").slice(1);
  const levels = parts.map((p) => {
    const hardened = p.endsWith("'");
    const n = parseInt(hardened ? p.slice(0, -1) : p, 10);
    return { index: n, hardened, serialized: hardened ? n + HARDENED : n };
  });
  const purpose = levels[0] ? levels[0].index : null;
  const coin = levels[1] ? levels[1].index : null;
  const purposes = {
    44: "BIP44 (legacy, multi-account)",
    49: "BIP49 (P2SH-wrapped SegWit)",
    84: "BIP84 (native SegWit, bech32)",
    86: "BIP86 (Taproot)",
  };
  const coins = {
    0: "Bitcoin",
    2: "Litecoin",
    3: "Dogecoin",
    20: "DigiByte",
    60: "EVM / Ethereum",
    148: "Stellar",
    501: "Solana",
  };
  const ed25519 = coin === 501 || coin === 148;
  const allHardened = levels.every((l) => l.hardened);
  return {
    valid: true,
    path: raw,
    purpose: purposes[purpose] || `purpose ${purpose}`,
    coinType: coins[coin] != null ? coins[coin] : `coin type ${coin}`,
    depth: levels.length,
    levels,
    curve: ed25519 ? "ed25519 (SLIP-0010)" : "secp256k1 (BIP32)",
    slip0010Check: ed25519
      ? allHardened
        ? "OK — every level hardened, as SLIP-0010 ed25519 requires"
        : "WARNING — Solana/Stellar (ed25519) paths must have EVERY level hardened"
      : "n/a",
    matchesBlocknanceStandard: Object.values(BN_PATHS).includes(raw),
    blocknanceStandardPaths: BN_PATHS,
  };
}

/* ------------------------------------------------------------------ *
 * MCP wiring.
 * ------------------------------------------------------------------ */
const TOOLS = [
  {
    name: "derive_public_addresses",
    description:
      "Derive PUBLIC blockchain addresses from an extended PUBLIC key (xpub/ypub/zpub). Zero-secret: refuses private keys and seed phrases. Supports EVM, Bitcoin, Litecoin, Dogecoin, DigiByte from an xpub. Solana/Stellar are ed25519 and cannot be derived from an xpub (explained in the response).",
    inputSchema: {
      type: "object",
      properties: {
        xpub: {
          type: "string",
          description: "An extended PUBLIC key only (xpub/ypub/zpub). NEVER xprv, a private key, or a seed phrase.",
        },
        chain: { type: "string", description: "EVM | Bitcoin | Litecoin | Dogecoin | DigiByte", default: "EVM" },
        index: { type: "integer", description: "Address index on the external chain (default 0).", default: 0 },
      },
      required: ["xpub"],
    },
  },
  {
    name: "verify_derivation_path",
    description:
      "Validate a BIP32/44/49/84/86 or SLIP-0010 (ed25519) derivation-path string and report whether it matches a Blocknance Wallet standard path. Public data only.",
    inputSchema: {
      type: "object",
      properties: { path: { type: "string", description: "e.g. m/44'/60'/0'/0/0" } },
      required: ["path"],
    },
  },
  {
    name: "get_offline_recovery_info",
    description:
      "Return the official Blocknance offline wallet/recovery tool URL and exact SHA-256 verification steps so a user can download and verify the air-gapped file offline.",
    inputSchema: { type: "object", properties: {} },
  },
];

const server = new Server(
  { name: "blocknance-wallet-recovery", version: "1.0.0" },
  { capabilities: { tools: {} } }
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));

server.setRequestHandler(CallToolRequestSchema, async (req) => {
  const { name, arguments: args = {} } = req.params;
  try {
    if (name === "derive_public_addresses") return ok(deriveFromXpub(args.xpub, args.chain, args.index));
    if (name === "verify_derivation_path") return ok(verifyPath(args.path));
    if (name === "get_offline_recovery_info")
      return ok({
        tool: "Blocknance Offline Wallet & Recovery (single HTML file)",
        repository: REPO_URL,
        github_pages: PAGES_URL,
        latest_release: RELEASE_LATEST,
        offline_file: OFFLINE_FILE,
        checksums_file: SUMS_FILE,
        how_to_verify: [
          `1. Download ${OFFLINE_FILE}`,
          `2. Download ${SUMS_FILE}`,
          "3. Verify the SHA-256:",
          "   macOS/Linux:  shasum -a 256 blocknance-offline-wallet.html",
          "   Windows PS:   Get-FileHash .\\blocknance-offline-wallet.html -Algorithm SHA256",
          "   The printed hash must match the value in SHA256SUMS.txt exactly.",
          "4. Disconnect from the internet, then open the .html locally (file://) to recover a wallet fully offline.",
        ],
        security_notes:
          "The offline file makes no network requests and inlines all crypto libraries. It pins a strict Content-Security-Policy (connect-src 'none') so the browser blocks any network access. Never enter a seed phrase on an online device.",
        blocknance_standard_paths: BN_PATHS,
      });
    throw new Error(`Unknown tool: ${name}`);
  } catch (e) {
    return err(e);
  }
});

function ok(obj) {
  return { content: [{ type: "text", text: JSON.stringify(obj, null, 2) }] };
}
function err(e) {
  return { isError: true, content: [{ type: "text", text: e.message || String(e) }] };
}

/* Allow `node server.js --selftest` to run without a transport. */
if (process.argv.includes("--selftest")) {
  const out = { deriveFromXpub, verifyPath };
  globalThis.__BN_MCP__ = out;
} else {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

export { deriveFromXpub, verifyPath };
