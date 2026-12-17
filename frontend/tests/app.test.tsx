import { render, screen } from '@testing-library/react';
import { App } from '../src/App';

describe('App', () => {
  it('renders the brand and a connection state', () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise(() => {})),
    );
    render(<App />);
    expect(screen.getByRole('heading', { name: 'Phoenix AI' })).toBeInTheDocument();
    expect(screen.getByText('connecting…')).toBeInTheDocument();
  });
});
