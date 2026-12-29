import { describe, expect, it } from 'vitest';
import { extractScriptureReferences, formatCanonicalRef, validateScriptureReferences } from '../data/books';
import { assertNoCloudAI, isLoopbackUrl } from './privacyGuard';

describe('IHS Nexus 360 Web Core Engines', () => {
  it('extracts and validates canonical Scripture references accurately', () => {
    const refs = extractScriptureReferences('Compare Genesis 1:1 with John 1:1 and Romans 10:13.');
    expect(refs).toEqual(['GEN.1.1', 'JHN.1.1', 'ROM.10.13']);
    expect(formatCanonicalRef('ROM.10.13')).toBe('Romans 10:13');

    const val = validateScriptureReferences('Valid: John 3:16; Invalid: Genesis 99:99');
    expect(val.valid).toContain('JHN.3.16');
    expect(val.invalidRaw.length).toBe(1);
  });

  it('enforces strict ZERO CLOUD AI via PrivacyGuard', () => {
    expect(() => assertNoCloudAI('https://api.openai.com/v1/chat/completions')).toThrow();
    expect(() => assertNoCloudAI('https://generativelanguage.googleapis.com/v1beta/models')).toThrow();
    expect(() => assertNoCloudAI('https://api.anthropic.com/v1/messages')).toThrow();
    expect(isLoopbackUrl('http://127.0.0.1:11434/api/chat')).toBe(true);
    expect(isLoopbackUrl('http://localhost:1234/v1/chat/completions')).toBe(true);
    expect(isLoopbackUrl('https://example.com')).toBe(false);
  });
});
