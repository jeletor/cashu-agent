#!/usr/bin/env node
'use strict';

/**
 * CLI for cashu-agent.
 *
 * Usage:
 *   cashu-agent balance [--mint <url>]
 *   cashu-agent mint <amount> [--mint <url>]
 *   cashu-agent pay <invoice> [--mint <url>]
 *   cashu-agent send <amount> [--mint <url>]
 *   cashu-agent receive <token>
 *   cashu-agent check [--mint <url>]
 *   cashu-agent decode <token>
 *   cashu-agent info [--mint <url>]
 *   cashu-agent help
 */

const { createWallet } = require('./wallet.cjs');

const DEFAULT_MINT = process.env.CASHU_MINT || 'https://mint.minibits.cash/Bitcoin';

async function main() {
  const args = process.argv.slice(2);
  const cmd = args[0];

  if (!cmd || cmd === 'help' || cmd === '--help') {
    console.log(`cashu-agent — Cashu ecash wallet for AI agents

Commands:
  balance              Show wallet balance
  mint <amount>        Mint ecash (prints Lightning invoice to pay)
  pay <invoice>        Pay Lightning invoice with ecash
  send <amount>        Create ecash token to send
  receive <token>      Receive ecash token
  check                Check & clean spent proofs
  decode <token>       Decode a token without claiming
  info                 Show mint info
  help                 Show this help

Options:
  --mint <url>         Mint URL (default: $CASHU_MINT or ${DEFAULT_MINT})
  --store <path>       Proof storage path (default: ~/.cashu-agent/proofs.json)

Environment:
  CASHU_MINT           Default mint URL`);
    return;
  }

  const mintIdx = args.indexOf('--mint');
  const mintUrl = mintIdx >= 0 ? args[mintIdx + 1] : DEFAULT_MINT;

  const storeIdx = args.indexOf('--store');
  const storePath = storeIdx >= 0 ? args[storeIdx + 1]
    : require('path').join(require('os').homedir(), '.cashu-agent', 'proofs.json');

  try {
    const wallet = await createWallet({ mintUrl, storePath });

    switch (cmd) {
      case 'balance': {
        const { balance, unit } = await wallet.getBalance();
        console.log(`${balance} ${unit} (${mintUrl})`);
        break;
      }

      case 'mint': {
        const amount = parseInt(args[1], 10);
        if (!amount || amount <= 0) {
          console.error('Usage: cashu-agent mint <amount>');
          process.exit(1);
        }
        const quote = await wallet.mintQuote(amount);
        console.log(`Pay this invoice to mint ${amount} sats:`);
        console.log(quote.invoice);
        console.log(`\nQuote ID: ${quote.quote}`);
        console.log('After paying, run: cashu-agent claim ' + quote.quote + ' ' + amount);
        break;
      }

      case 'claim': {
        const quoteId = args[1];
        const amount = parseInt(args[2], 10);
        if (!quoteId || !amount) {
          console.error('Usage: cashu-agent claim <quoteId> <amount>');
          process.exit(1);
        }
        const result = await wallet.claimMint(quoteId, amount);
        console.log(`Minted ${amount} sats (${result.proofs.length} proofs)`);
        const { balance } = await wallet.getBalance();
        console.log(`Balance: ${balance} sats`);
        break;
      }

      case 'pay': {
        const invoice = args[1];
        if (!invoice) {
          console.error('Usage: cashu-agent pay <invoice>');
          process.exit(1);
        }
        const result = await wallet.payInvoice(invoice);
        console.log(`Paid ${result.amount} sats (fee: ${result.fee})`);
        if (result.preimage) console.log(`Preimage: ${result.preimage}`);
        const { balance } = await wallet.getBalance();
        console.log(`Balance: ${balance} sats`);
        break;
      }

      case 'send': {
        const amount = parseInt(args[1], 10);
        if (!amount || amount <= 0) {
          console.error('Usage: cashu-agent send <amount>');
          process.exit(1);
        }
        const result = await wallet.send(amount);
        console.log(`Token (${result.amount} sats):`);
        console.log(result.token);
        break;
      }

      case 'receive': {
        const token = args[1];
        if (!token) {
          console.error('Usage: cashu-agent receive <token>');
          process.exit(1);
        }
        const result = await wallet.receive(token);
        console.log(`Received ${result.amount} sats (${result.proofs.length} proofs)`);
        const { balance } = await wallet.getBalance();
        console.log(`Balance: ${balance} sats`);
        break;
      }

      case 'check': {
        const result = await wallet.cleanup();
        console.log(`Removed ${result.removed} spent proofs, ${result.remaining} remaining`);
        const { balance } = await wallet.getBalance();
        console.log(`Balance: ${balance} sats`);
        break;
      }

      case 'decode': {
        const token = args[1];
        if (!token) {
          console.error('Usage: cashu-agent decode <token>');
          process.exit(1);
        }
        const decoded = wallet.decodeToken(token);
        console.log(`Mint: ${decoded.mint}`);
        console.log(`Amount: ${decoded.amount} ${decoded.unit}`);
        console.log(`Proofs: ${decoded.proofs.length}`);
        break;
      }

      case 'info': {
        const info = await wallet.getMintInfo();
        console.log(JSON.stringify(info, null, 2));
        break;
      }

      default:
        console.error(`Unknown command: ${cmd}\nRun: cashu-agent help`);
        process.exit(1);
    }

    await wallet.close();
  } catch (e) {
    console.error(`Error: ${e.message}`);
    process.exit(1);
  }
}

main();
