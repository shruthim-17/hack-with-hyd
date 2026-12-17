import { screen } from '@testing-library/react';
import { ApiRequestError } from '@/lib/api/client';
import { createMockApi, type MockApi } from './mockApi';
import { devopsUser, INCIDENT_ID } from './fixtures';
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

import IncidentDetailsPage from '@/pages/IncidentDetailsPage';

beforeEach(() => {
  mocks.api = createMockApi();
});

const route = { route: `/incidents/${INCIDENT_ID}`, path: '/incidents/:id', user: devopsUser };

describe('IncidentDetailsPage', () => {
  it('renders evidence, memories, approval, timeline and comparison from the API', async () => {
    renderPage(<IncidentDetailsPage />, route);
    expect(
      await screen.findByText('checkout-api: database timeouts after deploy v2.3.1'),
    ).toBeInTheDocument();
    expect(await screen.findByText('ECONNTIMEOUT in checkout logs')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Show evidence log:abc123' })).toBeInTheDocument();
    expect(await screen.findByText('Rollback of v2.3.1 restored checkout')).toBeInTheDocument();
    expect(screen.getAllByText('outcome SUCCESS').length).toBeGreaterThan(0);
    expect(screen.getAllByText('outcome FAILED').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Local fallback').length).toBeGreaterThan(0);
    expect(screen.getByText(/bank phoenix-checkout-api/)).toBeInTheDocument();
    expect(await screen.findByText(/Approval needed/)).toBeInTheDocument();
    expect(screen.getByText('Approval requested for rollback')).toBeInTheDocument();
    expect(await screen.findByText(/Memory adds \+35% confidence/)).toBeInTheDocument();
    expect(mocks.api.ai.compare).toHaveBeenCalledWith(INCIDENT_ID);
  });

  it('shows a not-found state for unknown incidents', async () => {
    mocks.api.incidents.one.mockRejectedValue(
      new ApiRequestError(404, { code: 'NOT_FOUND', message: 'Incident not found' }, 'x'),
    );
    renderPage(<IncidentDetailsPage />, route);
    expect(await screen.findByText('This incident does not exist.')).toBeInTheDocument();
  });

  it('shows an error state for server failures', async () => {
    mocks.api.incidents.one.mockRejectedValue(
      new ApiRequestError(500, { code: 'INTERNAL_ERROR', message: 'db down' }, 'x'),
    );
    renderPage(<IncidentDetailsPage />, route);
    expect(await screen.findByText('Could not load this incident.')).toBeInTheDocument();
  });
});
