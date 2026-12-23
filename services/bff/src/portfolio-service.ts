import {
  REAL_INSTRUMENT_CATALOG,
  getPortfolioSeed,
  type HoldingPosition,
  type InstrumentSector,
  type InstrumentAssetClass,
} from '@foliolive/shared-types';
import type { MarketSimulator } from './simulator';
import type { RealtimeEngine } from './realtime-engine';

function mulberry32(a: number) {
  return function () {
    let t = (a += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface PnLPoint {
  dateStr: string;
  cumulativePnL: number;
  dailyPnL: number;
  totalAUM: number;
}

export interface ExposureItem {
  name: string;
  portfolioWeight: number;
  benchmarkWeight: number;
  limitCap: number;
  patternId: string;
  color: string;
}

export interface RiskAnalyticsResponse {
  portfolioId: string;
  portfolioAUM: number;
  cashBalance: number;
  marketValue: number;
  parametricVaR95: number;
  historicalVaR99: number;
  expectedShortfall95: number;
  portfolioBeta: number;
  sharpeRatio: number;
  sortinoRatio: number;
  annualizedVolatility: number;
  sectorExposures: ExposureItem[];
  assetClassExposures: ExposureItem[];
  topHoldings: Array<{ symbol: string; name: string; weight: number }>;
  correlation: {
    sectors: string[];
    matrix: number[][];
  };
  varHistory: Array<{
    dateStr: string;
    dailyReturnPercent: number;
    var95Percent: number;
    var99Percent: number;
    isBreach95: boolean;
    isBreach99: boolean;
  }>;
  stressScenarios: Array<{
    name: string;
    magnitude: string;
    impact: string;
    risk: 'CRITICAL' | 'HIGH' | 'MODERATE';
    badgeVariant: 'destructive' | 'warning' | 'outline';
    desc: string;
  }>;
  updatedAt: string;
}

export interface AlertFeedItem {
  id: string;
  title: string;
  message: string;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  portfolioId: string;
  currentValue: number;
  thresholdValue: number;
  unit: string;
  triggeredAt: string;
  acknowledged: boolean;
  acknowledgedBy?: string;
  acknowledgedAt?: string;
}

export interface RiskLimitRule {
  id: string;
  portfolioId: string;
  name: string;
  type: 'MAX_SECTOR_EXPOSURE' | 'MAX_ASSET_CONCENTRATION' | 'VAR_95_THRESHOLD' | 'MAX_DRAWDOWN';
  target: string;
  threshold: number;
  unit: string;
  currentValue: number;
  status: 'NORMAL' | 'NEAR_THRESHOLD' | 'BREACHED';
}

export interface AuditRecord {
  id: string;
  portfolioId: string;
  policyName: string;
  triggeredAt: string;
  resolvedAt: string;
  peakValue: string;
  limitThreshold: string;
  outcome: 'RECOVERED_NATURAL' | 'ACKNOWLEDGED_PM' | 'PORTFOLIO_REBALANCED';
}

const SECTOR_META: Record<
  string,
  { label: string; benchmark: number; cap: number; patternId: string; color: string }
> = {
  TECHNOLOGY: {
    label: 'Technology',
    benchmark: 28.5,
    cap: 40.0,
    patternId: 'pat-stripes',
    color: '#3b82f6',
  },
  FINANCIALS: {
    label: 'Financials',
    benchmark: 14.2,
    cap: 25.0,
    patternId: 'pat-dots',
    color: '#10b981',
  },
  HEALTHCARE: {
    label: 'Healthcare',
    benchmark: 12.8,
    cap: 20.0,
    patternId: 'pat-cross',
    color: '#8b5cf6',
  },
  CONSUMER_DISCRETIONARY: {
    label: 'Cons. Disc.',
    benchmark: 10.5,
    cap: 20.0,
    patternId: 'pat-diag',
    color: '#f59e0b',
  },
  CONSUMER_STAPLES: {
    label: 'Cons. Staples',
    benchmark: 6.5,
    cap: 15.0,
    patternId: 'pat-waves',
    color: '#ec4899',
  },
  ENERGY: {
    label: 'Energy',
    benchmark: 6.2,
    cap: 15.0,
    patternId: 'pat-grid',
    color: '#06b6d4',
  },
  INDUSTRIALS: {
    label: 'Industrials',
    benchmark: 8.8,
    cap: 15.0,
    patternId: 'pat-vert',
    color: '#f97316',
  },
  UTILITIES: {
    label: 'Utilities',
    benchmark: 3.5,
    cap: 10.0,
    patternId: 'pat-checker',
    color: '#14b8a6',
  },
  MATERIALS: {
    label: 'Materials',
    benchmark: 2.8,
    cap: 10.0,
    patternId: 'pat-dots',
    color: '#6366f1',
  },
  REAL_ESTATE: {
    label: 'Real Estate',
    benchmark: 2.4,
    cap: 10.0,
    patternId: 'pat-diag',
    color: '#eab308',
  },
};

const ASSET_CLASS_META: Record<
  InstrumentAssetClass,
  { label: string; benchmark: number; cap: number; patternId: string; color: string }
> = {
  EQUITY: {
    label: 'Equities',
    benchmark: 75.0,
    cap: 85.0,
    patternId: 'pat-stripes',
    color: '#3b82f6',
  },
  FIXED_INCOME: {
    label: 'Fixed Income',
    benchmark: 20.0,
    cap: 30.0,
    patternId: 'pat-dots',
    color: '#10b981',
  },
  COMMODITY: {
    label: 'Commodities',
    benchmark: 3.0,
    cap: 10.0,
    patternId: 'pat-cross',
    color: '#f59e0b',
  },
  DERIVATIVE: {
    label: 'Derivatives',
    benchmark: 2.0,
    cap: 10.0,
    patternId: 'pat-diag',
    color: '#8b5cf6',
  },
};

const CORRELATION_SECTORS = ['TECH', 'FIN', 'HC', 'CD', 'ENR', 'IND', 'UTIL'];
const BASE_CORRELATION_MATRIX = [
  [1.0, 0.58, 0.42, 0.72, 0.15, 0.65, 0.08],
  [0.58, 1.0, 0.48, 0.62, 0.45, 0.74, 0.28],
  [0.42, 0.48, 1.0, 0.38, 0.12, 0.52, 0.44],
  [0.72, 0.62, 0.38, 1.0, 0.22, 0.68, 0.14],
  [0.15, 0.45, 0.12, 0.22, 1.0, 0.55, 0.32],
  [0.65, 0.74, 0.52, 0.68, 0.55, 1.0, 0.35],
  [0.08, 0.28, 0.44, 0.14, 0.32, 0.35, 1.0],
];

const CORE_CANONICAL_LOTS: Record<number, { qty: number; entry: number }> = {
  0: { qty: 50000, entry: 315.0 }, // AAPL
  1: { qty: 35000, entry: 490.0 }, // MSFT
  2: { qty: 80000, entry: 195.0 }, // NVDA
  3: { qty: 40000, entry: 300.0 }, // GOOGL
  4: { qty: 45000, entry: 235.0 }, // AMZN
  5: { qty: 30000, entry: 310.0 }, // JPM
  6: { qty: 12000, entry: 1180.0 }, // LLY
  7: { qty: 35000, entry: 165.0 }, // XOM
  8: { qty: 15000, entry: 380.0 }, // UNH
  9: { qty: 25000, entry: 375.0 }, // V
};

function formatCurrency(val: number): string {
  const abs = Math.abs(Math.round(val)).toLocaleString('en-US');
  return val < 0 ? `-$${abs}` : `$${abs}`;
}

export class DynamicPortfolioService {
  private simulator: MarketSimulator;
  private realtimeEngine: RealtimeEngine;
  private rules: Map<string, RiskLimitRule> = new Map();
  private alerts: Map<string, AlertFeedItem> = new Map();
  private auditLogs: AuditRecord[] = [];

  constructor(simulator: MarketSimulator, realtimeEngine: RealtimeEngine) {
    this.simulator = simulator;
    this.realtimeEngine = realtimeEngine;
    this.initializeRulesAndAlerts();
    this.hookLiveAlerts();
  }

  private initializeRulesAndAlerts(): void {
    const initialRules: Omit<RiskLimitRule, 'currentValue' | 'status'>[] = [
      {
        id: 'lim_01',
        portfolioId: 'port_global_alpha_01',
        name: 'Tech Sector Exposure Cap',
        type: 'MAX_SECTOR_EXPOSURE',
        target: 'TECHNOLOGY',
        threshold: 40.0,
        unit: '%',
      },
      {
        id: 'lim_02',
        portfolioId: 'port_global_alpha_01',
        name: 'Single Asset Concentration Limit',
        type: 'MAX_ASSET_CONCENTRATION',
        target: 'SINGLE_ASSET',
        threshold: 15.0,
        unit: '%',
      },
      {
        id: 'lim_03',
        portfolioId: 'port_global_alpha_01',
        name: 'Parametric VaR 95% Ceiling',
        type: 'VAR_95_THRESHOLD',
        target: 'PORTFOLIO_VAR',
        threshold: 35_000_000,
        unit: '$',
      },
      {
        id: 'lim_04',
        portfolioId: 'port_global_alpha_01',
        name: 'Max Daily Drawdown Stop',
        type: 'MAX_DRAWDOWN',
        target: 'PORTFOLIO_DRAWDOWN',
        threshold: 3.5,
        unit: '%',
      },
    ];

    for (const r of initialRules) {
      this.rules.set(r.id, { ...r, currentValue: 0, status: 'NORMAL' });
    }

    // Seed initial dynamic surveillance alerts evaluated from live portfolio state
    const risk = this.getRiskAnalytics('port_global_alpha_01');
    const techExposure =
      risk.sectorExposures.find((s) => s.name === 'Technology')?.portfolioWeight ?? 0;
    const topAsset = risk.topHoldings[0];

    this.alerts.set('alt_01', {
      id: 'alt_01',
      title: 'VaR 95% Ceiling Monitor',
      message: `Parametric VaR reached ${formatCurrency(risk.parametricVaR95)} on ${formatCurrency(risk.portfolioAUM)} AUM`,
      severity: 'WARNING',
      portfolioId: 'port_global_alpha_01',
      currentValue: risk.parametricVaR95,
      thresholdValue: 35_000_000,
      unit: '$',
      triggeredAt: '4 mins ago',
      acknowledged: false,
    });

    this.alerts.set('alt_02', {
      id: 'alt_02',
      title: 'Single Asset Concentration Monitor',
      message: `${topAsset?.symbol ?? 'MSFT'} allocation is ${(topAsset?.weight ?? 0).toFixed(2)}% vs 15.0% mandate cap`,
      severity: 'INFO',
      portfolioId: 'port_global_alpha_01',
      currentValue: Number((topAsset?.weight ?? 0).toFixed(2)),
      thresholdValue: 15.0,
      unit: '%',
      triggeredAt: '18 mins ago',
      acknowledged: false,
    });

    this.alerts.set('alt_03', {
      id: 'alt_03',
      title: 'Tech Sector Exposure Summary',
      message: `Technology sector allocation is ${techExposure.toFixed(1)}% (policy cap 40.0%)`,
      severity: 'INFO',
      portfolioId: 'port_global_alpha_01',
      currentValue: Number(techExposure.toFixed(1)),
      thresholdValue: 40.0,
      unit: '%',
      triggeredAt: '1 hour ago',
      acknowledged: true,
      acknowledgedBy: 'Lead PM',
      acknowledgedAt: new Date(Date.now() - 3600_000).toISOString(),
    });

    this.auditLogs = [
      {
        id: 'aud_01',
        portfolioId: 'port_global_alpha_01',
        policyName: 'Tech Sector Exposure Cap',
        triggeredAt: '2026-10-14 09:42:15',
        resolvedAt: '2026-10-14 10:15:30',
        peakValue: '40.8%',
        limitThreshold: '40.0%',
        outcome: 'PORTFOLIO_REBALANCED',
      },
      {
        id: 'aud_02',
        portfolioId: 'port_global_alpha_01',
        policyName: `${topAsset?.symbol ?? 'MSFT'} Single Asset Cap`,
        triggeredAt: '2026-10-14 11:05:00',
        resolvedAt: '2026-10-14 11:35:12',
        peakValue: '15.4%',
        limitThreshold: '15.0%',
        outcome: 'ACKNOWLEDGED_PM',
      },
      {
        id: 'aud_03',
        portfolioId: 'port_macro_hedge_02',
        policyName: 'Max Daily Drawdown Stop',
        triggeredAt: '2026-10-13 14:22:10',
        resolvedAt: '2026-10-13 15:45:00',
        peakValue: '-3.8%',
        limitThreshold: '-3.5%',
        outcome: 'RECOVERED_NATURAL',
      },
      {
        id: 'aud_04',
        portfolioId: 'port_tech_growth_03',
        policyName: 'Parametric VaR 95% Ceiling',
        triggeredAt: '2026-10-12 10:10:45',
        resolvedAt: '2026-10-12 12:00:20',
        peakValue: '$1,250,000',
        limitThreshold: '$1,200,000',
        outcome: 'ACKNOWLEDGED_PM',
      },
    ];
  }

  private hookLiveAlerts(): void {
    this.realtimeEngine.onAlertFired((alert) => {
      if (this.alerts.has(alert.id)) return;
      this.alerts.set(alert.id, {
        id: alert.id,
        title: alert.title,
        message: alert.message,
        severity: alert.severity,
        portfolioId: alert.portfolioId,
        currentValue: alert.currentValue,
        thresholdValue: alert.thresholdValue,
        unit: alert.unit || '%',
        triggeredAt: 'Just now',
        acknowledged: false,
      });
    });

    this.realtimeEngine.onAlertCleared((cleared) => {
      const existing = this.alerts.get(cleared.alertId);
      if (existing) {
        existing.acknowledged = true;
        existing.acknowledgedBy = 'System Clear';
        existing.acknowledgedAt = cleared.clearedAt;
        this.auditLogs.unshift({
          id: `aud_${Date.now()}`,
          portfolioId: cleared.portfolioId,
          policyName: existing.title,
          triggeredAt: existing.triggeredAt,
          resolvedAt: new Date(cleared.clearedAt).toISOString().replace('T', ' ').slice(0, 19),
          peakValue: `${existing.currentValue}${existing.unit}`,
          limitThreshold: `${existing.thresholdValue}${existing.unit}`,
          outcome: 'RECOVERED_NATURAL',
        });
      }
    });
  }

  public getExpandedHoldings(
    portfolioId: string,
    count = 500,
    seedOverride?: number
  ): {
    portfolioId: string;
    cashBalance: number;
    totalMarketValue: number;
    totalAUM: number;
    totalUnrealizedPnL: number;
    totalDailyChange: number;
    holdings: HoldingPosition[];
    updatedAt: string;
  } {
    const portfolio = this.realtimeEngine.getPortfolio(portfolioId);
    const cashBalance = portfolio?.cashBalance ?? 8_420_000;
    const seed = seedOverride ?? getPortfolioSeed(portfolioId);
    const rng = mulberry32(seed);
    const catalogLen = REAL_INSTRUMENT_CATALOG.length;
    const safeCount = Math.max(1, Math.min(20000, count));
    const holdings: HoldingPosition[] = [];
    const nowIso = new Date().toISOString();

    let runningTotalValue = 0;
    let totalUnrealizedPnL = 0;
    let totalDailyChange = 0;

    for (let i = 0; i < safeCount; i++) {
      const catalogIndex = i % catalogLen;
      const inst = REAL_INSTRUMENT_CATALOG[catalogIndex]!;
      const tranche = Math.floor(i / catalogLen) + 1;

      const symbol = tranche === 1 ? inst.sym : `${inst.sym}-T${String(tranche).padStart(2, '0')}`;
      const name = tranche === 1 ? inst.name : `${inst.name} (Tranche ${tranche})`;

      const liveTick = this.simulator.getLastTick(inst.sym);
      const anchorPrice =
        liveTick && liveTick.price > 0
          ? Math.max(inst.basePrice * 0.85, Math.min(inst.basePrice * 1.15, liveTick.price))
          : inst.basePrice;

      let qty: number;
      let markPrice: number;
      let entryPrice: number;
      const canonical = CORE_CANONICAL_LOTS[i];

      if (canonical) {
        qty = canonical.qty;
        markPrice = +anchorPrice.toFixed(2);
        entryPrice = canonical.entry;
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
        markPrice = +(anchorPrice * (1 + priceVariation)).toFixed(2);

        const costOffset = (rng() - 0.46) * 0.16;
        entryPrice = +(markPrice * (1 - costOffset)).toFixed(2);
        if (entryPrice <= 0) entryPrice = +(markPrice * 0.95).toFixed(2);
      }

      const prevClose =
        liveTick && liveTick.previousClose > 0 && tranche === 1 && canonical
          ? +liveTick.previousClose.toFixed(2)
          : +(markPrice * (1 - (rng() * 0.03 - 0.015))).toFixed(2);
      const dailyChange = +(markPrice - prevClose).toFixed(2);
      const dailyChangePercent = prevClose > 0 ? +((dailyChange / prevClose) * 100).toFixed(2) : 0;

      const marketValue = +(qty * markPrice).toFixed(2);
      const costBasis = +(qty * entryPrice).toFixed(2);
      const unrealizedPnL = +(marketValue - costBasis).toFixed(2);
      const unrealizedPnLPercent =
        costBasis > 0 ? +((unrealizedPnL / costBasis) * 100).toFixed(2) : 0;

      runningTotalValue += marketValue;
      totalUnrealizedPnL += unrealizedPnL;
      totalDailyChange += dailyChange * qty;

      holdings.push({
        id: `pos_${String(i + 1).padStart(5, '0')}`,
        symbol,
        name,
        sector: inst.sector as InstrumentSector,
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
        lastUpdated: nowIso,
      });
    }

    const denom = runningTotalValue || 1;
    for (const h of holdings) {
      h.weightPercent = +((h.marketValue / denom) * 100).toFixed(3);
    }

    return {
      portfolioId,
      cashBalance,
      totalMarketValue: +runningTotalValue.toFixed(2),
      totalAUM: +(runningTotalValue + cashBalance).toFixed(2),
      totalUnrealizedPnL: +totalUnrealizedPnL.toFixed(2),
      totalDailyChange: +totalDailyChange.toFixed(2),
      holdings,
      updatedAt: nowIso,
    };
  }

  public getPnLHistory(portfolioId: string, days = 250): PnLPoint[] {
    const expanded = this.getExpandedHoldings(portfolioId, 500);
    const initialAUM = expanded.totalAUM;
    const rng = mulberry32(getPortfolioSeed(portfolioId) * 97 + 12345);
    const points: PnLPoint[] = [];
    let runningPnL = 0;
    const now = new Date();
    const safeDays = Math.max(30, Math.min(500, days));

    for (let i = safeDays; i >= 0; i--) {
      const d = new Date(now);
      d.setDate(d.getDate() - i);
      if (d.getDay() === 0 || d.getDay() === 6) continue;

      const dailyReturn = (rng() - 0.48) * 0.015;
      const dailyPnL = initialAUM * dailyReturn;
      runningPnL += dailyPnL;

      points.push({
        dateStr: d.toISOString().split('T')[0] ?? '',
        cumulativePnL: Math.round(runningPnL),
        dailyPnL: Math.round(dailyPnL),
        totalAUM: Math.round(initialAUM + runningPnL),
      });
    }

    return points;
  }

  public getRiskAnalytics(portfolioId: string): RiskAnalyticsResponse {
    const expanded = this.getExpandedHoldings(portfolioId, 500);
    const { holdings, totalMarketValue, totalAUM, cashBalance } = expanded;
    const seed = getPortfolioSeed(portfolioId);
    const rng = mulberry32(seed * 131 + 98765);

    // Group exposures by sector
    const sectorTotals = new Map<string, number>();
    const classTotals = new Map<InstrumentAssetClass, number>();
    for (const h of holdings) {
      sectorTotals.set(h.sector, (sectorTotals.get(h.sector) ?? 0) + h.marketValue);
      classTotals.set(h.assetClass, (classTotals.get(h.assetClass) ?? 0) + h.marketValue);
    }

    const denom = totalMarketValue || 1;
    const sectorExposures: ExposureItem[] = Array.from(sectorTotals.entries())
      .map(([sector, mv]) => {
        const meta = SECTOR_META[sector] ?? {
          label: sector,
          benchmark: 5.0,
          cap: 15.0,
          patternId: 'pat-stripes',
          color: '#3b82f6',
        };
        return {
          name: meta.label,
          portfolioWeight: +((mv / denom) * 100).toFixed(1),
          benchmarkWeight: meta.benchmark,
          limitCap: meta.cap,
          patternId: meta.patternId,
          color: meta.color,
        };
      })
      .sort((a, b) => b.portfolioWeight - a.portfolioWeight)
      .slice(0, 7);

    const assetClassExposures: ExposureItem[] = (
      Object.keys(ASSET_CLASS_META) as InstrumentAssetClass[]
    ).map((cls) => {
      const meta = ASSET_CLASS_META[cls];
      const mv = classTotals.get(cls) ?? 0;
      return {
        name: meta.label,
        portfolioWeight: +((mv / denom) * 100).toFixed(1),
        benchmarkWeight: meta.benchmark,
        limitCap: meta.cap,
        patternId: meta.patternId,
        color: meta.color,
      };
    });

    const topHoldings = [...holdings]
      .sort((a, b) => b.weightPercent - a.weightPercent)
      .slice(0, 10)
      .map((h) => ({
        symbol: h.symbol,
        name: h.name,
        weight: +h.weightPercent.toFixed(2),
      }));

    // Daily portfolio volatility slightly adjusted per portfolio composition
    const techShare = (sectorTotals.get('TECHNOLOGY') ?? 0) / denom;
    const dailyVol = +(0.0095 + techShare * 0.008).toFixed(4);
    const annualizedVolatility = +(dailyVol * Math.sqrt(252)).toFixed(3);
    const parametricVaR95 = Math.round(1.645 * dailyVol * totalMarketValue);
    const historicalVaR99 = Math.round(2.326 * dailyVol * totalMarketValue * 0.99);
    const expectedShortfall95 = Math.round(parametricVaR95 * 1.28);
    const portfolioBeta = +(0.88 + techShare * 0.55).toFixed(2);

    // Correlation matrix lightly jittered per portfolio seed
    const matrix = BASE_CORRELATION_MATRIX.map((row, r) =>
      row.map((val, c) => {
        if (r === c) return 1.0;
        const delta = ((seed % 7) - 3) * 0.01 * ((r + c) % 2 === 0 ? 1 : -1);
        return +Math.max(-0.95, Math.min(0.95, val + delta)).toFixed(2);
      })
    );

    // Historical VaR backtesting log (100 trading days)
    const varHistory: RiskAnalyticsResponse['varHistory'] = [];
    const now = new Date();
    const var95Percent = +(-1.645 * dailyVol * 100).toFixed(2);
    const var99Percent = +(-2.326 * dailyVol * 100).toFixed(2);

    for (let i = 100; i >= 0; i--) {
      const d = new Date(now);
      d.setDate(d.getDate() - i);
      if (d.getDay() === 0 || d.getDay() === 6) continue;
      const ret = (rng() - 0.49) * 2.8 * (dailyVol / 0.012);
      varHistory.push({
        dateStr: d.toISOString().split('T')[0] ?? '',
        dailyReturnPercent: +ret.toFixed(2),
        var95Percent,
        var99Percent,
        isBreach95: ret < var95Percent,
        isBreach99: ret < var99Percent,
      });
    }

    // Stress scenarios computed dynamically against actual live portfolio market value
    const stressScenarios: RiskAnalyticsResponse['stressScenarios'] = [
      {
        name: '2008 GFC Repeat Scenario',
        magnitude: '-11.3%',
        impact: formatCurrency(-totalMarketValue * 0.113),
        risk: 'CRITICAL',
        badgeVariant: 'destructive',
        desc: 'Credit spread blowout & correlated equity liquidation',
      },
      {
        name: 'Tech Sector Flash De-rating',
        magnitude: `-${(techShare * 18.5).toFixed(1)}%`,
        impact: formatCurrency(-totalMarketValue * techShare * 0.185),
        risk: 'HIGH',
        badgeVariant: 'warning',
        desc: 'Multiples compression across mega-cap semiconductors',
      },
      {
        name: 'Rates Shock (+100 bps Parallel)',
        magnitude: '-1.8%',
        impact: formatCurrency(-totalMarketValue * 0.018),
        risk: 'MODERATE',
        badgeVariant: 'outline',
        desc: 'Duration repricing across fixed income & high-multiple growth',
      },
    ];

    return {
      portfolioId,
      portfolioAUM: totalAUM,
      cashBalance,
      marketValue: totalMarketValue,
      parametricVaR95,
      historicalVaR99,
      expectedShortfall95,
      portfolioBeta,
      sharpeRatio: +(1.45 + (1 - dailyVol * 20) * 0.5).toFixed(2),
      sortinoRatio: +(1.95 + (1 - dailyVol * 20) * 0.55).toFixed(2),
      annualizedVolatility,
      sectorExposures,
      assetClassExposures,
      topHoldings,
      correlation: {
        sectors: CORRELATION_SECTORS,
        matrix,
      },
      varHistory,
      stressScenarios,
      updatedAt: new Date().toISOString(),
    };
  }

  public getRules(portfolioId?: string): RiskLimitRule[] {
    const targetPort = portfolioId || 'port_global_alpha_01';
    const risk = this.getRiskAnalytics(targetPort);
    const techExposure =
      risk.sectorExposures.find((s) => s.name === 'Technology')?.portfolioWeight ?? 0;
    const topAssetWeight = risk.topHoldings[0]?.weight ?? 0;
    const dailyDrawdown = Math.max(
      0,
      +(
        ((-this.getExpandedHoldings(targetPort, 500).totalDailyChange || 0) /
          (risk.marketValue || 1)) *
        100
      ).toFixed(2)
    );

    const results: RiskLimitRule[] = [];
    for (const rule of this.rules.values()) {
      if (portfolioId && rule.portfolioId !== portfolioId && rule.portfolioId !== 'ALL') {
        // Still compute live metrics so switching portfolios always shows active policies
      }
      let currentValue = rule.currentValue;
      switch (rule.type) {
        case 'MAX_SECTOR_EXPOSURE':
          currentValue = +techExposure.toFixed(1);
          break;
        case 'MAX_ASSET_CONCENTRATION':
          currentValue = +topAssetWeight.toFixed(2);
          break;
        case 'VAR_95_THRESHOLD':
          currentValue = risk.parametricVaR95;
          break;
        case 'MAX_DRAWDOWN':
          currentValue = dailyDrawdown;
          break;
      }

      const status: RiskLimitRule['status'] =
        currentValue >= rule.threshold
          ? 'BREACHED'
          : currentValue >= rule.threshold * 0.75
            ? 'NEAR_THRESHOLD'
            : 'NORMAL';

      results.push({ ...rule, currentValue, status });
    }
    return results;
  }

  public createRule(input: {
    portfolioId?: string;
    name: string;
    type: RiskLimitRule['type'];
    target: string;
    threshold: number;
  }): RiskLimitRule {
    const id = `lim_${Date.now()}`;
    const unit = input.type === 'VAR_95_THRESHOLD' ? '$' : '%';
    const rule: RiskLimitRule = {
      id,
      portfolioId: input.portfolioId || 'port_global_alpha_01',
      name: input.name,
      type: input.type,
      target: input.target || 'PORTFOLIO',
      threshold: input.threshold,
      unit,
      currentValue: 0,
      status: 'NORMAL',
    };
    this.rules.set(id, rule);
    return this.getRules(rule.portfolioId).find((r) => r.id === id) || rule;
  }

  public updateRule(
    id: string,
    input: Partial<Pick<RiskLimitRule, 'name' | 'type' | 'target' | 'threshold'>>
  ): RiskLimitRule | undefined {
    const existing = this.rules.get(id);
    if (!existing) return undefined;
    const nextType = input.type ?? existing.type;
    const updated: RiskLimitRule = {
      ...existing,
      ...input,
      type: nextType,
      unit: nextType === 'VAR_95_THRESHOLD' ? '$' : '%',
    };
    this.rules.set(id, updated);
    return this.getRules(updated.portfolioId).find((r) => r.id === id) || updated;
  }

  public deleteRule(id: string): boolean {
    return this.rules.delete(id);
  }

  public getAlertsFeed(portfolioId?: string): AlertFeedItem[] {
    const list = Array.from(this.alerts.values());
    if (!portfolioId || portfolioId === 'ALL') return list;
    const filtered = list.filter((a) => a.portfolioId === portfolioId);
    return filtered.length > 0 ? filtered : list;
  }

  public acknowledgeAlert(id: string, acknowledgedBy = 'Lead PM'): AlertFeedItem | undefined {
    const alert = this.alerts.get(id);
    if (!alert) return undefined;
    alert.acknowledged = true;
    alert.acknowledgedBy = acknowledgedBy;
    alert.acknowledgedAt = new Date().toISOString();
    return alert;
  }

  public acknowledgeAllAlerts(portfolioId?: string, acknowledgedBy = 'Lead PM'): AlertFeedItem[] {
    const now = new Date().toISOString();
    for (const alert of this.alerts.values()) {
      if (!portfolioId || portfolioId === 'ALL' || alert.portfolioId === portfolioId) {
        alert.acknowledged = true;
        alert.acknowledgedBy = acknowledgedBy;
        alert.acknowledgedAt = now;
      }
    }
    return this.getAlertsFeed(portfolioId);
  }

  public getAuditLogs(portfolioId?: string): AuditRecord[] {
    if (!portfolioId || portfolioId === 'ALL') return this.auditLogs;
    return this.auditLogs.filter((l) => l.portfolioId === portfolioId);
  }
}
