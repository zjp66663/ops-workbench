export type UsageTone = 'ok' | 'warn' | 'bad';

/** 资源占用颜色阈值：<60% 正常，60–85% 注意，>=85% 告警。 */
export function usageTone(pct: number): UsageTone {
  const value = Number.isFinite(pct) ? pct : 0;
  if (value >= 85) return 'bad';
  if (value >= 60) return 'warn';
  return 'ok';
}
