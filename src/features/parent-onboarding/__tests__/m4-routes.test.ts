import { describe, expect, it } from 'vitest';
import { generateOpaqueToken } from '@/core/security';

const SANDBOX_ACTION_LINK_REGEX = /(\/(?:onboard|r\/apk)\/[A-Za-z0-9_-]{20,128})/;

describe('M4 token routing & sandbox link safety', () => {
  it('extracts internal relative /onboard/ and /r/apk/ paths safely from simulated message bodies', () => {
    const parentTok = generateOpaqueToken();
    const body1 = `Hi Meenakshi, welcome! Complete onboarding here: https://portal.org-demo.local/onboard/${parentTok}`;
    const m1 = SANDBOX_ACTION_LINK_REGEX.exec(body1);
    expect(m1?.[1]).toBe(`/onboard/${parentTok}`);

    const apkTok = generateOpaqueToken();
    const body2 = `Download Student App: http://localhost:3000/r/apk/${apkTok}`;
    const m2 = SANDBOX_ACTION_LINK_REGEX.exec(body2);
    expect(m2?.[1]).toBe(`/r/apk/${apkTok}`);
  });

  it('rejects short/malformed tokens or open-redirect fragments', () => {
    const shortBody = 'Link: /onboard/short';
    expect(SANDBOX_ACTION_LINK_REGEX.exec(shortBody)).toBeNull();

    const traversalBody = 'Link: /onboard/../../admin/secret_123456789012345';
    expect(SANDBOX_ACTION_LINK_REGEX.exec(traversalBody)).toBeNull();
  });
});
