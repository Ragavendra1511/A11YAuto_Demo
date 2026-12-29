import { useState, type FormEvent } from 'react';
import { api } from '../api/client';
import type { User } from '../types';

interface LoginPageProps {
  onLogin: (user: User) => void;
}

export function LoginPage({ onLogin }: LoginPageProps) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [emailError, setEmailError] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setEmailError(null);
    setPasswordError(null);
    setFormError(null);

    if (!email.trim() || !email.includes('@')) {
      setEmailError('Enter a valid email address.');
      return;
    }
    if (!password) {
      setPasswordError('Enter your password.');
      return;
    }

    setSubmitting(true);
    try {
      const result = await api.login(email, password);
      onLogin(result.user);
    } catch (err) {
      setFormError(
        err instanceof Error
          ? `${err.message} Check your email and password and try again.`
          : 'Sign-in failed. Check your credentials and try again.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', padding: 16 }}>
      <main id="main-content" className="centered-narrow-container card stack-24" style={{ width: '100%' }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
            <span className="brand-mark" aria-hidden="true">
              AL
            </span>
            <h1 className="page-title" style={{ margin: 0 }}>
              Sign in to AccessLens
            </h1>
          </div>
          <p className="page-subtitle">
            Automated accessibility checking for web pages and PDF documents.
          </p>
        </div>

        {formError && (
          <div className="alert alert-error" role="alert">
            {formError}
          </div>
        )}

        <form onSubmit={handleSubmit} noValidate className="stack-16">
          <div className="field">
            <label htmlFor="login-email">Email</label>
            <input
              id="login-email"
              type="email"
              className="input"
              autoComplete="email"
              aria-invalid={Boolean(emailError)}
              aria-describedby={emailError ? 'login-email-error' : undefined}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
            {emailError && (
              <span id="login-email-error" className="field-error" role="alert">
                {emailError}
              </span>
            )}
          </div>

          <div className="field">
            <label htmlFor="login-password">Password</label>
            <input
              id="login-password"
              type="password"
              className="input"
              autoComplete="current-password"
              aria-invalid={Boolean(passwordError)}
              aria-describedby={passwordError ? 'login-password-error' : undefined}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            {passwordError && (
              <span id="login-password-error" className="field-error" role="alert">
                {passwordError}
              </span>
            )}
          </div>

          <button type="submit" className="btn btn-primary" disabled={submitting} style={{ width: '100%' }}>
            {submitting ? 'Signing in...' : 'Sign in'}
          </button>
        </form>

        <div style={{ borderTop: '1px solid var(--border-card)', paddingTop: 16 }} className="stack-8">
          <p className="field-hint" style={{ margin: 0 }}>
            Development accounts:
          </p>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => {
                setEmail('tester@accesslens.local');
                setPassword('TesterPass123!');
                setFormError(null);
              }}
            >
              Use tester account
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => {
                setEmail('admin@accesslens.local');
                setPassword('AdminPass123!');
                setFormError(null);
              }}
            >
              Use admin account
            </button>
          </div>
        </div>
      </main>
    </div>
  );
}
