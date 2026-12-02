/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />

/** 构建时由 vite define 注入的应用版本号。 */
declare const __APP_VERSION__: string;

interface ImportMetaEnv {
  /** Vite base（以 / 结尾），例如 `/reader/`。 */
  readonly BASE_URL: string;
  readonly MODE: string;
  readonly DEV: boolean;
  readonly PROD: boolean;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
