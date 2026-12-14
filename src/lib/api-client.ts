import { formatFieldErrors } from '@/core/validators';

export interface ApiClientResult<T> {
  ok: boolean;
  status: number;
  data: T | null;
  errorMessage: string | null;
  fieldErrors: Record<string, string[] | undefined>;
}

/**
 * Unified client JSON fetch wrapper handling JSON serialization, error extraction,
 * and structured Zod field-error formatting across all dashboards.
 */
export async function apiFetchJson<T = Record<string, unknown>>(
  url: string,
  options: {
    method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
    body?: unknown;
    cache?: RequestCache;
  } = {}
): Promise<ApiClientResult<T>> {
  const method = options.method ?? (options.body !== undefined ? 'POST' : 'GET');
  try {
    const res = await fetch(url, {
      method,
      cache: options.cache ?? 'no-store',
      headers: options.body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
    const parsed = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      const rawDetails = parsed.details as Record<string, unknown> | undefined;
      const rawFields = (
        rawDetails && typeof rawDetails === 'object' && 'fieldErrors' in rawDetails
          ? rawDetails.fieldErrors
          : rawDetails
      ) as Record<string, string[] | undefined> | undefined;
      const errorMessage = formatFieldErrors(
        rawFields,
        typeof parsed.error === 'string' ? parsed.error : `Request failed (${res.status})`
      );
      return {
        ok: false,
        status: res.status,
        data: parsed as T,
        errorMessage,
        fieldErrors: rawFields ?? {},
      };
    }
    return {
      ok: true,
      status: res.status,
      data: parsed as T,
      errorMessage: null,
      fieldErrors: {},
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      data: null,
      errorMessage: err instanceof Error ? err.message : 'Network request failed',
      fieldErrors: {},
    };
  }
}
