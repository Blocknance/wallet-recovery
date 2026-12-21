/* recovery-core.js — Blocknance offline recovery core.
 *
 * Decrypt half is a BYTE-FOR-BYTE match of bn-recovery.js verify():
 *   kit.version === 'bn-recovery-1'
 *   PBKDF2-HMAC-SHA256, 310000 iters, salt = b64(kit.kdf.salt)
 *   AES-256-GCM, iv = b64(kit.cipher.iv), ct = b64(kit.recovery)
 * Produces the original 12-word mnemonic. Nothing here touches the network.
 *
 * Derive half re-computes addresses from the recovered phrase so the user can
 * CONFIRM the kit's stored addresses are really theirs:
 *   EVM     m/44'/60'/0'/0/0     via ethers (vendored)
 *   Solana  m/44'/501'/0'/0'     ed25519 SLIP-0010 + tweetnacl
 *   Stellar m/44'/148'/0'        ed25519 SLIP-0010 + stellar-base
 * BTC/LTC/DOGE/DGB/BCH: the kit's stored address + path are shown (UTXO verify
 * would need a heavier bundle; the recovered phrase still restores them in any
 * standard wallet using the listed path).
 */
(function (root) {
  'use strict';

  var KIT_VERSION = 'bn-recovery-1';
  var PBKDF2_ITERS = 310000;

  function enc(s){ return new TextEncoder().encode(s); }
  function unb64(str){ var bin=atob(str),a=new Uint8Array(bin.length); for(var i=0;i<bin.length;i++) a[i]=bin.charCodeAt(i); return a; }

  async function deriveAesKey(passphrase, salt){
    var base = await crypto.subtle.importKey('raw', enc(passphrase), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey(
      { name:'PBKDF2', salt: salt, iterations: PBKDF2_ITERS, hash:'SHA-256' },
      base, { name:'AES-GCM', length:256 }, false, ['decrypt']);
  }

  /* Exactly bn-recovery.js verify(): returns the mnemonic string or throws. */
  async function decryptKit(kitOrJson, passphrase){
    var kit = typeof kitOrJson === 'string' ? JSON.parse(kitOrJson) : kitOrJson;
    if(!kit || kit.version !== KIT_VERSION) throw new Error('Unrecognised recovery kit version.');
    if(!kit.kdf || !kit.cipher || !kit.recovery) throw new Error('This file is missing its encrypted payload.');
    var salt = unb64(kit.kdf.salt), iv = unb64(kit.cipher.iv), ct = unb64(kit.recovery);
    var key = await deriveAesKey(passphrase, salt);
    try {
      var pt = await crypto.subtle.decrypt({ name:'AES-GCM', iv: iv }, key, ct);
      return new TextDecoder().decode(pt);
    } catch(e){ throw new Error('Wrong passphrase or corrupted kit.'); }
  }

  /* ---- SLIP-0010 ed25519 (for Solana & Stellar), tiny & standard ---- */
  // HMAC-SHA512 via WebCrypto.
  async function hmac512(keyBytes, dataBytes){
    var k = await crypto.subtle.importKey('raw', keyBytes, { name:'HMAC', hash:'SHA-512' }, false, ['sign']);
    var sig = await crypto.subtle.sign('HMAC', k, dataBytes);
    return new Uint8Array(sig);
  }
  function u32be(n){ return new Uint8Array([(n>>>24)&255,(n>>>16)&255,(n>>>8)&255,n&255]); }
  function concat(){ var t=0,i,a=arguments; for(i=0;i<a.length;i++)t+=a[i].length; var o=new Uint8Array(t),p=0;
    for(i=0;i<a.length;i++){o.set(a[i],p);p+=a[i].length;} return o; }

  // mnemonic -> BIP-39 seed (64 bytes). Reuse ethers' implementation so the seed
  // byte-matches what the wallet derived from (passphrase "" by default).
  function mnemonicToSeed(mnemonic){
    // ethers v6: Mnemonic.fromPhrase(...).computeSeed()
    var m = root.ethers.Mnemonic.fromPhrase(mnemonic.trim());
    var hex = m.computeSeed();                // 0x + 128 hex chars
    var clean = hex.slice(2); var out = new Uint8Array(clean.length/2);
    for(var i=0;i<out.length;i++) out[i]=parseInt(clean.substr(i*2,2),16);
    return out;
  }

  // SLIP-0010 master key for ed25519.
  async function ed25519Master(seed){
    var I = await hmac512(enc('ed25519 seed'), seed);
    return { k: I.slice(0,32), c: I.slice(32) };
  }
  // SLIP-0010 hardened child (ed25519 only supports hardened).
  async function ed25519Child(parent, index){
    var hardened = (index | 0x80000000) >>> 0;
    var data = concat(new Uint8Array([0]), parent.k, u32be(hardened));
    var I = await hmac512(parent.c, data);
    return { k: I.slice(0,32), c: I.slice(32) };
  }
  // Derive ed25519 private scalar for a path of all-hardened indices, e.g. [44,501,0,0].
  async function ed25519DerivePath(seed, indices){
    var node = await ed25519Master(seed);
    for(var i=0;i<indices.length;i++) node = await ed25519Child(node, indices[i]);
    return node.k; // 32-byte seed for the ed25519 keypair
  }

  /* ---- Address re-derivation ---- */
  async function deriveEVM(mnemonic){
    try {
      var w = root.ethers.HDNodeWallet.fromPhrase(mnemonic.trim(), '', "m/44'/60'/0'/0/0");
      return w.address;
    } catch(e){ return null; }
  }
  async function deriveSolana(mnemonic){
    try {
      var seed = mnemonicToSeed(mnemonic);
      var priv = await ed25519DerivePath(seed, [44,501,0,0]);   // m/44'/501'/0'/0'
      var kp = root.nacl.sign.keyPair.fromSeed(priv);
      return base58(kp.publicKey);
    } catch(e){ return null; }
  }
  async function deriveStellar(mnemonic){
    if(!root.StellarBase || !root.StellarBase.Keypair) return null;
    try {
      var seed = mnemonicToSeed(mnemonic);
      var priv = await ed25519DerivePath(seed, [44,148,0]);     // m/44'/148'/0'
      // stellar-base accepts a Uint8Array directly; wrap in Buffer only if available.
      var raw = (typeof root.Buffer !== 'undefined' && root.Buffer.from) ? root.Buffer.from(priv) : priv;
      var kp = root.StellarBase.Keypair.fromRawEd25519Seed(raw);
      return kp.publicKey();
    } catch(e){ return null; }
  }

  // Minimal base58 (Bitcoin alphabet) for Solana pubkeys.
  function base58(bytes){
    var A='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
    var digits=[0], i, j, carry;
    for(i=0;i<bytes.length;i++){
      carry=bytes[i];
      for(j=0;j<digits.length;j++){ carry+=digits[j]<<8; digits[j]=carry%58; carry=(carry/58)|0; }
      while(carry){ digits.push(carry%58); carry=(carry/58)|0; }
    }
    var str=''; for(i=0;i<bytes.length && bytes[i]===0;i++) str+='1';
    for(i=digits.length-1;i>=0;i--) str+=A[digits[i]];
    return str;
  }

  /* Re-derive the chains we can verify offline; returns { EVM, SOL, STELLAR }. */
  async function deriveVerifiable(mnemonic){
    var out = {};
    out.EVM     = await deriveEVM(mnemonic);
    out.SOL     = await deriveSolana(mnemonic);
    out.STELLAR = await deriveStellar(mnemonic);
    return out;
  }

  function isValidMnemonic(mnemonic){
    try { root.ethers.Mnemonic.fromPhrase(mnemonic.trim()); return true; } catch(e){ return false; }
  }

  root.BNRecover = {
    KIT_VERSION: KIT_VERSION,
    decryptKit: decryptKit,
    deriveVerifiable: deriveVerifiable,
    isValidMnemonic: isValidMnemonic,
    _base58: base58
  };
})(window);
