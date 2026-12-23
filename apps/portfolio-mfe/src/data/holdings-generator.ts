import {
  REAL_INSTRUMENT_CATALOG,
  PORTFOLIO_SEEDS,
  getPortfolioSeed,
  CORE_BASE_PRICES,
  type HoldingPosition,
  type InstrumentDefinition,
  type InstrumentSector,
  type InstrumentAssetClass,
} from '@foliolive/shared-types';

export {
  REAL_INSTRUMENT_CATALOG,
  PORTFOLIO_SEEDS,
  getPortfolioSeed,
  CORE_BASE_PRICES,
  type HoldingPosition,
  type InstrumentDefinition,
  type InstrumentSector,
  type InstrumentAssetClass,
};

// Pseudo-random number generator (Mulberry32) for determinism
function mulberry32(a: number) {
  return function () {
    let t = (a += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Generates an authentic institutional portfolio of N positions deterministically.
 * Used by the server-side portfolio engine and unit tests.
 */
export function generateHoldings(count = 500, seed = 42): HoldingPosition[] {
  const rng = mulberry32(seed);
  const holdings: HoldingPosition[] = [];
  const catalogLen = REAL_INSTRUMENT_CATALOG.length;

  let runningTotalValue = 0;

  for (let i = 0; i < count; i++) {
    const catalogIndex = i % catalogLen;
    const inst = REAL_INSTRUMENT_CATALOG[catalogIndex]!;
    const tranche = Math.floor(i / catalogLen) + 1;

    const symbol = tranche === 1 ? inst.sym : `${inst.sym}-T${String(tranche).padStart(2, '0')}`;
    const name = tranche === 1 ? inst.name : `${inst.name} (Tranche ${tranche})`;

    let qty: number;
    let markPrice: number;
    let entryPrice: number;

    if (i === 0) {
      qty = 50000;
      markPrice = inst.basePrice;
      entryPrice = 315.0;
    } else if (i === 1) {
      qty = 35000;
      markPrice = inst.basePrice;
      entryPrice = 490.0;
    } else if (i === 2) {
      qty = 80000;
      markPrice = inst.basePrice;
      entryPrice = 195.0;
    } else if (i === 3) {
      qty = 40000;
      markPrice = inst.basePrice;
      entryPrice = 300.0;
    } else if (i === 4) {
      qty = 45000;
      markPrice = inst.basePrice;
      entryPrice = 235.0;
    } else if (i === 5) {
      qty = 30000;
      markPrice = inst.basePrice;
      entryPrice = 310.0;
    } else if (i === 6) {
      qty = 12000;
      markPrice = inst.basePrice;
      entryPrice = 1180.0;
    } else if (i === 7) {
      qty = 35000;
      markPrice = inst.basePrice;
      entryPrice = 165.0;
    } else if (i === 8) {
      qty = 15000;
      markPrice = inst.basePrice;
      entryPrice = 380.0;
    } else if (i === 9) {
      qty = 25000;
      markPrice = inst.basePrice;
      entryPrice = 375.0;
    } else {
      if (inst.basePrice > 1000) {
        qty = Math.floor(500 + rng() * 1500);
      } else if (inst.basePrice > 300) {
        qty = Math.floor(1500 + rng() * 8000);
      } else if (inst.basePrice > 50) {
        qty = Math.floor(4000 + rng() * 25000);
      } else {
        qty = Math.floor(10000 + rng() * 50000);
      }

      const priceVariation = (rng() - 0.49) * 0.04;
      markPrice = +(inst.basePrice * (1 + priceVariation)).toFixed(2);

      const costOffset = (rng() - 0.46) * 0.16;
      entryPrice = +(markPrice * (1 - costOffset)).toFixed(2);
      if (entryPrice <= 0) entryPrice = +(markPrice * 0.95).toFixed(2);
    }

    const prevClose = +(markPrice * (1 - (rng() * 0.03 - 0.015))).toFixed(2);
    const dailyChange = +(markPrice - prevClose).toFixed(2);
    const dailyChangePercent = +((dailyChange / prevClose) * 100).toFixed(2);

    const marketValue = +(qty * markPrice).toFixed(2);
    const costBasis = +(qty * entryPrice).toFixed(2);
    const unrealizedPnL = +(marketValue - costBasis).toFixed(2);
    const unrealizedPnLPercent = +((unrealizedPnL / costBasis) * 100).toFixed(2);

    runningTotalValue += marketValue;

    holdings.push({
      id: `pos_${String(i + 1).padStart(5, '0')}`,
      symbol,
      name,
      sector: inst.sector,
      assetClass: inst.assetClass,
      quantity: qty,
      entryPrice,
      markPrice,
      prevClose,
      marketValue,
      unrealizedPnL,
      unrealizedPnLPercent,
      dailyChange,
      dailyChangePercent,
      weightPercent: 0,
      currency: 'USD',
      lastUpdated: new Date().toISOString(),
    });
  }

  for (const h of holdings) {
    h.weightPercent = +((h.marketValue / runningTotalValue) * 100).toFixed(3);
  }

  return holdings;
}
