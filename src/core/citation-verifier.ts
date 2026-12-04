import { sha256Hex } from './solana-tx.ts';
import {
  CITATION_ERROR_CODES,
  VERIFICATION_STATUSES,
} from './types.ts';
import type {
  BriefCitationSegment,
  BriefSegment,
  CitationErrorCode,
  CitationFormat,
  EvidenceCall,
  EvidenceDependency,
  EvidenceVault,
  VerificationViolation,
  VerifiedBrief,
} from './types.ts';

// Token syntax: {{cite:callId:jsonPointer:format}} or {{cite:callId:jsonPointer:format=assertedText}}
const CITE_TOKEN_REGEX = /\{\{cite:([^:{}]+):([^:{}]+):([a-zA-Z0-9]+)(?:=([^{}]+))?\}\}/g;

const NUMERIC_FORMATS: ReadonlySet<CitationFormat> = new Set([
  'usd2',
  'usd4',
  'usdCompact',
  'pct2',
  'signedPct2',
  'bps1',
  'num0',
  'num2',
  'num4',
]);

const VALID_FORMATS: ReadonlySet<string> = new Set([
  'usd2',
  'usd4',
  'usdCompact',
  'pct2',
  'signedPct2',
  'bps1',
  'num0',
  'num2',
  'num4',
  'text',
  'isoDate',
]);

export function parseJsonPathSegments(pointerOrPath: string): string[] {
  const trimmed = pointerOrPath.trim();
  if (!trimmed) {
    throw new Error('Empty JSON pointer');
  }

  // RFC 6901 JSON Pointer: /data/attributes/balances/0/price_usd
  if (trimmed.startsWith('/')) {
    return trimmed
      .slice(1)
      .split('/')
      .filter((s) => s.length > 0)
      .map((s) => s.replace(/~1/g, '/').replace(/~0/g, '~'));
  }

  // JSONPath style: $.data.attributes.balances[0].price_usd or data.attributes.total_value_usd
  const normalized = trimmed.startsWith('$.')
    ? trimmed.slice(2)
    : trimmed.startsWith('$')
      ? trimmed.slice(1)
      : trimmed;

  const segments: string[] = [];
  const regex = /([^.[\]]+)|\[(\d+)\]/g;
  let match: RegExpExecArray | null = null;
  while ((match = regex.exec(normalized)) !== null) {
    const seg = match[1] ?? match[2];
    if (seg !== undefined && seg.length > 0) {
      segments.push(seg);
    }
  }
  if (segments.length === 0) {
    throw new Error(`Unable to parse JSON pointer: ${pointerOrPath}`);
  }
  return segments;
}

export function toCanonicalJsonPointer(pointerOrPath: string): string {
  const segs = parseJsonPathSegments(pointerOrPath);
  return `/${segs.map((s) => s.replace(/~/g, '~0').replace(/\//g, '~1')).join('/')}`;
}

export function toReadableJsonPath(pointerOrPath: string): string {
  const segs = parseJsonPathSegments(pointerOrPath);
  let out = '$';
  for (const s of segs) {
    if (/^\d+$/.test(s)) {
      out += `[${s}]`;
    } else if (/^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(s)) {
      out += `.${s}`;
    } else {
      out += `["${s}"]`;
    }
  }
  return out;
}

export function resolveJsonPointer(
  root: unknown,
  pointerOrPath: string,
): { found: boolean; value: unknown } {
  let segments: string[];
  try {
    segments = parseJsonPathSegments(pointerOrPath);
  } catch {
    return { found: false, value: undefined };
  }

  let current: unknown = root;
  for (const seg of segments) {
    if (current === null || current === undefined || typeof current !== 'object') {
      return { found: false, value: undefined };
    }
    if (Array.isArray(current)) {
      const idx = Number.parseInt(seg, 10);
      if (!Number.isInteger(idx) || idx < 0 || idx >= current.length || String(idx) !== seg) {
        return { found: false, value: undefined };
      }
      current = current[idx];
    } else {
      const record = current as Record<string, unknown>;
      if (!Object.prototype.hasOwnProperty.call(record, seg)) {
        return { found: false, value: undefined };
      }
      current = record[seg];
    }
  }
  return { found: current !== undefined, value: current };
}

function parseNumericValue(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return raw;
  }
  if (typeof raw === 'string') {
    const cleaned = raw.replace(/[$,%\s,]/g, '');
    if (cleaned.length > 0 && /^-?\d+(?:\.\d+)?$/.test(cleaned)) {
      const num = Number(cleaned);
      return Number.isFinite(num) ? num : null;
    }
  }
  return null;
}

export function formatCitedValue(raw: string | number | boolean, format: CitationFormat): {
  ok: boolean;
  rendered: string;
  numericValue: number | null;
} {
  if (NUMERIC_FORMATS.has(format)) {
    const num = parseNumericValue(raw);
    if (num === null) {
      return { ok: false, rendered: '', numericValue: null };
    }
    switch (format) {
      case 'usd2': {
        const abs = Math.abs(num);
        const formatted = abs.toLocaleString('en-US', {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        });
        return {
          ok: true,
          rendered: num < 0 ? `-$${formatted}` : `$${formatted}`,
          numericValue: num,
        };
      }
      case 'usd4': {
        const abs = Math.abs(num);
        const digits = abs > 0 && abs < 0.1 ? 4 : abs < 10 ? 3 : 2;
        const formatted = abs.toLocaleString('en-US', {
          minimumFractionDigits: digits,
          maximumFractionDigits: Math.max(4, digits),
        });
        return {
          ok: true,
          rendered: num < 0 ? `-$${formatted}` : `$${formatted}`,
          numericValue: num,
        };
      }
      case 'usdCompact': {
        const abs = Math.abs(num);
        const sign = num < 0 ? '-' : '';
        if (abs >= 1_000_000_000) {
          return { ok: true, rendered: `${sign}$${(abs / 1_000_000_000).toFixed(2)}B`, numericValue: num };
        }
        if (abs >= 1_000_000) {
          return { ok: true, rendered: `${sign}$${(abs / 1_000_000).toFixed(2)}M`, numericValue: num };
        }
        if (abs >= 1_000) {
          return { ok: true, rendered: `${sign}$${(abs / 1_000).toFixed(1)}K`, numericValue: num };
        }
        return { ok: true, rendered: `${sign}$${abs.toFixed(2)}`, numericValue: num };
      }
      case 'pct2':
        return { ok: true, rendered: `${num.toFixed(2)}%`, numericValue: num };
      case 'signedPct2': {
        const prefix = num > 0 ? '+' : '';
        return { ok: true, rendered: `${prefix}${num.toFixed(2)}%`, numericValue: num };
      }
      case 'bps1': {
        const prefix = num > 0 ? '+' : '';
        return { ok: true, rendered: `${prefix}${num.toFixed(1)} bps`, numericValue: num };
      }
      case 'num0':
        return {
          ok: true,
          rendered: Math.round(num).toLocaleString('en-US'),
          numericValue: num,
        };
      case 'num2':
        return {
          ok: true,
          rendered: num.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
          numericValue: num,
        };
      case 'num4':
        return {
          ok: true,
          rendered: num.toLocaleString('en-US', { minimumFractionDigits: 4, maximumFractionDigits: 4 }),
          numericValue: num,
        };
    }
  }

  if (format === 'isoDate') {
    const str = String(raw);
    return { ok: str.length > 0, rendered: str, numericValue: null };
  }

  return { ok: true, rendered: String(raw), numericValue: null };
}

// Structural protocol identifiers explicitly allowed without numeric citations.
// Any other numeric sequence (prices, percentages, bps, counts, dollar amounts) is BLOCKED.
const ALLOWED_STRUCTURAL_TOKENS = new Set([
  'v4',
  'v0',
  'v3',
  'v6',
  '24h',
  'SHA-256',
  'JSON-RPC 2.0',
  'Top-10',
  'top-10',
]);

function maskAllowedStructuralTerms(text: string): string {
  let masked = text;
  // Allow markdown heading/list markers strictly at line start (e.g. "1. ")
  masked = masked.replace(/(^|\n)(\s*\d+\.\s)/g, (_m, p1: string, p2: string) => {
    return `${p1}${' '.repeat(p2.length)}`;
  });
  for (const term of ALLOWED_STRUCTURAL_TOKENS) {
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    masked = masked.replace(new RegExp(`\\b${escaped}\\b`, 'g'), ' '.repeat(term.length));
  }
  // Mask Solana base58 pubkeys / SHA-256 hex hashes only when clearly formatted as an opaque 32+ char address/hash
  masked = masked.replace(/\b[1-9A-HJ-NP-Za-km-z]{32,44}\b/g, (m) => ' '.repeat(m.length));
  masked = masked.replace(/\b[a-f0-9]{64}\b/g, (m) => ' '.repeat(m.length));
  return masked;
}

export function scanUngroundedNumbersInProse(
  text: string,
  baseOffset: number,
): VerificationViolation[] {
  const violations: VerificationViolation[] = [];
  const masked = maskAllowedStructuralTerms(text);
  // Catch any signed/unsigned numbers, percentages, dollar figures, bps, decimals
  const numRegex = /(?:[+-]?\$?\d[\d,]*(?:\.\d+)?%?)/g;
  let match: RegExpExecArray | null = null;
  while ((match = numRegex.exec(masked)) !== null) {
    violations.push({
      code: CITATION_ERROR_CODES.UNGROUNDED_NUMERIC_CLAIM,
      message: `Ungrounded numeric claim "${match[0]}" found outside {{cite:...}} evidence token`,
      offendingToken: match[0],
      offset: baseOffset + match.index,
    });
  }
  return violations;
}

export async function createDerivedEvidenceCall(params: {
  callId: string;
  toolName: string;
  formula: string;
  derivedFrom: EvidenceDependency[];
  payload: Record<string, unknown>;
}): Promise<EvidenceCall> {
  const sha256 = await sha256Hex(JSON.stringify(params.payload));
  return {
    callId: params.callId,
    toolName: params.toolName,
    endpointPath: `/veriguard/derived/${params.callId}`,
    endpointUrl: `veriguard://deterministic-ledger/${params.callId}`,
    sourceMode: 'veriguard-derived',
    fetchedAt: new Date().toISOString(),
    cacheHit: false,
    ttlSeconds: 0,
    latencyMs: 1,
    httpStatus: 200,
    sha256,
    derivedFrom: params.derivedFrom,
    formula: params.formula,
    payload: params.payload,
  };
}

export async function compileAndVerifyBrief(
  template: string,
  vault: EvidenceVault,
  options?: {
    synthesisMode?: 'deterministic-verified' | 'llm-verified' | 'tamper-blocked';
    llmGuardrailCaughtViolation?: string;
  },
): Promise<VerifiedBrief> {
  const trimmed = template.trim();
  const synthesisMode = options?.synthesisMode ?? 'deterministic-verified';
  const violations: VerificationViolation[] = [];

  if (!trimmed) {
    violations.push({
      code: CITATION_ERROR_CODES.EMPTY_BRIEF,
      message: 'Agent brief template is empty',
      offendingToken: '',
      offset: 0,
    });
  }

  // First verify integrity of snapshot & derived evidence records against their recorded SHA-256
  for (const call of vault.calls) {
    if (call.sourceMode === 'sample-snapshot' || call.sourceMode === 'veriguard-derived') {
      const recomputed = await sha256Hex(JSON.stringify(call.payload));
      if (recomputed !== call.sha256) {
        violations.push({
          code: CITATION_ERROR_CODES.EVIDENCE_DIGEST_MISMATCH,
          message: `Evidence call "${call.callId}" SHA-256 digest mismatch (expected ${call.sha256}, computed ${recomputed})`,
          offendingToken: call.callId,
          offset: 0,
        });
      }
    } else if (!/^[a-f0-9]{64}$/.test(call.sha256)) {
      violations.push({
        code: CITATION_ERROR_CODES.EVIDENCE_DIGEST_MISMATCH,
        message: `Evidence call "${call.callId}" lacks a valid 64-hex SHA-256 digest`,
        offendingToken: call.callId,
        offset: 0,
      });
    }
  }

  const segments: BriefSegment[] = [];
  const renderedParts: string[] = [];
  let lastIndex = 0;
  let citationCounter = 0;
  const regex = new RegExp(CITE_TOKEN_REGEX.source, 'g');
  let match: RegExpExecArray | null = null;

  while ((match = regex.exec(template)) !== null) {
    const rawBefore = template.slice(lastIndex, match.index);
    if (rawBefore.length > 0) {
      violations.push(...scanUngroundedNumbersInProse(rawBefore, lastIndex));
      segments.push({ type: 'text', text: rawBefore });
      renderedParts.push(rawBefore);
    }

    const fullToken = match[0];
    const callId = match[1].trim();
    const rawPointer = match[2].trim();
    const rawFormat = match[3].trim();
    const assertedText = match[4]?.trim();

    const evidenceCall = vault.byId[callId];
    if (!evidenceCall) {
      violations.push({
        code: CITATION_ERROR_CODES.UNKNOWN_EVIDENCE_CALL,
        message: `Citation references unknown EvidenceVault callId "${callId}"`,
        offendingToken: fullToken,
        offset: match.index,
      });
      renderedParts.push(`[UNVERIFIED:${callId}]`);
      lastIndex = match.index + fullToken.length;
      continue;
    }

    if (!VALID_FORMATS.has(rawFormat)) {
      violations.push({
        code: CITATION_ERROR_CODES.TYPE_MISMATCH,
        message: `Unsupported citation format "${rawFormat}"`,
        offendingToken: fullToken,
        offset: match.index,
      });
      renderedParts.push(`[INVALID_FORMAT:${rawFormat}]`);
      lastIndex = match.index + fullToken.length;
      continue;
    }
    const format = rawFormat as CitationFormat;

    const resolved = resolveJsonPointer(evidenceCall.payload, rawPointer);
    if (
      !resolved.found ||
      resolved.value === null ||
      resolved.value === undefined ||
      typeof resolved.value === 'object'
    ) {
      violations.push({
        code: CITATION_ERROR_CODES.INVALID_JSON_POINTER,
        message: `Pointer "${rawPointer}" not found or non-primitive in "${callId}"`,
        offendingToken: fullToken,
        offset: match.index,
      });
      renderedParts.push(`[MISSING_POINTER:${rawPointer}]`);
      lastIndex = match.index + fullToken.length;
      continue;
    }

    const primitive = resolved.value as string | number | boolean;
    const formatted = formatCitedValue(primitive, format);
    if (!formatted.ok) {
      violations.push({
        code: CITATION_ERROR_CODES.TYPE_MISMATCH,
        message: `Expected numeric value at "${callId}:${rawPointer}" for format "${format}", got "${String(primitive)}"`,
        offendingToken: fullToken,
        offset: match.index,
      });
      renderedParts.push(`[TYPE_MISMATCH:${rawPointer}]`);
      lastIndex = match.index + fullToken.length;
      continue;
    }

    // If an LLM or caller asserted a display figure inside {{cite:callId:ptr:fmt=asserted}}, verify exact parity
    if (assertedText !== undefined) {
      const assertedNum = parseNumericValue(assertedText);
      if (formatted.numericValue !== null && assertedNum !== null) {
        const diff = Math.abs(assertedNum - formatted.numericValue);
        const tolerance = Math.max(0.01, Math.abs(formatted.numericValue) * 0.002);
        if (diff > tolerance) {
          violations.push({
            code: CITATION_ERROR_CODES.NUMERIC_VALUE_MISMATCH,
            message: `Asserted value "${assertedText}" contradicts EvidenceVault value "${formatted.rendered}" (${formatted.numericValue})`,
            offendingToken: fullToken,
            offset: match.index,
          });
        }
      } else if (assertedText !== formatted.rendered && assertedText !== String(primitive)) {
        violations.push({
          code: CITATION_ERROR_CODES.NUMERIC_VALUE_MISMATCH,
          message: `Asserted text "${assertedText}" contradicts EvidenceVault value "${formatted.rendered}"`,
          offendingToken: fullToken,
          offset: match.index,
        });
      }
    }

    citationCounter += 1;
    const canonicalPointer = toCanonicalJsonPointer(rawPointer);
    const readablePath = toReadableJsonPath(rawPointer);
    const citeSeg: BriefCitationSegment = {
      type: 'citation',
      citeId: `cite_${citationCounter}`,
      callId,
      jsonPointer: canonicalPointer,
      jsonPath: readablePath,
      format,
      rawValue: primitive,
      renderedValue: formatted.rendered,
      pillLabel: `${formatted.rendered} · ${callId}`,
      sha256: evidenceCall.sha256,
      endpointUrl: evidenceCall.endpointUrl,
      latencyMs: evidenceCall.latencyMs,
      sourceMode: evidenceCall.sourceMode,
      ttlSeconds: evidenceCall.ttlSeconds,
      derivedFrom: evidenceCall.derivedFrom,
    };

    segments.push(citeSeg);
    renderedParts.push(formatted.rendered);
    lastIndex = match.index + fullToken.length;
  }

  const tailText = template.slice(lastIndex);
  if (tailText.length > 0) {
    violations.push(...scanUngroundedNumbersInProse(tailText, lastIndex));
    segments.push({ type: 'text', text: tailText });
    renderedParts.push(tailText);
  }

  const renderedMarkdown = renderedParts.join('');
  const primaryError: CitationErrorCode | null = violations.length > 0 ? violations[0].code : null;
  const status =
    violations.length === 0 ? VERIFICATION_STATUSES.VERIFIED : VERIFICATION_STATUSES.BLOCKED;
  const errorBanner = primaryError
    ? `VERIFICATION_BLOCKED: ${primaryError} — ${violations[0].message}`
    : null;

  const tamperProofHash = await sha256Hex(
    JSON.stringify({
      status,
      renderedMarkdown,
      evidenceHashes: vault.calls.map((c) => `${c.callId}:${c.sha256}`),
    }),
  );

  return {
    status,
    errorCode: primaryError,
    errorBanner,
    template,
    renderedMarkdown,
    segments,
    citationCount: citationCounter,
    violations,
    tamperProofHash,
    synthesisMode: status === VERIFICATION_STATUSES.BLOCKED && synthesisMode === 'tamper-blocked'
      ? 'tamper-blocked'
      : synthesisMode,
    llmGuardrailCaughtViolation: options?.llmGuardrailCaughtViolation,
  };
}
