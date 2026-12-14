import { logServerEvent } from '../../core/logger';
import { ORG_NAME } from '../../lib/brand';

export type AssistantRole = 'ADMIN' | 'CRO' | 'STUDENT' | 'PARENT';

export function getLlmRuntimeStatus() {
  return {
    groqConfigured: Boolean(process.env.GROQ_API_KEY?.trim()),
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
    localConfigured: Boolean(process.env.LOCAL_LLM_URL?.trim()),
  };
}

/**
 * Shared Groq -> Gemini -> Local LLM client with timeout guards and strict
 * post-output sanitization + cross-role isolation verification.
 */
export async function tryExternalLlm(
  role: AssistantRole,
  userPrompt: string,
  ontologyJson: Record<string, unknown>,
  factualContext: string,
  containsForbiddenForRole: (textLower: string, role: AssistantRole) => boolean
): Promise<{ text: string; provider: 'groq' | 'gemini' | 'local' } | null> {
  const groqKey = process.env.GROQ_API_KEY?.trim();
  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  const localUrl = process.env.LOCAL_LLM_URL?.trim();
  const localModel = process.env.LOCAL_LLM_MODEL?.trim() || 'qwen2.5:1.5b';
  if (!groqKey && !geminiKey && !localUrl) return null;

  const systemPrompt = [
    `You are the ${ORG_NAME} ${role} Workspace Assistant.`,
    `Operate strictly within this role capability map: ${JSON.stringify(ontologyJson)}`,
    `Rules:`,
    `1. Answer clearly in natural, warm, human English (max 4 concise sentences).`,
    `2. NEVER expose raw variable names (like streakDays=4, =true, snake_case enum tokens, or internal technical labels like 'deterministic' or 'ontology').`,
    `3. NEVER mention routes, tools, or admin/advisor concepts not present in the capability map above.`,
    `4. If verified workspace data is provided below, cite ONLY those exact numbers/facts cleanly:`,
    factualContext || 'No database records queried for this general question.',
  ].join('\n');

  const verifySafeOutput = (text: string | undefined): string | null => {
    const clean = text?.trim();
    if (!clean) return null;
    const sanitized = clean.replace(/—/g, '-');
    if (role !== 'ADMIN' && containsForbiddenForRole(sanitized.toLowerCase(), role)) {
      return null;
    }
    return sanitized;
  };

  if (groqKey) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8_000);
    try {
      const resp = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${groqKey}`,
        },
        signal: ctrl.signal,
        body: JSON.stringify({
          model: 'llama-3.1-8b-instant',
          temperature: 0.35,
          max_tokens: 240,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
        }),
      });
      if (resp.ok) {
        const json = (await resp.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const safe = verifySafeOutput(json.choices?.[0]?.message?.content);
        if (safe) return { text: safe, provider: 'groq' };
      } else {
        logServerEvent('warn', 'assistant_llm_failed', { provider: 'groq', status: resp.status });
      }
    } catch (err) {
      logServerEvent('warn', 'assistant_llm_error', {
        provider: 'groq',
        error: err instanceof Error ? err.message : 'network_error',
      });
    } finally {
      clearTimeout(timer);
    }
  }

  if (geminiKey) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 10_000);
    try {
      const resp = await fetch(
        'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': geminiKey,
          },
          signal: ctrl.signal,
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemPrompt }] },
            contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
            generationConfig: { temperature: 0.35, maxOutputTokens: 240 },
          }),
        }
      );
      if (resp.ok) {
        const json = (await resp.json()) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        };
        const safe = verifySafeOutput(json.candidates?.[0]?.content?.parts?.[0]?.text);
        if (safe) return { text: safe, provider: 'gemini' };
      } else {
        logServerEvent('warn', 'assistant_llm_failed', { provider: 'gemini', status: resp.status });
      }
    } catch (err) {
      logServerEvent('warn', 'assistant_llm_error', {
        provider: 'gemini',
        error: err instanceof Error ? err.message : 'network_error',
      });
    } finally {
      clearTimeout(timer);
    }
  }

  if (localUrl) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 6_000);
    try {
      const resp = await fetch(localUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: ctrl.signal,
        body: JSON.stringify({
          model: localModel,
          temperature: 0.35,
          max_tokens: 240,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
        }),
      });
      if (resp.ok) {
        const json = (await resp.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const safe = verifySafeOutput(json.choices?.[0]?.message?.content);
        if (safe) return { text: safe, provider: 'local' };
      }
    } catch {
      // Seamless fallback
    } finally {
      clearTimeout(timer);
    }
  }

  return null;
}

export async function runGeneralAssistantFallback(
  role: AssistantRole,
  userPrompt: string,
  ontologyJson: Record<string, unknown>,
  defaultGuidance: string,
  allowLlmPolish: boolean,
  containsForbiddenForRole: (textLower: string, role: AssistantRole) => boolean
): Promise<{ reply: string; provider: 'system1' | 'groq' | 'gemini' | 'local' }> {
  const llm = allowLlmPolish
    ? await tryExternalLlm(role, userPrompt, ontologyJson, '', containsForbiddenForRole)
    : null;
  if (llm) {
    return { reply: llm.text, provider: llm.provider };
  }
  return { reply: defaultGuidance, provider: 'system1' };
}
