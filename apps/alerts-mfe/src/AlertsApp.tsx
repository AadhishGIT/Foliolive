import { useState, useEffect, useCallback } from 'react';
import type { UserRole } from '@foliolive/shared-types';
import { Badge, Banner, Button } from '@foliolive/ui';
import { BellRing, ShieldCheck, AlertTriangle, SlidersHorizontal } from 'lucide-react';
import { LiveAlertFeed, type AlertFeedItem } from './components/LiveAlertFeed';
import { RiskLimitManager, type RiskLimitRule } from './components/RiskLimitManager';
import { AlertAuditHistory, type AuditRecord } from './components/AlertAuditHistory';
import { getGlobalMfeBus } from '@foliolive/shared-types';

export interface AlertsAppProps {
  portfolioId?: string;
  isStandalone?: boolean;
}

function getAuthHeaders(): HeadersInit {
  const token = getGlobalMfeBus().getState().token;
  const headers: HeadersInit = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

export function AlertsApp({
  portfolioId = 'port_global_alpha_01',
  isStandalone = false,
}: AlertsAppProps) {
  const [currentPortfolioId, setCurrentPortfolioId] = useState(portfolioId);
  const [userRole, setUserRole] = useState<UserRole>('ROLE_PM');
  const [alerts, setAlerts] = useState<AlertFeedItem[]>([]);
  const [rules, setRules] = useState<RiskLimitRule[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditRecord[]>([]);
  const [portfolios, setPortfolios] = useState<Array<{ id: string; name: string }>>([]);
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadAllSurveillanceData = useCallback(
    async (targetPortId: string, signal?: AbortSignal) => {
      setLoadError(null);
      const headers = getAuthHeaders();
      try {
        const [alertsRes, rulesRes, auditRes, portsRes] = await Promise.all([
          fetch(`/api/alerts?portfolioId=${encodeURIComponent(targetPortId)}`, { headers, signal }),
          fetch(`/api/alerts/rules?portfolioId=${encodeURIComponent(targetPortId)}`, {
            headers,
            signal,
          }),
          fetch('/api/alerts/audit', { headers, signal }),
          fetch('/api/portfolios', { headers, signal }),
        ]);

        if (!alertsRes.ok || !rulesRes.ok || !auditRes.ok) {
          throw new Error('Failed to fetch surveillance data from BFF API');
        }

        const [alertsJson, rulesJson, auditJson] = await Promise.all([
          alertsRes.json(),
          rulesRes.json(),
          auditRes.json(),
        ]);

        if (!signal?.aborted) {
          if (alertsJson.success) setAlerts(alertsJson.data || []);
          if (rulesJson.success) setRules(rulesJson.data || []);
          if (auditJson.success) setAuditLogs(auditJson.data || []);

          if (portsRes.ok) {
            const portsJson = await portsRes.json();
            if (portsJson.success && Array.isArray(portsJson.data)) {
              setPortfolios(
                portsJson.data
                  .filter((p: { isPrimary?: boolean }) => p.isPrimary !== false)
                  .map((p: { id: string; name: string }) => ({ id: p.id, name: p.name }))
              );
            }
          }
        }
      } catch (err: unknown) {
        if ((err as { name?: string })?.name === 'AbortError') return;
        setLoadError(err instanceof Error ? err.message : 'Unable to load alerts & rules');
      }
    },
    []
  );

  // Cross-MFE Event Bus connection & initial API load
  useEffect(() => {
    setCurrentPortfolioId(portfolioId);
    const controller = new AbortController();
    void loadAllSurveillanceData(portfolioId, controller.signal);

    const bus = getGlobalMfeBus();

    const globalUser = bus.getState().user;
    if (globalUser?.role) {
      setUserRole(globalUser.role as UserRole);
    }

    const unsubPortfolio = bus.subscribe('PORTFOLIO_CHANGED', (payload) => {
      setCurrentPortfolioId(payload.portfolioId);
      void loadAllSurveillanceData(payload.portfolioId);
    });

    const unsubAuth = bus.subscribe('AUTH_STATE_CHANGED', (payload) => {
      if (payload.user?.role) {
        setUserRole(payload.user.role as UserRole);
      }
    });

    const unsubAlert = bus.subscribe('ALERT_FIRED', (notification) => {
      setAlerts((prev) => {
        if (prev.some((a) => a.id === notification.id)) return prev;
        return [
          {
            id: notification.id,
            title: notification.title,
            message: notification.message,
            severity: notification.severity,
            portfolioId: notification.portfolioId,
            currentValue: notification.currentValue,
            thresholdValue: notification.thresholdValue,
            unit: notification.unit || '%',
            triggeredAt: 'Just now',
            acknowledged: false,
          },
          ...prev,
        ];
      });
    });

    const unsubCleared = bus.subscribe('ALERT_CLEARED', (cleared) => {
      setAlerts((prev) =>
        prev.map((a) =>
          a.id === cleared.alertId
            ? { ...a, acknowledged: true, acknowledgedBy: 'System Clear' }
            : a
        )
      );
    });

    return () => {
      controller.abort();
      unsubPortfolio();
      unsubAuth();
      unsubAlert();
      unsubCleared();
    };
  }, [portfolioId, loadAllSurveillanceData]);

  const handleAcknowledge = async (id: string) => {
    const acknowledgedBy = userRole === 'ROLE_PM' ? 'Lead PM' : 'Viewer';
    try {
      const res = await fetch(`/api/alerts/${encodeURIComponent(id)}/acknowledge`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ acknowledgedBy }),
      });
      if (res.ok) {
        const json = await res.json();
        if (json.success && json.data) {
          setAlerts((prev) => prev.map((a) => (a.id === id ? json.data : a)));
          return;
        }
      }
    } catch {
      // ignore network error; keep UI consistent
    }
  };

  const handleAcknowledgeAll = async () => {
    const acknowledgedBy = userRole === 'ROLE_PM' ? 'Lead PM' : 'Viewer';
    try {
      const res = await fetch('/api/alerts/acknowledge-all', {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ portfolioId: currentPortfolioId, acknowledgedBy }),
      });
      if (res.ok) {
        const json = await res.json();
        if (json.success && Array.isArray(json.data)) {
          setAlerts(json.data);
        }
      }
    } catch {
      // ignore network error
    }
  };

  const handleCreateRule = async (rule: Omit<RiskLimitRule, 'id' | 'currentValue' | 'status'>) => {
    const res = await fetch('/api/alerts/rules', {
      method: 'POST',
      headers: getAuthHeaders(),
      body: JSON.stringify({
        portfolioId: currentPortfolioId,
        name: rule.name,
        type: rule.type,
        target: rule.target,
        threshold: rule.threshold,
      }),
    });
    if (res.ok) {
      const json = await res.json();
      if (json.success && json.data) {
        setRules((prev) => [...prev, json.data]);
      }
    }
  };

  const handleUpdateRule = async (
    id: string,
    updates: Partial<Pick<RiskLimitRule, 'name' | 'type' | 'target' | 'threshold'>>
  ) => {
    const res = await fetch(`/api/alerts/rules/${encodeURIComponent(id)}`, {
      method: 'PUT',
      headers: getAuthHeaders(),
      body: JSON.stringify(updates),
    });
    if (res.ok) {
      const json = await res.json();
      if (json.success && json.data) {
        setRules((prev) => prev.map((r) => (r.id === id ? json.data : r)));
      }
    }
  };

  const handleDeleteRule = async (id: string) => {
    const res = await fetch(`/api/alerts/rules/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: getAuthHeaders(),
    });
    if (res.ok) {
      setRules((prev) => prev.filter((r) => r.id !== id));
    }
  };

  const unacknowledgedCount = alerts.filter((a) => !a.acknowledged).length;

  return (
    <div className="space-y-6">
      {/* Top Banner */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800/80 pb-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white flex items-center gap-2.5">
            <BellRing className="w-6 h-6 text-rose-500 dark:text-rose-400" />
            Mandate Limits & Real-Time Alert Surveillance
          </h1>
          <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 flex items-center gap-2">
            <span>Portfolio ID:</span>
            <span className="font-mono text-slate-800 dark:text-slate-200 font-semibold bg-slate-100 dark:bg-slate-900 px-2 py-0.5 rounded border border-slate-200 dark:border-slate-800">
              {currentPortfolioId}
            </span>
            <span>•</span>
            <span>
              Access Role:{' '}
              <strong className="text-slate-900 dark:text-white font-mono">{userRole}</strong>
            </span>
          </p>
        </div>

        <div className="flex items-center gap-2">
          {isStandalone && (
            <Badge variant="outline" className="text-xs">
              Standalone Mode
            </Badge>
          )}
          <Badge variant={unacknowledgedCount === 0 ? 'success' : 'warning'}>
            {unacknowledgedCount === 0
              ? 'Zero Critical Breaches'
              : `${unacknowledgedCount} Active Alerts`}
          </Badge>
        </div>
      </div>

      {loadError && (
        <Banner variant="error" title="Failed to Load Surveillance Data">
          <div className="flex items-center justify-between gap-4 text-xs">
            <span>{loadError}</span>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void loadAllSurveillanceData(currentPortfolioId)}
            >
              Retry
            </Button>
          </div>
        </Banner>
      )}

      {/* Surveillance Summary Row */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="p-4 rounded-lg bg-card text-card-foreground border border-border shadow-sm flex items-center gap-3">
          <div className="p-2.5 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800/60">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div>
            <div className="text-xs text-slate-600 dark:text-slate-400 font-medium font-mono">
              ACTIVE MANDATES
            </div>
            <div className="text-xl font-bold font-mono text-slate-900 dark:text-white">
              {rules.length} Rules Enforced
            </div>
          </div>
        </div>

        <div className="p-4 rounded-lg bg-card text-card-foreground border border-border shadow-sm flex items-center gap-3">
          <div className="p-2.5 rounded-full bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-400 border border-amber-200 dark:border-amber-800/60">
            <AlertTriangle className="w-5 h-5" />
          </div>
          <div>
            <div className="text-xs text-slate-600 dark:text-slate-400 font-medium font-mono">
              UNACKNOWLEDGED ALERTS
            </div>
            <div className="text-xl font-bold font-mono text-amber-700 dark:text-amber-400">
              {unacknowledgedCount}
            </div>
          </div>
        </div>

        <div className="p-4 rounded-lg bg-card text-card-foreground border border-border shadow-sm flex items-center gap-3">
          <div className="p-2.5 rounded-full bg-blue-100 dark:bg-blue-950/60 text-blue-700 dark:text-blue-400 border border-blue-200 dark:border-blue-800/60">
            <SlidersHorizontal className="w-5 h-5" />
          </div>
          <div>
            <div className="text-xs text-slate-600 dark:text-slate-400 font-medium font-mono">
              SURVEILLANCE ENGINE
            </div>
            <div className="text-xl font-bold font-mono text-emerald-700 dark:text-emerald-400">
              Real-Time WebSocket
            </div>
          </div>
        </div>
      </div>

      {/* Live Alert Feed with Accessible polite region */}
      <LiveAlertFeed
        alerts={alerts}
        onAcknowledge={(id) => void handleAcknowledge(id)}
        onAcknowledgeAll={() => void handleAcknowledgeAll()}
      />

      {/* Risk Limit Management (PM Role Restricted) */}
      <RiskLimitManager
        userRole={userRole}
        rules={rules}
        onCreateRule={handleCreateRule}
        onUpdateRule={handleUpdateRule}
        onDeleteRule={handleDeleteRule}
      />

      {/* Historical Breach Audit Trail */}
      <AlertAuditHistory logs={auditLogs} portfolios={portfolios} />
    </div>
  );
}

export default AlertsApp;
