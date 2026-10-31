import { describe, expect, it, vi } from 'vitest';
import { buildArtifactKey, shouldRestoreArtifact } from './artifactStore';

/**
 * The bug this guards: generated study material lived only in React state inside the tool pane.
 * Switching tools unmounted the pane and discarded the result, so a paid generation vanished.
 * These are the pure decisions behind the fix — keying and restore policy — kept separate from
 * IndexedDB so they can be verified without a browser.
 */

describe('buildArtifactKey', () => {
  it('scopes an artefact to one bank and one kind', () => {
    expect(buildArtifactKey('bank-1', 'study_guide')).toBe('bank-1::study_guide');
  });

  it('produces different keys for different kinds in the same bank', () => {
    expect(buildArtifactKey('b', 'study_guide')).not.toBe(buildArtifactKey('b', 'report'));
  });

  it('produces different keys for the same kind in different banks', () => {
    expect(buildArtifactKey('b1', 'report')).not.toBe(buildArtifactKey('b2', 'report'));
  });
});

describe('shouldRestoreArtifact', () => {
  const fresh = { createdAt: Date.now() - 1000, questionCount: 100 };
  const current = { questionCount: 100 };

  it('restores a stored artefact when the bank is unchanged', () => {
    expect(shouldRestoreArtifact(fresh, current)).toBe(true);
  });

  it('refuses to restore when the bank has gained or lost questions', () => {
    // The guide would describe material that no longer matches the bank.
    expect(shouldRestoreArtifact(fresh, { questionCount: 120 })).toBe(false);
    expect(shouldRestoreArtifact(fresh, { questionCount: 80 })).toBe(false);
  });

  it('restores even if the question count is unknown', () => {
    expect(shouldRestoreArtifact(fresh, {})).toBe(true);
  });

  it('never restores when there is nothing stored', () => {
    expect(shouldRestoreArtifact(null, current)).toBe(false);
  });
});
