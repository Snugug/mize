import { describe, expect, it } from 'vitest';
import {
  buildNumberedSource,
  expandLineIdsToProcedure,
  joinTranscribedPages,
  splitSourceLines,
} from '$lib/import/extractive-lines';

describe('extractive-lines deterministic source numbering and verbatim expansion', () => {
  it('joins multi-page OCR output cleanly across mid-sentence page breaks without synthetic headers', () => {
    const page1 =
      'Line a China cap with cheesecloth.\n\n(Pouring it this way will keep the liquid from pushing through any fat or';
    const page2 =
      'impurities that gather in the bottom of the China cap.) Tilt the pot as necessary.\n\nServe chilled.';

    const joined = joinTranscribedPages([page1, page2]);
    expect(joined).toContain(
      '(Pouring it this way will keep the liquid from pushing through any fat or impurities that gather in the bottom of the China cap.)',
    );
    expect(joined).not.toContain('--- Page');
  });

  it('splits structured paragraphs into compact 1-based numbered lines and chunks long walls of text on sentence boundaries', () => {
    const raw = [
      'Lobster Consommé en Gelée',
      '',
      '1/4 cup canola oil',
      '3 1/4 lb. lobster bodies, quartered',
      '',
      'Heat the oil in a large rondeau over medium-high heat until it smokes. Add the lobster bodies and sauté, turning often, until they turn red, 3 to 4 minutes. Be careful not to let them burn. Add the fennel, carrots, mushrooms, and shallots. Continue cooking, stirring occasionally, for about 10 minutes, to soften but not color the vegetables.',
    ].join('\n');

    const lines = splitSourceLines(raw);
    expect(lines[0]).toBe('Lobster Consommé en Gelée');
    expect(lines[1]).toBe('1/4 cup canola oil');
    expect(lines[2]).toBe('3 1/4 lb. lobster bodies, quartered');
    // Long paragraph chunked into <= ~280 char chunks without splitting "lb." or losing a single word
    expect(lines.length).toBeGreaterThanOrEqual(5);
    expect(lines.slice(3).join(' ')).toBe(
      'Heat the oil in a large rondeau over medium-high heat until it smokes. Add the lobster bodies and sauté, turning often, until they turn red, 3 to 4 minutes. Be careful not to let them burn. Add the fennel, carrots, mushrooms, and shallots. Continue cooking, stirring occasionally, for about 10 minutes, to soften but not color the vegetables.',
    );

    const formatted = buildNumberedSource(lines, 5000);
    expect(formatted).toContain('[1] Lobster Consommé en Gelée');
    expect(formatted).toContain('[4] Heat the oil');
  });

  it('expands 1-based line IDs into crisp verbatim action lines while ignoring duplicates/out-of-range IDs and protecting abbreviations', () => {
    const lines = [
      'Title',
      'Heat 2 tbsp. oil until shimmering. Add 1.5 lb. carrots (see p. 73) and cook 5 min. until tender.',
      'Simmer at 128°F for 1 hr. Strain through a chinois.',
    ];

    const expanded = expandLineIdsToProcedure([2, 2, 99, 0, -1, 3], lines);
    expect(expanded).toEqual([
      'Heat 2 tbsp. oil until shimmering.',
      'Add 1.5 lb. carrots (see p. 73) and cook 5 min. until tender.',
      'Simmer at 128°F for 1 hr.',
      'Strain through a chinois.',
    ]);
  });
});
