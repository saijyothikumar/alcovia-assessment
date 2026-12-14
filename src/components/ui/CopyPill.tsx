'use client';

import React, { useState } from 'react';
import { Check, Copy } from 'lucide-react';

interface CopyPillProps {
  value: string;
  label?: string;
}

export function CopyPill({ value, label }: CopyPillProps) {
  const [copied, setCopied] = useState(false);

  async function handleCopy(e: React.MouseEvent) {
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Ignore clipboard failure in headless contexts
    }
  }

  return (
    <button
      type="button"
      onClick={handleCopy}
      title="Copy to clipboard"
      className="inline-flex items-center gap-1 rounded-md border border-black/10 bg-[#f7f7f3] px-2 py-0.5 font-mono text-[11px] text-[#0c0c0c] transition hover:border-black/25 hover:bg-white"
    >
      <span className="max-w-[140px] truncate">{label ?? value}</span>
      {copied ? <Check className="h-3 w-3 text-[#08261e]" /> : <Copy className="h-3 w-3 text-[#555854]" />}
    </button>
  );
}
