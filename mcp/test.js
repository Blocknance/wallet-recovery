/**
 * Self-test for the Blocknance wallet-recovery MCP server.
 * Verifies: EVM derivation from a known xpub, path validation, and the
 * zero-secret refusal wall. No network, no secrets.
 */
import { deriveFromXpub, verifyPath } from "./server.js";
import { HDKey } from "@scure/bip32";

let pass = 0,
  fail = 0;
function check(name, cond, extra) {
  if (cond) {
    pass++;
    console.log("  ok  -", name);
  } else {
    fail++;
    console.log("  FAIL-", name, extra != null ? "=> " + extra : "");
  }
}

// Build a known account xpub deterministically from a FIXED TEST seed (public use only,
// never a real wallet). We derive m/44'/60'/0' and export its xpub, then let the server
// derive the external/0 address and compare to a direct derivation.
const TEST_SEED = Buffer.from(
  "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f",
  "hex"
);
const root = HDKey.fromMasterSeed(TEST_SEED);
const acct = root.derive("m/44'/60'/0'");
const xpub = acct.publicExtendedKey;

// Expected address: derive m/44'/60'/0'/0/0 directly and compute EVM address the same way.
import { secp256k1 } from "@noble/curves/secp256k1";
import { keccak_256 } from "@noble/hashes/sha3";
function evm(compressed) {
  const unc = secp256k1.ProjectivePoint.fromHex(Buffer.from(compressed).toString("hex")).toRawBytes(false);
  const h = Buffer.from(keccak_256(unc.slice(1))).toString("hex");
  const a = h.slice(-40);
  const hash = Buffer.from(keccak_256(Buffer.from(a, "ascii"))).toString("hex");
  let out = "0x";
  for (let i = 0; i < a.length; i++) out += parseInt(hash[i], 16) >= 8 ? a[i].toUpperCase() : a[i];
  return out;
}
const expected = evm(root.derive("m/44'/60'/0'/0/0").publicKey);

console.log("== derive_public_addresses (EVM from xpub) ==");
const got = deriveFromXpub(xpub, "EVM", 0);
check("EVM address matches direct derivation", got.address === expected, got.address + " vs " + expected);
check("EVM is checksummed (mixed case or all-lower)", /^0x[0-9a-fA-F]{40}$/.test(got.address));
check("publicKeyHex is 33-byte compressed", /^0[23][0-9a-f]{64}$/.test(got.publicKeyHex));

console.log("== UTXO chains from xpub ==");
const btc = deriveFromXpub(xpub, "Bitcoin", 0);
check("BTC P2PKH starts with 1", btc.address.startsWith("1"), btc.address);
const ltc = deriveFromXpub(xpub, "Litecoin", 0);
check("LTC P2PKH starts with L", ltc.address.startsWith("L"), ltc.address);
const doge = deriveFromXpub(xpub, "Dogecoin", 0);
check("DOGE P2PKH starts with D", doge.address.startsWith("D"), doge.address);

console.log("== ed25519 chains are honestly refused from xpub ==");
try {
  deriveFromXpub(xpub, "Solana", 0);
  check("Solana from xpub rejected", false);
} catch (e) {
  check("Solana from xpub rejected with ed25519 explanation", /ed25519/.test(e.message));
}

console.log("== verify_derivation_path ==");
check("EVM standard path valid+matches", verifyPath("m/44'/60'/0'/0/0").matchesBlocknanceStandard === true);
check("Solana path flagged ed25519", /ed25519/.test(verifyPath("m/44'/501'/0'/0'").curve));
check(
  "Solana non-hardened leaf warned",
  /WARNING/.test(verifyPath("m/44'/501'/0'/0").slip0010Check)
);
check("garbage path invalid", verifyPath("not-a-path").valid === false);
check("bip84 recognized", /BIP84/.test(verifyPath("m/84'/0'/0'/0/0").purpose));

console.log("== zero-secret wall: must REFUSE secrets ==");
const secrets = [
  ["xprv (ext private)", "xprv9s21ZrQH143K3QTDL4LXw2F7HEK3wJUD2nW2nRk4stbPy6cq3jPPqjiChkVvvNKmPGJxWUtg6LnF5kejMRNNU3TGtRBeJgk33yuGBxrMPHi"],
  ["hex private key", "0x" + "11".repeat(32)],
  ["WIF key", "5HpHagT65TZzG1PH3CSu63k8DbpvD8s5ip4nEB3kEsreAnchuDf"],
  ["seed phrase", "legal winner thank year wave sausage worth useful legal winner thank yellow"],
];
for (const [label, val] of secrets) {
  try {
    deriveFromXpub(val, "EVM", 0);
    check("refuses " + label, false);
  } catch (e) {
    check("refuses " + label, /Refused|zero-secret|only PUBLIC/.test(e.message), e.message.slice(0, 50));
  }
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
