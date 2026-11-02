import { describe, expect, it } from 'vitest';
import { FORGE_KINDS } from '../../worker/tools/studyForge';

/**
 * Guards the bug where `study_guide` was added to the artefact union but the renderer's switch
 * had no case for it, so a successful API response silently rendered nothing.
 *
 * The check is structural: every kind the server can return must be named in the renderer.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const rendererSource = readFileSync(
  join(process.cwd(), 'src/components/ForgeArtifactViews.tsx'),
  'utf8'
);

describe('ForgeArtifactView dispatch coverage', () => {
  it.each(FORGE_KINDS)('has an explicit case for "%s"', (kind) => {
    // Each kind must appear as `case '<kind>':` (possibly grouped with another case).
    expect(rendererSource).toContain(`case '${kind}':`);
  });

  it('does not rely on default-to-null for any real kind', () => {
    // `default: return null` is fine as a safety net, but every FORGE_KIND must be handled by
    // the dispatcher's switch. The dispatcher is the LAST switch in the file (the lesson
    // section renderer has its own earlier switch with its own default), so anchor on the
    // final `default:` occurrence.
    const defaultIdx = rendererSource.lastIndexOf('default:');
    expect(defaultIdx).toBeGreaterThan(-1);
    for (const kind of FORGE_KINDS) {
      const caseIdx = rendererSource.indexOf(`case '${kind}':`);
      expect(caseIdx).toBeGreaterThan(-1);
      expect(caseIdx).toBeLessThan(defaultIdx);
    }
  });
});
