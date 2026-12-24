import { describe, expect, it } from 'vitest';
import { formatSourceDisplay } from '$lib/ui/source';

describe('formatSourceDisplay', () => {
  it('displays TLD+2 for URLs while preserving the full href', () => {
    expect(
      formatSourceDisplay(
        'https://cooking.nytimes.com/recipes/1154-pierre-franeys-creamed-spinach?unlocked_article_code=123',
      ),
    ).toEqual({
      href: 'https://cooking.nytimes.com/recipes/1154-pierre-franeys-creamed-spinach?unlocked_article_code=123',
      label: 'cooking.nytimes.com',
    });

    expect(
      formatSourceDisplay('https://www.seriouseats.com/best-roast-chicken'),
    ).toEqual({
      href: 'https://www.seriouseats.com/best-roast-chicken',
      label: 'seriouseats.com',
    });

    expect(
      formatSourceDisplay('https://a.b.cooking.nytimes.com/recipes/42'),
    ).toEqual({
      href: 'https://a.b.cooking.nytimes.com/recipes/42',
      label: 'cooking.nytimes.com',
    });

    expect(
      formatSourceDisplay('https://sub.food.bbc.co.uk/recipes/scones'),
    ).toEqual({
      href: 'https://sub.food.bbc.co.uk/recipes/scones',
      label: 'food.bbc.co.uk',
    });
  });

  it('returns plain text sources unchanged without href', () => {
    expect(formatSourceDisplay('Salt Fat Acid Heat, p. 214')).toEqual({
      label: 'Salt Fat Acid Heat, p. 214',
    });
    expect(formatSourceDisplay('   ')).toEqual({ label: '' });
  });
});
