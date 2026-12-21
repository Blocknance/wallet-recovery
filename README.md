# Blocknance Wallet Recovery

Offline, non-custodial recovery app for the **Blocknance Smart Wallet** (https://blocknance.com),
operated by **BorgLayer LLC**. It restores your 12-word recovery phrase from a Blocknance
**Recovery Kit** — entirely in your browser, with **no network requests**.

This is the public recovery application required by the Blocknance Master Developer Specification §20.
It is deliberately separate from the main wallet so you can recover your funds even if
blocknance.com is unavailable.

> **Blocknance is non-custodial.** Your keys and recovery phrase are never sent to BorgLayer and
> cannot be recovered by BorgLayer for you. This tool is the supported way to restore them yourself.

---

## What it does

1. You load the JSON Recovery Kit you saved when you created your account
   (`blocknance-recovery-kit-{account}.json`).
2. You enter the **recovery passphrase** you chose at kit creation.
3. The app decrypts your **12-word BIP-39 phrase** locally and displays it.
4. It **re-derives** your EVM, Solana and Stellar addresses from the recovered phrase and
   **verifies** they match the addresses stored in the kit, so you know the restore is correct.

Bitcoin, Litecoin, Dogecoin, DigiByte and Bitcoin Cash addresses are shown from the kit together
with their derivation paths; your recovered phrase restores them in any standard wallet using those
paths.

## How to use it (safest way)

- Open https://blocknance.github.io/wallet-recovery/ **or** download this repository as a ZIP, unzip it,
  and open `index.html` directly from your disk.
- **Turn off your internet connection** before entering your passphrase. The app needs no network
  and works fully offline. (It makes zero network calls either way — going offline is belt-and-braces.)
- After recovering, click **Clear from screen** and close the tab.

---

## Recovery Kit format

The kit is a JSON document. Current version: **`bn-recovery-1`**.

```json
{
  "version": "bn-recovery-1",
  "product": "Blocknance Smart Wallet",
  "account":  { "label": "Personal", "type": "personal" },
  "createdAt": "2026-12-21T05:13:42.000Z",
  "kdf":    { "algo": "PBKDF2-HMAC-SHA256", "iterations": 310000, "salt": "<base64, 16 bytes>" },
  "cipher": { "algo": "AES-256-GCM", "iv": "<base64, 12 bytes>" },
  "recovery": "<base64 ciphertext — the encrypted 12-word phrase, with GCM tag>",
  "addresses":       { "EVM": "0x…", "BTC": "…", "SOL": "…", "STELLAR": "G…" },
  "derivationPaths": { "EVM": "m/44'/60'/0'/0/0", "...": "..." }
}
```

The `recovery` field is the **only** secret, and it is encrypted. The kit contains **no plaintext
private keys or seed phrase**. The `addresses` and `derivationPaths` are public and are used only to
verify a correct restore.

## Encryption & key derivation

The 12-word phrase is protected with a passphrase-derived key:

| Step | Algorithm | Parameters |
|------|-----------|------------|
| Key derivation | **PBKDF2-HMAC-SHA256** | `iterations` from kit (currently **310,000**), 16-byte random salt, derives a 256-bit key |
| Encryption | **AES-256-GCM** | 12-byte random IV, 128-bit auth tag, plaintext = the UTF-8 mnemonic |

Decryption (pseudocode, matching `recovery-core.js`):

```
key   = PBKDF2-HMAC-SHA256(passphrase, base64decode(kdf.salt), kdf.iterations) -> 256-bit
phrase = AES-256-GCM-decrypt(key, iv = base64decode(cipher.iv), ct = base64decode(recovery))
```

All of this runs via the browser's native **WebCrypto** (`crypto.subtle`). A wrong passphrase or any
tampering fails the GCM authentication tag and the app reports a clear error — it never returns a
partial or wrong phrase.

## Derivation paths

| Chain | Path | Verified in this app |
|-------|------|----------------------|
| EVM (Base, Polygon, Arbitrum, BNB, …) | `m/44'/60'/0'/0/0` | ✅ re-derived & checked |
| Solana | `m/44'/501'/0'/0'` (ed25519, SLIP-0010) | ✅ re-derived & checked |
| Stellar | `m/44'/148'/0'` (ed25519, SLIP-0010) | ✅ re-derived & checked |
| Bitcoin | `m/44'/0'/0'/0/0` | shown from kit |
| Litecoin | `m/44'/2'/0'/0/0` | shown from kit |
| Dogecoin | `m/44'/3'/0'/0/0` | shown from kit |
| DigiByte | `m/44'/20'/0'/0/0` | shown from kit |

EVM uses standard BIP-44 secp256k1. Solana and Stellar use **SLIP-0010 ed25519** hardened derivation.
The Stellar path is validated against the official **SEP-0005** test vector.

## Recovery versions

- **`bn-recovery-1`** — PBKDF2-HMAC-SHA256 + AES-256-GCM, as above. (Current.)

Future kit versions will be added here, and this app will continue to read older versions.

## Smart Account recovery

Blocknance Smart Accounts (ERC-4337 / Safe) are **counterfactual**: the smart-account address is
computed deterministically from your EVM signer. Recovering your 12-word phrase restores that EVM
signer, which is all that is needed to re-derive and control your Smart Account. No separate secret
exists for the Smart Account itself.

## Supported address formats

EVM addresses are EIP-55 checksummed. Solana is base58 (ed25519 public key). Stellar is the
standard `G…` StrKey public key. Bitcoin-family addresses are shown exactly as stored in your kit.

---

## Security limitations

- **This app cannot help without your kit AND your passphrase.** Both are required. BorgLayer holds
  neither and cannot reset them.
- **Anyone with both your kit file and your passphrase can take your funds.** Store them separately.
- Browser memory clearing is best-effort. For maximum safety, recover on a trusted device, offline,
  and close the browser afterward.
- The app pins a strict Content-Security-Policy (`connect-src 'none'`) and makes no network calls.
  It ships its crypto libraries locally (see `vendor/`), so it depends on no CDN.
- This tool verifies EVM/Solana/Stellar addresses live. Bitcoin-family verification is not performed
  in-app; those addresses are displayed from your kit and restore with the listed paths in any
  standard wallet.

## What's in this repo

```
index.html            the app (single page)
app.js                UI controller — no network
recovery-core.js      decrypt (matches the wallet's kit format) + offline address re-derivation
vendor/
  ethers.umd.min.js       EVM address derivation + BIP-39 (self-contained)
  tweetnacl.min.js        ed25519 (Solana)
  stellar-base.min.js     Stellar keypair / StrKey
.nojekyll             tells GitHub Pages to serve files as-is
LICENSE
```

No build step. No dependencies to install. Open `index.html` and it works.

---

© BorgLayer LLC. Blocknance Smart Wallet. Non-custodial — you hold your keys.
