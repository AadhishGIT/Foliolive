import {
  REAL_INSTRUMENT_CATALOG,
  getPortfolioSeed,
  type HoldingPosition,
  type InstrumentSector,
  type InstrumentAssetClass,
} from '@foliolive/shared-types';
import type { MarketSimulator } from './simulator';
import type { RealtimeEngine } from './realtime-engine';
import type { DatabaseService } from './db';
import { logger } from './logger';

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

const PRIMARY_PORTFOLIOS = [
  'port_global_alpha_01',
  'port_macro_hedge_02',
  'port_tech_growth_03',
] as const;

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
  0: { qty: 50000, entry: 315.0 },
  1: { qty: 35000, entry: 490.0 },
  2: { qty: 80000, entry: 195.0 },
  3: { qty: 40000, entry: 300.0 },
  4: { qty: 45000, entry: 235.0 },
  5: { qty: 30000, entry: 310.0 },
  6: { qty: 12000, entry: 1180.0 },
  7: { qty: 35000, entry: 165.0 },
  8: { qty: 15000, entry: 380.0 },
  9: { qty: 25000, entry: 375.0 },
};

function formatCurrency(val: number): string {
  const abs = Math.abs(Math.round(val)).toLocaleString('en-US');
  return val < 0 ? `-$${abs}` : `$${abs}`;
}

export class DynamicPortfolioService {
  private simulator: MarketSimulator;
  private realtimeEngine: RealtimeEngine;
  private db?: DatabaseService;

  // In-memory fallback maps (used only when PostgreSQL is unavailable)
  private memRules: Map<string, RiskLimitRule> = new Map();
  private memAlerts: Map<string, AlertFeedItem> = new Map();
  private memAuditLogs: AuditRecord[] = [];
  private basePriceMap: Map<string, number> = new Map();
  private initialized = false;

  constructor(simulator: MarketSimulator, realtimeEngine: RealtimeEngine, db?: DatabaseService) {
    this.simulator = simulator;
    this.realtimeEngine = realtimeEngine;
    this.db = db;

    for (const inst of REAL_INSTRUMENT_CATALOG) {
      this.basePriceMap.set(inst.sym, inst.basePrice);
    }

    this.initializeInMemoryDefaults();
    this.hookLiveAlerts();
  }

  private isDbReady(): boolean {
    return Boolean(this.db && this.db.isConnected());
  }

  /**
   * Idempotently seeds PostgreSQL tables when empty, preserving any existing
   * user modifications (rules, alert acknowledgements, audit history).
   */
  public async init(): Promise<void> {
    if (this.initialized) return;
    this.initialized = true;

    if (!this.isDbReady() || !this.db) {
      logger.info('DynamicPortfolioService initialized in memory mode');
      return;
    }

    try {
      await this.seedInstrumentsIfNeeded();
      await this.seedPortfoliosIfNeeded();
      await this.seedHoldingsIfNeeded();
      await this.seedPnLHistoryIfNeeded();
      await this.seedVarHistoryIfNeeded();
      await this.seedRulesIfNeeded();
      await this.seedAlertsAndAuditIfNeeded();
      logger.info('DynamicPortfolioService initialized with PostgreSQL persistence');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      logger.error({ err: msg }, 'Failed to seed PostgreSQL tables');
    }
  }

  private async seedInstrumentsIfNeeded(): Promise<void> {
    if (!this.db) return;
    const countRes = await this.db.query<{ cnt: string }>(
      'SELECT COUNT(*) AS cnt FROM instruments'
    );
    const existingCount = Number(countRes.rows[0]?.cnt ?? 0);
    if (existingCount >= REAL_INSTRUMENT_CATALOG.length) return;

    const batchSize = 100;
    for (let i = 0; i < REAL_INSTRUMENT_CATALOG.length; i += batchSize) {
      const chunk = REAL_INSTRUMENT_CATALOG.slice(i, i + batchSize);
      const values: unknown[] = [];
      const placeholders = chunk
        .map((inst, idx) => {
          const base = idx * 6;
          values.push(inst.sym, inst.name, inst.assetClass, inst.sector, 'USD', inst.basePrice);
          return `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6})`;
        })
        .join(', ');

      await this.db.query(
        `INSERT INTO instruments (symbol, name, asset_class, sector, currency, base_price)
         VALUES ${placeholders}
         ON CONFLICT (symbol) DO UPDATE SET base_price = EXCLUDED.base_price`,
        values
      );
    }
    logger.info(
      { count: REAL_INSTRUMENT_CATALOG.length },
      'Seeded instruments table in PostgreSQL'
    );
  }

  private async seedPortfoliosIfNeeded(): Promise<void> {
    if (!this.db) return;
    const portfolios = [
      {
        id: 'port_global_alpha_01',
        name: 'Global Multi-Asset Alpha Fund',
        description: 'Flagship institutional fund spanning equities, fixed income, and commodities',
        cashBalance: 8420000.0,
      },
      {
        id: 'port_macro_hedge_02',
        name: 'Macro Discretionary Hedge',
        description: 'Global macro strategy focused on rates, equities, and commodities',
        cashBalance: 12500000.0,
      },
      {
        id: 'port_tech_growth_03',
        name: 'Tech Growth Alpha',
        description: 'High-conviction active technology equity portfolio',
        cashBalance: 4200000.0,
      },
    ];

    for (const p of portfolios) {
      await this.db.query(
        `INSERT INTO portfolios (id, name, description, currency, cash_balance)
         VALUES ($1, $2, $3, 'USD', $4)
         ON CONFLICT (id) DO NOTHING`,
        [p.id, p.name, p.description, p.cashBalance]
      );
    }
  }

  private async seedHoldingsIfNeeded(): Promise<void> {
    if (!this.db) return;
    const countRes = await this.db.query<{ cnt: string }>(
      'SELECT COUNT(*) AS cnt FROM bff_portfolio_holdings'
    );
    if (Number(countRes.rows[0]?.cnt ?? 0) > 0) return;

    for (const portfolioId of PRIMARY_PORTFOLIOS) {
      const built = this.buildExpandedHoldingsSync(portfolioId, 500);
      const batchSize = 100;
      for (let i = 0; i < built.holdings.length; i += batchSize) {
        const chunk = built.holdings.slice(i, i + batchSize);
        const values: unknown[] = [];
        const placeholders = chunk
          .map((h, idx) => {
            const base = idx * 12;
            values.push(
              h.id,
              portfolioId,
              i + idx,
              h.symbol,
              h.name,
              h.sector,
              h.assetClass,
              h.quantity,
              h.entryPrice,
              h.markPrice,
              h.prevClose,
              h.currency
            );
            return `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7}, $${base + 8}, $${base + 9}, $${base + 10}, $${base + 11}, $${base + 12})`;
          })
          .join(', ');

        await this.db.query(
          `INSERT INTO bff_portfolio_holdings
             (id, portfolio_id, sort_order, symbol, name, sector, asset_class, quantity, entry_price, mark_price, prev_close, currency)
           VALUES ${placeholders}
           ON CONFLICT (portfolio_id, id) DO NOTHING`,
          values
        );
      }
    }
    logger.info('Seeded bff_portfolio_holdings (500 x 3 portfolios) in PostgreSQL');
  }

  private async seedPnLHistoryIfNeeded(): Promise<void> {
    if (!this.db) return;
    const countRes = await this.db.query<{ cnt: string }>(
      'SELECT COUNT(*) AS cnt FROM bff_pnl_history'
    );
    if (Number(countRes.rows[0]?.cnt ?? 0) > 0) return;

    for (const portfolioId of PRIMARY_PORTFOLIOS) {
      const points = this.generatePnLHistorySync(portfolioId, 250);
      const values: unknown[] = [];
      const placeholders = points
        .map((p, idx) => {
          const base = idx * 5;
          values.push(portfolioId, p.dateStr, p.cumulativePnL, p.dailyPnL, p.totalAUM);
          return `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5})`;
        })
        .join(', ');

      if (points.length > 0) {
        await this.db.query(
          `INSERT INTO bff_pnl_history (portfolio_id, trade_date, cumulative_pnl, daily_pnl, total_aum)
           VALUES ${placeholders}
           ON CONFLICT (portfolio_id, trade_date) DO NOTHING`,
          values
        );
      }
    }
    logger.info('Seeded bff_pnl_history in PostgreSQL');
  }

  private async seedVarHistoryIfNeeded(): Promise<void> {
    if (!this.db) return;
    const countRes = await this.db.query<{ cnt: string }>(
      'SELECT COUNT(*) AS cnt FROM bff_var_history'
    );
    if (Number(countRes.rows[0]?.cnt ?? 0) > 0) return;

    for (const portfolioId of PRIMARY_PORTFOLIOS) {
      const expanded = this.buildExpandedHoldingsSync(portfolioId, 500);
      const varPoints = this.generateVarHistorySync(portfolioId, expanded);
      const values: unknown[] = [];
      const placeholders = varPoints
        .map((p, idx) => {
          const base = idx * 7;
          values.push(
            portfolioId,
            p.dateStr,
            p.dailyReturnPercent,
            p.var95Percent,
            p.var99Percent,
            p.isBreach95,
            p.isBreach99
          );
          return `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7})`;
        })
        .join(', ');

      if (varPoints.length > 0) {
        await this.db.query(
          `INSERT INTO bff_var_history
             (portfolio_id, trade_date, daily_return_percent, var95_percent, var99_percent, is_breach_95, is_breach_99)
           VALUES ${placeholders}
           ON CONFLICT (portfolio_id, trade_date) DO NOTHING`,
          values
        );
      }
    }
    logger.info('Seeded bff_var_history in PostgreSQL');
  }

  private async seedRulesIfNeeded(): Promise<void> {
    if (!this.db) return;
    const countRes = await this.db.query<{ cnt: string }>(
      'SELECT COUNT(*) AS cnt FROM bff_risk_limit_rules'
    );
    if (Number(countRes.rows[0]?.cnt ?? 0) > 0) return;

    for (const r of this.memRules.values()) {
      await this.db.query(
        `INSERT INTO bff_risk_limit_rules (id, portfolio_id, name, type, target, threshold, unit)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (id) DO NOTHING`,
        [r.id, r.portfolioId, r.name, r.type, r.target, r.threshold, r.unit]
      );
    }
    logger.info('Seeded bff_risk_limit_rules in PostgreSQL');
  }

  private async seedAlertsAndAuditIfNeeded(): Promise<void> {
    if (!this.db) return;
    const alertCnt = await this.db.query<{ cnt: string }>('SELECT COUNT(*) AS cnt FROM bff_alerts');
    if (Number(alertCnt.rows[0]?.cnt ?? 0) === 0) {
      for (const a of this.memAlerts.values()) {
        await this.db.query(
          `INSERT INTO bff_alerts
             (id, portfolio_id, type, severity, title, message, current_value, threshold_value, unit, triggered_at, acknowledged, acknowledged_by, acknowledged_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
           ON CONFLICT (id) DO NOTHING`,
          [
            a.id,
            a.portfolioId,
            'SURVEILLANCE_MONITOR',
            a.severity,
            a.title,
            a.message,
            a.currentValue,
            a.thresholdValue,
            a.unit,
            a.triggeredAt,
            a.acknowledged,
            a.acknowledgedBy ?? null,
            a.acknowledgedAt ?? null,
          ]
        );
      }
      logger.info('Seeded bff_alerts in PostgreSQL');
    }

    const auditCnt = await this.db.query<{ cnt: string }>(
      'SELECT COUNT(*) AS cnt FROM bff_alert_audit_logs'
    );
    if (Number(auditCnt.rows[0]?.cnt ?? 0) === 0) {
      for (const l of this.memAuditLogs) {
        await this.db.query(
          `INSERT INTO bff_alert_audit_logs
             (id, portfolio_id, policy_name, triggered_at, resolved_at, peak_value, limit_threshold, outcome)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           ON CONFLICT (id) DO NOTHING`,
          [
            l.id,
            l.portfolioId,
            l.policyName,
            l.triggeredAt,
            l.resolvedAt,
            l.peakValue,
            l.limitThreshold,
            l.outcome,
          ]
        );
      }
      logger.info('Seeded bff_alert_audit_logs in PostgreSQL');
    }
  }

  private initializeInMemoryDefaults(): void {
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
      this.memRules.set(r.id, { ...r, currentValue: 0, status: 'NORMAL' });
    }

    const risk = this.computeRiskAnalyticsFromHoldings(
      'port_global_alpha_01',
      this.buildExpandedHoldingsSync('port_global_alpha_01', 500)
    );
    const techExposure =
      risk.sectorExposures.find((s) => s.name === 'Technology')?.portfolioWeight ?? 0;
    const topAsset = risk.topHoldings[0];

    this.memAlerts.set('alt_01', {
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

    this.memAlerts.set('alt_02', {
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

    this.memAlerts.set('alt_03', {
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

    this.memAuditLogs = [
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
      if (this.isDbReady() && this.db) {
        void this.db
          .query(
            `INSERT INTO bff_alerts
               (id, portfolio_id, risk_limit_id, type, severity, title, message, current_value, threshold_value, unit, triggered_at, acknowledged)
             SELECT $1::varchar, $2::varchar, $3::varchar, $4::varchar, $5::varchar, $6::varchar, $7::text, $8::numeric, $9::numeric, $10::varchar, 'Just now', FALSE
             WHERE NOT EXISTS (
               SELECT 1 FROM bff_alerts
               WHERE portfolio_id = $2::varchar AND risk_limit_id = $3::varchar AND acknowledged = FALSE
             )`,
            [
              alert.id,
              alert.portfolioId,
              alert.ruleId,
              alert.type,
              alert.severity,
              alert.title,
              alert.message,
              alert.currentValue,
              alert.thresholdValue,
              alert.unit || '%',
            ]
          )
          .catch((err) => logger.warn({ err: err.message }, 'Failed to persist fired alert'));
      }

      if (!this.memAlerts.has(alert.id)) {
        this.memAlerts.set(alert.id, {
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
      }
    });

    this.realtimeEngine.onAlertCleared((cleared) => {
      const resolvedAt = new Date(cleared.clearedAt).toISOString().replace('T', ' ').slice(0, 19);
      const existing = this.memAlerts.get(cleared.alertId);
      const auditId = `aud_${Date.now()}_${Math.floor(Math.random() * 1000)}`;

      if (this.isDbReady() && this.db) {
        void this.db
          .query(
            `UPDATE bff_alerts
             SET acknowledged = TRUE, acknowledged_by = 'System Clear', acknowledged_at = $2
             WHERE id = $1`,
            [cleared.alertId, cleared.clearedAt]
          )
          .catch((err) => logger.warn({ err: err.message }, 'Failed to clear alert in DB'));

        void this.db
          .query(
            `INSERT INTO bff_alert_audit_logs
               (id, portfolio_id, policy_name, triggered_at, resolved_at, peak_value, limit_threshold, outcome)
             VALUES ($1, $2, $3, $4, $5, $6, $7, 'RECOVERED_NATURAL')`,
            [
              auditId,
              cleared.portfolioId,
              existing?.title ?? 'Risk Threshold Breach',
              existing?.triggeredAt ?? 'Live',
              resolvedAt,
              `${cleared.currentValue}${existing?.unit ?? ''}`,
              `${cleared.thresholdValue}${existing?.unit ?? ''}`,
            ]
          )
          .catch((err) => logger.warn({ err: err.message }, 'Failed to insert audit log in DB'));
      }

      if (existing) {
        existing.acknowledged = true;
        existing.acknowledgedBy = 'System Clear';
        existing.acknowledgedAt = cleared.clearedAt;
        this.memAuditLogs.unshift({
          id: auditId,
          portfolioId: cleared.portfolioId,
          policyName: existing.title,
          triggeredAt: existing.triggeredAt,
          resolvedAt,
          peakValue: `${existing.currentValue}${existing.unit}`,
          limitThreshold: `${existing.thresholdValue}${existing.unit}`,
          outcome: 'RECOVERED_NATURAL',
        });
      }
    });
  }

  private overlayLivePrices(
    portfolioId: string,
    cashBalance: number,
    rawHoldings: Array<{
      id: string;
      symbol: string;
      name: string;
      sector: InstrumentSector;
      assetClass: InstrumentAssetClass;
      quantity: number;
      entryPrice: number;
      markPrice: number;
      prevClose: number;
      currency: string;
    }>
  ) {
    const nowIso = new Date().toISOString();
    let runningTotalValue = 0;
    let totalUnrealizedPnL = 0;
    let totalDailyChange = 0;

    const holdings: HoldingPosition[] = rawHoldings.map((h) => {
      const liveTick = this.simulator.getLastTick(h.symbol);
      const basePrice = this.basePriceMap.get(h.symbol) || h.markPrice;
      const markPrice =
        liveTick && liveTick.price > 0
          ? +Math.max(basePrice * 0.85, Math.min(basePrice * 1.15, liveTick.price)).toFixed(2)
          : +h.markPrice.toFixed(2);
      const prevClose =
        liveTick && liveTick.previousClose > 0 && h.prevClose > 0 && !h.symbol.includes('-T')
          ? +liveTick.previousClose.toFixed(2)
          : +h.prevClose.toFixed(2);

      const dailyChange = +(markPrice - prevClose).toFixed(2);
      const dailyChangePercent = prevClose > 0 ? +((dailyChange / prevClose) * 100).toFixed(2) : 0;
      const marketValue = +(h.quantity * markPrice).toFixed(2);
      const costBasis = +(h.quantity * h.entryPrice).toFixed(2);
      const unrealizedPnL = +(marketValue - costBasis).toFixed(2);
      const unrealizedPnLPercent =
        costBasis > 0 ? +((unrealizedPnL / costBasis) * 100).toFixed(2) : 0;

      runningTotalValue += marketValue;
      totalUnrealizedPnL += unrealizedPnL;
      totalDailyChange += dailyChange * h.quantity;

      return {
        id: h.id,
        symbol: h.symbol,
        name: h.name,
        sector: h.sector,
        assetClass: h.assetClass,
        quantity: h.quantity,
        entryPrice: h.entryPrice,
        markPrice,
        prevClose,
        marketValue,
        unrealizedPnL,
        unrealizedPnLPercent,
        dailyChange,
        dailyChangePercent,
        weightPercent: 0,
        currency: h.currency,
        lastUpdated: nowIso,
      };
    });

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

  private buildExpandedHoldingsSync(portfolioId: string, count = 500, seedOverride?: number) {
    const portfolio = this.realtimeEngine.getPortfolio(portfolioId);
    const cashBalance = portfolio?.cashBalance ?? 8_420_000;
    const seed = seedOverride ?? getPortfolioSeed(portfolioId);
    const rng = mulberry32(seed);
    const catalogLen = REAL_INSTRUMENT_CATALOG.length;
    const safeCount = Math.max(1, Math.min(20000, count));

    const raw = [];
    for (let i = 0; i < safeCount; i++) {
      const inst = REAL_INSTRUMENT_CATALOG[i % catalogLen]!;
      const tranche = Math.floor(i / catalogLen) + 1;
      const symbol = tranche === 1 ? inst.sym : `${inst.sym}-T${String(tranche).padStart(2, '0')}`;
      const name = tranche === 1 ? inst.name : `${inst.name} (Tranche ${tranche})`;
      const canonical = CORE_CANONICAL_LOTS[i];

      let qty: number;
      let markPrice: number;
      let entryPrice: number;

      if (canonical) {
        qty = canonical.qty;
        markPrice = inst.basePrice;
        entryPrice = canonical.entry;
      } else {
        if (inst.basePrice > 1000) qty = Math.floor(500 + rng() * 1500);
        else if (inst.basePrice > 300) qty = Math.floor(1500 + rng() * 8000);
        else if (inst.basePrice > 50) qty = Math.floor(4000 + rng() * 25000);
        else qty = Math.floor(10000 + rng() * 50000);

        markPrice = +(inst.basePrice * (1 + (rng() - 0.49) * 0.04)).toFixed(2);
        entryPrice = +(markPrice * (1 - (rng() - 0.46) * 0.16)).toFixed(2);
        if (entryPrice <= 0) entryPrice = +(markPrice * 0.95).toFixed(2);
      }

      const prevClose = +(markPrice * (1 - (rng() * 0.03 - 0.015))).toFixed(2);

      raw.push({
        id: `pos_${String(i + 1).padStart(5, '0')}`,
        symbol,
        name,
        sector: inst.sector as InstrumentSector,
        assetClass: inst.assetClass,
        quantity: qty,
        entryPrice,
        markPrice,
        prevClose,
        currency: 'USD',
      });
    }

    return this.overlayLivePrices(portfolioId, cashBalance, raw);
  }

  public async getExpandedHoldings(portfolioId: string, count = 500, seedOverride?: number) {
    if (this.isDbReady() && this.db && seedOverride === undefined) {
      const portRes = await this.db.query<{ cash_balance: string }>(
        'SELECT cash_balance FROM portfolios WHERE id = $1',
        [portfolioId]
      );
      const cashBalance = Number(
        portRes.rows[0]?.cash_balance ??
          this.realtimeEngine.getPortfolio(portfolioId)?.cashBalance ??
          8_420_000
      );

      const safeCount = Math.max(1, Math.min(20000, count));
      const rowsRes = await this.db.query<{
        id: string;
        symbol: string;
        name: string;
        sector: InstrumentSector;
        asset_class: InstrumentAssetClass;
        quantity: string;
        entry_price: string;
        mark_price: string;
        prev_close: string;
        currency: string;
      }>(
        `SELECT id, symbol, name, sector, asset_class, quantity, entry_price, mark_price, prev_close, currency
         FROM bff_portfolio_holdings
         WHERE portfolio_id = $1
         ORDER BY sort_order ASC
         LIMIT $2`,
        [portfolioId, Math.min(safeCount, 500)]
      );

      if (rowsRes.rows.length > 0) {
        const baseHoldings = rowsRes.rows.map((r) => ({
          id: r.id,
          symbol: r.symbol,
          name: r.name,
          sector: r.sector,
          assetClass: r.asset_class,
          quantity: Number(r.quantity),
          entryPrice: Number(r.entry_price),
          markPrice: Number(r.mark_price),
          prevClose: Number(r.prev_close),
          currency: r.currency,
        }));

        if (safeCount <= baseHoldings.length) {
          return this.overlayLivePrices(portfolioId, cashBalance, baseHoldings.slice(0, safeCount));
        }

        // For 10k stress mode: expand from DB-backed base rows with sub-account institutional tranches
        const expanded = [...baseHoldings];
        const baseLen = baseHoldings.length;
        for (let i = baseLen; i < safeCount; i++) {
          const src = baseHoldings[i % baseLen]!;
          const tranche = Math.floor(i / baseLen) + 1;
          expanded.push({
            ...src,
            id: `pos_${String(i + 1).padStart(5, '0')}`,
            symbol: `${src.symbol}-T${String(tranche).padStart(2, '0')}`,
            name: `${src.name} (Tranche ${tranche})`,
          });
        }
        return this.overlayLivePrices(portfolioId, cashBalance, expanded);
      }
    }

    return this.buildExpandedHoldingsSync(portfolioId, count, seedOverride);
  }

  private generatePnLHistorySync(portfolioId: string, days = 250): PnLPoint[] {
    const expanded = this.buildExpandedHoldingsSync(portfolioId, 500);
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
      const dailyPnL = initialAUM * ((rng() - 0.48) * 0.015);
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

  public async getPnLHistory(portfolioId: string, days = 250): Promise<PnLPoint[]> {
    if (this.isDbReady() && this.db) {
      const res = await this.db.query<{
        trade_date: Date | string;
        cumulative_pnl: string;
        daily_pnl: string;
        total_aum: string;
      }>(
        `SELECT trade_date, cumulative_pnl, daily_pnl, total_aum
         FROM bff_pnl_history
         WHERE portfolio_id = $1
         ORDER BY trade_date ASC
         LIMIT $2`,
        [portfolioId, Math.max(30, Math.min(500, days))]
      );

      if (res.rows.length > 0) {
        return res.rows.map((r) => ({
          dateStr:
            r.trade_date instanceof Date
              ? (r.trade_date.toISOString().split('T')[0] ?? '')
              : String(r.trade_date).slice(0, 10),
          cumulativePnL: Number(r.cumulative_pnl),
          dailyPnL: Number(r.daily_pnl),
          totalAUM: Number(r.total_aum),
        }));
      }
    }

    return this.generatePnLHistorySync(portfolioId, days);
  }

  private generateVarHistorySync(
    portfolioId: string,
    expanded: ReturnType<DynamicPortfolioService['buildExpandedHoldingsSync']>
  ) {
    const seed = getPortfolioSeed(portfolioId);
    const rng = mulberry32(seed * 131 + 98765);
    const techMV = expanded.holdings
      .filter((h) => h.sector === 'TECHNOLOGY')
      .reduce((sum, h) => sum + h.marketValue, 0);
    const techShare = techMV / (expanded.totalMarketValue || 1);
    const dailyVol = +(0.0095 + techShare * 0.008).toFixed(4);
    const var95Percent = +(-1.645 * dailyVol * 100).toFixed(2);
    const var99Percent = +(-2.326 * dailyVol * 100).toFixed(2);

    const points: RiskAnalyticsResponse['varHistory'] = [];
    const now = new Date();
    for (let i = 100; i >= 0; i--) {
      const d = new Date(now);
      d.setDate(d.getDate() - i);
      if (d.getDay() === 0 || d.getDay() === 6) continue;
      const ret = (rng() - 0.49) * 2.8 * (dailyVol / 0.012);
      points.push({
        dateStr: d.toISOString().split('T')[0] ?? '',
        dailyReturnPercent: +ret.toFixed(2),
        var95Percent,
        var99Percent,
        isBreach95: ret < var95Percent,
        isBreach99: ret < var99Percent,
      });
    }
    return points;
  }

  private computeRiskAnalyticsFromHoldings(
    portfolioId: string,
    expanded: ReturnType<DynamicPortfolioService['buildExpandedHoldingsSync']>,
    dbVarHistory?: RiskAnalyticsResponse['varHistory']
  ): RiskAnalyticsResponse {
    const { holdings, totalMarketValue, totalAUM, cashBalance } = expanded;
    const seed = getPortfolioSeed(portfolioId);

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

    const techShare = (sectorTotals.get('TECHNOLOGY') ?? 0) / denom;
    const dailyVol = +(0.0095 + techShare * 0.008).toFixed(4);
    const annualizedVolatility = +(dailyVol * Math.sqrt(252)).toFixed(3);
    const parametricVaR95 = Math.round(1.645 * dailyVol * totalMarketValue);
    const historicalVaR99 = Math.round(2.326 * dailyVol * totalMarketValue * 0.99);
    const expectedShortfall95 = Math.round(parametricVaR95 * 1.28);
    const portfolioBeta = +(0.88 + techShare * 0.55).toFixed(2);

    const matrix = BASE_CORRELATION_MATRIX.map((row, r) =>
      row.map((val, c) => {
        if (r === c) return 1.0;
        const delta = ((seed % 7) - 3) * 0.01 * ((r + c) % 2 === 0 ? 1 : -1);
        return +Math.max(-0.95, Math.min(0.95, val + delta)).toFixed(2);
      })
    );

    const varHistory =
      dbVarHistory && dbVarHistory.length > 0
        ? dbVarHistory
        : this.generateVarHistorySync(portfolioId, expanded);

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

  public async getRiskAnalytics(portfolioId: string): Promise<RiskAnalyticsResponse> {
    const expanded = await this.getExpandedHoldings(portfolioId, 500);
    let dbVarHistory: RiskAnalyticsResponse['varHistory'] | undefined;

    if (this.isDbReady() && this.db) {
      const res = await this.db.query<{
        trade_date: Date | string;
        daily_return_percent: string;
        var95_percent: string;
        var99_percent: string;
        is_breach_95: boolean;
        is_breach_99: boolean;
      }>(
        `SELECT trade_date, daily_return_percent, var95_percent, var99_percent, is_breach_95, is_breach_99
         FROM bff_var_history
         WHERE portfolio_id = $1
         ORDER BY trade_date ASC`,
        [portfolioId]
      );

      if (res.rows.length > 0) {
        dbVarHistory = res.rows.map((r) => ({
          dateStr:
            r.trade_date instanceof Date
              ? (r.trade_date.toISOString().split('T')[0] ?? '')
              : String(r.trade_date).slice(0, 10),
          dailyReturnPercent: Number(r.daily_return_percent),
          var95Percent: Number(r.var95_percent),
          var99Percent: Number(r.var99_percent),
          isBreach95: r.is_breach_95,
          isBreach99: r.is_breach_99,
        }));
      }
    }

    return this.computeRiskAnalyticsFromHoldings(portfolioId, expanded, dbVarHistory);
  }

  private enrichRulesWithLiveMetrics(
    rawRules: Array<Omit<RiskLimitRule, 'currentValue' | 'status'>>,
    expanded: ReturnType<DynamicPortfolioService['buildExpandedHoldingsSync']>,
    risk: RiskAnalyticsResponse
  ): RiskLimitRule[] {
    const techExposure =
      risk.sectorExposures.find((s) => s.name === 'Technology')?.portfolioWeight ?? 0;
    const topAssetWeight = risk.topHoldings[0]?.weight ?? 0;
    const dailyDrawdown = Math.max(
      0,
      +(((-expanded.totalDailyChange || 0) / (risk.marketValue || 1)) * 100).toFixed(2)
    );

    return rawRules.map((rule) => {
      let currentValue = 0;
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

      return { ...rule, currentValue, status };
    });
  }

  public async getRules(portfolioId?: string): Promise<RiskLimitRule[]> {
    const targetPort = portfolioId || 'port_global_alpha_01';
    const expanded = await this.getExpandedHoldings(targetPort, 500);
    const risk = this.computeRiskAnalyticsFromHoldings(targetPort, expanded);

    if (this.isDbReady() && this.db) {
      const res = await this.db.query<{
        id: string;
        portfolio_id: string;
        name: string;
        type: RiskLimitRule['type'];
        target: string;
        threshold: string;
        unit: string;
      }>(
        `SELECT id, portfolio_id, name, type, target, threshold, unit
         FROM bff_risk_limit_rules
         ORDER BY created_at ASC, id ASC`
      );

      const rawRules = res.rows.map((r) => ({
        id: r.id,
        portfolioId: r.portfolio_id,
        name: r.name,
        type: r.type,
        target: r.target,
        threshold: Number(r.threshold),
        unit: r.unit,
      }));
      return this.enrichRulesWithLiveMetrics(rawRules, expanded, risk);
    }

    return this.enrichRulesWithLiveMetrics(Array.from(this.memRules.values()), expanded, risk);
  }

  public async createRule(input: {
    portfolioId?: string;
    name: string;
    type: RiskLimitRule['type'];
    target: string;
    threshold: number;
  }): Promise<RiskLimitRule> {
    const id = `lim_${Date.now()}`;
    const portfolioId = input.portfolioId || 'port_global_alpha_01';
    const unit = input.type === 'VAR_95_THRESHOLD' ? '$' : '%';
    const rule: RiskLimitRule = {
      id,
      portfolioId,
      name: input.name,
      type: input.type,
      target: input.target || 'PORTFOLIO',
      threshold: input.threshold,
      unit,
      currentValue: 0,
      status: 'NORMAL',
    };

    if (this.isDbReady() && this.db) {
      await this.db.query(
        `INSERT INTO bff_risk_limit_rules (id, portfolio_id, name, type, target, threshold, unit)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [rule.id, rule.portfolioId, rule.name, rule.type, rule.target, rule.threshold, rule.unit]
      );
    } else {
      this.memRules.set(id, rule);
    }

    const rules = await this.getRules(portfolioId);
    return rules.find((r) => r.id === id) || rule;
  }

  public async updateRule(
    id: string,
    input: Partial<Pick<RiskLimitRule, 'name' | 'type' | 'target' | 'threshold'>>
  ): Promise<RiskLimitRule | undefined> {
    if (this.isDbReady() && this.db) {
      const existingRes = await this.db.query<{
        id: string;
        portfolio_id: string;
        name: string;
        type: RiskLimitRule['type'];
        target: string;
        threshold: string;
      }>(
        'SELECT id, portfolio_id, name, type, target, threshold FROM bff_risk_limit_rules WHERE id = $1',
        [id]
      );
      const existing = existingRes.rows[0];
      if (!existing) return undefined;

      const nextName = input.name ?? existing.name;
      const nextType = input.type ?? existing.type;
      const nextTarget = input.target ?? existing.target;
      const nextThreshold = input.threshold ?? Number(existing.threshold);
      const nextUnit = nextType === 'VAR_95_THRESHOLD' ? '$' : '%';

      await this.db.query(
        `UPDATE bff_risk_limit_rules
         SET name = $2, type = $3, target = $4, threshold = $5, unit = $6, updated_at = CURRENT_TIMESTAMP
         WHERE id = $1`,
        [id, nextName, nextType, nextTarget, nextThreshold, nextUnit]
      );

      const rules = await this.getRules(existing.portfolio_id);
      return rules.find((r) => r.id === id);
    }

    const existing = this.memRules.get(id);
    if (!existing) return undefined;
    const nextType = input.type ?? existing.type;
    const updated: RiskLimitRule = {
      ...existing,
      ...input,
      type: nextType,
      unit: nextType === 'VAR_95_THRESHOLD' ? '$' : '%',
    };
    this.memRules.set(id, updated);
    const rules = await this.getRules(updated.portfolioId);
    return rules.find((r) => r.id === id) || updated;
  }

  public async deleteRule(id: string): Promise<boolean> {
    if (this.isDbReady() && this.db) {
      const res = await this.db.query('DELETE FROM bff_risk_limit_rules WHERE id = $1', [id]);
      return (res.rowCount ?? 0) > 0;
    }
    return this.memRules.delete(id);
  }

  public async getAlertsFeed(portfolioId?: string): Promise<AlertFeedItem[]> {
    if (this.isDbReady() && this.db) {
      const res = await this.db.query<{
        id: string;
        portfolio_id: string;
        severity: AlertFeedItem['severity'];
        title: string;
        message: string;
        current_value: string;
        threshold_value: string;
        unit: string;
        triggered_at: string;
        acknowledged: boolean;
        acknowledged_by: string | null;
        acknowledged_at: Date | null;
      }>(
        `SELECT id, portfolio_id, severity, title, message, current_value, threshold_value, unit,
                triggered_at, acknowledged, acknowledged_by, acknowledged_at
         FROM bff_alerts
         ORDER BY acknowledged ASC, created_at DESC`
      );

      const list: AlertFeedItem[] = res.rows.map((r) => ({
        id: r.id,
        portfolioId: r.portfolio_id,
        severity: r.severity,
        title: r.title,
        message: r.message,
        currentValue: Number(r.current_value),
        thresholdValue: Number(r.threshold_value),
        unit: r.unit,
        triggeredAt: r.triggered_at,
        acknowledged: r.acknowledged,
        acknowledgedBy: r.acknowledged_by ?? undefined,
        acknowledgedAt: r.acknowledged_at ? r.acknowledged_at.toISOString() : undefined,
      }));

      if (!portfolioId || portfolioId === 'ALL') return list;
      const filtered = list.filter((a) => a.portfolioId === portfolioId);
      return filtered.length > 0 ? filtered : list;
    }

    const list = Array.from(this.memAlerts.values());
    if (!portfolioId || portfolioId === 'ALL') return list;
    const filtered = list.filter((a) => a.portfolioId === portfolioId);
    return filtered.length > 0 ? filtered : list;
  }

  public async acknowledgeAlert(
    id: string,
    acknowledgedBy = 'Lead PM'
  ): Promise<AlertFeedItem | undefined> {
    const nowIso = new Date().toISOString();
    if (this.isDbReady() && this.db) {
      const res = await this.db.query<{
        id: string;
        portfolio_id: string;
        severity: AlertFeedItem['severity'];
        title: string;
        message: string;
        current_value: string;
        threshold_value: string;
        unit: string;
        triggered_at: string;
        acknowledged: boolean;
        acknowledged_by: string | null;
        acknowledged_at: Date | null;
      }>(
        `UPDATE bff_alerts
         SET acknowledged = TRUE, acknowledged_by = $2, acknowledged_at = $3
         WHERE id = $1
         RETURNING id, portfolio_id, severity, title, message, current_value, threshold_value, unit,
                   triggered_at, acknowledged, acknowledged_by, acknowledged_at`,
        [id, acknowledgedBy, nowIso]
      );
      const r = res.rows[0];
      if (!r) return undefined;
      return {
        id: r.id,
        portfolioId: r.portfolio_id,
        severity: r.severity,
        title: r.title,
        message: r.message,
        currentValue: Number(r.current_value),
        thresholdValue: Number(r.threshold_value),
        unit: r.unit,
        triggeredAt: r.triggered_at,
        acknowledged: r.acknowledged,
        acknowledgedBy: r.acknowledged_by ?? undefined,
        acknowledgedAt: r.acknowledged_at ? r.acknowledged_at.toISOString() : undefined,
      };
    }

    const alert = this.memAlerts.get(id);
    if (!alert) return undefined;
    alert.acknowledged = true;
    alert.acknowledgedBy = acknowledgedBy;
    alert.acknowledgedAt = nowIso;
    return alert;
  }

  public async acknowledgeAllAlerts(
    portfolioId?: string,
    acknowledgedBy = 'Lead PM'
  ): Promise<AlertFeedItem[]> {
    const nowIso = new Date().toISOString();
    if (this.isDbReady() && this.db) {
      if (portfolioId && portfolioId !== 'ALL') {
        await this.db.query(
          `UPDATE bff_alerts
           SET acknowledged = TRUE, acknowledged_by = $2, acknowledged_at = $3
           WHERE portfolio_id = $1`,
          [portfolioId, acknowledgedBy, nowIso]
        );
      } else {
        await this.db.query(
          `UPDATE bff_alerts
           SET acknowledged = TRUE, acknowledged_by = $1, acknowledged_at = $2`,
          [acknowledgedBy, nowIso]
        );
      }
      return this.getAlertsFeed(portfolioId);
    }

    for (const alert of this.memAlerts.values()) {
      if (!portfolioId || portfolioId === 'ALL' || alert.portfolioId === portfolioId) {
        alert.acknowledged = true;
        alert.acknowledgedBy = acknowledgedBy;
        alert.acknowledgedAt = nowIso;
      }
    }
    return this.getAlertsFeed(portfolioId);
  }

  public async getAuditLogs(portfolioId?: string): Promise<AuditRecord[]> {
    if (this.isDbReady() && this.db) {
      const res =
        portfolioId && portfolioId !== 'ALL'
          ? await this.db.query<{
              id: string;
              portfolio_id: string;
              policy_name: string;
              triggered_at: string;
              resolved_at: string;
              peak_value: string;
              limit_threshold: string;
              outcome: AuditRecord['outcome'];
            }>(
              `SELECT id, portfolio_id, policy_name, triggered_at, resolved_at, peak_value, limit_threshold, outcome
               FROM bff_alert_audit_logs
               WHERE portfolio_id = $1
               ORDER BY created_at DESC`,
              [portfolioId]
            )
          : await this.db.query<{
              id: string;
              portfolio_id: string;
              policy_name: string;
              triggered_at: string;
              resolved_at: string;
              peak_value: string;
              limit_threshold: string;
              outcome: AuditRecord['outcome'];
            }>(
              `SELECT id, portfolio_id, policy_name, triggered_at, resolved_at, peak_value, limit_threshold, outcome
               FROM bff_alert_audit_logs
               ORDER BY created_at DESC`
            );

      return res.rows.map((r) => ({
        id: r.id,
        portfolioId: r.portfolio_id,
        policyName: r.policy_name,
        triggeredAt: r.triggered_at,
        resolvedAt: r.resolved_at,
        peakValue: r.peak_value,
        limitThreshold: r.limit_threshold,
        outcome: r.outcome,
      }));
    }

    if (!portfolioId || portfolioId === 'ALL') return this.memAuditLogs;
    return this.memAuditLogs.filter((l) => l.portfolioId === portfolioId);
  }
}
