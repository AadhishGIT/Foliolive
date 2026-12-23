import { useRef, useState, useEffect, useMemo } from 'react';
import * as d3 from 'd3';
import { Card, CardHeader, CardTitle, CardContent, Button } from '@foliolive/ui';
import { BarChart3 } from 'lucide-react';

export interface ExposureItem {
  name: string;
  portfolioWeight: number;
  benchmarkWeight: number;
  limitCap: number;
  patternId: string;
  color: string;
}

export interface ExposureBarChartProps {
  sectorExposures?: ExposureItem[];
  assetClassExposures?: ExposureItem[];
}

export function ExposureBarChart({
  sectorExposures = [],
  assetClassExposures = [],
}: ExposureBarChartProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [viewMode, setViewMode] = useState<'sector' | 'assetClass'>('sector');
  const [dimensions, setDimensions] = useState({ width: 480, height: 260 });
  const [hoveredItem, setHoveredItem] = useState<ExposureItem | null>(null);

  const data = viewMode === 'sector' ? sectorExposures : assetClassExposures;

  // Resize observer
  useEffect(() => {
    if (!containerRef.current) return;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.contentRect.width > 50) {
          setDimensions({
            width: entry.contentRect.width,
            height: 260,
          });
        }
      }
    });
    observer.observe(containerRef.current);
    return () => observer.disconnect();
  }, []);

  const margin = { top: 20, right: 20, bottom: 45, left: 45 };
  const chartWidth = Math.max(dimensions.width - margin.left - margin.right, 200);
  const chartHeight = Math.max(dimensions.height - margin.top - margin.bottom, 120);

  const xScale = useMemo(() => {
    return d3
      .scaleBand()
      .domain(data.map((d) => d.name))
      .range([0, chartWidth])
      .padding(0.3);
  }, [data, chartWidth]);

  const yScale = useMemo(() => {
    const maxVal = d3.max(data, (d) => Math.max(d.portfolioWeight, d.limitCap)) || 40;
    return d3
      .scaleLinear()
      .domain([0, maxVal * 1.1])
      .range([chartHeight, 0]);
  }, [data, chartHeight]);

  return (
    <Card className="h-full flex flex-col justify-between">
      <CardHeader className="pb-2">
        <div className="flex items-center justify-between">
          <CardTitle className="text-sm font-semibold flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-blue-400" />
            Exposure vs Policy Limit (D3 Bars)
          </CardTitle>
          <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded p-0.5">
            <Button
              variant={viewMode === 'sector' ? 'default' : 'ghost'}
              size="sm"
              onClick={() => setViewMode('sector')}
              className={`text-[10px] h-6 px-2 ${
                viewMode === 'sector' ? '' : 'text-slate-700 dark:text-slate-300'
              }`}
            >
              Sector
            </Button>
            <Button
              variant={viewMode === 'assetClass' ? 'default' : 'ghost'}
              size="sm"
              onClick={() => setViewMode('assetClass')}
              className={`text-[10px] h-6 px-2 ${
                viewMode === 'assetClass' ? '' : 'text-slate-700 dark:text-slate-300'
              }`}
            >
              Asset Class
            </Button>
          </div>
        </div>
      </CardHeader>

      <CardContent className="flex-1 p-2">
        <div ref={containerRef} className="w-full relative">
          <svg
            width={dimensions.width}
            height={dimensions.height}
            viewBox={`0 0 ${dimensions.width} ${dimensions.height}`}
            role="img"
            aria-label="Sector exposure bar chart with policy limits"
            className="overflow-visible select-none"
          >
            <defs>
              <pattern
                id="pat-stripes"
                width="8"
                height="8"
                patternUnits="userSpaceOnUse"
                patternTransform="rotate(45)"
              >
                <rect width="8" height="8" fill="#3b82f6" />
                <line x1="0" y1="0" x2="0" y2="8" stroke="rgba(255,255,255,0.2)" strokeWidth="2" />
              </pattern>
              <pattern id="pat-dots" width="6" height="6" patternUnits="userSpaceOnUse">
                <rect width="6" height="6" fill="#10b981" />
                <circle cx="3" cy="3" r="1.2" fill="rgba(255,255,255,0.3)" />
              </pattern>
              <pattern id="pat-cross" width="6" height="6" patternUnits="userSpaceOnUse">
                <rect width="6" height="6" fill="#8b5cf6" />
                <path d="M0,0 L6,6 M6,0 L0,6" stroke="rgba(255,255,255,0.2)" strokeWidth="1" />
              </pattern>
              <pattern id="pat-diag" width="6" height="6" patternUnits="userSpaceOnUse">
                <rect width="6" height="6" fill="#f59e0b" />
                <path d="M0,6 L6,0" stroke="rgba(255,255,255,0.25)" strokeWidth="1.5" />
              </pattern>
              <pattern id="pat-grid" width="8" height="8" patternUnits="userSpaceOnUse">
                <rect width="8" height="8" fill="#06b6d4" />
                <path d="M0,4 L8,4 M4,0 L4,8" stroke="rgba(255,255,255,0.25)" strokeWidth="1" />
              </pattern>
              <pattern id="pat-vert" width="6" height="6" patternUnits="userSpaceOnUse">
                <rect width="6" height="6" fill="#f97316" />
                <line
                  x1="3"
                  y1="0"
                  x2="3"
                  y2="6"
                  stroke="rgba(255,255,255,0.25)"
                  strokeWidth="1.5"
                />
              </pattern>
              <pattern id="pat-checker" width="6" height="6" patternUnits="userSpaceOnUse">
                <rect width="6" height="6" fill="#14b8a6" />
                <rect width="3" height="3" fill="rgba(255,255,255,0.2)" />
                <rect x="3" y="3" width="3" height="3" fill="rgba(255,255,255,0.2)" />
              </pattern>
              <pattern id="pat-waves" width="8" height="8" patternUnits="userSpaceOnUse">
                <rect width="8" height="8" fill="#ec4899" />
                <path
                  d="M0,4 Q2,2 4,4 T8,4"
                  fill="none"
                  stroke="rgba(255,255,255,0.25)"
                  strokeWidth="1.2"
                />
              </pattern>
            </defs>

            <g transform={`translate(${margin.left}, ${margin.top})`}>
              {/* Horizontal Grid Lines */}
              {yScale.ticks(5).map((t) => (
                <g key={t} transform={`translate(0, ${yScale(t)})`}>
                  <line
                    x1={0}
                    y1={0}
                    x2={chartWidth}
                    y2={0}
                    stroke="#334155"
                    strokeDasharray="2,2"
                    strokeOpacity={0.35}
                  />
                  <text
                    x={-8}
                    y={0}
                    dy="0.32em"
                    textAnchor="end"
                    className="text-[10px] font-mono fill-slate-400"
                  >
                    {t}%
                  </text>
                </g>
              ))}

              {/* Bars */}
              {data.map((item) => {
                const x = xScale(item.name) || 0;
                const bandW = xScale.bandwidth();
                const barY = yScale(item.portfolioWeight);
                const barH = Math.max(0, chartHeight - barY);
                const capY = yScale(item.limitCap);
                const isBreached = item.portfolioWeight > item.limitCap;

                return (
                  <g key={item.name}>
                    <rect
                      x={x}
                      y={barY}
                      width={bandW}
                      height={barH}
                      fill={`url(#${item.patternId})`}
                      stroke={isBreached ? '#ef4444' : 'transparent'}
                      strokeWidth={isBreached ? 2 : 0}
                      rx={2}
                      tabIndex={0}
                      role="graphics-symbol"
                      aria-label={`${item.name}: ${item.portfolioWeight}%, Policy Limit: ${item.limitCap}%`}
                      className="cursor-pointer transition-opacity hover:opacity-90 focus:outline-none"
                      onMouseEnter={() => setHoveredItem(item)}
                      onMouseLeave={() => setHoveredItem(null)}
                      onFocus={() => setHoveredItem(item)}
                      onBlur={() => setHoveredItem(null)}
                    />

                    {/* Policy limit cap line */}
                    <line
                      x1={x - 3}
                      y1={capY}
                      x2={x + bandW + 3}
                      y2={capY}
                      stroke="#ef4444"
                      strokeWidth={2}
                    />

                    {/* Benchmark marker */}
                    <circle
                      cx={x + bandW / 2}
                      cy={yScale(item.benchmarkWeight)}
                      r={3}
                      fill="#ffffff"
                      stroke="#0f172a"
                      strokeWidth={1.5}
                    />

                    {/* Label */}
                    <text
                      x={x + bandW / 2}
                      y={chartHeight + 16}
                      textAnchor="middle"
                      className="text-[10px] font-mono fill-slate-400"
                    >
                      {item.name}
                    </text>
                  </g>
                );
              })}
            </g>
          </svg>

          {hoveredItem && (
            <div className="absolute top-2 right-2 bg-slate-900 border border-slate-700 rounded-md p-2 shadow-lg text-xs font-mono pointer-events-none z-20">
              <div className="text-white font-bold">{hoveredItem.name}</div>
              <div className="text-blue-400">Portfolio: {hoveredItem.portfolioWeight}%</div>
              <div className="text-slate-300">Benchmark: {hoveredItem.benchmarkWeight}%</div>
              <div className="text-rose-400">Limit Cap: {hoveredItem.limitCap}%</div>
            </div>
          )}
        </div>

        <table className="sr-only">
          <caption>Sector Exposure vs Limits</caption>
          <thead>
            <tr>
              <th scope="col">Category</th>
              <th scope="col">Portfolio Weight (%)</th>
              <th scope="col">Benchmark (%)</th>
              <th scope="col">Policy Limit (%)</th>
            </tr>
          </thead>
          <tbody>
            {data.map((d) => (
              <tr key={d.name}>
                <td>{d.name}</td>
                <td>{d.portfolioWeight}%</td>
                <td>{d.benchmarkWeight}%</td>
                <td>{d.limitCap}%</td>
              </tr>
            ))}
          </tbody>
        </table>
      </CardContent>
    </Card>
  );
}
