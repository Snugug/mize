import type { HtmlTagDescriptor } from 'vite';

export interface SplashDevice {
  readonly label: string;
  readonly width: number;
  readonly height: number;
  readonly dpr: 2 | 3;
}

export interface SplashSpec {
  readonly label: string;
  readonly orientation: 'portrait' | 'landscape';
  readonly dpr: 2 | 3;
  readonly widthPx: number;
  readonly heightPx: number;
  readonly filename: string;
  readonly href: string;
  readonly media: string;
}

export interface SplashLinkTagDescriptor extends HtmlTagDescriptor {
  tag: 'link';
  attrs: {
    rel: 'apple-touch-startup-image';
    media: string;
    href: string;
  };
  injectTo: 'head';
}

export const SPLASH_ICON_CSS_SIZE: number;
export const IOS_SPLASH_DEVICES: readonly SplashDevice[];
export function getSplashSpecs(): SplashSpec[];
export function getSplashLinkTags(): SplashLinkTagDescriptor[];
