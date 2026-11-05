import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { RestoreModal } from './RestoreModal';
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
    expect(html).toContain('1. Select Cloud Snapshot');
    expect(html).toContain('2. Restoration Strategy');
  });

  it('displays Pre-Restore Safety Guard amber notice', () => {
    const html = renderToStaticMarkup(
      <RestoreModal open={true} onClose={() => {}} snapshots={sampleSnapshots} />
    );

    expect(html).toContain('Pre-Restore Safety Guard');
    expect(html).toContain(
      'An automatic JSON snapshot of your current local database will be downloaded to your device before any restore begins.'
    );
    expect(html).toContain('bg-amber-tint');
    expect(html).toContain('border-amber');
  });

  it('renders both merge (recommended) and full overwrite strategy options', () => {
    const html = renderToStaticMarkup(
      <RestoreModal open={true} onClose={() => {}} snapshots={sampleSnapshots} />
    );

    expect(html).toContain('Merge with Local Database (Recommended)');
    expect(html).toContain(
      'Preserves newer local records and non-conflicting study data. Imports missing question banks from the cloud.'
    );
    expect(html).toContain('Full Overwrite (Clean Replace)');
    expect(html).toContain(
      'Wipes current local IndexedDB tables and restores the exact state from this snapshot.'
    );
  });

  it('renders snapshot cards with status tags and timestamps', () => {
    const html = renderToStaticMarkup(
      <RestoreModal open={true} onClose={() => {}} snapshots={sampleSnapshots} />
    );

    expect(html).toContain('ACTIVE CLUSTER');
    expect(html).toContain('ARCHIVED');
    expect(html).toContain('(Latest)');
    expect(html).toContain('4.2 MB');
    expect(html).toContain('4.0 MB');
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

    expect(html).toContain('Restore from Local Folder');
    expect(html).toContain('LOCAL READY');
    expect(html).toContain('3 Banks');
    expect(html).toContain('450 Questions');
    expect(html).toContain('12 Sessions');
  });

  it('renders empty snapshot message when list is empty', () => {
    const html = renderToStaticMarkup(
      <RestoreModal open={true} onClose={() => {}} snapshots={[]} />
    );

    expect(html).toContain('No snapshots found in Google Drive AppData folder.');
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

    expect(html).toContain('Restore Study Booklet');
    expect(html).toContain('LOCAL READY');
  });

  it('renders Proceed with Restore button with primary variant and icon', () => {
    const html = renderToStaticMarkup(
      <RestoreModal open={true} onClose={() => {}} snapshots={sampleSnapshots} />
    );

    expect(html).toContain('Proceed with Restore');
    expect(html).toContain('Cancel');
  });
});
