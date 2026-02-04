'use strict';

/**
 * Lightning ↔ Cashu bridge.
 *
 * Enables interop between lightning-agent wallets and cashu-agent wallets.
 * An agent can hold both and move funds between them.
 */

/**
 * Create a bridge between a Lightning wallet and a Cashu wallet.
 *
 * @param {object} opts
 * @param {object} opts.lightning - lightning-agent wallet instance
 * @param {object} opts.cashu - cashu-agent wallet instance
 */
function createBridge(opts = {}) {
  const { lightning, cashu } = opts;

  if (!lightning) throw new Error('lightning wallet is required');
  if (!cashu) throw new Error('cashu wallet is required');

  /**
   * Move sats from Lightning → Cashu (mint ecash).
   *
   * Creates a mint quote on the Cashu side, then pays the
   * Lightning invoice from the Lightning wallet.
   *
   * @param {number} amount - Amount in sats
   * @returns {{ amount, invoice }}
   */
  async function toCashu(amount) {
    // Get mint quote (Lightning invoice to pay)
    const quote = await cashu.mintQuote(amount);

    // Pay the invoice from Lightning wallet
    const payment = await lightning.payInvoice(quote.invoice);

    // Claim the ecash
    const result = await cashu.claimMint(quote.quote, amount);

    return {
      amount: result.amount || amount,
      invoice: quote.invoice,
      preimage: payment.preimage
    };
  }

  /**
   * Move sats from Cashu → Lightning (melt ecash).
   *
   * Creates an invoice on the Lightning side, then pays it
   * using Cashu ecash.
   *
   * @param {number} amount - Amount in sats
   * @param {string} [description] - Invoice description
   * @returns {{ amount, preimage }}
   */
  async function toLightning(amount, description = 'cashu-agent bridge') {
    // Create Lightning invoice to receive
    const invoice = await lightning.createInvoice(amount * 1000, description); // msats

    // Pay the invoice from Cashu wallet
    const result = await cashu.payInvoice(invoice.bolt11 || invoice.invoice);

    return {
      amount,
      preimage: result.preimage,
      fee: result.fee || 0
    };
  }

  /**
   * Get balances from both wallets.
   */
  async function getBalances() {
    const [ln, cs] = await Promise.all([
      lightning.getBalance(),
      cashu.getBalance()
    ]);

    return {
      lightning: ln.balance,
      cashu: cs.balance,
      total: ln.balance + cs.balance,
      unit: 'sats'
    };
  }

  /**
   * Auto-balance: move funds to keep a target ratio.
   *
   * @param {object} opts
   * @param {number} [opts.cashuTarget=0.3] - Target fraction in Cashu (0-1)
   * @param {number} [opts.threshold=0.1] - Rebalance only if off by more than this
   * @param {number} [opts.maxMove] - Max sats to move per rebalance
   * @returns {{ moved, direction, amount } | null}
   */
  async function rebalance(opts = {}) {
    const {
      cashuTarget = 0.3,
      threshold = 0.1,
      maxMove = Infinity
    } = opts;

    const balances = await getBalances();
    const total = balances.total;
    if (total === 0) return null;

    const currentRatio = balances.cashu / total;
    const diff = cashuTarget - currentRatio;

    if (Math.abs(diff) < threshold) return null; // Within tolerance

    let amount = Math.floor(Math.abs(diff) * total);
    amount = Math.min(amount, maxMove);

    if (amount < 1) return null;

    if (diff > 0) {
      // Need more in Cashu
      await toCashu(amount);
      return { moved: true, direction: 'to-cashu', amount };
    } else {
      // Need more in Lightning
      await toLightning(amount);
      return { moved: true, direction: 'to-lightning', amount };
    }
  }

  return {
    toCashu,
    toLightning,
    getBalances,
    rebalance
  };
}

module.exports = { createBridge };
