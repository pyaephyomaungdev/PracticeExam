import React from 'react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { formatBackupTime, relativeTime, RestoreModal } from './RestoreModal';
import type { DriveBackupSnapshot, PracticeExamBackupPayload } from '../../lib/backup/types';

describe('RestoreModal Component', () => {
  const sampleSnapshots: DriveBackupSnapshot[] = [
    {
      fileId: 'snap-101',
      id: 'snap-101',
      name: 'practice-exam-backup-latest.json',
      modifiedTime: '2026-11-05T14:32:00.000Z',
      size: 4404019, // ~4.2 MB
      formatVersion: 1
    },
    {
      fileId: 'snap-102',
      id: 'snap-102',
      name: 'practice-exam-backup-2026-11-04.json',
      modifiedTime: '2026-11-04T18:20:15.000Z',
      size: 4194304, // 4.0 MB
      formatVersion: 1
    }
  ];

  const samplePayload: PracticeExamBackupPayload = {
    meta: {
      formatVersion: 1,
      appVersion: '1.0.0',
      dexieSchemaVersion: 5,
      exportedAt: 1762353120000,
      exportedAtIso: '2026-11-05T14:32:00.000Z',
      appName: 'PracticeExam',
      checksum: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
      stats: {
        questionBanksCount: 3,
        questionsCount: 450,
        examSessionsCount: 12,
        reviewItemsCount: 45,
        learnerMemoryCount: 3,
        flashcardsCount: 8,
        chatThreadsCount: 2,
        artifactsCount: 1,
        settingsIncluded: true
      }
    },
    data: {
      questionBanks: [],
      questions: [],
      examSessions: [],
      reviewItems: [],
      learnerMemory: [],
      flashcards: []
    }
  };

  it('renders Google Drive restore modal with canonical title and dark header', () => {
    const html = renderToStaticMarkup(
      <RestoreModal open={true} onClose={() => {}} snapshots={sampleSnapshots} />
    );

    expect(html).toContain('Restore from Google Drive');
    expect(html).toContain('bg-ink');
    expect(html).toContain('1. Choose a Drive backup');
    expect(html).toContain('2. How to restore');
  });

  it('shows the safety-copy notice in neutral ink (amber is only for something to do)', () => {
    const html = renderToStaticMarkup(
      <RestoreModal open={true} onClose={() => {}} snapshots={sampleSnapshots} />
    );

    expect(html).toContain('A safety copy is saved first');
    expect(html).toContain(
      'Before anything changes, a backup file of everything on this device is downloaded, so you can go back if the restore is not what you wanted.'
    );
    // The notice used to be an amber band, but nothing on it needs an action.
    expect(html).not.toContain('Pre-Restore Safety Guard');
    expect(html).not.toContain('bg-amber-tint');
  });

  it('renders both merge (recommended) and replace-everything strategy options', () => {
    const html = renderToStaticMarkup(
      <RestoreModal open={true} onClose={() => {}} snapshots={sampleSnapshots} />
    );

    expect(html).toContain('Merge with what is on this device (recommended)');
    expect(html).toContain(
      'Keeps your newer work on this device and adds the banks, papers and flashcards from the backup that are missing here.'
    );
    expect(html).toContain('Replace everything on this device with this backup');
    expect(html).toContain(
      'Deletes the banks, papers and flashcards on this device first, then restores the backup exactly as it was saved.'
    );
    // No engineering words on a student screen.
    expect(html).not.toContain('IndexedDB');
    expect(html).not.toContain('Snapshot ID');
  });

  it('gives the visually hidden strategy radios a visible keyboard focus ring', () => {
    const html = renderToStaticMarkup(
      <RestoreModal open={true} onClose={() => {}} snapshots={sampleSnapshots} />
    );

    expect(html).toContain('role="radiogroup"');
    expect(html.match(/has-\[:focus-visible\]:outline-magenta/g)?.length).toBe(2);
  });

  it('renders snapshot cards with status tags and local timestamps', () => {
    const html = renderToStaticMarkup(
      <RestoreModal open={true} onClose={() => {}} snapshots={sampleSnapshots} />
    );

    expect(html).toContain('Latest');
    expect(html).toContain('Older');
    expect(html).toContain('4.2 MB');
    expect(html).toContain('4.0 MB');
    // Local time, not the old UTC "2026-11-05 14:32:00" stamp.
    expect(html).not.toContain('2026-11-05 14:32:00');
    expect(html).toContain(formatBackupTime('2026-11-05T14:32:00.000Z').split(' · ')[0]);
  });

  it('renders preloaded local payload state when provided', () => {
    const html = renderToStaticMarkup(
      <RestoreModal
        open={true}
        onClose={() => {}}
        preloadedPayload={samplePayload}
        source="local_folder"
      />
    );

    expect(html).toContain('Restore from a backup folder');
    expect(html).toContain('Ready to restore');
    expect(html).toContain('3 banks');
    expect(html).toContain('450 questions');
    expect(html).toContain('12 past papers');
  });

  it('renders empty snapshot message when list is empty', () => {
    const html = renderToStaticMarkup(
      <RestoreModal open={true} onClose={() => {}} snapshots={[]} />
    );

    expect(html).toContain('No backups found in your Google Drive yet.');
  });

  it('does not render modal content when open is false', () => {
    const html = renderToStaticMarkup(
      <RestoreModal open={false} onClose={() => {}} snapshots={sampleSnapshots} />
    );

    expect(html).toBe('');
  });

  it('renders with custom title for file restore source', () => {
    const html = renderToStaticMarkup(
      <RestoreModal open={true} onClose={() => {}} preloadedPayload={samplePayload} source="file" />
    );

    expect(html).toContain('Restore a backup');
    expect(html).toContain('Ready to restore');
  });

  it('renders the "Restore this backup" button with primary variant and icon', () => {
    const html = renderToStaticMarkup(
      <RestoreModal open={true} onClose={() => {}} snapshots={sampleSnapshots} />
    );

    expect(html).toContain('Restore this backup');
    expect(html).toContain('Cancel');
  });
});

describe('RestoreModal backup times', () => {
  const now = Date.UTC(2026, 10, 5, 16, 32);

  it('says how long ago a backup was made, in the reader’s own words', () => {
    const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
    expect(relativeTime(now - 2 * 3600_000, now)).toBe(rtf.format(-2, 'hour'));
    expect(relativeTime(now - 3 * 86_400_000, now)).toBe(rtf.format(-3, 'day'));
    expect(relativeTime(now - 20_000, now)).toBe(rtf.format(0, 'second'));
  });

  it('shows local time plus the relative time, never the UTC ISO stamp', () => {
    const label = formatBackupTime('2026-11-05T14:32:00.000Z', now);
    const local = new Date('2026-11-05T14:32:00.000Z').toLocaleString(undefined, {
      dateStyle: 'medium',
      timeStyle: 'short'
    });
    expect(label).toBe(`${local} · ${relativeTime(Date.UTC(2026, 10, 5, 14, 32), now)}`);
    expect(label).not.toContain('T14:32');
  });
});

describe('RestoreModal Drive sign-in recovery', () => {
  // After a data loss the Google sign-in is gone too; the error state used to offer only Retry.
  const source = readFileSync(
    join(process.cwd(), 'src/components/backup/RestoreModal.tsx'),
    'utf8'
  );

  it('offers "Connect Google Drive" in the Drive error state and reloads the list after it', () => {
    const errorState = source.slice(source.indexOf(') : loadError ? ('));
    expect(errorState.slice(0, 2500)).toContain('Connect Google Drive');
    expect(errorState.slice(0, 2500)).toContain('handleConnectDrive');
    const handler = source.slice(source.indexOf('const handleConnectDrive'));
    expect(handler.slice(0, 400)).toMatch(
      /await connectGoogleDrive\(\);\s+await fetchSnapshots\(\);/
    );
  });
});
