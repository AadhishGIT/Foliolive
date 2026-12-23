import { useState, useEffect, useCallback } from 'react';
import { Card, CardHeader, CardTitle, CardContent, Badge, Banner, Button } from '@foliolive/ui';
import { ShieldAlert, Zap } from 'lucide-react';
import { VaRMetricsCards } from './components/VaRMetricsCards';
import { MethodExplainerDialog } from './components/MethodExplainerDialog';
import { ExposureBarChart, type ExposureItem } from './components/ExposureBarChart';
import { ConcentrationChart, type AssetWeight } from './components/ConcentrationChart';
import { CorrelationHeatmap } from './components/CorrelationHeatmap';
import { VaRHistoryChart, type DailyVaRPointInput } from './components/VaRHistoryChart';
import { getGlobalMfeBus, type PortfolioRiskSummary } from '@foliolive/shared-types';

export interface RiskAppProps {
  portfolioId?: string;
  isStandalone?: boolean;
}

interface StressScenario {
  name: string;
  magnitude: string;
  impact: string;
  risk: 'CRITICAL' | 'HIGH' | 'MODERATE';
  badgeVariant: 'destructive' | 'warning' | 'outline';
  desc: string;
}

interface RiskApiPayload {
  portfolioAUM: number;
  parametricVaR95: number;
  historicalVaR99: number;
  expectedShortfall95: number;
  portfolioBeta: number;
  sectorExposures: ExposureItem[];
  assetClassExposures: ExposureItem[];
  topHoldings: AssetWeight[];
  correlation: {
    sectors: string[];
    matrix: number[][];
  };
  varHistory: DailyVaRPointInput[];
  stressScenarios: StressScenario[];
}

export function RiskApp({
  portfolioId = 'port_global_alpha_01',
  isStandalone = false,
}: RiskAppProps) {
  const [currentPortfolioId, setCurrentPortfolioId] = useState(portfolioId);
  const [data, setData] = useState<RiskApiPayload | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const fetchRiskAnalytics = useCallback(async (targetPortId: string, signal?: AbortSignal) => {
    setIsLoading(true);
    setLoadError(null);
    try {
      const token = getGlobalMfeBus().getState().token;
      const headers: HeadersInit = {};
      if (token) headers.Authorization = `Bearer ${token}`;

      const res = await fetch(`/api/risk/${encodeURIComponent(targetPortId)}`, {
        headers,
        signal,
      });
      if (!res.ok) {
        throw new Error(`Failed to fetch risk analytics (${res.status})`);
      }
      const json = await res.json();
      if (!json.success || !json.data) {
        throw new Error(json.error?.message || 'Invalid risk analytics response');
      }
      if (!signal?.aborted) {
        setData(json.data as RiskApiPayload);
      }
    } catch (err: unknown) {
      if ((err as { name?: string })?.name === 'AbortError') return;
      setLoadError(err instanceof Error ? err.message : 'Unable to load risk analytics');
    } finally {
      if (!signal?.aborted) {
        setIsLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    setCurrentPortfolioId(portfolioId);
    const controller = new AbortController();
    void fetchRiskAnalytics(portfolioId, controller.signal);

    const bus = getGlobalMfeBus();
    const unsubPortfolio = bus.subscribe('PORTFOLIO_CHANGED', (payload) => {
      setCurrentPortfolioId(payload.portfolioId);
      void fetchRiskAnalytics(payload.portfolioId);
    });

    const unsubRisk = bus.subscribe('RISK_LIVE_UPDATE', (summary: PortfolioRiskSummary) => {
      if (summary.portfolioId !== portfolioId) return;
      setData((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          portfolioBeta: summary.beta || prev.portfolioBeta,
        };
      });
    });

    return () => {
      controller.abort();
      unsubPortfolio();
      unsubRisk();
    };
  }, [portfolioId, fetchRiskAnalytics]);

  const portfolioAUM = data?.portfolioAUM || 1;
  const stressScenarios = data?.stressScenarios || [];

  return (
    <div className="space-y-6">
      {/* Top Banner & Explainer Dialog */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800/80 pb-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white flex items-center gap-2.5">
            <ShieldAlert className="w-6 h-6 text-amber-500 dark:text-amber-400" />
            Institutional Risk Engine & Value-at-Risk (VaR)
          </h1>
          <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 flex items-center gap-2">
            <span>Portfolio ID:</span>
            <span className="font-mono text-slate-800 dark:text-slate-200 font-semibold bg-slate-100 dark:bg-slate-900 px-2 py-0.5 rounded border border-slate-200 dark:border-slate-800">
              {currentPortfolioId}
            </span>
            <span>•</span>
            <span>
              Confidence Intervals:{' '}
              <strong className="text-slate-900 dark:text-white">95% & 99%</strong>
            </span>
          </p>
        </div>

        <div className="flex items-center gap-2">
          {isStandalone && (
            <Badge variant="outline" className="text-xs">
              Standalone Mode
            </Badge>
          )}
          <MethodExplainerDialog />
        </div>
      </div>

      {loadError && (
        <Banner variant="error" title="Failed to Load Risk Analytics">
          <div className="flex items-center justify-between gap-4 text-xs">
            <span>{loadError}</span>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void fetchRiskAnalytics(currentPortfolioId)}
            >
              Retry
            </Button>
          </div>
        </Banner>
      )}

      {/* VaR Metrics & Gauges */}
      <VaRMetricsCards
        portfolioAUM={portfolioAUM}
        parametricVaR95={data?.parametricVaR95 ?? 0}
        historicalVaR99={data?.historicalVaR99 ?? 0}
        expectedShortfall95={data?.expectedShortfall95 ?? 0}
        portfolioBeta={data?.portfolioBeta ?? 0}
      />

      {/* D3 Exposure & Concentration Row */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <ExposureBarChart
          sectorExposures={data?.sectorExposures ?? []}
          assetClassExposures={data?.assetClassExposures ?? []}
        />
        <ConcentrationChart topHoldings={data?.topHoldings ?? []} />
      </div>

      {/* Correlation Heatmap & VaR Exceedance History Row */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5">
          <CorrelationHeatmap
            sectors={data?.correlation?.sectors ?? []}
            matrix={data?.correlation?.matrix ?? []}
          />
        </div>
        <div className="lg:col-span-7">
          <VaRHistoryChart history={data?.varHistory ?? []} />
        </div>
      </div>

      {/* Stress Testing Scenarios Card */}
      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-semibold flex items-center gap-2">
            <Zap className="w-4 h-4 text-purple-400" />
            Historical Stress Testing Scenarios & Tail Shocks
          </CardTitle>
        </CardHeader>
        <CardContent>
          {isLoading && stressScenarios.length === 0 ? (
            <div className="text-xs font-mono text-slate-500 dark:text-slate-400 py-6 text-center">
              Computing stress testing scenarios...
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs font-mono">
              {stressScenarios.map((scenario) => (
                <div
                  key={scenario.name}
                  className="p-3.5 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col justify-between gap-2"
                >
                  <div className="flex items-start justify-between">
                    <div>
                      <div className="font-bold text-slate-900 dark:text-white font-sans text-sm">
                        {scenario.name}
                      </div>
                      <div className="text-[11px] text-slate-600 dark:text-slate-400 font-sans mt-0.5">
                        {scenario.desc}
                      </div>
                    </div>
                    <Badge variant={scenario.badgeVariant} className="text-[10px]">
                      {scenario.risk}
                    </Badge>
                  </div>
                  <div className="border-t border-slate-200 dark:border-slate-800/80 pt-2 flex items-center justify-between">
                    <span className="text-slate-600 dark:text-slate-400">P&L Impact:</span>
                    <span className="text-rose-700 dark:text-rose-400 font-bold">
                      {scenario.impact} ({scenario.magnitude})
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

export default RiskApp;
