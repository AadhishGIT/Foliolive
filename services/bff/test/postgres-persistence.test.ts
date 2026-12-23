import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { DatabaseService } from '../src/db';
import { MarketSimulator } from '../src/simulator';
import { RealtimeEngine } from '../src/realtime-engine';
import { DynamicPortfolioService } from '../src/portfolio-service';

describe('PostgreSQL Portfolio Persistence', () => {
  const db = new DatabaseService();
  let connected = false;
  let createdRuleId: string | null = null;

  beforeAll(async () => {
    connected = await db.connect();
  });

  afterAll(async () => {
    if (connected && createdRuleId) {
      await db.query('DELETE FROM bff_risk_limit_rules WHERE id = $1', [createdRuleId]);
    }
    await db.close();
  });

  it('connects to PostgreSQL and seeds all dynamic tables idempotently', async () => {
    if (!connected) {
      // Skip cleanly in environments without a running PostgreSQL instance
      expect(db.getStatus().storage).toBe('memory');
      return;
    }

    const sim = new MarketSimulator(42, 100);
    const engine = new RealtimeEngine(sim);
    const service = new DynamicPortfolioService(sim, engine, db);
    await service.init();

    const holdingsRes = await db.query<{ cnt: string }>(
      'SELECT COUNT(*) AS cnt FROM bff_portfolio_holdings WHERE portfolio_id = $1',
      ['port_global_alpha_01']
    );
    expect(Number(holdingsRes.rows[0]?.cnt)).toBe(500);

    const pnlRes = await db.query<{ cnt: string }>(
      'SELECT COUNT(*) AS cnt FROM bff_pnl_history WHERE portfolio_id = $1',
      ['port_global_alpha_01']
    );
    expect(Number(pnlRes.rows[0]?.cnt)).toBeGreaterThan(100);

    const varRes = await db.query<{ cnt: string }>(
      'SELECT COUNT(*) AS cnt FROM bff_var_history WHERE portfolio_id = $1',
      ['port_global_alpha_01']
    );
    expect(Number(varRes.rows[0]?.cnt)).toBeGreaterThan(50);

    const rulesRes = await db.query<{ cnt: string }>(
      'SELECT COUNT(*) AS cnt FROM bff_risk_limit_rules'
    );
    expect(Number(rulesRes.rows[0]?.cnt)).toBeGreaterThanOrEqual(4);
  });

  it('persists created, updated, and deleted risk rules across service restarts', async () => {
    if (!connected) return;

    // Instance 1 creates a rule
    const sim1 = new MarketSimulator(42, 100);
    const engine1 = new RealtimeEngine(sim1);
    const service1 = new DynamicPortfolioService(sim1, engine1, db);
    await service1.init();

    const created = await service1.createRule({
      portfolioId: 'port_global_alpha_01',
      name: 'PG Restart Persistence Test Rule',
      type: 'MAX_DRAWDOWN',
      target: 'PORTFOLIO_DRAWDOWN',
      threshold: 4.5,
    });
    createdRuleId = created.id;

    // Instance 2 simulates a fresh BFF process restart
    const sim2 = new MarketSimulator(42, 100);
    const engine2 = new RealtimeEngine(sim2);
    const service2 = new DynamicPortfolioService(sim2, engine2, db);
    await service2.init();

    const rulesAfterRestart = await service2.getRules('port_global_alpha_01');
    const found = rulesAfterRestart.find((r) => r.id === created.id);
    expect(found).toBeDefined();
    expect(found?.name).toBe('PG Restart Persistence Test Rule');
    expect(found?.threshold).toBe(4.5);

    // Update via instance 2 and verify
    const updated = await service2.updateRule(created.id, { threshold: 5.25 });
    expect(updated?.threshold).toBe(5.25);

    // Delete via instance 2 and verify gone
    const deleted = await service2.deleteRule(created.id);
    expect(deleted).toBe(true);
    createdRuleId = null;

    const rulesAfterDelete = await service2.getRules('port_global_alpha_01');
    expect(rulesAfterDelete.find((r) => r.id === created.id)).toBeUndefined();
  });

  it('overlays live simulator quotes on top of PostgreSQL holdings', async () => {
    if (!connected) return;

    const sim = new MarketSimulator(42, 100);
    const engine = new RealtimeEngine(sim);
    const service = new DynamicPortfolioService(sim, engine, db);
    await service.init();

    const customPrice = 351.25;
    sim.updateLivePrice('AAPL', customPrice, 345.0, 355.0, 344.0, 1000000);

    const expanded = await service.getExpandedHoldings('port_global_alpha_01', 500);
    expect(expanded.holdings.length).toBe(500);
    const aapl = expanded.holdings.find((h) => h.symbol === 'AAPL');
    expect(aapl).toBeDefined();
    expect(aapl?.markPrice).toBe(customPrice);
    expect(aapl?.marketValue).toBe(+(aapl!.quantity * customPrice).toFixed(2));
  });
});
