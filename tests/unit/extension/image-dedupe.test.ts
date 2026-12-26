// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { extractRecipeFromDocument } from '../../../extension/src/scrape/dom-extractor';
import {
  canonicalImageKey,
  dedupeImageCandidates,
} from '../../../extension/src/scrape/image-dedupe';
import {
  parseSrcset,
  pickBestSrcsetUrl,
} from '../../../extension/src/scrape/srcset';

function parseHtml(html: string): Document {
  return new DOMParser().parseFromString(html, 'text/html');
}

describe('parseSrcset & pickBestSrcsetUrl', () => {
  it('handles comma-bearing CDN transform URLs without splitting mid-URL', () => {
    const srcset = [
      'https://assets.bonappetit.com/photos/65a1b2c3d4e5f6/16:9/w_640,c_limit/pasta.jpg 640w',
      'https://assets.bonappetit.com/photos/65a1b2c3d4e5f6/16:9/w_1600,c_limit/pasta.jpg 1600w',
      'https://assets.bonappetit.com/photos/65a1b2c3d4e5f6/16:9/w_960,c_limit/pasta.jpg 960w',
    ].join(', ');

    const parsed = parseSrcset(srcset);
    expect(parsed).toHaveLength(3);
    expect(pickBestSrcsetUrl(srcset)).toEqual({
      url: 'https://assets.bonappetit.com/photos/65a1b2c3d4e5f6/16:9/w_1600,c_limit/pasta.jpg',
      width: 1600,
    });
  });
});

describe('canonicalImageKey & dedupeImageCandidates', () => {
  it('collapses WordPress / WPRM multi-crop variants into one and prefers the full original over 500x500', () => {
    const result = dedupeImageCandidates(
      [
        {
          url: 'https://blog.example.com/wp-content/uploads/2025/02/tacos-500x500.jpg',
          source: 'jsonld',
        },
        {
          url: 'https://blog.example.com/wp-content/uploads/2025/02/tacos-500x375.jpg',
          source: 'jsonld',
        },
        {
          url: 'https://blog.example.com/wp-content/uploads/2025/02/tacos-480x270.jpg',
          source: 'jsonld',
        },
        {
          url: 'https://blog.example.com/wp-content/uploads/2025/02/tacos.jpg',
          source: 'jsonld',
        },
        {
          url: 'https://i0.wp.com/blog.example.com/wp-content/uploads/2025/02/tacos-1200x1200.jpg?resize=1200,1200',
          source: 'meta',
        },
        {
          url: 'https://blog.example.com/wp-content/uploads/2025/02/tacos-500x500.jpg.webp',
          source: 'dom',
          width: 500,
          height: 500,
        },
        {
          url: 'https://blog.example.com/wp-content/uploads/2025/02/tacos-platter-1024x683.jpg',
          source: 'dom',
          width: 1024,
          height: 683,
        },
        {
          url: 'https://blog.example.com/wp-content/uploads/2025/02/tacos-platter-500x500.jpg',
          source: 'dom',
          width: 500,
          height: 500,
        },
      ],
      8,
    );

    expect(result).toEqual([
      'https://blog.example.com/wp-content/uploads/2025/02/tacos.jpg',
      'https://blog.example.com/wp-content/uploads/2025/02/tacos-platter-1024x683.jpg',
    ]);
  });

  it('collapses Dotdash Meredith Thumbor, Condé Nast, NYT Cooking, Hearst, Food Network, and Cloudflare/Next proxies', () => {
    expect(
      canonicalImageKey(
        'https://www.seriouseats.com/thmb/aaa=/1500x0/filters:no_upscale():strip_icc()/2024-SEA-Pasta.jpg',
      ),
    ).toBe(
      canonicalImageKey(
        'https://www.seriouseats.com/thmb/bbb=/1200x900/filters:fill(auto,1):format(webp)/__opt__aboutcom__coeus__2024-SEA-Pasta.jpg',
      ),
    );

    expect(
      canonicalImageKey(
        'https://assets.epicurious.com/photos/65a1b2c3d4e5f6a7/16:9/w_1280,c_limit/soup.jpg',
      ),
    ).toBe(
      canonicalImageKey(
        'https://assets.epicurious.com/photos/65a1b2c3d4e5f6a7/1:1/w_1280,c_limit/soup.jpg',
      ),
    );

    expect(
      canonicalImageKey(
        'https://static01.nyt.com/images/2024/05/01/multimedia/pasta-abcd/pasta-abcd-superJumbo.jpg',
      ),
    ).toBe(
      canonicalImageKey(
        'https://static01.nyt.com/images/2024/05/01/multimedia/pasta-abcd/pasta-abcd-square640.jpg',
      ),
    );

    expect(
      canonicalImageKey(
        'https://hips.hearstapps.com/hmg-prod/images/chili-1234.jpg?crop=1.00xw:0.752xh;0,0.12&resize=1200:*',
      ),
    ).toBe(
      canonicalImageKey(
        'https://hips.hearstapps.com/hmg-prod/images/chili-1234.jpg?crop=0.668xw:1.00xh&resize=980:*',
      ),
    );

    expect(
      canonicalImageKey(
        'https://food.fnr.sndimg.com/content/dam/images/food/fullset/2023/FN_Pie.jpg.rend.hgtvcom.1280.960.suffix/1672531200.jpeg',
      ),
    ).toBe(
      canonicalImageKey(
        'https://food.fnr.sndimg.com/content/dam/images/food/fullset/2023/FN_Pie.jpg.rend.hgtvcom.616.462.suffix/1672531200.jpeg',
      ),
    );

    expect(
      canonicalImageKey(
        'https://site.example.com/cdn-cgi/image/width=800,quality=80/uploads/bread.jpg',
      ),
    ).toBe(
      canonicalImageKey(
        'https://site.example.com/_next/image?url=%2Fuploads%2Fbread.jpg&w=1600&q=75',
      ),
    );
  });

  it('never merges distinct numbered or separately named dish photos', () => {
    const result = dedupeImageCandidates(
      [
        { url: 'https://example.com/images/pasta-1.jpg', source: 'dom', width: 1200, height: 800 },
        { url: 'https://example.com/images/pasta-2.jpg', source: 'dom', width: 1200, height: 800 },
        { url: 'https://example.com/images/IMG_1042.jpg', source: 'dom', width: 1200, height: 800 },
        { url: 'https://example.com/images/IMG_1043.jpg', source: 'dom', width: 1200, height: 800 },
        { url: 'https://example.com/icons/icon-128.png', source: 'dom', width: 400, height: 400 },
        { url: 'https://example.com/icons/icon-48.png', source: 'dom', width: 400, height: 400 },
      ],
      8,
    );
    expect(result).toHaveLength(6);
  });
});

describe('extractRecipeFromDocument image deduplication & noise filtering', () => {
  it('returns only 2 distinct photos when JSON-LD, meta tags, and article imgs expose 8 cuts of 2 photos and ignores related/sidebar images', () => {
    const doc = parseHtml(`
      <!doctype html>
      <html>
        <head>
          <title>Garlic Butter Shrimp</title>
          <meta property="og:image" content="https://kitchen.example.com/wp-content/uploads/2026/03/shrimp-1200x1200.jpg" />
          <meta name="twitter:image" content="https://kitchen.example.com/wp-content/uploads/2026/03/shrimp-1200x675.jpg" />
          <script type="application/ld+json">
            {
              "@context": "https://schema.org",
              "@type": "Recipe",
              "name": "Garlic Butter Shrimp",
              "image": [
                "https://kitchen.example.com/wp-content/uploads/2026/03/shrimp-500x500.jpg",
                "https://kitchen.example.com/wp-content/uploads/2026/03/shrimp-500x375.jpg",
                "https://kitchen.example.com/wp-content/uploads/2026/03/shrimp-480x270.jpg",
                "https://kitchen.example.com/wp-content/uploads/2026/03/shrimp.jpg"
              ],
              "recipeIngredient": ["1 lb shrimp", "4 tbsp butter"],
              "recipeInstructions": ["Sear shrimp in garlic butter."]
            }
          </script>
        </head>
        <body>
          <main>
            <article>
              <h1>Garlic Butter Shrimp</h1>
              <img
                src="https://kitchen.example.com/wp-content/uploads/2026/03/shrimp-768x512.jpg"
                srcset="https://kitchen.example.com/wp-content/uploads/2026/03/shrimp-768x512.jpg 768w, https://kitchen.example.com/wp-content/uploads/2026/03/shrimp-1536x1024.jpg 1536w"
                width="1536"
                height="1024"
              />
              <img
                src="https://kitchen.example.com/wp-content/uploads/2026/03/shrimp-skillet-768x512.jpg"
                srcset="https://kitchen.example.com/wp-content/uploads/2026/03/shrimp-skillet-768x512.jpg 768w, https://kitchen.example.com/wp-content/uploads/2026/03/shrimp-skillet-1536x1024.jpg 1536w"
                width="1536"
                height="1024"
              />
              <section class="related-recipes">
                <img src="https://kitchen.example.com/wp-content/uploads/2026/01/other-cake.jpg" width="800" height="600" />
              </section>
              <aside>
                <img src="https://kitchen.example.com/wp-content/uploads/2026/01/cookbook-ad.jpg" width="800" height="600" />
              </aside>
            </article>
          </main>
        </body>
      </html>
    `);

    const scraped = extractRecipeFromDocument(
      doc,
      'https://kitchen.example.com/recipes/garlic-shrimp',
    );

    expect(scraped.imageCandidates).toEqual([
      'https://kitchen.example.com/wp-content/uploads/2026/03/shrimp.jpg',
      'https://kitchen.example.com/wp-content/uploads/2026/03/shrimp-skillet-1536x1024.jpg',
    ]);
  });
});
