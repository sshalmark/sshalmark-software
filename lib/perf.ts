export interface PerfMetricEntry {
  operation: string;
  target: string;
  durationMs: number;
  count?: number;
  source: "server" | "api" | "ui";
  timestamp: number;
}

const MAX_RECENT_METRICS = 50;
const recentMetrics: PerfMetricEntry[] = [];

function recordMetric(entry: PerfMetricEntry): void {
  recentMetrics.push(entry);
  if (recentMetrics.length > MAX_RECENT_METRICS) {
    recentMetrics.shift();
  }
}

export function getRecentPerfMetrics(): readonly PerfMetricEntry[] {
  return recentMetrics;
}

export async function measureAsync<T>(
  operation: string,
  target: string,
  source: PerfMetricEntry["source"],
  fn: () => Promise<T>,
  extractCount?: (result: T) => number | undefined
): Promise<T> {
  const canMark =
    typeof performance !== "undefined" &&
    typeof performance.now === "function";
  const start = canMark ? performance.now() : Date.now();
  const markName = canMark ? `perf:${operation}:${target}:${start}` : "";

  if (canMark && typeof performance.mark === "function") {
    try {
      performance.mark(markName);
    } catch {
      // Ignore performance mark quota errors in constrained runtimes.
    }
  }

  try {
    const result = await fn();
    const end = canMark ? performance.now() : Date.now();
    const durationMs = Math.round((end - start) * 100) / 100;

    if (canMark && typeof performance.measure === "function") {
      try {
        performance.measure(`${operation}:${target}`, markName);
      } catch {
        // Ignore measure errors if mark was cleared.
      }
    }

    recordMetric({
      operation,
      target,
      durationMs,
      count: extractCount ? extractCount(result) : undefined,
      source,
      timestamp: Date.now(),
    });

    return result;
  } catch (err) {
    const end = canMark ? performance.now() : Date.now();
    recordMetric({
      operation: `${operation}:error`,
      target,
      durationMs: Math.round((end - start) * 100) / 100,
      source,
      timestamp: Date.now(),
    });
    throw err;
  }
}
