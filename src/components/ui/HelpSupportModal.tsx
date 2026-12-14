'use client';

import React, { useState } from 'react';
import { HelpCircle, Loader2, Send, X } from 'lucide-react';
import { toast } from 'sonner';

export function HelpSupportModal({
  open,
  onClose,
  defaultName = '',
  defaultEmail = '',
}: {
  open: boolean;
  onClose: () => void;
  defaultName?: string;
  defaultEmail?: string;
}) {
  const [name, setName] = useState(defaultName);
  const [email, setEmail] = useState(defaultEmail);
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submittedId, setSubmittedId] = useState<string | null>(null);

  if (!open) return null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    try {
      const res = await fetch('/api/support', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          email: email.trim(),
          subject: subject.trim(),
          message: message.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || 'Could not send help request');
        return;
      }
      setSubmittedId(data.ticketId ?? 'OK');
      toast.success('Support request submitted! Our team will reach out shortly.');
    } catch {
      toast.error('Network error sending request');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-label="Need Help & Support"
    >
      <div className="w-full max-w-md rounded-2xl border border-black/10 bg-white p-5 shadow-xl">
        <div className="flex items-start justify-between gap-3 border-b border-black/10 pb-3">
          <div className="flex items-center gap-2">
            <HelpCircle className="h-5 w-5 text-[#08261e]" />
            <div>
              <h2 className="text-sm font-semibold text-[#0c0c0c]">Need Help?</h2>
              <p className="text-[11px] text-[#555854]">
                Send a message directly to our cohort support team.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close help dialog"
            className="rounded-lg p-1 text-[#555854] hover:bg-[#f7f7f3] hover:text-[#0c0c0c]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {submittedId ? (
          <div className="space-y-4 py-5 text-center">
            <p className="text-sm font-semibold text-[#08261e]">Request Received</p>
            <p className="text-xs text-[#555854]">
              Your ticket has been logged for our team. Check your email or portal alerts for a response.
            </p>
            <button
              type="button"
              onClick={() => {
                setSubmittedId(null);
                setSubject('');
                setMessage('');
                onClose();
              }}
              className="rounded-lg bg-[#08261e] px-4 py-2 text-xs font-semibold text-[#eabf36]"
            >
              Done
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="mt-4 space-y-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-[11px] font-semibold text-[#0c0c0c]">
                  Your Name <span className="text-red-600">*</span>
                </label>
                <input
                  type="text"
                  required
                  minLength={2}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Rohan Kapoor"
                  className="mt-1 w-full rounded-lg border border-black/15 px-3 py-2 text-xs outline-none focus:border-[#08261e]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#0c0c0c]">
                  Email <span className="text-red-600">*</span>
                </label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="mt-1 w-full rounded-lg border border-black/15 px-3 py-2 text-xs outline-none focus:border-[#08261e]"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-[#0c0c0c]">
                Topic <span className="text-red-600">*</span>
              </label>
              <input
                type="text"
                required
                minLength={3}
                maxLength={120}
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="Sign-in issue, onboarding link, or session question"
                className="mt-1 w-full rounded-lg border border-black/15 px-3 py-2 text-xs outline-none focus:border-[#08261e]"
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-[#0c0c0c]">
                Details <span className="text-red-600">*</span>
              </label>
              <textarea
                required
                minLength={5}
                maxLength={500}
                rows={3}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="Share what happened so we can help quickly..."
                className="mt-1 w-full rounded-lg border border-black/15 px-3 py-2 text-xs outline-none focus:border-[#08261e]"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-black/15 px-3 py-1.5 text-xs font-medium text-[#555854]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#eabf36] px-4 py-1.5 text-xs font-semibold text-[#002c45] transition hover:brightness-95 disabled:opacity-50"
              >
                {submitting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                <span>{submitting ? 'Sending...' : 'Send Message'}</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
