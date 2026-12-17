import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { AuthContext, type AuthContextValue } from '@/app/authContext';
import { createMockApi, type MockApi } from './mockApi';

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

import { AppRoutes } from '../src/App';

beforeEach(() => {
  mocks.api = createMockApi();
});

function renderAt(path: string, status: AuthContextValue['status']) {
  const auth: AuthContextValue = {
    status,
    user: null,
    login: vi.fn(),
    register: vi.fn(),
    logout: vi.fn(),
  };
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <AuthContext.Provider value={auth}>
        <MemoryRouter initialEntries={[path]}>
          <AppRoutes />
        </MemoryRouter>
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}

describe('AppRoutes', () => {
  it('redirects anonymous users from protected pages to the login page', async () => {
    renderAt('/stage', 'anonymous');
    expect(await screen.findByRole('button', { name: /sign in/i })).toBeInTheDocument();
  });

  it('shows a loader while the session bootstraps', () => {
    renderAt('/incidents', 'loading');
    expect(screen.getByRole('status', { name: 'Loading Phoenix' })).toBeInTheDocument();
  });
});
