import { SOLANA_ADDRESSES } from './solana-tx.ts';
import type { TreasuryPolicy } from './types.ts';

export const DEFAULT_TREASURY_POLICY: TreasuryPolicy = {
  minStablecoinRunwayMonths: 6,
  monthlyBurnUsd: 85_000,
  maxSingleTokenWeightPct: 35,
  minPoolReserveRatio: 3.0,
  blockActiveAuthorities: true,
  volatilityMoveThresholdPct: 15,
  maxPoolClipPct: 5,
  exemptCanonicalStablecoinAuthorities: true,
};

export interface TreasuryPresetDefinition {
  id: string;
  label: string;
  subtitle: string;
  walletAddress: string;
  multisigAddress: string;
  expectedOutcome: string;
  policyOverrides?: Partial<TreasuryPolicy>;
}

export const TREASURY_PRESETS: readonly TreasuryPresetDefinition[] = [
  {
    id: 'dao-sentinel-alpha',
    label: 'Solana Ecosystem DAO Treasury',
    subtitle: 'Overweight JUP (-18.42% 24h) + WIF (-22.10% 24h) + 3.65mo USDC runway breach',
    walletAddress: '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU',
    multisigAddress: '4uQeVj5tqViQh7yWWGStvkEG1Zmhx6uasJtWCJziofM',
    expectedOutcome: 'BREACH -> Squads v4 Rebalance Proposal',
    policyOverrides: {
      monthlyBurnUsd: 85_000,
      minStablecoinRunwayMonths: 6,
      maxSingleTokenWeightPct: 35,
    },
  },
  {
    id: 'meme-trap-vault',
    label: 'DeFi Startup Treasury (Authority Risk)',
    subtitle: '20.22% position in RUGX with active Mint + Freeze Authorities & thin $145K pool',
    walletAddress: '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM',
    multisigAddress: '9ixQ9UK3jATDurECbJCnj7vqMs2UafrHt7zWQL4vrcvY',
    expectedOutcome: 'CRITICAL BREACH -> Staggered Liquidity-Clipped Exit',
    policyOverrides: {
      monthlyBurnUsd: 45_000,
      minStablecoinRunwayMonths: 6,
      maxSingleTokenWeightPct: 35,
    },
  },
  {
    id: 'fortress-treasury',
    label: 'Fortress Foundation Treasury',
    subtitle: '19.50mo USDC runway, deep pool liquidity, zero active authority flags',
    walletAddress: 'H7FNemTB3vabu92qQWBSmrXHCLdpGewNYPFDXatmEFqY',
    multisigAddress: 'HB4eecKmxJZG7hyk5phFMhV83oN3x3z61N9PVhCFcLgD',
    expectedOutcome: 'COMPLIANT -> Zero Action Required',
    policyOverrides: {
      monthlyBurnUsd: 100_000,
      minStablecoinRunwayMonths: 6,
      maxSingleTokenWeightPct: 35,
    },
  },
] as const;

export interface SwapPresetDefinition {
  id: string;
  label: string;
  subtitle: string;
  inputMint: string;
  outputMint: string;
  inputAmount: number;
  quotedOutputAmount: number;
  expectedVerdict: 'ALLOW' | 'WARN' | 'BLOCK';
}

export const RUGX_MINT = 'By8UPg82QKKaYKkVxYmko6Mmh3c2A4QkLNcUdSNNdqfb';

export const SWAP_PRESETS: readonly SwapPresetDefinition[] = [
  {
    id: 'swap-healthy-sol-usdc',
    label: 'Healthy SOL -> USDC (18.9 bps)',
    subtitle: '10 SOL quoted at 1,842.50 USDC vs CoinGecko $184.60 spot',
    inputMint: SOLANA_ADDRESSES.WSOL_MINT,
    outputMint: SOLANA_ADDRESSES.USDC_MINT,
    inputAmount: 10,
    quotedOutputAmount: 1842.5,
    expectedVerdict: 'ALLOW',
  },
  {
    id: 'swap-mev-slippage-warn',
    label: 'MEV Slippage Trap: SOL -> JUP (-529 bps)',
    subtitle: '50 SOL quoted at 8,920 JUP (-5.29% below CoinGecko fair value)',
    inputMint: SOLANA_ADDRESSES.WSOL_MINT,
    outputMint: SOLANA_ADDRESSES.JUP_MINT,
    inputAmount: 50,
    quotedOutputAmount: 8920,
    expectedVerdict: 'WARN',
  },
  {
    id: 'swap-rug-authority-block',
    label: 'Toxic Authority & Rug Pool: SOL -> RUGX (-1,240 bps)',
    subtitle: 'Active Mint + Freeze Authority, 78.6% Top-10 concentration, -12.4% quote deviation',
    inputMint: SOLANA_ADDRESSES.WSOL_MINT,
    outputMint: RUGX_MINT,
    inputAmount: 25,
    quotedOutputAmount: 84290,
    expectedVerdict: 'BLOCK',
  },
] as const;

export interface TokenPresetDefinition {
  mint: string;
  symbol: string;
  name: string;
  note: string;
}

export const DUE_DILIGENCE_PRESETS: readonly TokenPresetDefinition[] = [
  {
    mint: SOLANA_ADDRESSES.JUP_MINT,
    symbol: 'JUP',
    name: 'Jupiter',
    note: 'Large-cap Solana DEX aggregator experiencing -18.42% 24h unlock rotation',
  },
  {
    mint: RUGX_MINT,
    symbol: 'RUGX',
    name: 'RugX Synthetic Bait',
    note: 'Active mint & freeze authorities, 78.6% top-10 concentration, insider sell skew',
  },
  {
    mint: SOLANA_ADDRESSES.WIF_MINT,
    symbol: 'WIF',
    name: 'dogwifhat',
    note: 'High-beta memecoin (-22.10% 24h), renounced authorities, deep Raydium liquidity',
  },
  {
    mint: SOLANA_ADDRESSES.JTO_MINT,
    symbol: 'JTO',
    name: 'Jito',
    note: 'Solana MEV & liquid staking governance token with clean authority posture',
  },
] as const;

export function findTreasuryPresetByWalletOrId(walletOrId?: string): TreasuryPresetDefinition | undefined {
  if (!walletOrId) return TREASURY_PRESETS[0];
  return TREASURY_PRESETS.find(
    (p) => p.id === walletOrId || p.walletAddress === walletOrId || p.multisigAddress === walletOrId,
  );
}
