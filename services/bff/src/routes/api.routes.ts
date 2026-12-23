import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import { SimulatorControlSchema } from '@foliolive/shared-types';
import type { MarketSimulator, Sector } from '../simulator';
import type { RealtimeEngine } from '../realtime-engine';
import type { LiveMarketService } from '../live-market-service';
import type { DynamicPortfolioService } from '../portfolio-service';
import type { DatabaseService } from '../db';
import { logger } from '../logger';

const RuleInputSchema = z.object({
  portfolioId: z.string().optional(),
  name: z.string().min(1),
  type: z.enum([
    'MAX_SECTOR_EXPOSURE',
    'MAX_ASSET_CONCENTRATION',
    'VAR_95_THRESHOLD',
    'MAX_DRAWDOWN',
  ]),
  target: z.string().min(1).default('PORTFOLIO'),
  threshold: z.number().positive(),
});

const RuleUpdateSchema = RuleInputSchema.partial();

const asyncHandler =
  (fn: (req: Request, res: Response) => Promise<void>) =>
  (req: Request, res: Response, next: NextFunction) => {
    void fn(req, res).catch(next);
  };

export function createApiRouter(
  simulator: MarketSimulator,
  realtimeEngine: RealtimeEngine,
  portfolioService: DynamicPortfolioService,
  liveMarketService?: LiveMarketService,
  db?: DatabaseService
): Router {
  const router = Router();

  /**
   * GET /api/db/status
   * Reports live PostgreSQL connection and active storage backend.
   */
  router.get('/db/status', (_req: Request, res: Response) => {
    res.json({
      success: true,
      data: db ? db.getStatus() : { connected: false, storage: 'memory' },
      timestamp: new Date().toISOString(),
    });
  });

  /**
   * GET /api/portfolio-overview/:id
   */
  router.get('/portfolio-overview/:id', (req: Request, res: Response) => {
    const portfolioId = req.params.id as string;
    if (!portfolioId) {
      res.status(400).json({
        success: false,
        error: { code: 'BAD_REQUEST', message: 'Portfolio ID parameter is required' },
        timestamp: new Date().toISOString(),
      });
      return;
    }
    const portfolio = realtimeEngine.getPortfolio(portfolioId);

    if (!portfolio) {
      res.status(404).json({
        success: false,
        error: { code: 'PORTFOLIO_NOT_FOUND', message: `Portfolio ${portfolioId} not found` },
        timestamp: new Date().toISOString(),
      });
      return;
    }

    const summary = realtimeEngine.getPortfolioSummary(portfolioId);
    const holdings = realtimeEngine.getHoldings(portfolioId);
    const { riskSummary } = realtimeEngine.evaluatePortfolio(portfolio);
    const alerts = realtimeEngine.getActiveAlerts(portfolioId);

    res.json({
      success: true,
      data: {
        portfolioId,
        summary,
        holdings,
        risk: riskSummary,
        alerts,
      },
      timestamp: new Date().toISOString(),
    });
  });

  /**
   * GET /api/portfolios
   */
  router.get('/portfolios', (_req: Request, res: Response) => {
    const seenIds = new Set<string>();
    const portfolios = realtimeEngine.getAllPortfolios().map((p) => {
      const summary = realtimeEngine.getPortfolioSummary(p.id);
      const isDuplicate = seenIds.has(p.id);
      seenIds.add(p.id);
      const isPrimary =
        !isDuplicate &&
        (p.id === 'port_global_alpha_01' ||
          p.id === 'port_macro_hedge_02' ||
          p.id === 'port_tech_growth_03');
      return {
        id: p.id,
        name: p.name,
        description: p.description,
        currency: p.currency,
        totalValue: summary?.totalValue || 0,
        dailyPnL: summary?.dailyPnL || 0,
        dailyPnLPercent: summary?.dailyPnLPercent || 0,
        holdingsCount: p.positions.size,
        isPrimary,
      };
    });

    res.json({
      success: true,
      data: portfolios,
      timestamp: new Date().toISOString(),
    });
  });

  /**
   * GET /api/portfolios/:id/holdings?count=500&seed=...
   */
  router.get(
    '/portfolios/:id/holdings',
    asyncHandler(async (req, res) => {
      const portfolioId = req.params.id as string;
      const count = Number(req.query.count) || 500;
      const seedParam = req.query.seed ? Number(req.query.seed) : undefined;
      const seed = seedParam && Number.isFinite(seedParam) ? seedParam : undefined;

      const result = await portfolioService.getExpandedHoldings(portfolioId, count, seed);
      res.json({
        success: true,
        data: result,
        timestamp: new Date().toISOString(),
      });
    })
  );

  /**
   * GET /api/portfolios/:id/pnl-history?days=250
   */
  router.get(
    '/portfolios/:id/pnl-history',
    asyncHandler(async (req, res) => {
      const portfolioId = req.params.id as string;
      const days = Number(req.query.days) || 250;
      const points = await portfolioService.getPnLHistory(portfolioId, days);
      res.json({
        success: true,
        data: points,
        timestamp: new Date().toISOString(),
      });
    })
  );

  /**
   * GET /api/risk/:id
   */
  router.get(
    '/risk/:id',
    asyncHandler(async (req, res) => {
      const portfolioId = req.params.id as string;
      const analytics = await portfolioService.getRiskAnalytics(portfolioId);
      res.json({
        success: true,
        data: analytics,
        timestamp: new Date().toISOString(),
      });
    })
  );

  /**
   * GET /api/market-overview
   */
  router.get('/market-overview', (_req: Request, res: Response) => {
    const configs = simulator.getInstrumentConfigs();
    const ticks = configs.map((c) => {
      const lastTick = simulator.getLastTick(c.symbol);
      return {
        symbol: c.symbol,
        name: c.name,
        assetClass: c.assetClass,
        sector: c.sector,
        currency: c.currency,
        price: lastTick?.price || c.initialPrice,
        bid: lastTick?.bid || c.initialPrice - 0.01,
        ask: lastTick?.ask || c.initialPrice + 0.01,
        change: lastTick?.change || 0,
        changePercent: lastTick?.changePercent || 0,
        high: lastTick?.high || c.initialPrice,
        low: lastTick?.low || c.initialPrice,
        volume: lastTick?.volume || 100000,
        timestamp: lastTick?.timestamp || new Date().toISOString(),
      };
    });

    res.json({
      success: true,
      data: ticks,
      timestamp: new Date().toISOString(),
    });
  });

  /**
   * GET /api/alerts
   */
  router.get(
    '/alerts',
    asyncHandler(async (req, res) => {
      const portfolioId = req.query.portfolioId as string | undefined;
      const alerts = await portfolioService.getAlertsFeed(portfolioId);

      res.json({
        success: true,
        data: alerts,
        timestamp: new Date().toISOString(),
      });
    })
  );

  /**
   * POST /api/alerts/acknowledge-all
   */
  router.post(
    '/alerts/acknowledge-all',
    asyncHandler(async (req, res) => {
      const portfolioId = (req.body?.portfolioId || req.query.portfolioId) as string | undefined;
      const acknowledgedBy = (req.body?.acknowledgedBy as string) || 'Lead PM';
      const alerts = await portfolioService.acknowledgeAllAlerts(portfolioId, acknowledgedBy);

      res.json({
        success: true,
        data: alerts,
        timestamp: new Date().toISOString(),
      });
    })
  );

  /**
   * POST /api/alerts/:id/acknowledge
   */
  router.post(
    '/alerts/:id/acknowledge',
    asyncHandler(async (req, res) => {
      const id = req.params.id as string;
      const acknowledgedBy = (req.body?.acknowledgedBy as string) || 'Lead PM';
      const alert = await portfolioService.acknowledgeAlert(id, acknowledgedBy);

      if (!alert) {
        res.status(404).json({
          success: false,
          error: { code: 'ALERT_NOT_FOUND', message: `Alert ${id} not found` },
          timestamp: new Date().toISOString(),
        });
        return;
      }

      res.json({
        success: true,
        data: alert,
        timestamp: new Date().toISOString(),
      });
    })
  );

  /**
   * GET /api/alerts/rules?portfolioId=...
   */
  router.get(
    '/alerts/rules',
    asyncHandler(async (req, res) => {
      const portfolioId = req.query.portfolioId as string | undefined;
      const rules = await portfolioService.getRules(portfolioId);
      res.json({
        success: true,
        data: rules,
        timestamp: new Date().toISOString(),
      });
    })
  );

  /**
   * POST /api/alerts/rules
   */
  router.post(
    '/alerts/rules',
    asyncHandler(async (req, res) => {
      const parseResult = RuleInputSchema.safeParse(req.body);
      if (!parseResult.success) {
        res.status(400).json({
          success: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: parseResult.error.errors.map((e) => e.message).join(', '),
          },
          timestamp: new Date().toISOString(),
        });
        return;
      }

      const rule = await portfolioService.createRule(parseResult.data);
      res.status(201).json({
        success: true,
        data: rule,
        timestamp: new Date().toISOString(),
      });
    })
  );

  /**
   * PUT /api/alerts/rules/:id
   */
  router.put(
    '/alerts/rules/:id',
    asyncHandler(async (req, res) => {
      const id = req.params.id as string;
      const parseResult = RuleUpdateSchema.safeParse(req.body);
      if (!parseResult.success) {
        res.status(400).json({
          success: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: parseResult.error.errors.map((e) => e.message).join(', '),
          },
          timestamp: new Date().toISOString(),
        });
        return;
      }

      const rule = await portfolioService.updateRule(id, parseResult.data);
      if (!rule) {
        res.status(404).json({
          success: false,
          error: { code: 'RULE_NOT_FOUND', message: `Rule ${id} not found` },
          timestamp: new Date().toISOString(),
        });
        return;
      }

      res.json({
        success: true,
        data: rule,
        timestamp: new Date().toISOString(),
      });
    })
  );

  /**
   * DELETE /api/alerts/rules/:id
   */
  router.delete(
    '/alerts/rules/:id',
    asyncHandler(async (req, res) => {
      const id = req.params.id as string;
      const deleted = await portfolioService.deleteRule(id);
      if (!deleted) {
        res.status(404).json({
          success: false,
          error: { code: 'RULE_NOT_FOUND', message: `Rule ${id} not found` },
          timestamp: new Date().toISOString(),
        });
        return;
      }

      res.json({
        success: true,
        data: { id, deleted: true },
        timestamp: new Date().toISOString(),
      });
    })
  );

  /**
   * GET /api/alerts/audit?portfolioId=...
   */
  router.get(
    '/alerts/audit',
    asyncHandler(async (req, res) => {
      const portfolioId = req.query.portfolioId as string | undefined;
      const logs = await portfolioService.getAuditLogs(portfolioId);
      res.json({
        success: true,
        data: logs,
        timestamp: new Date().toISOString(),
      });
    })
  );

  /**
   * GET /api/simulator/status
   */
  router.get('/simulator/status', (_req: Request, res: Response) => {
    res.json({
      success: true,
      data: simulator.getStatus(),
      timestamp: new Date().toISOString(),
    });
  });

  /**
   * POST /api/simulator/control
   */
  router.post('/simulator/control', (req: Request, res: Response) => {
    const parseResult = SimulatorControlSchema.safeParse(req.body);
    if (!parseResult.success) {
      res.status(400).json({
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: parseResult.error.errors.map((e) => e.message).join(', '),
        },
        timestamp: new Date().toISOString(),
      });
      return;
    }

    const { stressMode, tickIntervalMs, triggerShock, shockMagnitude, shockSector, resetPrices } =
      parseResult.data;

    let actionSummary = '';

    if (resetPrices) {
      simulator.reset();
      actionSummary += 'Simulator reset to initial prices; ';
    }

    if (typeof stressMode === 'boolean') {
      simulator.setStressMode(stressMode);
      actionSummary += `Stress mode ${stressMode ? 'enabled (100 ticks/sec)' : 'disabled (standard rate)'}; `;
    }

    if (typeof tickIntervalMs === 'number') {
      simulator.setTickIntervalMs(tickIntervalMs);
      actionSummary += `Tick interval set to ${tickIntervalMs}ms; `;
    }

    if (triggerShock) {
      const mag = typeof shockMagnitude === 'number' ? shockMagnitude : -0.05;
      const validSectors: Array<Sector | 'ALL'> = [
        'ALL',
        'TECHNOLOGY',
        'FINANCIALS',
        'HEALTHCARE',
        'CONSUMER_DISCRETIONARY',
        'ENERGY',
      ];
      const sectorParam = validSectors.find((s) => s === shockSector);
      const shock = simulator.triggerManualShock(mag, sectorParam);
      actionSummary += `Manual shock triggered (${(shock.magnitude * 100).toFixed(1)}%); `;
    }

    logger.info({ actionSummary }, 'Market simulator control updated');

    res.json({
      success: true,
      message: actionSummary.trim() || 'No changes made',
      data: simulator.getStatus(),
      timestamp: new Date().toISOString(),
    });
  });

  /**
   * GET /api/market/live-status
   */
  router.get('/market/live-status', (_req: Request, res: Response) => {
    res.json({
      success: true,
      data: liveMarketService
        ? liveMarketService.getStatus()
        : { enabled: false, message: 'Live market service not attached' },
      timestamp: new Date().toISOString(),
    });
  });

  /**
   * POST /api/market/live-sync
   */
  router.post(
    '/market/live-sync',
    asyncHandler(async (_req, res) => {
      if (!liveMarketService) {
        res.status(503).json({
          success: false,
          error: { code: 'SERVICE_UNAVAILABLE', message: 'Live market service is not available' },
          timestamp: new Date().toISOString(),
        });
        return;
      }

      const updatedCount = await liveMarketService.syncQuotes();
      res.json({
        success: true,
        message: `Successfully synced ${updatedCount} live market instruments`,
        data: liveMarketService.getStatus(),
        timestamp: new Date().toISOString(),
      });
    })
  );

  return router;
}
