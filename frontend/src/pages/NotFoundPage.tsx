import { Link } from 'react-router';
import { Panel } from '@/components/ui/panel';
import { EmptyState } from '@/components/ui/states';

export default function NotFoundPage() {
  return (
    <Panel>
      <EmptyState
        glyph="404"
        title="This page does not exist."
        action={
          <Link to="/" className="text-sm text-ember-ink hover:underline">
            Back to overview
          </Link>
        }
      />
    </Panel>
  );
}
