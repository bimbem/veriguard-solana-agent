import { compileAndVerifyBrief } from './citation-verifier.ts';
import type { EvidenceVault, VeriGuardEnv, VerifiedBrief } from './types.ts';

export interface AvailableLlmProvider {
  provider: 'openai' | 'anthropic' | 'gemini' | 'openrouter' | 'groq';
  apiKey: string;
}

export function detectAvailableLlmProvider(env: VeriGuardEnv): AvailableLlmProvider | null {
  if (env.OPENAI_API_KEY?.trim()) return { provider: 'openai', apiKey: env.OPENAI_API_KEY.trim() };
  if (env.ANTHROPIC_API_KEY?.trim()) {
    return { provider: 'anthropic', apiKey: env.ANTHROPIC_API_KEY.trim() };
  }
  if (env.GEMINI_API_KEY?.trim()) return { provider: 'gemini', apiKey: env.GEMINI_API_KEY.trim() };
  if (env.OPENROUTER_API_KEY?.trim()) {
    return { provider: 'openrouter', apiKey: env.OPENROUTER_API_KEY.trim() };
  }
  if (env.GROQ_API_KEY?.trim()) return { provider: 'groq', apiKey: env.GROQ_API_KEY.trim() };
  return null;
}

function extractAllowedTokens(deterministicTemplate: string): string[] {
  const matches = deterministicTemplate.match(/\{\{cite:[^}]+\}\}/g) || [];
  return Array.from(new Set(matches));
}

async function invokeLlmSynthesis(
  provider: AvailableLlmProvider,
  deterministicTemplate: string,
  domainContext: string,
): Promise<string | null> {
  const allowedTokens = extractAllowedTokens(deterministicTemplate);
  const systemPrompt = [
    'You are VeriGuard, a deterministic high-assurance Solana treasury and swap risk analyst.',
    'Rewrite the provided executive brief into concise, crisp bulleted prose.',
    'STRICT SECURITY RULE: You MUST NOT output ANY raw numbers, percentages, dollar figures, basis points, or counts.',
    'Every quantitative claim or quoted attribute MUST use ONLY the exact {{cite:...}} tokens listed below.',
    'Allowed tokens:',
    allowedTokens.join('\n'),
  ].join('\n');

  const userPrompt = `Domain context: ${domainContext}\n\nBaseline cited brief to synthesize:\n${deterministicTemplate}`;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 7000);

  try {
    if (provider.provider === 'openai' || provider.provider === 'openrouter' || provider.provider === 'groq') {
      const endpoint =
        provider.provider === 'openai'
          ? 'https://api.openai.com/v1/chat/completions'
          : provider.provider === 'openrouter'
            ? 'https://openrouter.ai/api/v1/chat/completions'
            : 'https://api.groq.com/openai/v1/chat/completions';
      const model =
        provider.provider === 'openai'
          ? 'gpt-4o-mini'
          : provider.provider === 'openrouter'
            ? 'openai/gpt-4o-mini'
            : 'llama-3.3-70b-versatile';

      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${provider.apiKey}`,
        },
        body: JSON.stringify({
          model,
          temperature: 0.1,
          max_tokens: 700,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
        }),
        signal: controller.signal,
      });
      if (!resp.ok) return null;
      const json = (await resp.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      return json.choices?.[0]?.message?.content?.trim() || null;
    }

    if (provider.provider === 'anthropic') {
      const resp = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': provider.apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model: 'claude-3-5-haiku-latest',
          max_tokens: 700,
          temperature: 0.1,
          system: systemPrompt,
          messages: [{ role: 'user', content: userPrompt }],
        }),
        signal: controller.signal,
      });
      if (!resp.ok) return null;
      const json = (await resp.json()) as {
        content?: Array<{ type?: string; text?: string }>;
      };
      return json.content?.find((c) => c.type === 'text')?.text?.trim() || null;
    }

    if (provider.provider === 'gemini') {
      const resp = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(provider.apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemPrompt }] },
            contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
            generationConfig: { temperature: 0.1, maxOutputTokens: 700 },
          }),
          signal: controller.signal,
        },
      );
      if (!resp.ok) return null;
      const json = (await resp.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      return json.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || null;
    }

    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

export async function synthesizeVerifiedBrief(params: {
  env: VeriGuardEnv;
  vault: EvidenceVault;
  deterministicTemplate: string;
  domainContext: string;
  enableLlmSynthesis?: boolean;
}): Promise<VerifiedBrief> {
  const provider = params.enableLlmSynthesis === false ? null : detectAvailableLlmProvider(params.env);

  if (provider) {
    const llmDraft = await invokeLlmSynthesis(
      provider,
      params.deterministicTemplate,
      params.domainContext,
    );
    if (llmDraft) {
      const llmVerified = await compileAndVerifyBrief(llmDraft, params.vault, {
        synthesisMode: 'llm-verified',
      });
      if (llmVerified.status === 'VERIFIED' && llmVerified.citationCount >= 3) {
        return llmVerified;
      }
      const caughtMsg =
        llmVerified.errorBanner ||
        'LLM synthesis omitted required citations and was safely rejected by VeriGuard';
      return compileAndVerifyBrief(params.deterministicTemplate, params.vault, {
        synthesisMode: 'deterministic-verified',
        llmGuardrailCaughtViolation: caughtMsg,
      });
    }
  }

  return compileAndVerifyBrief(params.deterministicTemplate, params.vault, {
    synthesisMode: 'deterministic-verified',
  });
}
