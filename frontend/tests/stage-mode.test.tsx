import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMockApi, type MockApi } from './mockApi';
import { approval, devopsUser } from './fixtures';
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

import StageModePage from '@/pages/StageModePage';

beforeEach(() => {
  mocks.api = createMockApi();
});

describe('StageModePage', () => {
  it('shows the live incident, decision and memory influence', async () => {
    renderPage(<StageModePage />, { route: '/stage', path: '/stage', user: devopsUser });
    expect(await screen.findByRole('link', { name: 'INC-0024' })).toBeInTheDocument();
    expect(
      (await screen.findAllByText('Deploy v2.3.1 broke the database pool')).length,
    ).toBeGreaterThan(0);
    expect(await screen.findByText(/2 recalled · 1 successful fix · 1 failed/)).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Incident lifecycle' })).toBeInTheDocument();
  });

  it('runs the demo scenario and resets', async () => {
    const user = userEvent.setup();
    renderPage(<StageModePage />, { route: '/stage', path: '/stage', user: devopsUser });
    await user.click(await screen.findByRole('button', { name: /Run demo/ }));
    await waitFor(() =>
      expect(mocks.api.simulation.trigger).toHaveBeenCalledWith({
        scenario: 'FAILED_DEPLOYMENT',
        stubborn: false,
      }),
    );
    await user.click(screen.getByRole('button', { name: /Reset/ }));
    await waitFor(() => expect(mocks.api.simulation.reset).toHaveBeenCalled());
  });

  it('toggles the default memory mode', async () => {
    const user = userEvent.setup();
    renderPage(<StageModePage />, { route: '/stage', path: '/stage', user: devopsUser });
    const group = await screen.findByRole('radiogroup', { name: 'Memory for new investigations' });
    await waitFor(() =>
      expect(within(group).getByRole('radio', { name: 'Memory on' })).toBeEnabled(),
    );
    await user.click(within(group).getByRole('radio', { name: 'Memory off' }));
    await waitFor(() => expect(mocks.api.ai.setMemoryMode).toHaveBeenCalledWith('OFF'));
    expect(within(group).getByRole('radio', { name: 'Memory off' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
  });

  it('approves the pending approval inline', async () => {
    const user = userEvent.setup();
    renderPage(<StageModePage />, { route: '/stage', path: '/stage', user: devopsUser });
    await user.click(await screen.findByRole('button', { name: /Approve rollback deployment/ }));
    await waitFor(() =>
      expect(mocks.api.approvals.approve).toHaveBeenCalledWith(
        approval.id,
        'Approved from Stage Mode',
      ),
    );
  });

  it('shows the empty state when there are no incidents', async () => {
    mocks.api.incidents.list.mockResolvedValue({
      items: [],
      page: 1,
      limit: 1,
      total: 0,
      totalPages: 1,
    });
    renderPage(<StageModePage />, { route: '/stage', path: '/stage', user: devopsUser });
    expect(await screen.findByText('No incidents. Phoenix is watching.')).toBeInTheDocument();
  });

  it('shows an error state with retry when incidents fail to load', async () => {
    mocks.api.incidents.list.mockRejectedValue(new Error('boom'));
    renderPage(<StageModePage />, { route: '/stage', path: '/stage', user: devopsUser });
    expect(await screen.findByText('Could not load incidents.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Retry/ })).toBeInTheDocument();
  });
});
