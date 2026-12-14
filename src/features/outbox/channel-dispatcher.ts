import type { NotificationChannel } from '../../core/escalation';
import { logServerEvent } from '../../core/logger';

export interface DispatchRequest {
  channel: NotificationChannel | 'cro_inbox' | 'in_app';
  recipientAddress: string;
  subject: string;
  body: string;
  idempotencyKey: string;
  faultFlags?: {
    forceFailChannels?: string[];
    forceBounceEmail?: boolean;
    forceInvalidPhone?: boolean;
  };
  useRealResend?: boolean;
}

export interface DispatchResult {
  ok: boolean;
  status: 'sent' | 'failed' | 'bounced' | 'invalid_number';
  errorCode?: string;
  providerMessageId?: string;
}

export function renderTemplate(
  template: string,
  variables: Record<string, string | number | undefined>
): string {
  return template.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_match, key: string) => {
    const val = variables[key];
    return val === undefined ? '' : String(val);
  });
}

/**
 * Unified Channel Dispatcher:
 * - Deterministic sandboxed execution by default (records exact simulated payload into notification_attempts)
 * - Supports explicit fault injection for reliability demos (WhatsApp fail -> SMS fallback, bounced email, invalid number)
 * - Optional Resend API email hook when RESEND_API_KEY is configured and opted in
 */
export async function dispatchNotification(req: DispatchRequest): Promise<DispatchResult> {
  const flags = req.faultFlags;

  if ((req.channel === 'whatsapp' || req.channel === 'sms') && flags?.forceInvalidPhone) {
    return {
      ok: false,
      status: 'invalid_number',
      errorCode: 'ERR_INVALID_PHONE_NUMBER',
    };
  }

  if (req.channel === 'email' && flags?.forceBounceEmail) {
    return {
      ok: false,
      status: 'bounced',
      errorCode: 'ERR_EMAIL_HARD_BOUNCE',
    };
  }

  if (flags?.forceFailChannels?.includes(req.channel)) {
    return {
      ok: false,
      status: 'failed',
      errorCode: `ERR_${req.channel.toUpperCase()}_PROVIDER_503`,
    };
  }

  if (req.channel === 'email' && req.useRealResend && process.env.RESEND_API_KEY) {
    try {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        signal: AbortSignal.timeout(15_000),
        headers: {
          Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': req.idempotencyKey,
        },
        body: JSON.stringify({
          from: process.env.RESEND_FROM_EMAIL || `${process.env.NEXT_PUBLIC_ORG_NAME || 'Org'} Ops <onboarding@resend.dev>`,
          to: [req.recipientAddress],
          subject: req.subject,
          text: req.body,
        }),
      });
      if (!res.ok) {
        return {
          ok: false,
          status: res.status === 422 ? 'bounced' : 'failed',
          errorCode: `RESEND_HTTP_${res.status}`,
        };
      }
      const data = (await res.json()) as { id?: string };
      return {
        ok: true,
        status: 'sent',
        providerMessageId: data.id ?? `resend_${req.idempotencyKey}`,
      };
    } catch (err) {
      logServerEvent('warn', 'resend_dispatch_exception', { err });
      return {
        ok: false,
        status: 'failed',
        errorCode: 'RESEND_NETWORK_ERROR',
      };
    }
  }

  return {
    ok: true,
    status: 'sent',
    providerMessageId: `sim_${req.channel}_${req.idempotencyKey.slice(0, 16)}`,
  };
}
