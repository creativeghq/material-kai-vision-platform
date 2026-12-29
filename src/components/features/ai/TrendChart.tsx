import React from 'react';
import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

import { formatDate } from '@/utils/datetime';
import type { TrendPoint } from './resultFacts';

/** One measure over time: hover for the exact figure of a day. */
const TrendChart: React.FC<{
  label: string;
  points: TrendPoint[];
  format?: (v: number) => string;
  height?: number;
}> = ({ label, points, format = (v) => v.toLocaleString('en-US'), height = 88 }) => {
  const gradient = React.useId();
  const monthly = points.length > 1 && Date.parse(points[1].date) - Date.parse(points[0].date) > 20 * 86400000;
  const tick = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString('en-GB', monthly
    ? { month: 'short', year: 'numeric' }
    : { day: 'numeric', month: 'short' });
  return (
    <div role="img" aria-label={`${label}: ${points.length} points, from ${format(points[0].v)} to ${format(points[points.length - 1].v)}`}>
      <ResponsiveContainer width="100%" height={height}>
        <AreaChart data={points} margin={{ top: 6, right: 2, bottom: 0, left: 2 }}>
          <defs>
            <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="hsl(var(--chart-1))" stopOpacity={0.25} />
              <stop offset="100%" stopColor="hsl(var(--chart-1))" stopOpacity={0} />
            </linearGradient>
          </defs>
          <XAxis
            dataKey="date"
            tickFormatter={tick}
            ticks={[points[0].date, points[points.length - 1].date]}
            interval="preserveStartEnd"
            tick={{ fontSize: 11, fill: 'hsl(var(--muted-foreground))' }}
            tickLine={false}
            axisLine={{ stroke: 'hsl(var(--hairline))' }}
          />
          <YAxis hide domain={[0, 'dataMax']} />
          <Tooltip
            formatter={(v: unknown) => [format(Number(v)), label]}
            labelFormatter={(d) => formatDate(String(d))}
            contentStyle={{ background: 'hsl(var(--card))', border: '1px solid hsl(var(--hairline))', borderRadius: 8, fontSize: 12, color: 'hsl(var(--foreground))' }}
            itemStyle={{ color: 'hsl(var(--foreground))' }}
          />
          <Area type="monotone" dataKey="v" stroke="hsl(var(--chart-1))" strokeWidth={2} fill={`url(#${gradient})`} isAnimationActive={false} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
};

export default TrendChart;
