/// <reference types="vite/client" />

declare module 'virtual:mize-fonts.css';

interface ImportMetaEnv {
  readonly VITE_GOOGLE_CLIENT_ID?: string;
  readonly VITE_PUBLIC_ORIGIN?: string;
  readonly VITE_METERED_SIGNAL_KEY?: string;
  readonly VITE_METERED_TURN_KEY?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
