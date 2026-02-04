'use strict';

/**
 * cashu-agent wallet — Cashu ecash wallet for AI agents.
 *
 * Wraps @cashu/cashu-ts with:
 * - Simple agent-friendly API (matches lightning-agent patterns)
 * - Proof storage/retrieval (pluggable, JSON file default)
 * - Multi-mint support
 * - Lightning bridge (mint from LN, melt to LN)
 * - Token send/receive (offline agent-to-agent transfers)
 */

const { Wallet, MintQuoteState, MeltQuoteState, getEncodedTokenV4, getDecodedToken } = require('@cashu/cashu-ts');
const fs = require('fs');
const path = require('path');

/**
 * Create a Cashu wallet for an AI agent.
 *
 * @param {object} opts
 * @param {string} opts.mintUrl - Cashu mint URL
 * @param {string} [opts.unit='sat'] - Currency unit
 * @param {string} [opts.storePath] - Path for JSON proof storage (default: in-memory)
 * @param {object} [opts.store] - Custom store { load, save } for proofs
 */
async function createWallet(opts = {}) {
  const {
    mintUrl,
    unit = 'sat',
    storePath = null,
    store = null
  } = opts;

  if (!mintUrl) throw new Error('mintUrl is required');

  // ── Proof Storage ──────────────────────────────────────

  let proofs = [];

  const storage = store || (storePath ? createFileStore(storePath) : createMemoryStore());

  function createMemoryStore() {
    return {
      load: async () => proofs,
      save: async (p) => { proofs = p; }
    };
  }

  function createFileStore(filePath) {
    return {
      load: async () => {
        try {
          const data = fs.readFileSync(filePath, 'utf8');
          return JSON.parse(data);
        } catch (e) {
          if (e.code === 'ENOENT') return [];
          throw e;
        }
      },
      save: async (p) => {
        const dir = path.dirname(filePath);
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(filePath, JSON.stringify(p, null, 2));
      }
    };
  }

  // ── Initialize Wallet ──────────────────────────────────

  const wallet = new Wallet(mintUrl, { unit });
  await wallet.loadMint();

  proofs = await storage.load();

  // ── Helpers ────────────────────────────────────────────

  function totalBalance() {
    return proofs.reduce((sum, p) => sum + p.amount, 0);
  }

  async function saveProofs() {
    await storage.save(proofs);
  }

  // ── Public API ─────────────────────────────────────────

  /**
   * Get current balance in sats
   */
  async function getBalance() {
    proofs = await storage.load();
    return { balance: totalBalance(), unit, mintUrl };
  }

  /**
   * Mint new ecash by paying a Lightning invoice.
   * Returns the Lightning invoice to pay — once paid, call claimMint().
   *
   * @param {number} amount - Amount in sats to mint
   * @returns {{ quote, invoice, amount }} - Quote ID and Lightning invoice
   */
  async function mintQuote(amount) {
    if (amount <= 0) throw new Error('Amount must be positive');
    const quote = await wallet.createMintQuoteBolt11(amount);
    return {
      quote: quote.quote,
      invoice: quote.request,
      amount,
      state: quote.state
    };
  }

  /**
   * Claim minted ecash after the Lightning invoice is paid.
   *
   * @param {string} quoteId - Quote ID from mintQuote()
   * @param {number} amount - Amount in sats
   * @returns {{ proofs, amount }} - New proofs and amount minted
   */
  async function claimMint(quoteId, amount) {
    // Check if paid
    const checked = await wallet.checkMintQuoteBolt11(quoteId);
    if (checked.state !== MintQuoteState.PAID) {
      throw new Error(`Mint quote not paid yet (state: ${checked.state})`);
    }

    const newProofs = await wallet.mintProofsBolt11(amount, quoteId);
    proofs = await storage.load();
    proofs.push(...newProofs);
    await saveProofs();

    return { proofs: newProofs, amount };
  }

  /**
   * Mint ecash and wait for payment (convenience).
   * Returns after the invoice is paid and proofs are claimed.
   *
   * @param {number} amount - Amount in sats
   * @param {object} [opts] - Options
   * @param {number} [opts.timeoutMs=60000] - Timeout in ms
   * @param {number} [opts.pollMs=2000] - Poll interval in ms
   * @returns {{ proofs, amount, invoice }}
   */
  async function mint(amount, opts = {}) {
    const { timeoutMs = 60000, pollMs = 2000 } = opts;
    const quote = await mintQuote(amount);
    const deadline = Date.now() + timeoutMs;

    while (Date.now() < deadline) {
      try {
        const result = await claimMint(quote.quote, amount);
        return { ...result, invoice: quote.invoice };
      } catch (e) {
        if (!e.message.includes('not paid yet')) throw e;
        await new Promise(r => setTimeout(r, pollMs));
      }
    }

    throw new Error(`Mint timeout after ${timeoutMs}ms — invoice may still be unpaid`);
  }

  /**
   * Pay a Lightning invoice using ecash (melt).
   *
   * @param {string} invoice - BOLT11 Lightning invoice
   * @returns {{ paid, preimage, change }}
   */
  async function payInvoice(invoice) {
    proofs = await storage.load();
    const meltQuote = await wallet.createMeltQuoteBolt11(invoice);
    const amountNeeded = meltQuote.amount + meltQuote.fee_reserve;

    if (totalBalance() < amountNeeded) {
      throw new Error(`Insufficient balance: have ${totalBalance()} sats, need ${amountNeeded} (${meltQuote.amount} + ${meltQuote.fee_reserve} fee)`);
    }

    // Select proofs to send
    const { keep, send } = await wallet.send(amountNeeded, proofs, { includeFees: true });
    const meltResponse = await wallet.meltProofs(meltQuote, send);

    // Update stored proofs: keep the ones we didn't send + any change
    proofs = [...keep];
    if (meltResponse.change && meltResponse.change.length > 0) {
      proofs.push(...meltResponse.change);
    }
    await saveProofs();

    return {
      paid: true,
      preimage: meltResponse.preimage || null,
      fee: meltQuote.fee_reserve,
      amount: meltQuote.amount,
      change: meltResponse.change || []
    };
  }

  /**
   * Send ecash tokens to another agent (offline transfer).
   *
   * @param {number} amount - Amount in sats to send
   * @returns {{ token, amount }} - Serialized Cashu token
   */
  async function send(amount) {
    proofs = await storage.load();

    if (totalBalance() < amount) {
      throw new Error(`Insufficient balance: have ${totalBalance()} sats, need ${amount}`);
    }

    const { keep, send: sendProofs } = await wallet.send(amount, proofs, { includeFees: true });
    proofs = keep;
    await saveProofs();

    const token = getEncodedTokenV4({ mint: mintUrl, proofs: sendProofs, unit });
    return { token, amount: sendProofs.reduce((s, p) => s + p.amount, 0) };
  }

  /**
   * Receive ecash tokens from another agent.
   *
   * @param {string} token - Serialized Cashu token (cashuA... or cashuB...)
   * @returns {{ proofs, amount }}
   */
  async function receive(token) {
    const newProofs = await wallet.receive(token);
    proofs = await storage.load();
    proofs.push(...newProofs);
    await saveProofs();

    const amount = newProofs.reduce((s, p) => s + p.amount, 0);
    return { proofs: newProofs, amount };
  }

  /**
   * Check if specific proofs are still spendable.
   *
   * @param {Array} [proofsToCheck] - Proofs to check (default: all stored proofs)
   * @returns {{ spendable, spent }}
   */
  async function checkProofs(proofsToCheck = null) {
    const toCheck = proofsToCheck || await storage.load();
    if (toCheck.length === 0) return { spendable: [], spent: [] };

    const states = await wallet.checkProofsStates(toCheck);
    const spendable = [];
    const spent = [];

    for (let i = 0; i < toCheck.length; i++) {
      if (states[i].state === 'UNSPENT') {
        spendable.push(toCheck[i]);
      } else {
        spent.push(toCheck[i]);
      }
    }

    return { spendable, spent };
  }

  /**
   * Remove spent proofs from storage.
   *
   * @returns {{ removed, remaining }}
   */
  async function cleanup() {
    proofs = await storage.load();
    if (proofs.length === 0) return { removed: 0, remaining: 0 };

    const { spendable, spent } = await checkProofs(proofs);
    proofs = spendable;
    await saveProofs();

    return { removed: spent.length, remaining: spendable.length };
  }

  /**
   * Decode a Cashu token string without receiving it.
   *
   * @param {string} token - Cashu token string
   * @returns {{ mint, unit, proofs, amount }}
   */
  function decodeToken(token) {
    const decoded = getDecodedToken(token);
    const amount = decoded.proofs.reduce((s, p) => s + p.amount, 0);
    return {
      mint: decoded.mint,
      unit: decoded.unit || 'sat',
      proofs: decoded.proofs,
      amount
    };
  }

  /**
   * Get mint info.
   */
  async function getMintInfo() {
    const info = wallet.getMintInfo();
    return {
      url: mintUrl,
      name: info?.name || null,
      description: info?.description || null,
      version: info?.version || null
    };
  }

  /**
   * Get all stored proofs (for backup/export).
   */
  async function exportProofs() {
    return await storage.load();
  }

  /**
   * Import proofs (for restore/import).
   *
   * @param {Array} newProofs - Proofs to import
   * @param {boolean} [merge=true] - Merge with existing or replace
   */
  async function importProofs(newProofs, merge = true) {
    if (merge) {
      proofs = await storage.load();
      proofs.push(...newProofs);
    } else {
      proofs = newProofs;
    }
    await saveProofs();
    return { count: proofs.length, balance: totalBalance() };
  }

  /**
   * Close wallet (flush proofs to storage).
   */
  async function close() {
    await saveProofs();
  }

  return {
    // Core operations
    getBalance,
    mint,
    mintQuote,
    claimMint,
    payInvoice,
    send,
    receive,

    // Utility
    decodeToken,
    checkProofs,
    cleanup,
    getMintInfo,

    // Storage
    exportProofs,
    importProofs,
    close,

    // Metadata
    mintUrl,
    unit
  };
}

module.exports = { createWallet };
