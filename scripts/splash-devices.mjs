/**
 * Single source of truth for iOS PWA `apple-touch-startup-image` viewports.
 * Shared by the PNG generator (`scripts/generate-splash-screens.mjs`) and the
 * Vite HTML plugin in `apps/web/vite.config.ts` so files and `<link>` tags never drift.
 */

export const SPLASH_ICON_CSS_SIZE = 128;

export const IOS_SPLASH_DEVICES = [
  // iPhones
  { label: 'iPhone 17 Pro Max / 16 Pro Max', width: 440, height: 956, dpr: 3 },
  { label: 'iPhone Air', width: 420, height: 912, dpr: 3 },
  { label: 'iPhone 17 / 17 Pro / 16 Pro', width: 402, height: 874, dpr: 3 },
  { label: 'iPhone 16 Plus / 15 Plus / 15 Pro Max / 14 Pro Max', width: 430, height: 932, dpr: 3 },
  { label: 'iPhone 16 / 15 / 15 Pro / 14 Pro', width: 393, height: 852, dpr: 3 },
  { label: 'iPhone 14 Plus / 13 Pro Max / 12 Pro Max', width: 428, height: 926, dpr: 3 },
  { label: 'iPhone 16e / 14 / 13 / 13 Pro / 12 / 12 Pro', width: 390, height: 844, dpr: 3 },
  { label: 'iPhone 13 mini / 12 mini / 11 Pro / XS / X', width: 375, height: 812, dpr: 3 },
  { label: 'iPhone 11 Pro Max / XS Max', width: 414, height: 896, dpr: 3 },
  { label: 'iPhone 11 / XR', width: 414, height: 896, dpr: 2 },
  { label: 'iPhone SE (2nd/3rd gen) / 8 / 7', width: 375, height: 667, dpr: 2 },

  // iPads
  { label: 'iPad Pro 13" (M4)', width: 1032, height: 1376, dpr: 2 },
  { label: 'iPad Pro 12.9" / iPad Air 13"', width: 1024, height: 1366, dpr: 2 },
  { label: 'iPad Pro 11" (M4)', width: 834, height: 1210, dpr: 2 },
  { label: 'iPad Pro 11"', width: 834, height: 1194, dpr: 2 },
  { label: 'iPad Air 11" / 10.9" / iPad 10th gen', width: 820, height: 1180, dpr: 2 },
  { label: 'iPad 10.2"', width: 810, height: 1080, dpr: 2 },
  { label: 'iPad mini (6th/7th gen)', width: 744, height: 1133, dpr: 2 },
];

/**
 * Expand device specs into portrait + landscape splash entries.
 * On iOS Safari, `device-width` and `device-height` always refer to the
 * portrait screen dimensions even when `orientation: landscape` matches; only
 * the PNG image dimensions swap.
 */
export function getSplashSpecs() {
  const specs = [];
  for (const device of IOS_SPLASH_DEVICES) {
    const portraitW = device.width * device.dpr;
    const portraitH = device.height * device.dpr;
    const baseMedia = `screen and (device-width: ${device.width}px) and (device-height: ${device.height}px) and (-webkit-device-pixel-ratio: ${device.dpr})`;

    specs.push({
      label: `${device.label} (portrait)`,
      orientation: 'portrait',
      dpr: device.dpr,
      widthPx: portraitW,
      heightPx: portraitH,
      filename: `apple-splash-${portraitW}x${portraitH}.png`,
      href: `/splash/apple-splash-${portraitW}x${portraitH}.png`,
      media: `${baseMedia} and (orientation: portrait)`,
    });

    specs.push({
      label: `${device.label} (landscape)`,
      orientation: 'landscape',
      dpr: device.dpr,
      widthPx: portraitH,
      heightPx: portraitW,
      filename: `apple-splash-${portraitH}x${portraitW}.png`,
      href: `/splash/apple-splash-${portraitH}x${portraitW}.png`,
      media: `${baseMedia} and (orientation: landscape)`,
    });
  }
  return specs;
}

/**
 * Vite `transformIndexHtml` tag descriptors for all iOS startup images.
 */
export function getSplashLinkTags() {
  return getSplashSpecs().map((spec) => ({
    tag: 'link',
    attrs: {
      rel: 'apple-touch-startup-image',
      media: spec.media,
      href: spec.href,
    },
    injectTo: 'head',
  }));
}
