-- Additive schema for BFF dynamic persistence (holdings matrix, P&L history,
-- VaR backtesting history, risk limit rules, live surveillance alerts, and audit trail).
-- Fully compatible with V1__init_schema.sql and core-api JPA entities.

ALTER TABLE instruments ADD COLUMN IF NOT EXISTS base_price NUMERIC(18, 4);

INSERT INTO portfolios (id, name, description, currency, cash_balance, created_by)
SELECT 'port_macro_hedge_02', 'Macro Discretionary Hedge', 'Global macro strategy focused on rates, equities, and commodities', 'USD', 12500000.0000, 'usr_pm_01'
WHERE NOT EXISTS (SELECT 1 FROM portfolios WHERE id = 'port_macro_hedge_02');

INSERT INTO portfolios (id, name, description, currency, cash_balance, created_by)
SELECT 'port_tech_growth_03', 'Tech Growth Alpha', 'High-conviction active technology equity portfolio', 'USD', 4200000.0000, 'usr_pm_01'
WHERE NOT EXISTS (SELECT 1 FROM portfolios WHERE id = 'port_tech_growth_03');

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
