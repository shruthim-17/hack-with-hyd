import { useState, type ChangeEvent, type FormEvent } from 'react';
import { Link, Navigate, useNavigate } from 'react-router';
import { registerSchema } from '@phoenix/shared';
import { useAuth } from '@/app/authContext';
import { toApiError } from '@/lib/api/client';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/field';
import { AuthLayout } from './auth-layout';

export default function RegisterPage() {
  const { register, status } = useAuth();
  const navigate = useNavigate();
  const [form, setForm] = useState({ name: '', email: '', password: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  if (status === 'authenticated') return <Navigate to="/" replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const parsed = registerSchema.safeParse(form);
    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0] ?? 'form');
        next[key] ??= issue.message;
      }
      setErrors(next);
      return;
    }
    setErrors({});
    setPending(true);
    setFormError(null);
    try {
      await register(parsed.data);
      navigate('/', { replace: true });
    } catch (err) {
      const e2 = toApiError(err);
      setFormError(
        e2.code === 'CONFLICT' ? 'An account with this email already exists.' : e2.message,
      );
    } finally {
      setPending(false);
    }
  };

  const set = (k: keyof typeof form) => (e: ChangeEvent<HTMLInputElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  return (
    <AuthLayout
      title="Create your account"
      subtitle="New accounts start as Viewer. An admin can grant more access."
    >
      <form onSubmit={submit} className="space-y-4" noValidate>
        <Field label="Name" error={errors.name}>
          {(p) => (
            <Input {...p} autoComplete="name" value={form.name} onChange={set('name')} required />
          )}
        </Field>
        <Field label="Email" error={errors.email}>
          {(p) => (
            <Input
              {...p}
              type="email"
              autoComplete="email"
              value={form.email}
              onChange={set('email')}
              required
            />
          )}
        </Field>
        <Field
          label="Password"
          error={errors.password}
          hint="10+ characters with upper and lower case letters and a digit."
        >
          {(p) => (
            <Input
              {...p}
              type="password"
              autoComplete="new-password"
              value={form.password}
              onChange={set('password')}
              required
            />
          )}
        </Field>
        {formError ? (
          <p
            role="alert"
            className="rounded-sm border border-crimson bg-crimson-soft px-3 py-2 text-sm text-text"
          >
            {formError}
          </p>
        ) : null}
        <Button type="submit" variant="primary" size="md" className="w-full" loading={pending}>
          Create account
        </Button>
      </form>
      <p className="mt-6 text-sm text-muted">
        Already have an account?{' '}
        <Link to="/login" className="text-ember-ink underline-offset-4 hover:underline">
          Sign in
        </Link>
      </p>
    </AuthLayout>
  );
}
