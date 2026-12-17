import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMockApi, type MockApi } from './mockApi';
import { devopsUser } from './fixtures';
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

import IncidentsPage from '@/pages/IncidentsPage';

beforeEach(() => {
  mocks.api = createMockApi();
});

describe('IncidentsPage', () => {
  it('lists incidents and filters by status', async () => {
    const user = userEvent.setup();
    renderPage(<IncidentsPage />, { route: '/incidents', path: '/incidents', user: devopsUser });
    expect(await screen.findByRole('row', { name: /INC-0024/ })).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Status'), 'ESCALATED');
    await waitFor(() =>
      expect(mocks.api.incidents.list).toHaveBeenLastCalledWith(
        expect.objectContaining({ status: 'ESCALATED', page: 1 }),
      ),
    );
  });

  it('shows a filtered empty state with a clear action', async () => {
    mocks.api.incidents.list.mockResolvedValue({
      items: [],
      page: 1,
      limit: 20,
      total: 0,
      totalPages: 1,
    });
    renderPage(<IncidentsPage />, {
      route: '/incidents?status=RESOLVED',
      path: '/incidents',
      user: devopsUser,
    });
    expect(await screen.findByText('No incidents match these filters.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Clear filters' })).toBeInTheDocument();
  });
});
