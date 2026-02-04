// Type definitions for cashu-agent

export interface WalletBalance {
  balance: number;
  unit: string;
  mintUrl: string;
}

export interface MintQuote {
  quote: string;
  invoice: string;
  amount: number;
  state: string;
}

export interface MintResult {
  proofs: any[];
  amount: number;
  invoice?: string;
}

export interface MeltResult {
  paid: boolean;
  preimage: string | null;
  fee: number;
  amount: number;
  change: any[];
}

export interface SendResult {
  token: string;
  amount: number;
}

export interface ReceiveResult {
  proofs: any[];
  amount: number;
}

export interface ProofCheck {
  spendable: any[];
  spent: any[];
}

export interface CleanupResult {
  removed: number;
  remaining: number;
}

export interface DecodedToken {
  mint: string;
  unit: string;
  proofs: any[];
  amount: number;
}

export interface MintInfo {
  url: string;
  name: string | null;
  description: string | null;
  version: string | null;
}

export interface ProofStore {
  load(): Promise<any[]>;
  save(proofs: any[]): Promise<void>;
}

export interface CashuWallet {
  getBalance(): Promise<WalletBalance>;
  mint(amount: number, opts?: { timeoutMs?: number; pollMs?: number; mintUrl?: string }): Promise<MintResult>;
  mintQuote(amount: number): Promise<MintQuote>;
  claimMint(quoteId: string, amount: number): Promise<MintResult>;
  payInvoice(invoice: string): Promise<MeltResult>;
  send(amount: number): Promise<SendResult>;
  receive(token: string): Promise<ReceiveResult>;
  decodeToken(token: string): DecodedToken;
  checkProofs(proofs?: any[]): Promise<ProofCheck>;
  cleanup(): Promise<CleanupResult>;
  getMintInfo(): Promise<MintInfo>;
  exportProofs(): Promise<any[]>;
  importProofs(proofs: any[], merge?: boolean): Promise<{ count: number; balance: number }>;
  close(): Promise<void>;
  mintUrl: string;
  unit: string;
}

export function createWallet(opts: {
  mintUrl: string;
  unit?: string;
  storePath?: string;
  store?: ProofStore;
}): Promise<CashuWallet>;

// ── Bridge ──────────────────────────────────────────────

export interface BridgeBalances {
  lightning: number;
  cashu: number;
  total: number;
  unit: string;
}

export interface RebalanceResult {
  moved: boolean;
  direction: 'to-cashu' | 'to-lightning';
  amount: number;
}

export interface CashuBridge {
  toCashu(amount: number): Promise<{ amount: number; invoice: string; preimage: string }>;
  toLightning(amount: number, description?: string): Promise<{ amount: number; preimage: string; fee: number }>;
  getBalances(): Promise<BridgeBalances>;
  rebalance(opts?: { cashuTarget?: number; threshold?: number; maxMove?: number }): Promise<RebalanceResult | null>;
}

export function createBridge(opts: {
  lightning: any;
  cashu: CashuWallet;
}): CashuBridge;

// ── Multi-Mint ──────────────────────────────────────────

export interface MultiBalance {
  balance: number;
  byMint: Record<string, number>;
  unit: string;
}

export interface MintHealth {
  ok: boolean;
  lastCheck: number;
  error: string | null;
}

export interface CashuMultiWallet {
  getBalance(): Promise<MultiBalance>;
  mint(amount: number, opts?: { timeoutMs?: number; pollMs?: number; mintUrl?: string }): Promise<MintResult>;
  mintQuote(amount: number, mintUrl?: string): Promise<MintQuote>;
  claimMint(quoteId: string, amount: number, mintUrl?: string): Promise<MintResult>;
  payInvoice(invoice: string): Promise<MeltResult>;
  send(amount: number): Promise<SendResult>;
  receive(token: string): Promise<ReceiveResult>;
  cleanup(): Promise<Record<string, CleanupResult>>;
  getHealth(): Record<string, MintHealth>;
  getMints(): string[];
  getWallet(mintUrl: string): CashuWallet | null;
  close(): Promise<void>;
  unit: string;
}

export function createMultiWallet(opts: {
  mints: string[];
  unit?: string;
  storeDir?: string;
  preferredMint?: string;
}): Promise<CashuMultiWallet>;
