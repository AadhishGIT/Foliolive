import { Pool, type QueryResult, type QueryResultRow } from 'pg';
import { config } from './config';
import { logger } from './logger';

const BOOTSTRAP_DDL = `
CREATE TABLE IF NOT EXISTS instruments (
    symbol VARCHAR(20) PRIMARY KEY,
    name VARCHAR(255) NOT NULL,
    asset_class VARCHAR(50) NOT NULL,
    sector VARCHAR(100) NOT NULL,
    currency VARCHAR(10) NOT NULL DEFAULT 'USD',
    base_price NUMERIC(18, 4),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE instruments ADD COLUMN IF NOT EXISTS base_price NUMERIC(18, 4);

CREATE TABLE IF NOT EXISTS portfolios (
    id VARCHAR(64) PRIMARY KEY,
    name VARCHAR(255) NOT NULL,
    description TEXT,
    currency VARCHAR(10) NOT NULL DEFAULT 'USD',
    cash_balance NUMERIC(18, 4) NOT NULL DEFAULT 0.0000,
    created_by VARCHAR(64),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS bff_portfolio_holdings (
    id VARCHAR(64) NOT NULL,
    portfolio_id VARCHAR(64) NOT NULL,
    sort_order INTEGER NOT NULL,
    symbol VARCHAR(32) NOT NULL,
    name VARCHAR(255) NOT NULL,
    sector VARCHAR(64) NOT NULL,
    asset_class VARCHAR(32) NOT NULL,
    quantity NUMERIC(18, 4) NOT NULL,
    entry_price NUMERIC(18, 4) NOT NULL,
    mark_price NUMERIC(18, 4) NOT NULL,
    prev_close NUMERIC(18, 4) NOT NULL,
    currency VARCHAR(10) NOT NULL DEFAULT 'USD',
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (portfolio_id, id)
);

CREATE TABLE IF NOT EXISTS bff_pnl_history (
    portfolio_id VARCHAR(64) NOT NULL,
    trade_date DATE NOT NULL,
    cumulative_pnl NUMERIC(18, 2) NOT NULL,
    daily_pnl NUMERIC(18, 2) NOT NULL,
    total_aum NUMERIC(18, 2) NOT NULL,
    PRIMARY KEY (portfolio_id, trade_date)
);

CREATE TABLE IF NOT EXISTS bff_var_history (
    portfolio_id VARCHAR(64) NOT NULL,
    trade_date DATE NOT NULL,
    daily_return_percent NUMERIC(8, 2) NOT NULL,
    var95_percent NUMERIC(8, 2) NOT NULL,
    var99_percent NUMERIC(8, 2) NOT NULL,
    is_breach_95 BOOLEAN NOT NULL DEFAULT FALSE,
    is_breach_99 BOOLEAN NOT NULL DEFAULT FALSE,
    PRIMARY KEY (portfolio_id, trade_date)
);

CREATE TABLE IF NOT EXISTS bff_risk_limit_rules (
    id VARCHAR(64) PRIMARY KEY,
    portfolio_id VARCHAR(64) NOT NULL,
    name VARCHAR(255) NOT NULL,
    type VARCHAR(64) NOT NULL,
    target VARCHAR(100) NOT NULL,
    threshold NUMERIC(18, 4) NOT NULL,
    unit VARCHAR(20) NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS bff_alerts (
    id VARCHAR(128) PRIMARY KEY,
    portfolio_id VARCHAR(64) NOT NULL,
    risk_limit_id VARCHAR(64),
    type VARCHAR(64) NOT NULL,
    severity VARCHAR(20) NOT NULL,
    title VARCHAR(255) NOT NULL,
    message TEXT NOT NULL,
    current_value NUMERIC(18, 4) NOT NULL,
    threshold_value NUMERIC(18, 4) NOT NULL,
    unit VARCHAR(20) NOT NULL,
    triggered_at VARCHAR(64) NOT NULL,
    acknowledged BOOLEAN NOT NULL DEFAULT FALSE,
    acknowledged_by VARCHAR(100),
    acknowledged_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS bff_alert_audit_logs (
    id VARCHAR(128) PRIMARY KEY,
    portfolio_id VARCHAR(64) NOT NULL,
    policy_name VARCHAR(255) NOT NULL,
    triggered_at VARCHAR(64) NOT NULL,
    resolved_at VARCHAR(64) NOT NULL,
    peak_value VARCHAR(64) NOT NULL,
    limit_threshold VARCHAR(64) NOT NULL,
    outcome VARCHAR(64) NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_bff_holdings_portfolio_order ON bff_portfolio_holdings(portfolio_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_bff_rules_portfolio ON bff_risk_limit_rules(portfolio_id);
CREATE INDEX IF NOT EXISTS idx_bff_alerts_portfolio ON bff_alerts(portfolio_id);
CREATE INDEX IF NOT EXISTS idx_bff_audit_portfolio ON bff_alert_audit_logs(portfolio_id);
`;

export class DatabaseService {
  private pool: Pool | null = null;
  private connected = false;
  private lastError: string | null = null;

  public async connect(): Promise<boolean> {
    if (!config.postgres.enabled) {
      logger.info('PostgreSQL disabled via POSTGRES_ENABLED=false; using in-memory store');
      return false;
    }

    try {
      this.pool = config.postgres.connectionString
        ? new Pool({
            connectionString: config.postgres.connectionString,
            ssl: config.postgres.ssl ? { rejectUnauthorized: false } : undefined,
            connectionTimeoutMillis: 3000,
            max: 10,
          })
        : new Pool({
            host: config.postgres.host,
            port: config.postgres.port,
            database: config.postgres.database,
            user: config.postgres.user,
            password: config.postgres.password,
            ssl: config.postgres.ssl ? { rejectUnauthorized: false } : undefined,
            connectionTimeoutMillis: 3000,
            max: 10,
          });

      await this.pool.query('SELECT 1');
      await this.pool.query(BOOTSTRAP_DDL);

      this.connected = true;
      this.lastError = null;
      logger.info(
        {
          host: config.postgres.host,
          port: config.postgres.port,
          database: config.postgres.database,
        },
        'Connected to PostgreSQL and verified schema'
      );
      return true;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      this.lastError = msg;
      this.connected = false;
      if (this.pool) {
        await this.pool.end().catch(() => undefined);
        this.pool = null;
      }
      logger.warn(
        { err: msg, host: config.postgres.host, port: config.postgres.port },
        'PostgreSQL unavailable; falling back to in-memory store'
      );
      return false;
    }
  }

  public isConnected(): boolean {
    return this.connected && this.pool !== null;
  }

  public getStatus(): {
    connected: boolean;
    storage: 'postgres' | 'memory';
    host: string;
    port: number;
    database: string;
    lastError: string | null;
  } {
    return {
      connected: this.isConnected(),
      storage: this.isConnected() ? 'postgres' : 'memory',
      host: config.postgres.host,
      port: config.postgres.port,
      database: config.postgres.database,
      lastError: this.lastError,
    };
  }

  public async query<T extends QueryResultRow = QueryResultRow>(
    text: string,
    params?: unknown[]
  ): Promise<QueryResult<T>> {
    if (!this.pool || !this.connected) {
      throw new Error('PostgreSQL database is not connected');
    }
    return this.pool.query<T>(text, params);
  }

  public async close(): Promise<void> {
    if (this.pool) {
      await this.pool.end().catch(() => undefined);
      this.pool = null;
    }
    this.connected = false;
  }
}
