'use strict';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');

const { createWallet, createBridge, createMultiWallet } = require('../src/index.cjs');

// ── Decode Token (offline operation) ────────────────────

describe('Token Decoding', () => {
  // cashu-ts should be able to decode tokens without network
  it('decodes a valid cashuA token', async () => {
    // A minimal valid V3 token (cashuA prefix)
    // These are just encoded JSON, no mint needed to decode
    const { getEncodedTokenV4, getDecodedToken } = require('@cashu/cashu-ts');

    // Create a mock token structure manually
    const mockProofs = [{
      id: '009a1f293253e41e',
      amount: 2,
      secret: 'test-secret-1',
      C: '02' + '0'.repeat(62)
    }];

    // V4 token encoding
    const token = getEncodedTokenV4({
      mint: 'https://testmint.example.com',
      proofs: mockProofs,
      unit: 'sat'
    });

    assert.ok(token.startsWith('cashu'));

    // Decode it back
    const decoded = getDecodedToken(token);
    assert.equal(decoded.mint, 'https://testmint.example.com');
    assert.equal(decoded.proofs.length, 1);
    assert.equal(decoded.proofs[0].amount, 2);
  });
});

// ── Wallet Creation (requires mint) ─────────────────────

describe('Wallet Creation', () => {
  it('rejects missing mintUrl', async () => {
    await assert.rejects(
      () => createWallet({}),
      /mintUrl is required/
    );
  });

  it('rejects invalid mint URL gracefully', async () => {
    await assert.rejects(
      () => createWallet({ mintUrl: 'http://localhost:99999/nonexistent' }),
      // Should throw some network error
      (err) => err instanceof Error
    );
  });
});

// ── File Store ──────────────────────────────────────────

describe('File Store', () => {
  const tmpDir = path.join(os.tmpdir(), 'cashu-agent-test-' + Date.now());
  const storePath = path.join(tmpDir, 'proofs.json');

  after(() => {
    try { fs.rmSync(tmpDir, { recursive: true }); } catch (e) {}
  });

  it('creates store directory if needed', async () => {
    // The file store is internal to wallet.cjs but we can test via custom store
    assert.ok(!fs.existsSync(tmpDir));

    // Custom store that mimics file store behavior
    const store = {
      proofs: [],
      load: async () => store.proofs,
      save: async (p) => {
        fs.mkdirSync(tmpDir, { recursive: true });
        fs.writeFileSync(storePath, JSON.stringify(p));
        store.proofs = p;
      }
    };

    await store.save([{ id: 'test', amount: 1 }]);
    assert.ok(fs.existsSync(storePath));

    const loaded = JSON.parse(fs.readFileSync(storePath, 'utf8'));
    assert.equal(loaded.length, 1);
    assert.equal(loaded[0].amount, 1);
  });
});

// ── Bridge (structural) ─────────────────────────────────

describe('Bridge Creation', () => {
  it('rejects missing wallets', () => {
    assert.throws(
      () => createBridge({}),
      /lightning wallet is required/
    );

    assert.throws(
      () => createBridge({ lightning: {} }),
      /cashu wallet is required/
    );
  });

  it('creates bridge with both wallets', () => {
    const bridge = createBridge({
      lightning: { getBalance: async () => ({ balance: 100 }) },
      cashu: { getBalance: async () => ({ balance: 50 }) }
    });

    assert.ok(bridge.toCashu);
    assert.ok(bridge.toLightning);
    assert.ok(bridge.getBalances);
    assert.ok(bridge.rebalance);
  });

  it('aggregates balances', async () => {
    const bridge = createBridge({
      lightning: { getBalance: async () => ({ balance: 1000 }) },
      cashu: { getBalance: async () => ({ balance: 500 }) }
    });

    const balances = await bridge.getBalances();
    assert.equal(balances.lightning, 1000);
    assert.equal(balances.cashu, 500);
    assert.equal(balances.total, 1500);
  });

  it('skips rebalance when within threshold', async () => {
    const bridge = createBridge({
      lightning: { getBalance: async () => ({ balance: 700 }) },
      cashu: { getBalance: async () => ({ balance: 300 }) }
    });

    // 300/1000 = 0.3, target is 0.3, within threshold
    const result = await bridge.rebalance({ cashuTarget: 0.3, threshold: 0.1 });
    assert.equal(result, null);
  });

  it('detects rebalance needed', async () => {
    let moved = false;
    const bridge = createBridge({
      lightning: {
        getBalance: async () => ({ balance: 900 }),
        payInvoice: async () => { moved = true; return { preimage: 'abc' }; }
      },
      cashu: {
        getBalance: async () => ({ balance: 100 }),
        mintQuote: async (amt) => ({ quote: 'q1', invoice: 'lnbc...', amount: amt }),
        claimMint: async () => ({ amount: 100, proofs: [] })
      }
    });

    // 100/1000 = 0.1, target is 0.3, need to move to cashu
    const result = await bridge.rebalance({ cashuTarget: 0.3, threshold: 0.05 });
    assert.ok(result);
    assert.equal(result.direction, 'to-cashu');
    assert.ok(result.amount > 0);
    assert.ok(moved);
  });
});

// ── MultiWallet (structural) ────────────────────────────

describe('MultiWallet Creation', () => {
  it('rejects empty mints array', async () => {
    await assert.rejects(
      () => createMultiWallet({ mints: [] }),
      /At least one mint/
    );
  });

  it('handles failed mint connections gracefully', async () => {
    await assert.rejects(
      () => createMultiWallet({ mints: ['http://localhost:99999/bad'] }),
      /Failed to connect/
    );
  });
});

// ── Export structure ─────────────────────────────────────

describe('Module exports', () => {
  it('exports all expected functions', () => {
    const mod = require('../src/index.cjs');
    assert.equal(typeof mod.createWallet, 'function');
    assert.equal(typeof mod.createBridge, 'function');
    assert.equal(typeof mod.createMultiWallet, 'function');
  });
});
