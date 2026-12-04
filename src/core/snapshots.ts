import { RUGX_MINT } from './presets.ts';
import { SOLANA_ADDRESSES } from './solana-tx.ts';

interface TokenCatalogEntry {
  mint: string;
  symbol: string;
  name: string;
  decimals: number;
  coingeckoCoinId: string | null;
  priceUsd: number;
  h24ChangePct: number;
  marketCapUsd: number;
  fdvUsd: number;
  h24VolumeUsd: number;
  topPoolName: string;
  topPoolAddress: string;
  topPoolReserveUsd: number;
  topPoolVolume24hUsd: number;
  gtScore: number;
  mintAuthority: string;
  freezeAuthority: string;
  holderCount: number;
  top10Pct: number;
  isHoneypot: string;
  smartTraderNetPnlUsd: number;
  topTraders: Array<{
    address: string;
    label: string | null;
    realizedPnlUsd: string;
    unrealizedPnlUsd: string;
    totalBuyUsd: string;
    totalSellUsd: string;
    tokenBalance: string;
  }>;
}

const TOKEN_CATALOG: Record<string, TokenCatalogEntry> = {
  [SOLANA_ADDRESSES.WSOL_MINT]: {
    mint: SOLANA_ADDRESSES.WSOL_MINT,
    symbol: 'SOL',
    name: 'Wrapped SOL',
    decimals: 9,
    coingeckoCoinId: 'solana',
    priceUsd: 184.6,
    h24ChangePct: 2.15,
    marketCapUsd: 88_420_000_000,
    fdvUsd: 109_250_000_000,
    h24VolumeUsd: 3_420_000_000,
    topPoolName: 'SOL / USDC (Orca Whirlpool 0.04%)',
    topPoolAddress: 'HJPjoWUrhoZzkNfRpHuieeFk9WcZWjwy6PBjZ81ngndJ',
    topPoolReserveUsd: 118_500_000,
    topPoolVolume24hUsd: 412_000_000,
    gtScore: 98.4,
    mintAuthority: 'no',
    freezeAuthority: 'no',
    holderCount: 1_845_000,
    top10Pct: 18.4,
    isHoneypot: 'no',
    smartTraderNetPnlUsd: 4_820_000,
    topTraders: [
      {
        address: '5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1',
        label: 'Solana Liquidity Desk',
        realizedPnlUsd: '2840000.00',
        unrealizedPnlUsd: '910000.00',
        totalBuyUsd: '14200000.00',
        totalSellUsd: '17040000.00',
        tokenBalance: '34500.00',
      },
      {
        address: '9n4nbM75f5Ui33ZbPYXn59EwSgE8CGsHtAeTH5YFeJ9E',
        label: 'Institutional Market Maker',
        realizedPnlUsd: '1070000.00',
        unrealizedPnlUsd: '440000.00',
        totalBuyUsd: '8900000.00',
        totalSellUsd: '9970000.00',
        tokenBalance: '18200.00',
      },
    ],
  },
  [SOLANA_ADDRESSES.USDC_MINT]: {
    mint: SOLANA_ADDRESSES.USDC_MINT,
    symbol: 'USDC',
    name: 'USD Coin',
    decimals: 6,
    coingeckoCoinId: 'usd-coin',
    priceUsd: 1.0,
    h24ChangePct: 0.01,
    marketCapUsd: 42_150_000_000,
    fdvUsd: 42_150_000_000,
    h24VolumeUsd: 6_810_000_000,
    topPoolName: 'USDC / SOL (Raydium CLMM)',
    topPoolAddress: '58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2',
    topPoolReserveUsd: 142_000_000,
    topPoolVolume24hUsd: 520_000_000,
    gtScore: 99.1,
    mintAuthority: '2wmVCSfPxGPjrnMMn7rchp4uaeoTqN39mXFC2zhPdri9',
    freezeAuthority: '3sNse73N3K3p2G6sW3cB9X8Q2rT4yU6iO8pA1sD3fG5hJ',
    holderCount: 3_420_000,
    top10Pct: 24.1,
    isHoneypot: 'no',
    smartTraderNetPnlUsd: 185_000,
    topTraders: [
      {
        address: '6FEVkH17P9y8Q9a43G74j6S7xS73hY2tG4yK2xL1mN9p',
        label: 'Circle Reserve Router',
        realizedPnlUsd: '120000.00',
        unrealizedPnlUsd: '65000.00',
        totalBuyUsd: '25000000.00',
        totalSellUsd: '25120000.00',
        tokenBalance: '4200000.00',
      },
    ],
  },
  [SOLANA_ADDRESSES.JUP_MINT]: {
    mint: SOLANA_ADDRESSES.JUP_MINT,
    symbol: 'JUP',
    name: 'Jupiter',
    decimals: 6,
    coingeckoCoinId: 'jupiter-exchange-solana',
    priceUsd: 0.98,
    h24ChangePct: -18.42,
    marketCapUsd: 1_323_000_000,
    fdvUsd: 9_800_000_000,
    h24VolumeUsd: 284_500_000,
    topPoolName: 'JUP / USDC (Meteora DLMM)',
    topPoolAddress: '2QdhepnKRTLjjSqPL1PtKNwqrUkoLee5Gqs8bvZhRdMv',
    topPoolReserveUsd: 14_800_000,
    topPoolVolume24hUsd: 68_400_000,
    gtScore: 91.5,
    mintAuthority: 'no',
    freezeAuthority: 'no',
    holderCount: 684_200,
    top10Pct: 41.25,
    isHoneypot: 'no',
    smartTraderNetPnlUsd: -412_500,
    topTraders: [
      {
        address: '8v3JUPdesk1111111111111111111111111111111111',
        label: 'Early Unlock Seller',
        realizedPnlUsd: '1950000.00',
        unrealizedPnlUsd: '-610000.00',
        totalBuyUsd: '3200000.00',
        totalSellUsd: '5150000.00',
        tokenBalance: '450000.00',
      },
      {
        address: '4k9SolArb22222222222222222222222222222222222',
        label: 'Perp Hedge Vault',
        realizedPnlUsd: '-1140000.00',
        unrealizedPnlUsd: '-612500.00',
        totalBuyUsd: '6100000.00',
        totalSellUsd: '4960000.00',
        tokenBalance: '1120000.00',
      },
    ],
  },
  [SOLANA_ADDRESSES.WIF_MINT]: {
    mint: SOLANA_ADDRESSES.WIF_MINT,
    symbol: 'WIF',
    name: 'dogwifhat',
    decimals: 6,
    coingeckoCoinId: 'dogwifcoin',
    priceUsd: 2.18,
    h24ChangePct: -22.1,
    marketCapUsd: 2_176_000_000,
    fdvUsd: 2_176_000_000,
    h24VolumeUsd: 540_000_000,
    topPoolName: 'WIF / SOL (Raydium AMM)',
    topPoolAddress: 'EP2ib6dYdEeqD8MfE2ezHCxX3kP3K2eLKbdJy3HLc2q9',
    topPoolReserveUsd: 19_200_000,
    topPoolVolume24hUsd: 145_000_000,
    gtScore: 88.2,
    mintAuthority: 'no',
    freezeAuthority: 'no',
    holderCount: 214_500,
    top10Pct: 28.9,
    isHoneypot: 'no',
    smartTraderNetPnlUsd: -890_000,
    topTraders: [
      {
        address: '3wWIFwhale1111111111111111111111111111111111',
        label: 'High-Beta Fund',
        realizedPnlUsd: '-540000.00',
        unrealizedPnlUsd: '-350000.00',
        totalBuyUsd: '4800000.00',
        totalSellUsd: '4260000.00',
        tokenBalance: '610000.00',
      },
    ],
  },
  [SOLANA_ADDRESSES.PYTH_MINT]: {
    mint: SOLANA_ADDRESSES.PYTH_MINT,
    symbol: 'PYTH',
    name: 'Pyth Network',
    decimals: 6,
    coingeckoCoinId: 'pyth-network',
    priceUsd: 0.36,
    h24ChangePct: -4.12,
    marketCapUsd: 1_305_000_000,
    fdvUsd: 3_600_000_000,
    h24VolumeUsd: 64_200_000,
    topPoolName: 'PYTH / USDC (Orca Whirlpool)',
    topPoolAddress: '5sG9o1mK3nL5pQ7rT9vW2xY4zA6cB8dE1fG3hJ5kL7mN9',
    topPoolReserveUsd: 8_400_000,
    topPoolVolume24hUsd: 18_200_000,
    gtScore: 90.4,
    mintAuthority: 'no',
    freezeAuthority: 'no',
    holderCount: 389_000,
    top10Pct: 37.8,
    isHoneypot: 'no',
    smartTraderNetPnlUsd: 215_000,
    topTraders: [
      {
        address: '7pPythStaker11111111111111111111111111111111',
        label: 'Oracle Validator Treasury',
        realizedPnlUsd: '215000.00',
        unrealizedPnlUsd: '94000.00',
        totalBuyUsd: '1400000.00',
        totalSellUsd: '1615000.00',
        tokenBalance: '890000.00',
      },
    ],
  },
  [SOLANA_ADDRESSES.JTO_MINT]: {
    mint: SOLANA_ADDRESSES.JTO_MINT,
    symbol: 'JTO',
    name: 'Jito',
    decimals: 9,
    coingeckoCoinId: 'jito-governance-token',
    priceUsd: 3.12,
    h24ChangePct: 4.85,
    marketCapUsd: 890_000_000,
    fdvUsd: 3_120_000_000,
    h24VolumeUsd: 92_400_000,
    topPoolName: 'JTO / SOL (Orca Whirlpool)',
    topPoolAddress: 'G2FiE1yn9N9ZJx5e1E2N3P4Q5R6S7T8U9V1W2X3Y4Z5A',
    topPoolReserveUsd: 21_400_000,
    topPoolVolume24hUsd: 36_100_000,
    gtScore: 93.7,
    mintAuthority: 'no',
    freezeAuthority: 'no',
    holderCount: 162_400,
    top10Pct: 31.5,
    isHoneypot: 'no',
    smartTraderNetPnlUsd: 1_120_000,
    topTraders: [
      {
        address: '4jJitoGov11111111111111111111111111111111111',
        label: 'MEV Validator Fund',
        realizedPnlUsd: '720000.00',
        unrealizedPnlUsd: '400000.00',
        totalBuyUsd: '2100000.00',
        totalSellUsd: '2820000.00',
        tokenBalance: '340000.00',
      },
    ],
  },
  [SOLANA_ADDRESSES.RENDER_MINT]: {
    mint: SOLANA_ADDRESSES.RENDER_MINT,
    symbol: 'RENDER',
    name: 'Render',
    decimals: 8,
    coingeckoCoinId: 'render-token',
    priceUsd: 7.4,
    h24ChangePct: 1.92,
    marketCapUsd: 3_830_000_000,
    fdvUsd: 3_940_000_000,
    h24VolumeUsd: 185_000_000,
    topPoolName: 'RENDER / USDC (Raydium CLMM)',
    topPoolAddress: '8tRenPool11111111111111111111111111111111111',
    topPoolReserveUsd: 16_900_000,
    topPoolVolume24hUsd: 29_500_000,
    gtScore: 94.2,
    mintAuthority: 'no',
    freezeAuthority: 'no',
    holderCount: 141_900,
    top10Pct: 26.4,
    isHoneypot: 'no',
    smartTraderNetPnlUsd: 640_000,
    topTraders: [
      {
        address: '9rRenderNode11111111111111111111111111111111',
        label: 'Compute GPU Syndicate',
        realizedPnlUsd: '410000.00',
        unrealizedPnlUsd: '230000.00',
        totalBuyUsd: '1900000.00',
        totalSellUsd: '2310000.00',
        tokenBalance: '125000.00',
      },
    ],
  },
  [RUGX_MINT]: {
    mint: RUGX_MINT,
    symbol: 'RUGX',
    name: 'RugX Synthetic Bait',
    decimals: 6,
    coingeckoCoinId: null,
    priceUsd: 0.048,
    h24ChangePct: 142.5,
    marketCapUsd: 4_800_000,
    fdvUsd: 48_000_000,
    h24VolumeUsd: 390_000,
    topPoolName: 'RUGX / SOL (Unverified Micro-Pool)',
    topPoolAddress: '9zThinPool1111111111111111111111111111111111',
    topPoolReserveUsd: 145_000,
    topPoolVolume24hUsd: 390_000,
    gtScore: 31.4,
    mintAuthority: '5MintAuth999ActiveDeployerKey11111111111111',
    freezeAuthority: '8FreezeAuth777ActiveBlacklistKey11111111111',
    holderCount: 1_240,
    top10Pct: 78.6,
    isHoneypot: 'suspected',
    smartTraderNetPnlUsd: -182_000,
    topTraders: [
      {
        address: '5MintAuth999ActiveDeployerKey11111111111111',
        label: 'Deployer Cluster #1',
        realizedPnlUsd: '318000.00',
        unrealizedPnlUsd: '412000.00',
        totalBuyUsd: '12000.00',
        totalSellUsd: '330000.00',
        tokenBalance: '8580000.00',
      },
      {
        address: '3ExitLiqVictim22222222222222222222222222222',
        label: 'Retail Chase Wallet',
        realizedPnlUsd: '-260000.00',
        unrealizedPnlUsd: '-240000.00',
        totalBuyUsd: '420000.00',
        totalSellUsd: '160000.00',
        tokenBalance: '210000.00',
      },
    ],
  },
};

interface WalletSeedHolding {
  mint: string;
  balance: number;
  realizedPnlUsd: number;
  unrealizedPnlUsd: number;
}

const WALLET_PORTFOLIOS: Record<string, WalletSeedHolding[]> = {
  // Preset 1: Solana Ecosystem DAO Treasury ($2,450,000)
  '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU': [
    {
      mint: SOLANA_ADDRESSES.JUP_MINT,
      balance: 1_173_469.387755,
      realizedPnlUsd: 142_500,
      unrealizedPnlUsd: -259_400,
    },
    {
      mint: SOLANA_ADDRESSES.WSOL_MINT,
      balance: 3_683.640303,
      realizedPnlUsd: 88_200,
      unrealizedPnlUsd: 194_600,
    },
    {
      mint: SOLANA_ADDRESSES.USDC_MINT,
      balance: 310_000,
      realizedPnlUsd: 0,
      unrealizedPnlUsd: 0,
    },
    {
      mint: SOLANA_ADDRESSES.WIF_MINT,
      balance: 100_917.431193,
      realizedPnlUsd: 44_000,
      unrealizedPnlUsd: -62_300,
    },
    {
      mint: SOLANA_ADDRESSES.PYTH_MINT,
      balance: 250_000,
      realizedPnlUsd: 12_100,
      unrealizedPnlUsd: -8_400,
    },
  ],
  // Preset 2: DeFi Startup Treasury with RUGX active authority & thin pool ($890,000)
  '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM': [
    {
      mint: SOLANA_ADDRESSES.USDC_MINT,
      balance: 420_000,
      realizedPnlUsd: 0,
      unrealizedPnlUsd: 0,
    },
    {
      mint: SOLANA_ADDRESSES.WSOL_MINT,
      balance: 1_570.964247,
      realizedPnlUsd: 35_400,
      unrealizedPnlUsd: 64_100,
    },
    {
      mint: RUGX_MINT,
      balance: 3_750_000,
      realizedPnlUsd: 0,
      unrealizedPnlUsd: 106_000,
    },
  ],
  // Preset 3: Fortress Foundation Treasury ($4,120,000, COMPLIANT)
  H7FNemTB3vabu92qQWBSmrXHCLdpGewNYPFDXatmEFqY: [
    {
      mint: SOLANA_ADDRESSES.USDC_MINT,
      balance: 1_950_000,
      realizedPnlUsd: 0,
      unrealizedPnlUsd: 0,
    },
    {
      mint: SOLANA_ADDRESSES.WSOL_MINT,
      balance: 6_717.226436,
      realizedPnlUsd: 310_000,
      unrealizedPnlUsd: 420_000,
    },
    {
      mint: SOLANA_ADDRESSES.JTO_MINT,
      balance: 163_461.538462,
      realizedPnlUsd: 92_000,
      unrealizedPnlUsd: 145_000,
    },
    {
      mint: SOLANA_ADDRESSES.RENDER_MINT,
      balance: 56_756.756757,
      realizedPnlUsd: 64_000,
      unrealizedPnlUsd: 118_000,
    },
  ],
};

function deterministicHashInt(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function getTokenCatalogEntry(mint: string): TokenCatalogEntry {
  const known = TOKEN_CATALOG[mint];
  if (known) return known;
  const seed = deterministicHashInt(mint);
  const price = Number(((seed % 850) / 100 + 0.15).toFixed(4));
  const change = Number((((seed % 4000) - 2000) / 100).toFixed(2));
  const reserve = 450_000 + (seed % 3_500_000);
  const shortSym = `TOK${mint.slice(0, 3).toUpperCase()}`;
  return {
    mint,
    symbol: shortSym,
    name: `Solana Asset ${mint.slice(0, 6)}`,
    decimals: 6,
    coingeckoCoinId: null,
    priceUsd: price,
    h24ChangePct: change,
    marketCapUsd: reserve * 8,
    fdvUsd: reserve * 12,
    h24VolumeUsd: reserve * 0.45,
    topPoolName: `${shortSym} / USDC (Raydium)`,
    topPoolAddress: `${mint.slice(0, 8)}Pool11111111111111111111111111111111`,
    topPoolReserveUsd: reserve,
    topPoolVolume24hUsd: reserve * 0.4,
    gtScore: 68.5,
    mintAuthority: 'no',
    freezeAuthority: 'no',
    holderCount: 4_850 + (seed % 15_000),
    top10Pct: Number((28 + (seed % 25)).toFixed(2)),
    isHoneypot: 'no',
    smartTraderNetPnlUsd: 24_000,
    topTraders: [
      {
        address: `${mint.slice(0, 6)}Trader111111111111111111111111111111`,
        label: 'Active Liquidity Wallet',
        realizedPnlUsd: '24000.00',
        unrealizedPnlUsd: '8500.00',
        totalBuyUsd: '185000.00',
        totalSellUsd: '209000.00',
        tokenBalance: '12500.00',
      },
    ],
  };
}

function getPortfolioForAddress(walletAddress: string): WalletSeedHolding[] {
  const known = WALLET_PORTFOLIOS[walletAddress];
  if (known) return known;
  const seed = deterministicHashInt(walletAddress);
  const solBal = 800 + (seed % 1900);
  const usdcBal = 140_000 + (seed % 260_000);
  const jupBal = 180_000 + (seed % 420_000);
  return [
    {
      mint: SOLANA_ADDRESSES.WSOL_MINT,
      balance: solBal,
      realizedPnlUsd: 28_500,
      unrealizedPnlUsd: 42_100,
    },
    {
      mint: SOLANA_ADDRESSES.JUP_MINT,
      balance: jupBal,
      realizedPnlUsd: 19_400,
      unrealizedPnlUsd: -44_800,
    },
    {
      mint: SOLANA_ADDRESSES.USDC_MINT,
      balance: usdcBal,
      realizedPnlUsd: 0,
      unrealizedPnlUsd: 0,
    },
  ];
}

export function buildSnapshotPayload(endpointPathWithQuery: string): Record<string, unknown> | unknown[] {
  const [pathOnly, rawQuery = ''] = endpointPathWithQuery.split('?');
  const snapshotTime = '2026-12-04T11:00:00Z';

  // 1. /onchain/wallets/{address}/balances
  const balancesMatch = pathOnly.match(/^\/onchain\/wallets\/([^/]+)\/balances$/);
  if (balancesMatch) {
    const walletAddress = balancesMatch[1];
    const items = getPortfolioForAddress(walletAddress);
    let totalValue = 0;
    const balances = items.map((item) => {
      const cat = getTokenCatalogEntry(item.mint);
      const valueUsd = Number((item.balance * cat.priceUsd).toFixed(2));
      totalValue += valueUsd;
      const rawPow = 10 ** cat.decimals;
      return {
        network: 'solana',
        address: cat.mint,
        token_type: cat.mint === SOLANA_ADDRESSES.WSOL_MINT ? 'native' : 'spl',
        name: cat.name,
        symbol: cat.symbol,
        decimals: cat.decimals,
        coingecko_coin_id: cat.coingeckoCoinId,
        balance_raw: String(Math.round(item.balance * rawPow)),
        balance: item.balance.toFixed(6),
        price_usd: cat.priceUsd.toFixed(4),
        value_usd: valueUsd.toFixed(2),
        h24_price_change_percentage: cat.h24ChangePct.toFixed(2),
        total_reserve_in_usd: cat.topPoolReserveUsd.toFixed(2),
      };
    });

    return {
      data: {
        id: walletAddress,
        type: 'wallet_balances',
        attributes: {
          wallet_address: walletAddress,
          total_value_usd: totalValue.toFixed(2),
          total_holdings: balances.length,
          networks: [
            {
              network: 'solana',
              value_usd: totalValue.toFixed(2),
              holdings: balances.length,
              last_updated_at: snapshotTime,
            },
          ],
          balances,
        },
      },
    };
  }

  // 2. /onchain/wallets/{address}/pnl
  const pnlMatch = pathOnly.match(/^\/onchain\/wallets\/([^/]+)\/pnl$/);
  if (pnlMatch) {
    const walletAddress = pnlMatch[1];
    const items = getPortfolioForAddress(walletAddress);
    let totalRealized = 0;
    let totalUnrealized = 0;
    const tokenPnl = items.map((item) => {
      const cat = getTokenCatalogEntry(item.mint);
      totalRealized += item.realizedPnlUsd;
      totalUnrealized += item.unrealizedPnlUsd;
      const currentVal = item.balance * cat.priceUsd;
      const buyUsd = Math.max(0, currentVal - item.unrealizedPnlUsd);
      const sellUsd = Math.max(0, item.realizedPnlUsd * 1.8);
      return {
        network: 'solana',
        address: cat.mint,
        symbol: cat.symbol,
        name: cat.name,
        realized_pnl_usd: item.realizedPnlUsd.toFixed(2),
        unrealized_pnl_usd: item.unrealizedPnlUsd.toFixed(2),
        total_buy_usd: buyUsd.toFixed(2),
        total_sell_usd: sellUsd.toFixed(2),
        buy_transactions_count: 8,
        sell_transactions_count: 3,
        avg_buy_price_usd: (cat.priceUsd * 0.94).toFixed(4),
        avg_sell_price_usd: (cat.priceUsd * 1.08).toFixed(4),
      };
    });

    return {
      data: {
        id: walletAddress,
        type: 'wallet_pnl',
        attributes: {
          wallet_address: walletAddress,
          total_realized_pnl_usd: totalRealized.toFixed(2),
          total_unrealized_pnl_usd: totalUnrealized.toFixed(2),
          networks: [
            {
              network: 'solana',
              realized_pnl_usd: totalRealized.toFixed(2),
              unrealized_pnl_usd: totalUnrealized.toFixed(2),
            },
          ],
          token_pnl: tokenPnl,
        },
      },
    };
  }

  // 3. /onchain/networks/solana/tokens/{address}/info
  const infoMatch = pathOnly.match(/^\/onchain\/networks\/solana\/tokens\/([^/]+)\/info$/);
  if (infoMatch) {
    const cat = getTokenCatalogEntry(infoMatch[1]);
    return {
      data: {
        id: `solana_${cat.mint}`,
        type: 'token',
        attributes: {
          address: cat.mint,
          name: cat.name,
          symbol: cat.symbol,
          decimals: cat.decimals,
          coingecko_coin_id: cat.coingeckoCoinId,
          gt_score: cat.gtScore,
          gt_score_details: {
            pool: cat.topPoolReserveUsd > 5_000_000 ? 94.2 : 34.5,
            transaction: 88.0,
            creation: 100.0,
            info: cat.coingeckoCoinId ? 100.0 : 40.0,
            holders: Number((100 - cat.top10Pct).toFixed(2)),
          },
          gt_verified: cat.gtScore >= 70,
          holders: {
            count: cat.holderCount,
            distribution_percentage: {
              top_10: cat.top10Pct.toFixed(2),
              '11_20': '8.40',
              '21_40': '9.15',
              rest: (100 - cat.top10Pct - 17.55).toFixed(2),
            },
            last_updated: snapshotTime,
          },
          mint_authority: cat.mintAuthority,
          freeze_authority: cat.freezeAuthority,
          is_honeypot: cat.isHoneypot,
          is_nsfw: false,
        },
      },
    };
  }

  // 4. /onchain/networks/solana/tokens/{address}/top_holders
  const holdersMatch = pathOnly.match(/^\/onchain\/networks\/solana\/tokens\/([^/]+)\/top_holders$/);
  if (holdersMatch) {
    const cat = getTokenCatalogEntry(holdersMatch[1]);
    const top1Share = Number((cat.top10Pct * 0.36).toFixed(2));
    const top2Share = Number((cat.top10Pct * 0.24).toFixed(2));
    const top3Share = Number((cat.top10Pct * 0.18).toFixed(2));
    return {
      data: {
        id: cat.mint,
        type: 'top_holders',
        attributes: {
          last_updated_at: snapshotTime,
          holders: [
            {
              rank: 1,
              address: cat.topPoolAddress,
              label: `${cat.symbol} Primary Liquidity Pool`,
              balance: '18500000',
              percentage: top1Share.toFixed(2),
              value_usd: ((cat.fdvUsd * top1Share) / 100).toFixed(2),
            },
            {
              rank: 2,
              address: `${cat.mint.slice(0, 6)}VaultCustody222222222222222222222`,
              label: cat.mintAuthority === 'no' ? 'Ecosystem Vesting Vault' : 'Deployer Treasury Cluster',
              balance: '12400000',
              percentage: top2Share.toFixed(2),
              value_usd: ((cat.fdvUsd * top2Share) / 100).toFixed(2),
            },
            {
              rank: 3,
              address: `${cat.mint.slice(0, 6)}WhaleWallet333333333333333333333`,
              label: null,
              balance: '9100000',
              percentage: top3Share.toFixed(2),
              value_usd: ((cat.fdvUsd * top3Share) / 100).toFixed(2),
            },
          ],
        },
      },
    };
  }

  // 5. /onchain/networks/solana/tokens/{address}/top_traders
  const tradersMatch = pathOnly.match(/^\/onchain\/networks\/solana\/tokens\/([^/]+)\/top_traders$/);
  if (tradersMatch) {
    const cat = getTokenCatalogEntry(tradersMatch[1]);
    return {
      data: {
        id: cat.mint,
        type: 'top_traders',
        attributes: {
          traders: cat.topTraders.map((t) => ({
            address: t.address,
            name: t.label,
            label: t.label,
            type: 'wallet',
            realized_pnl_usd: t.realizedPnlUsd,
            unrealized_pnl_usd: t.unrealizedPnlUsd,
            total_buy_usd: t.totalBuyUsd,
            total_sell_usd: t.totalSellUsd,
            token_balance: t.tokenBalance,
          })),
        },
      },
    };
  }

  // 6. /onchain/networks/solana/tokens/{address} (with ?include=top_pools)
  const tokenPoolsMatch = pathOnly.match(/^\/onchain\/networks\/solana\/tokens\/([^/]+)$/);
  if (tokenPoolsMatch) {
    const cat = getTokenCatalogEntry(tokenPoolsMatch[1]);
    const poolId = `solana_${cat.topPoolAddress}`;
    const secondaryPoolId = `solana_${cat.mint.slice(0, 8)}AltPool222222222222222222222222`;
    return {
      data: {
        id: `solana_${cat.mint}`,
        type: 'token',
        attributes: {
          address: cat.mint,
          name: cat.name,
          symbol: cat.symbol,
          decimals: cat.decimals,
          coingecko_coin_id: cat.coingeckoCoinId,
          price_usd: cat.priceUsd.toFixed(4),
          fdv_usd: cat.fdvUsd.toFixed(2),
          market_cap_usd: cat.marketCapUsd.toFixed(2),
          h24_volume_usd: cat.h24VolumeUsd.toFixed(2),
          total_reserve_in_usd: (cat.topPoolReserveUsd * 1.25).toFixed(2),
        },
        relationships: {
          top_pools: {
            data: [
              { id: poolId, type: 'pool' },
              { id: secondaryPoolId, type: 'pool' },
            ],
          },
        },
      },
      included: rawQuery.includes('top_pools') || !rawQuery
        ? [
            {
              id: poolId,
              type: 'pool',
              attributes: {
                address: cat.topPoolAddress,
                name: cat.topPoolName,
                base_token_price_usd: cat.priceUsd.toFixed(4),
                quote_token_price_usd: '1.0000',
                pool_created_at: '2024-03-14T08:30:00Z',
                fdv_usd: cat.fdvUsd.toFixed(2),
                reserve_in_usd: cat.topPoolReserveUsd.toFixed(2),
                volume_usd: {
                  h24: cat.topPoolVolume24hUsd.toFixed(2),
                },
              },
            },
            {
              id: secondaryPoolId,
              type: 'pool',
              attributes: {
                address: `${cat.mint.slice(0, 8)}AltPool222222222222222222222222`,
                name: `${cat.symbol} / SOL (Secondary Pool)`,
                base_token_price_usd: cat.priceUsd.toFixed(4),
                quote_token_price_usd: '184.6000',
                pool_created_at: '2024-06-21T14:15:00Z',
                fdv_usd: cat.fdvUsd.toFixed(2),
                reserve_in_usd: (cat.topPoolReserveUsd * 0.25).toFixed(2),
                volume_usd: {
                  h24: (cat.topPoolVolume24hUsd * 0.2).toFixed(2),
                },
              },
            },
          ]
        : [],
    };
  }

  // 7. /onchain/simple/networks/solana/token_price/{addresses}
  const simpleMatch = pathOnly.match(/^\/onchain\/simple\/networks\/solana\/token_price\/([^/]+)$/);
  if (simpleMatch) {
    const addresses = simpleMatch[1].split(',').map((a) => a.trim()).filter(Boolean);
    const tokenPrices: Record<string, string> = {};
    const marketCapUsd: Record<string, string> = {};
    const h24VolumeUsd: Record<string, string> = {};
    const h24ChangePct: Record<string, string> = {};
    const totalReserveUsd: Record<string, string> = {};

    for (const addr of addresses) {
      const cat = getTokenCatalogEntry(addr);
      tokenPrices[addr] = cat.priceUsd.toFixed(4);
      marketCapUsd[addr] = cat.marketCapUsd.toFixed(2);
      h24VolumeUsd[addr] = cat.h24VolumeUsd.toFixed(2);
      h24ChangePct[addr] = cat.h24ChangePct.toFixed(2);
      totalReserveUsd[addr] = cat.topPoolReserveUsd.toFixed(2);
    }

    return {
      data: {
        id: 'solana_simple_price_snapshot',
        type: 'simple_token_price',
        attributes: {
          token_prices: tokenPrices,
          market_cap_usd: marketCapUsd,
          h24_volume_usd: h24VolumeUsd,
          h24_price_change_percentage: h24ChangePct,
          total_reserve_in_usd: totalReserveUsd,
        },
      },
    };
  }

  // 8. /coins/top_gainers_losers
  if (pathOnly === '/coins/top_gainers_losers') {
    return {
      top_gainers: [
        {
          id: 'jito-governance-token',
          symbol: 'jto',
          name: 'Jito',
          usd: 3.12,
          usd_24h_vol: 92_400_000,
          usd_24h_change: 4.85,
        },
        {
          id: 'solana',
          symbol: 'sol',
          name: 'Solana',
          usd: 184.6,
          usd_24h_vol: 3_420_000_000,
          usd_24h_change: 2.15,
        },
      ],
      top_losers: [
        {
          id: 'dogwifcoin',
          symbol: 'wif',
          name: 'dogwifhat',
          usd: 2.18,
          usd_24h_vol: 540_000_000,
          usd_24h_change: -22.1,
        },
        {
          id: 'jupiter-exchange-solana',
          symbol: 'jup',
          name: 'Jupiter',
          usd: 0.98,
          usd_24h_vol: 284_500_000,
          usd_24h_change: -18.42,
        },
      ],
    };
  }

  // 9. /insights
  if (pathOnly === '/insights') {
    return [
      {
        title: 'Jupiter (JUP) Faces DAO Vesting Unlock & Liquidity Rotation Pressure',
        description:
          'Solana DEX aggregator JUP declined 18.42% over 24h following scheduled ecosystem incentive emissions and concentrated whale profit-taking into USDC.',
        related_coin_ids: ['jupiter-exchange-solana', 'solana'],
        posted_at: '2026-12-04T09:15:00Z',
      },
      {
        title: 'Solana High-Beta Memecoin Basket Retraces Amid Leverage Flush',
        description:
          'Open-interest unwinds across dogwifhat (WIF) drove a 22.10% 24h drawdown while Raydium pool reserves stayed liquid at $19.2M.',
        related_coin_ids: ['dogwifcoin'],
        posted_at: '2026-12-04T08:40:00Z',
      },
    ];
  }

  // 10. /news
  if (pathOnly === '/news') {
    return {
      data: [
        {
          title: 'Jupiter Token Unlocks Weigh on JUP Spot Liquidity as DAOs Rebalance Into USDC',
          description:
            'Treasury managers on Solana accelerated Squads multisig USDC allocations after JUP slid 18.42% during the 24-hour trading window.',
          url: 'https://www.coingecko.com/en/news',
          news_site: 'CoinGecko Market Wire',
          posted_at: '2026-12-04T10:05:00Z',
          related_coin_ids: ['jupiter-exchange-solana'],
        },
        {
          title: 'dogwifhat (WIF) Slips 22.1% as Perp Funding Resets Across Solana Venues',
          description:
            'Spot volatility in WIF triggered automated risk-desk trims across ecosystem treasuries.',
          url: 'https://www.coingecko.com/en/news',
          news_site: 'CoinGecko Market Wire',
          posted_at: '2026-12-04T07:50:00Z',
          related_coin_ids: ['dogwifcoin'],
        },
        {
          title: 'Security Alert: Unverified SPL Launches With Active Freeze Authorities Draw Scrutiny',
          description:
            'Analysts warn against thin-pool Solana tokens retaining both Mint and Freeze authorities.',
          url: 'https://www.coingecko.com/en/news',
          news_site: 'CoinGecko Research Desk',
          posted_at: '2026-12-04T06:30:00Z',
          related_coin_ids: [],
        },
      ],
    };
  }

  return { data: null, error: `No snapshot defined for ${endpointPathWithQuery}` };
}
