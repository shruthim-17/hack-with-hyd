import { useEffect, useState } from 'react';
import type { HealthResponse } from '@phoenix/shared';

/** Wave 0 shell: proves the Vite app renders and reaches the real backend health endpoint. */
export function App() {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/health')
      .then((r) =>
        r.ok
          ? (r.json() as Promise<HealthResponse>)
          : Promise.reject(new Error(`HTTP ${r.status}`)),
      )
      .then(setHealth)
      .catch((e: Error) => setError(e.message));
  }, []);

  return (
    <main className="grid min-h-full place-items-center p-8">
      <div className="space-y-3 text-center">
        <h1 className="font-display text-4xl tracking-tight text-text">Phoenix AI</h1>
        <p className="font-mono text-sm text-muted" aria-live="polite">
          {health
            ? `backend ${health.status} · db ${health.db} · ${health.aiMode}`
            : error
              ? `backend unreachable (${error})`
              : 'connecting…'}
        </p>
      </div>
    </main>
  );
}
