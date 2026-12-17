import { useState, type FormEvent } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router';
import { loginSchema } from '@phoenix/shared';
import { useAuth } from '@/app/authContext';
import { toApiError } from '@/lib/api/client';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/field';
import { AuthLayout } from './auth-layout';

export default function LoginPage() {
  const { login, status } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from ?? '/';
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  if (status === 'authenticated') return <Navigate to={from} replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const parsed = loginSchema.safeParse({ email, password });
    if (!parsed.success) {
      setError('Enter a valid email and your password.');
      return;
    }
    setPending(true);
    setError(null);
    try {
      await login(parsed.data);
      navigate(from, { replace: true });
    } catch (err) {
      const e2 = toApiError(err);
      setError(
        e2.code === 'ACCOUNT_LOCKED'
          ? 'Too many failed attempts. This account is locked for 15 minutes.'
          : e2.code === 'RATE_LIMITED'
            ? 'Too many attempts. Wait a minute and try again.'
            : e2.status === 401
              ? 'That email and password do not match.'
              : e2.message,
      );
    } finally {
      setPending(false);
    }
  };

  return (
    <AuthLayout title="Sign in" subtitle="Welcome back to the console.">
      <form onSubmit={submit} className="space-y-4" noValidate>
        <Field label="Email">
          {(p) => (
            <Input
              {...p}
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          )}
        </Field>
        <Field label="Password">
          {(p) => (
            <Input
              {...p}
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          )}
        </Field>
        {error ? (
          <p
            role="alert"
            className="rounded-sm border border-crimson bg-crimson-soft px-3 py-2 text-sm text-text"
          >
            {error}
          </p>
        ) : null}
        <Button type="submit" variant="primary" size="md" className="w-full" loading={pending}>
          Sign in
        </Button>
      </form>
      <p className="mt-6 text-sm text-muted">
        New to Phoenix?{' '}
        <Link to="/register" className="text-ember-ink underline-offset-4 hover:underline">
          Create an account
        </Link>
      </p>
    </AuthLayout>
  );
}
