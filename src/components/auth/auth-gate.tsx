'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Lock, UserPlus, LogIn, ShieldCheck, AlertCircle, Clock, Users } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';

export interface AuthGateProps {
  nextUrl?: string;
}

export function AuthGate({ nextUrl }: AuthGateProps) {
  const router = useRouter();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setIsSubmitting(true);

    try {
      const endpoint = mode === 'login' ? '/api/auth/login' : '/api/auth/register';
      const payload =
        mode === 'login'
          ? { username: username.trim(), password }
          : {
              username: username.trim(),
              password,
              displayName: displayName.trim() || undefined,
            };

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Authentication failed');
      }

      if (nextUrl && nextUrl.startsWith('/')) {
        router.push(nextUrl);
      } else {
        router.refresh();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
      setIsSubmitting(false);
    }
  };

  return (
    <section className="py-12 md:py-20 border-b border-sb-border/60">
      <div className="container-tight grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
        {/* Left: Product overview & compliance highlights */}
        <div className="lg:col-span-6 space-y-5 text-left">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-accent-light border border-indigo-200 text-accent text-xs font-medium">
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>Password-Protected Access & Control</span>
          </div>

          <h1 className="text-3xl sm:text-4xl md:text-5xl font-extrabold tracking-tight text-primary-text leading-[1.12]">
            Share securely.{' '}
            <span className="text-accent">Control every file.</span>
          </h1>

          <p className="text-sm sm:text-base text-secondary-text leading-relaxed">
            Sign in with your username and password to manage private files, assign Viewer or Editor permissions, collaborate in the Customer Shifts Team folder, and generate 7-day auto-expiring public links.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 text-xs">
            <div className="p-3 rounded-xl border border-sb-border bg-surface space-y-1">
              <div className="flex items-center gap-1.5 font-semibold text-primary-text">
                <Lock className="w-3.5 h-3.5 text-accent" />
                <span>Role-Based Sharing</span>
              </div>
              <p className="text-secondary-text">Share as Viewer or Editor and revoke access at any time.</p>
            </div>
            <div className="p-3 rounded-xl border border-sb-border bg-surface space-y-1">
              <div className="flex items-center gap-1.5 font-semibold text-primary-text">
                <Clock className="w-3.5 h-3.5 text-accent" />
                <span>7-Day Public Links</span>
              </div>
              <p className="text-secondary-text">Every public share link automatically expires after 7 days.</p>
            </div>
            <div className="p-3 rounded-xl border border-sb-border bg-surface space-y-1 sm:col-span-2">
              <div className="flex items-center gap-1.5 font-semibold text-primary-text">
                <Users className="w-3.5 h-3.5 text-accent" />
                <span>Customer Shifts Team Folder</span>
              </div>
              <p className="text-secondary-text">Shared team workspace where every team member can contribute and access files.</p>
            </div>
          </div>
        </div>

        {/* Right: Username & Password Auth Card */}
        <div className="lg:col-span-6">
          <Card className="border-zinc-200 shadow-card p-6 sm:p-8 space-y-5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-lg font-bold text-primary-text">
                  {mode === 'login' ? 'Sign in to SHAREBOX' : 'Create an Account'}
                </h2>
                <p className="text-xs text-secondary-text mt-0.5">
                  {mode === 'login'
                    ? 'Enter your username and password to continue.'
                    : 'Register to join the Customer Shifts Team workspace.'}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 p-1 bg-zinc-100 rounded-lg border border-zinc-200/80 text-xs font-medium">
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError(null);
                }}
                className={`flex items-center justify-center gap-1.5 py-2 rounded-md transition-all ${
                  mode === 'login'
                    ? 'bg-white text-primary-text font-semibold shadow-xs'
                    : 'text-secondary-text hover:text-primary-text'
                }`}
              >
                <LogIn className="w-3.5 h-3.5" />
                <span>Sign In</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('register');
                  setError(null);
                }}
                className={`flex items-center justify-center gap-1.5 py-2 rounded-md transition-all ${
                  mode === 'register'
                    ? 'bg-white text-primary-text font-semibold shadow-xs'
                    : 'text-secondary-text hover:text-primary-text'
                }`}
              >
                <UserPlus className="w-3.5 h-3.5" />
                <span>Register</span>
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              <Input
                label="Username"
                placeholder="e.g. akhil.y"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                autoComplete="username"
                required
              />

              {mode === 'register' && (
                <Input
                  label="Full Name (optional)"
                  placeholder="e.g. Akhil Y"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                />
              )}

              <Input
                label="Password"
                type="password"
                placeholder="Minimum 6 characters"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                required
              />

              {error && (
                <div className="flex items-start gap-2 p-2.5 rounded-lg bg-red-50 border border-red-200 text-xs text-error">
                  <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              <Button type="submit" variant="primary" fullWidth isLoading={isSubmitting}>
                {mode === 'login' ? 'Sign In' : 'Create Account & Enter'}
              </Button>
            </form>
          </Card>
        </div>
      </div>
    </section>
  );
}
