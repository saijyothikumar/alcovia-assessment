import { describe, expect, it } from 'vitest';
import { dispatchNotification, renderTemplate } from '../channel-dispatcher';

describe('M2 Channel Dispatcher & Template Renderer', () => {
  it('renders moustache variables cleanly without code eval and ignores missing keys', () => {
    const out = renderTemplate('Hi {{parent_name}}, link for {{student_name}}: {{link}} {{missing}}', {
      parent_name: 'Neha',
      student_name: 'Rohan',
      link: 'https://portal.org-demo.local/onboard/abc',
    });
    expect(out).toBe('Hi Neha, link for Rohan: https://portal.org-demo.local/onboard/abc ');
  });

  it('simulates WhatsApp failure, email hard bounce, and invalid phone fault injections deterministically', async () => {
    const waFail = await dispatchNotification({
      channel: 'whatsapp',
      recipientAddress: '+919876543210',
      subject: 'Test',
      body: 'Hello',
      idempotencyKey: 'k1',
      faultFlags: { forceFailChannels: ['whatsapp'] },
    });
    expect(waFail.ok).toBe(false);
    expect(waFail.status).toBe('failed');

    const smsOk = await dispatchNotification({
      channel: 'sms',
      recipientAddress: '+919876543210',
      subject: 'Test',
      body: 'Hello',
      idempotencyKey: 'k2',
      faultFlags: { forceFailChannels: ['whatsapp'] },
    });
    expect(smsOk.ok).toBe(true);
    expect(smsOk.status).toBe('sent');

    const bounce = await dispatchNotification({
      channel: 'email',
      recipientAddress: 'bad@example.com',
      subject: 'Test',
      body: 'Hello',
      idempotencyKey: 'k3',
      faultFlags: { forceBounceEmail: true },
    });
    expect(bounce).toEqual({
      ok: false,
      status: 'bounced',
      errorCode: 'ERR_EMAIL_HARD_BOUNCE',
    });

    const badPhone = await dispatchNotification({
      channel: 'sms',
      recipientAddress: '+91000',
      subject: 'Test',
      body: 'Hello',
      idempotencyKey: 'k4',
      faultFlags: { forceInvalidPhone: true },
    });
    expect(badPhone).toEqual({
      ok: false,
      status: 'invalid_number',
      errorCode: 'ERR_INVALID_PHONE_NUMBER',
    });
  });
});
