# Blocknance Wallet Recovery — MCP Server

A lightweight, **strictly read-only, zero-secret** [Model Context Protocol](https://modelcontextprotocol.io) server for the [Blocknance Smart Wallet](https://blocknance.com).

It exposes three helper tools that work **only with public data**. It never accepts, stores, logs, or processes private keys, seed phrases, or mnemonics — every tool actively refuses anything that looks like a secret.

> Recovering a wallet requires your encrypted Recovery Kit **and** your passphrase, both of which are secret. That is done **offline, in your browser**, with the [offline recovery tool](https://github.com/Blocknance/wallet-recovery) — never through this server.

## Tools

| Tool | What it does | Accepts | Never accepts |
| --- | --- | --- | --- |
| `derive_public_addresses` | Derives public **EVM / Bitcoin / Litecoin / Dogecoin / DigiByte** addresses from an extended **public** key | `xpub` / `ypub` / `zpub`, address `index` | `xprv`, private keys, WIF, seed phrases |
| `verify_derivation_path` | Validates a **BIP32 / 44 / 49 / 84 / 86** or **SLIP-0010 (ed25519)** path and checks it against Blocknance Wallet standards | a path string, e.g. `m/44'/60'/0'/0/0` | anything secret |
| `get_offline_recovery_info` | Returns the official offline tool URL + exact **SHA-256 verification** steps | (no input) | — |

**Why not Solana/Stellar in `derive_public_addresses`?** They use **ed25519 (SLIP-0010)**, which has no public-only child derivation — you cannot derive child addresses from an `xpub` without the private key. The tool explains this and points you to the offline recovery tool, rather than returning something ed25519 can't actually produce.

## Blocknance standard derivation paths

| Chain | Path | Curve |
| --- | --- | --- |
| EVM (Base, Polygon, Arbitrum, BNB, …) | `m/44'/60'/0'/0/0` | secp256k1 |
| Bitcoin | `m/44'/0'/0'/0/0` | secp256k1 |
| Litecoin | `m/44'/2'/0'/0/0` | secp256k1 |
| Dogecoin | `m/44'/3'/0'/0/0` | secp256k1 |
| DigiByte | `m/44'/20'/0'/0/0` | secp256k1 |
| Solana | `m/44'/501'/0'/0'` | ed25519 (SLIP-0010) |
| Stellar | `m/44'/148'/0'` | ed25519 (SLIP-0010) |

## Install & run

```bash
# via npx (no install)
npx -y @blocknance/wallet-recovery-mcp

# or clone + run
cd mcp && npm install && npm start
npm test   # 16 self-tests: derivation correctness + secret-refusal wall
```

## Use with AI assistants

**Claude Desktop** — add to `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "blocknance-wallet-recovery": {
      "command": "npx",
      "args": ["-y", "@blocknance/wallet-recovery-mcp"]
    }
  }
}
```

Any MCP-compatible client (Cursor, Cline, Continue, VS Code, etc.) can use the same `command` / `args`. Transport is **stdio**.

## Security model

- **Zero secrets.** Private keys and seed phrases are refused at the input boundary (`xprv`/`yprv`/`zprv`, 32-byte hex, WIF, and 12+ word phrases are all rejected).
- **Read-only.** No wallet is created, no transaction is signed, no funds can move. The tools compute public addresses and validate strings — nothing more.
- **No network for secrets.** Derivation is pure local computation with audited libraries ([`@scure/bip32`](https://github.com/paulmillr/scure-bip32), [`@noble/curves`](https://github.com/paulmillr/noble-curves), [`@noble/hashes`](https://github.com/paulmillr/noble-hashes)).

## License

MIT © BorgLayer LLC. Part of the [Blocknance Wallet Recovery](https://github.com/Blocknance/wallet-recovery) project.
