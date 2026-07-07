declare namespace NodeJS {
  interface ProcessEnv {
    EXPO_PUBLIC_STITCH_ASSET_BASE_URL?: string;
    EXPO_PUBLIC_API_BASE_URL?: string;
  }
}

declare const process: {
  env: NodeJS.ProcessEnv;
};
