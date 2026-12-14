'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, CheckCircle2, Mail } from 'lucide-react';
import { OrgMark } from '@/components/icons/BrandIcons';
import { ORG_NAME } from '@/lib/brand';

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [submittedMsg, setSubmittedMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!email || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Could not initiate reset');
        return;
      }
      setSubmittedMsg(data.message);
    } catch {
      setError('Network error requesting password reset.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-[#f7f7f3] px-4 py-10">
      <div className="w-full max-w-md rounded-2xl border border-black/10 bg-white p-7 shadow-sm">
        <div className="flex items-center gap-3">
          <OrgMark className="h-9 w-9" />
          <div>
            <h1 className="text-lg font-semibold text-[#0c0c0c]">{ORG_NAME} Password Reset</h1>
            <p className="text-xs text-[#555854]">
              Enter your enrolled email to receive a reset link
            </p>
          </div>
        </div>

        {submittedMsg ? (
          <div className="mt-6 space-y-4">
            <div className="flex items-start gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-xs text-emerald-900">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              <div>
                <p className="font-semibold">Reset Link Queued</p>
                <p className="mt-1">{submittedMsg}</p>
              </div>
            </div>
            <Link
              href="/login"
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-black/15 bg-white px-4 py-2 text-xs font-semibold text-[#0c0c0c] hover:bg-[#f7f7f3]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Sign In
            </Link>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            <div>
              <label className="block text-xs font-medium text-[#0c0c0c]">
                Enrolled Email <span className="text-red-600">*</span>
              </label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="parent@example.com"
                className="mt-1 w-full rounded-lg border border-black/15 bg-white px-3 py-2 text-sm outline-none focus:border-[#08261e]"
              />
            </div>

            {error && (
              <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={busy}
              className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-lg bg-[#eabf36] px-4 py-2.5 text-sm font-semibold text-[#002c45] transition hover:brightness-95 disabled:opacity-50"
            >
              <Mail className="h-4 w-4" />
              {busy ? 'Sending...' : 'Send Reset Link'}
            </button>

            <div className="text-center">
              <Link href="/login" className="text-xs font-medium text-[#555854] hover:text-[#0c0c0c]">
                Return to Sign In
              </Link>
            </div>
          </form>
        )}
      </div>
    </main>
  );
}
