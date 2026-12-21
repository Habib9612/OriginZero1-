import http from 'node:http';

export interface BenchmarkMetrics {
  endpoint: string;
  totalRequests: number;
  successfulRequests: number;
  failedRequests: number;
  p50LatencyMs: number;
  p95LatencyMs: number;
  p99LatencyMs: number;
  minLatencyMs: number;
  maxLatencyMs: number;
  throughputRps: number;
  errorRate: number;
}

export interface BenchmarkSuiteResult {
  timestamp: string;
  durationMs: number;
  endpoints: BenchmarkMetrics[];
  summary: {
    totalRequests: number;
    successRate: number;
    avgLatencyMs: number;
  };
}

async function requestLocalEndpoint(
  port: number,
  path: string,
  method = 'GET',
  headers: Record<string, string> = {},
  body?: string
): Promise<{ status: number; durationMs: number }> {
  return new Promise((resolve, reject) => {
    const start = performance.now();
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path,
        method,
        headers: {
          'Content-Type': 'application/json',
          ...headers,
        },
        timeout: 5000,
      },
      (res) => {
        res.on('data', () => {});
        res.on('end', () => {
          resolve({
            status: res.statusCode || 0,
            durationMs: performance.now() - start,
          });
        });
      }
    );

    req.on('error', (err) => reject(err));
    req.on('timeout', () => {
      req.destroy(new Error('Request timed out'));
    });

    if (body) {
      req.write(body);
    }
    req.end();
  });
}

export async function runApiBenchmark(
  port = 3000,
  requestsPerEndpoint = 20,
  authHeaders: Record<string, string> = {}
): Promise<BenchmarkSuiteResult> {
  const suiteStart = Date.now();
  const testEndpoints = [
    { path: '/api/health', method: 'GET' },
    { path: '/api/integrations/status', method: 'GET' },
    { path: '/llms.txt', method: 'GET' },
    { path: '/openapi.json', method: 'GET' },
  ];

  const results: BenchmarkMetrics[] = [];
  let grandTotal = 0;
  let grandSuccess = 0;
  const allDurations: number[] = [];

  for (const ep of testEndpoints) {
    const latencies: number[] = [];
    let successCount = 0;
    let failCount = 0;
    const epHeaders = ep.path === '/api/integrations/status' ? authHeaders : {};

    const startBench = performance.now();
    for (let i = 0; i < requestsPerEndpoint; i++) {
      try {
        const resp = await requestLocalEndpoint(port, ep.path, ep.method, epHeaders);
        latencies.push(resp.durationMs);
        allDurations.push(resp.durationMs);
        grandTotal++;
        if (resp.status >= 200 && resp.status < 400) {
          successCount++;
          grandSuccess++;
        } else {
          failCount++;
        }
      } catch {
        latencies.push(5000);
        failCount++;
        grandTotal++;
      }
    }
    const totalTimeSec = (performance.now() - startBench) / 1000;
    latencies.sort((a, b) => a - b);

    const p50 = latencies[Math.floor(latencies.length * 0.5)] || 0;
    const p95 = latencies[Math.floor(latencies.length * 0.95)] || 0;
    const p99 = latencies[Math.floor(latencies.length * 0.99)] || 0;
    const min = latencies[0] || 0;
    const max = latencies[latencies.length - 1] || 0;

    results.push({
      endpoint: `${ep.method} ${ep.path}`,
      totalRequests: requestsPerEndpoint,
      successfulRequests: successCount,
      failedRequests: failCount,
      p50LatencyMs: Math.round(p50 * 10) / 10,
      p95LatencyMs: Math.round(p95 * 10) / 10,
      p99LatencyMs: Math.round(p99 * 10) / 10,
      minLatencyMs: Math.round(min * 10) / 10,
      maxLatencyMs: Math.round(max * 10) / 10,
      throughputRps: Math.round((requestsPerEndpoint / totalTimeSec) * 10) / 10,
      errorRate: Math.round((failCount / requestsPerEndpoint) * 1000) / 10,
    });
  }

  const avgLatency =
    allDurations.length > 0
      ? Math.round((allDurations.reduce((a, b) => a + b, 0) / allDurations.length) * 10) / 10
      : 0;

  return {
    timestamp: new Date().toISOString(),
    durationMs: Date.now() - suiteStart,
    endpoints: results,
    summary: {
      totalRequests: grandTotal,
      successRate: grandTotal > 0 ? Math.round((grandSuccess / grandTotal) * 1000) / 10 : 0,
      avgLatencyMs: avgLatency,
    },
  };
}
