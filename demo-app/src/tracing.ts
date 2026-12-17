/**
 * Optional OpenTelemetry tracing. Initialised only when OTEL_EXPORTER_OTLP_ENDPOINT is set;
 * any failure is logged and swallowed so ShopNest never crashes because of telemetry.
 */
export async function initTracing(serviceVersion: string): Promise<{ shutdown(): Promise<void> } | null> {
  const endpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
  if (!endpoint) return null;
  try {
    const [{ NodeSDK }, { OTLPTraceExporter }, { HttpInstrumentation }, { ExpressInstrumentation }, { resourceFromAttributes }, semconv] =
      await Promise.all([
        import('@opentelemetry/sdk-node'),
        import('@opentelemetry/exporter-trace-otlp-http'),
        import('@opentelemetry/instrumentation-http'),
        import('@opentelemetry/instrumentation-express'),
        import('@opentelemetry/resources'),
        import('@opentelemetry/semantic-conventions'),
      ]);
    const sdk = new NodeSDK({
      resource: resourceFromAttributes({
        [semconv.ATTR_SERVICE_NAME]: process.env.OTEL_SERVICE_NAME ?? 'shopnest',
        [semconv.ATTR_SERVICE_VERSION]: serviceVersion,
      }),
      traceExporter: new OTLPTraceExporter({ url: `${endpoint.replace(/\/$/, '')}/v1/traces` }),
      instrumentations: [new HttpInstrumentation(), new ExpressInstrumentation()],
    });
    sdk.start();
    return { shutdown: () => sdk.shutdown() };
  } catch (err) {
    process.stderr.write(
      `${JSON.stringify({ level: 40, service: 'shopnest', msg: `OpenTelemetry disabled: ${err instanceof Error ? err.message : 'init failed'}` })}\n`,
    );
    return null;
  }
}
