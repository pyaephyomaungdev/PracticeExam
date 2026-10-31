import { describe, it } from 'vitest';
import { wrapBareLatex } from './mathSanitize';
import { parseMarkdownBlocks } from './chatMarkdown';

const cases = String.raw`\begin{cases} 2x + ky = 4 \\ 4x + 6y = 8 \end{cases}`;

describe('debug cases', () => {
  it('prints', () => {
    const samples: string[] = [
      cases,
      `Here is the system:\n\n${cases}\n\nSolve for k.`,
      `$$\n${cases}\n$$`,
      `Here it is:\n$$\n${cases}\n$$\nDone.`,
      String.raw`\begin{cases}2x+ky=4\\4x+6y=8\end{cases}`,
      `The system ${cases} has infinitely many solutions.`
    ];
    for (const s of samples) {
      const blocks = parseMarkdownBlocks(s);
      // eslint-disable-next-line no-console
      console.log(
        '\n--- IN ---\n' + s,
        '\nWRAP  :',
        JSON.stringify(wrapBareLatex(s)),
        '\nBLOCKS:',
        JSON.stringify(blocks)
      );
    }
  });
});
