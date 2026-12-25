// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { extractRecipeFromDocument } from '../../../extension/src/scrape/dom-extractor';

function parseHtml(html: string): Document {
  return new DOMParser().parseFromString(html, 'text/html');
}

describe('extractRecipeFromDocument', () => {
  it('prioritizes JSON-LD image > og:image > prominent lazy/eager article images and strips chrome noise', () => {
    const doc = parseHtml(`
      <!doctype html>
      <html>
        <head>
          <title>Roast Chicken — Kitchen Blog</title>
          <meta property="og:image" content="/og-chicken.jpg" />
          <script type="application/ld+json">
            {
              "@context": "https://schema.org",
              "@type": "Recipe",
              "name": "Simple Roast Chicken",
              "image": "https://cdn.example.com/chicken-jsonld.jpg",
              "recipeIngredient": ["1 whole chicken", "2 tbsp butter"],
              "recipeInstructions": ["Roast at 425F for 55 minutes."]
            }
          </script>
        </head>
        <body>
          <nav>Home Recipes Shop Subscribe</nav>
          <main>
            <article>
              <h1>Simple Roast Chicken</h1>
              <img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" width="500" height="400" />
              <img src="/icons/logo.svg" width="400" height="400" />
              <img class="author-avatar" src="/avatar.jpg" width="400" height="400" />
              <img data-src="/lazy-chicken.webp" width="800" height="600" />
              <p>Pat the chicken dry and roast until golden.</p>
              <section id="comments">User comment: loved this!</section>
            </article>
          </main>
          <footer>Copyright 2026</footer>
        </body>
      </html>
    `);

    const scraped = extractRecipeFromDocument(
      doc,
      'https://example.com/recipes/chicken',
    );

    expect(scraped.url).toBe('https://example.com/recipes/chicken');
    expect(scraped.originHost).toBe('example.com');
    expect(scraped.structured?.name).toBe('Simple Roast Chicken');
    expect(scraped.imageCandidates).toEqual([
      'https://cdn.example.com/chicken-jsonld.jpg',
      'https://example.com/og-chicken.jpg',
      'https://example.com/lazy-chicken.webp',
    ]);
    expect(scraped.pageText).toContain('Pat the chicken dry');
    expect(scraped.pageText).not.toContain('Home Recipes Shop');
    expect(scraped.pageText).not.toContain('User comment');
    expect(scraped.pageText).not.toContain('Copyright 2026');
  });

  it('falls back to schema.org Microdata when JSON-LD is absent', () => {
    const doc = parseHtml(`
      <!doctype html>
      <html>
        <head><title>Banana Bread</title></head>
        <body>
          <article itemscope itemtype="https://schema.org/Recipe">
            <h1 itemprop="name">Classic Banana Bread</h1>
            <meta itemprop="recipeYield" content="1 loaf" />
            <meta itemprop="prepTime" content="PT15M" />
            <meta itemprop="cookTime" content="PT55M" />
            <img itemprop="image" src="/banana-bread.jpg" width="900" height="600" />
            <ul>
              <li itemprop="recipeIngredient">3 ripe bananas</li>
              <li itemprop="recipeIngredient">2 cups all-purpose flour</li>
            </ul>
            <ol>
              <li itemprop="recipeInstructions">Mash bananas and fold in flour.</li>
              <li itemprop="recipeInstructions">Bake at 350F for 55 minutes.</li>
            </ol>
          </article>
        </body>
      </html>
    `);

    const scraped = extractRecipeFromDocument(
      doc,
      'https://example.com/banana-bread',
    );

    expect(scraped.structured).not.toBeNull();
    expect(scraped.structured?.name).toBe('Classic Banana Bread');
    expect(scraped.structured?.yieldText).toBe('1 loaf');
    expect(scraped.structured?.prepMinutes).toBe(15);
    expect(scraped.structured?.cookMinutes).toBe(55);
    expect(scraped.structured?.ingredients).toEqual([
      '3 ripe bananas',
      '2 cups all-purpose flour',
    ]);
    expect(scraped.structured?.instructions).toEqual([
      {
        steps: [
          'Mash bananas and fold in flour.',
          'Bake at 350F for 55 minutes.',
        ],
      },
    ]);
    expect(scraped.imageCandidates[0]).toBe(
      'https://example.com/banana-bread.jpg',
    );
  });

  it('extracts plain unloaded <img src> when currentSrc is empty and preserves block boundaries on minified HTML', () => {
    const doc = parseHtml(
      '<!doctype html><html><head><title>Soup</title></head><body><article><h1>Tomato Soup</h1><p>Simmer tomatoes.</p><p>Blend until smooth.</p><img src="/plain-soup.jpg" width="640" height="480"></article></body></html>',
    );
    const img = doc.querySelector('img')!;
    Object.defineProperty(img, 'currentSrc', { value: '', configurable: true });

    const scraped = extractRecipeFromDocument(doc, 'https://example.com/soup');

    expect(scraped.imageCandidates).toEqual([
      'https://example.com/plain-soup.jpg',
    ]);
    expect(scraped.pageText).toBe('Tomato Soup\nSimmer tomatoes.\nBlend until smooth.');
  });
});
