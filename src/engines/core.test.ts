import { describe, expect, it } from 'vitest';
import {
  extractScriptureReferences,
  formatCanonicalRef,
  parseVerseEmbeddedReferences,
  validateScriptureReferences,
} from '../data/books';
import { assertNoCloudAI, isLoopbackUrl } from './privacyGuard';
import { findMatchingTopic, normalizeTopicKey } from './topicChainEngine';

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

  it('matches sermon topic tags case-insensitively to custom and built-in Thompson topics', () => {
    expect(normalizeTopicKey('#End-Times')).toBe('end times');
    const matched = findMatchingTopic('End Times', [
      {
        id: 't-user-1',
        chainNumber: 5334,
        name: 'End times',
        category: 'Custom Topic',
        description: '',
        keyVerses: [],
        relatedTopics: [],
      },
    ]);
    expect(matched?.id).toBe('t-user-1');
  });

  it('extracts AMP & translation embedded cross-reference blocks into clickable chips while preserving amplifications', () => {
    const ampPsalm110 =
      'The Lord (Father) says to my Lord (the Messiah, His Son), "Sit at My right hand Until I make Your enemies a footstool for Your feet [subjugating them into complete submission]." [Josh 10:24; Matt 26:64; Acts 2:34; 1 Cor 15:25; Col 3:1; Heb 12:2]';
    const parsed = parseVerseEmbeddedReferences(ampPsalm110, 'PSA', 110);
    expect(parsed.displayText).toBe(
      'The Lord (Father) says to my Lord (the Messiah, His Son), "Sit at My right hand Until I make Your enemies a footstool for Your feet [subjugating them into complete submission]."'
    );
    expect(parsed.refs.map((r) => r.canonicalId)).toEqual([
      'JOS.10.24',
      'MAT.26.64',
      'ACT.2.34',
      '1CO.15.25',
      'COL.3.1',
      'HEB.12.2',
    ]);

    // Same-book continuations, ranges, single-chapter books, and relative verse markers
    const multi = parseVerseEmbeddedReferences(
      'He was pierced for our transgressions [cf. Isa 53:4-5, 11; 54:10; Jude 9; v. 12].',
      'PSA',
      22
    );
    expect(multi.displayText).toBe('He was pierced for our transgressions.');
    expect(multi.refs).toEqual([
      { canonicalId: 'ISA.53.4', label: 'Isaiah 53:4–5' },
      { canonicalId: 'ISA.53.11', label: 'Isaiah 53:11' },
      { canonicalId: 'ISA.54.10', label: 'Isaiah 54:10' },
      { canonicalId: 'JUD.1.9', label: 'Jude 1:9' },
      { canonicalId: 'JUD.1.12', label: 'Jude 1:12' },
    ]);

    // Mixed amplification prose + reference keeps prose intact AND still produces clickable chips
    const mixed = parseVerseEmbeddedReferences(
      'The rock was Christ [literally, the spiritual Rock; cf. 1 Cor 10:4].',
      'EXO',
      17
    );
    expect(mixed.displayText).toBe('The rock was Christ [literally, the spiritual Rock; cf. 1 Cor 10:4].');
    expect(mixed.refs).toEqual([{ canonicalId: '1CO.10.4', label: '1 Corinthians 10:4' }]);
  });
});
