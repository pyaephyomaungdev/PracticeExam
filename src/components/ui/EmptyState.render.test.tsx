import React from 'react';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { EmptyState } from './EmptyState';
import { History, Play } from 'lucide-react';

describe('EmptyState component', () => {
  it('renders title, description, icon and action', () => {
    const html = renderToStaticMarkup(
      <EmptyState
        icon={<History data-testid="icon" className="w-6 h-6" />}
        title="No attempts yet"
        description="Take your first practice exam to record scores."
        action={
          <button type="button">
            <Play /> Start
          </button>
        }
      />
    );

    expect(html).toContain('No attempts yet');
    expect(html).toContain('Take your first practice exam to record scores.');
    expect(html).toContain('Start');
    expect(html).toContain('bg-white border-2 border-ink shadow-lift');
  });

  it('supports dashed and plain variants', () => {
    const dashedHtml = renderToStaticMarkup(
      <EmptyState title="Empty dashed" variant="dashed" />
    );
    expect(dashedHtml).toContain('border-2 border-dashed border-hairline');

    const plainHtml = renderToStaticMarkup(
      <EmptyState title="Empty plain" variant="plain" />
    );
    expect(plainHtml).toContain('border border-hairline');
  });
});
