import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { User } from '@phoenix/shared';
import { createMockApi, type MockApi } from './mockApi';
import { devopsUser, report } from './fixtures';
import { renderPage } from './utils';

const mocks = vi.hoisted(() => ({ api: null as unknown as MockApi }));
vi.mock('@/lib/api/endpoints', async (orig) => {
  const actual = await orig<Record<string, unknown>>();
  return {
    ...actual,
    get api() {
      return mocks.api;
    },
  };
});

import AnalyticsPage from '@/pages/AnalyticsPage';
import InvestigationPage from '@/pages/InvestigationPage';
import MemoryPage from '@/pages/MemoryPage';
import SelfHealingPage from '@/pages/SelfHealingPage';
import SettingsPage from '@/pages/SettingsPage';

const admin: User = { ...devopsUser, role: 'ADMIN' };

beforeEach(() => {
  mocks.api = createMockApi();
  mocks.api.analytics.recovery.mockResolvedValue({
    total: 3,
    succeeded: 2,
    failed: 1,
    successRate: 2 / 3,
    byAction: [{ actionId: 'ROLLBACK_DEPLOYMENT', succeeded: 2, failed: 0, effectiveness: 1 }],
    aiAccuracy: { confirmed: 2, corrected: 1, rate: 2 / 3 },
  });
  mocks.api.analytics.overview.mockResolvedValue({
    monitoredApps: 1,
    healthyApps: 1,
    unhealthyApps: 0,
    activeIncidents: 0,
    criticalIncidents: 0,
    successfulRecoveries: 2,
    recoverySuccessRate: 0.66,
    avgMttrMs: 60_000,
    avgMttdMs: 5_000,
    aiAccuracy: 0.66,
    sparklines: {},
  });
  mocks.api.analytics.incidents.mockResolvedValue({
    trend: [{ date: '2026-12-17', count: 2 }],
    bySeverity: [{ severity: 'P1', count: 2 }],
    byCategory: [{ category: 'DATABASE', count: 2 }],
    topServices: [{ applicationName: 'checkout-api', count: 2 }],
    mttrTrend: [{ date: '2026-12-17', mttrMs: 60_000, mttdMs: 5_000 }],
  });
  mocks.api.audit.verify.mockResolvedValue({
    intact: true,
    checked: 42,
    firstBrokenSeq: null,
    headHash: 'a'.repeat(64),
  });
  mocks.api.config.get.mockResolvedValue({
    detection: {
      errorRatePct: 5,
      latencyMs: 2000,
      cpuPct: 90,
      memoryPct: 90,
      repeatedExceptions: 5,
      exceptionWindowMs: 60000,
      breachesK: 2,
      windowN: 3,
      cooldownMs: 60000,
    },
    safety: { allowAutomaticInProd: false, actionModes: {}, disabledActions: [] },
    notifications: { emailEnabled: false, webhookEnabled: true },
  });
  mocks.api.memory.statistics.mockResolvedValue({
    backend: 'local-fallback',
    hindsightReachable: false,
    banks: 1,
    total: 4,
    byOutcome: { SUCCESS: 3, FAILED: 1 },
    byCategory: [],
    actionPerformance: [],
  });
});

describe('page smoke tests (real API shapes, mocked transport)', () => {
  it('Self-healing shows pending approvals, audit chain and stats', async () => {
    renderPage(<SelfHealingPage />, { user: devopsUser });
    expect(await screen.findByText('Chain intact')).toBeInTheDocument();
    expect(await screen.findByText(/Approval needed/)).toBeInTheDocument();
    expect(screen.getByText('No recovery attempts yet.')).toBeInTheDocument();
  });

  it('Memory shows the fallback label and runs a recall search', async () => {
    const user = userEvent.setup();
    mocks.api.memory.search.mockResolvedValue(report.memory);
    renderPage(<MemoryPage />, { user: devopsUser });
    expect(await screen.findByText('Hindsight unreachable')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Symptom or error'), 'checkout timeouts');
    await user.click(screen.getByRole('button', { name: /Recall/ }));
    await waitFor(() =>
      expect(mocks.api.memory.search).toHaveBeenCalledWith(
        expect.objectContaining({ query: 'checkout timeouts', topK: 8 }),
      ),
    );
    expect(await screen.findByText('Rollback of v2.3.1 restored checkout')).toBeInTheDocument();
  });

  it('AI investigation shows run details and memory matches', async () => {
    renderPage(<InvestigationPage />, { user: devopsUser });
    expect(
      await screen.findByText('Deterministic fallback', { selector: 'dd' }),
    ).toBeInTheDocument();
    expect(await screen.findByText('Restart did not help')).toBeInTheDocument();
  });

  it('Analytics renders KPIs and direct-labelled distributions', async () => {
    renderPage(<AnalyticsPage />, { user: devopsUser });
    expect(await screen.findByRole('list', { name: 'Incidents by category' })).toBeInTheDocument();
    expect(screen.getAllByText('1m 0s').length).toBeGreaterThan(0);
  });

  it('Settings security center is admin-only', async () => {
    renderPage(<SettingsPage />, { route: '/?tab=security', user: devopsUser });
    expect(await screen.findByText('The Security center is for admins.')).toBeInTheDocument();
  });

  it('Settings security center lists masked secrets for admins', async () => {
    mocks.api.security.status.mockResolvedValue({
      masterKeyLoaded: true,
      activeKid: 'kek-1',
      fallbackMode: false,
      envEncrypted: true,
      secrets: [
        {
          name: 'GROQ_API_KEY',
          configured: true,
          masked: 'gsk_••••1234',
          kid: 'kek-1',
          lastRotatedAt: null,
        },
      ],
      redactions: { last7Days: 3, total: 9 },
      auditChainIntact: true,
    });
    renderPage(<SettingsPage />, { route: '/?tab=security', user: admin });
    expect(await screen.findByText('gsk_••••1234')).toBeInTheDocument();
    expect(screen.getByText('Master key loaded')).toBeInTheDocument();
  });
});
