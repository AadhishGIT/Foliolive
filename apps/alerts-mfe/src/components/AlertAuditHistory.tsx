import { useState } from 'react';
import { Card, CardHeader, CardTitle, CardContent, Badge } from '@foliolive/ui';
import { History } from 'lucide-react';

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

export interface AlertAuditHistoryProps {
  logs?: AuditRecord[];
  portfolios?: Array<{ id: string; name: string }>;
}

export function AlertAuditHistory({ logs = [], portfolios = [] }: AlertAuditHistoryProps) {
  const [filterPortfolio, setFilterPortfolio] = useState<string>('ALL');

  const filteredLogs = logs.filter((log) => {
    if (filterPortfolio !== 'ALL' && log.portfolioId !== filterPortfolio) return false;
    return true;
  });

  const portfolioOptions =
    portfolios.length > 0
      ? portfolios
      : Array.from(new Set(logs.map((l) => l.portfolioId))).map((id) => ({ id, name: id }));

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-blue-400" />
            <CardTitle className="text-sm font-semibold text-slate-900 dark:text-white">
              Historical Breach Audit Trail
            </CardTitle>
          </div>

          <div className="flex items-center gap-2">
            <label
              htmlFor="audit-filter-select"
              className="text-xs text-slate-600 dark:text-slate-400 font-mono"
            >
              Filter:
            </label>
            <select
              id="audit-filter-select"
              value={filterPortfolio}
              onChange={(e) => setFilterPortfolio(e.target.value)}
              className="bg-slate-100 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-xs text-slate-900 dark:text-slate-200 rounded px-2.5 py-1 font-mono focus:outline-none"
            >
              <option value="ALL">All Portfolios</option>
              {portfolioOptions.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
        </div>
      </CardHeader>

      <CardContent>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs font-mono">
            <thead className="bg-slate-100 dark:bg-slate-950/70 text-slate-700 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800 uppercase text-[10px]">
              <tr>
                <th className="p-3">Trigger Time</th>
                <th className="p-3">Resolution Time</th>
                <th className="p-3">Portfolio</th>
                <th className="p-3">Breached Policy</th>
                <th className="p-3 text-right">Peak Level</th>
                <th className="p-3 text-right">Policy Limit</th>
                <th className="p-3 text-center">Outcome</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800/60">
              {filteredLogs.length === 0 ? (
                <tr>
                  <td
                    colSpan={7}
                    className="p-6 text-center text-slate-500 dark:text-slate-400 font-sans"
                  >
                    No historical breach records found for the selected filter.
                  </td>
                </tr>
              ) : (
                filteredLogs.map((log) => (
                  <tr
                    key={log.id}
                    className="hover:bg-slate-100/60 dark:hover:bg-slate-900/40 transition-colors"
                  >
                    <td className="p-3 text-slate-700 dark:text-slate-300">{log.triggeredAt}</td>
                    <td className="p-3 text-slate-600 dark:text-slate-400">{log.resolvedAt}</td>
                    <td className="p-3 text-slate-900 dark:text-white font-semibold">
                      {log.portfolioId}
                    </td>
                    <td className="p-3 text-slate-700 dark:text-slate-300 font-sans">
                      {log.policyName}
                    </td>
                    <td className="p-3 text-right text-rose-700 dark:text-rose-400 font-bold">
                      {log.peakValue}
                    </td>
                    <td className="p-3 text-right text-slate-600 dark:text-slate-400">
                      {log.limitThreshold}
                    </td>
                    <td className="p-3 text-center">
                      <Badge
                        variant={
                          log.outcome === 'PORTFOLIO_REBALANCED'
                            ? 'success'
                            : log.outcome === 'ACKNOWLEDGED_PM'
                              ? 'default'
                              : 'warning'
                        }
                        className="text-[10px]"
                      >
                        {log.outcome.replace(/_/g, ' ')}
                      </Badge>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </CardContent>
    </Card>
  );
}
