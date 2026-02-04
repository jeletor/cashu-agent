'use strict';

/**
 * Multi-mint wallet manager.
 *
 * Agents shouldn't trust a single mint with all their ecash.
 * This manages wallets across multiple mints with:
 * - Automatic mint selection for sends
 * - Balance aggregation
 * - Mint health monitoring
 */

const { createWallet } = require('./wallet.cjs');

/**
 * Create a multi-mint wallet.
 *
 * @param {object} opts
 * @param {string[]} opts.mints - Array of mint URLs
 * @param {string} [opts.unit='sat'] - Currency unit
 * @param {string} [opts.storeDir] - Directory for proof storage (one file per mint)
 * @param {string} [opts.preferredMint] - Default mint for minting operations
 */
async function createMultiWallet(opts = {}) {
  const {
    mints = [],
    unit = 'sat',
    storeDir = null,
    preferredMint = null
  } = opts;

  if (mints.length === 0) throw new Error('At least one mint URL is required');

  const wallets = new Map(); // mintUrl → wallet instance
  const health = new Map();  // mintUrl → { ok, lastCheck, error }

  // Initialize wallets
  for (const mintUrl of mints) {
    try {
      const storePath = storeDir
        ? require('path').join(storeDir, encodeURIComponent(mintUrl) + '.json')
        : null;

      const w = await createWallet({ mintUrl, unit, storePath });
      wallets.set(mintUrl, w);
      health.set(mintUrl, { ok: true, lastCheck: Date.now(), error: null });
    } catch (e) {
      health.set(mintUrl, { ok: false, lastCheck: Date.now(), error: e.message });
    }
  }

  if (wallets.size === 0) {
    throw new Error('Failed to connect to any mint');
  }

  /**
   * Get a healthy wallet, preferring preferredMint.
   */
  function pickWallet(mintUrl = null) {
    if (mintUrl && wallets.has(mintUrl)) return wallets.get(mintUrl);
    if (preferredMint && wallets.has(preferredMint)) return wallets.get(preferredMint);
    return wallets.values().next().value;
  }

  /**
   * Get wallet with the highest balance.
   */
  async function richestWallet() {
    let best = null;
    let bestBal = -1;
    for (const [url, w] of wallets) {
      const { balance } = await w.getBalance();
      if (balance > bestBal) {
        bestBal = balance;
        best = w;
      }
    }
    return best;
  }

  // ── Public API ─────────────────────────────────────────

  /**
   * Get aggregated balance across all mints.
   */
  async function getBalance() {
    const balances = {};
    let total = 0;

    for (const [url, w] of wallets) {
      const { balance } = await w.getBalance();
      balances[url] = balance;
      total += balance;
    }

    return { balance: total, byMint: balances, unit };
  }

  /**
   * Mint ecash at a specific mint (or preferred mint).
   */
  async function mintQuote(amount, mintUrl = null) {
    const w = pickWallet(mintUrl);
    return await w.mintQuote(amount);
  }

  async function claimMint(quoteId, amount, mintUrl = null) {
    const w = pickWallet(mintUrl);
    return await w.claimMint(quoteId, amount);
  }

  async function mint(amount, opts = {}) {
    const w = pickWallet(opts.mintUrl);
    return await w.mint(amount, opts);
  }

  /**
   * Pay a Lightning invoice using ecash from the richest mint.
   */
  async function payInvoice(invoice) {
    const w = await richestWallet();
    if (!w) throw new Error('No wallets available');
    return await w.payInvoice(invoice);
  }

  /**
   * Send ecash tokens from the richest mint.
   */
  async function send(amount) {
    const w = await richestWallet();
    if (!w) throw new Error('No wallets available');
    return await w.send(amount);
  }

  /**
   * Receive ecash tokens (auto-detect mint from token).
   */
  async function receive(token) {
    const decoded = pickWallet().decodeToken(token);
    const targetMint = decoded.mint;

    // If we have a wallet for this mint, use it
    if (wallets.has(targetMint)) {
      return await wallets.get(targetMint).receive(token);
    }

    // Otherwise, connect to the new mint
    const w = await createWallet({ mintUrl: targetMint, unit });
    wallets.set(targetMint, w);
    health.set(targetMint, { ok: true, lastCheck: Date.now(), error: null });
    return await w.receive(token);
  }

  /**
   * Cleanup spent proofs across all mints.
   */
  async function cleanup() {
    const results = {};
    for (const [url, w] of wallets) {
      results[url] = await w.cleanup();
    }
    return results;
  }

  /**
   * Get health status of all mints.
   */
  function getHealth() {
    return Object.fromEntries(health);
  }

  /**
   * Get the list of connected mints.
   */
  function getMints() {
    return Array.from(wallets.keys());
  }

  /**
   * Get a specific mint's wallet.
   */
  function getWallet(mintUrl) {
    return wallets.get(mintUrl) || null;
  }

  /**
   * Close all wallets.
   */
  async function close() {
    for (const w of wallets.values()) {
      await w.close();
    }
  }

  return {
    getBalance,
    mint,
    mintQuote,
    claimMint,
    payInvoice,
    send,
    receive,
    cleanup,
    getHealth,
    getMints,
    getWallet,
    close,
    unit
  };
}

module.exports = { createMultiWallet };
