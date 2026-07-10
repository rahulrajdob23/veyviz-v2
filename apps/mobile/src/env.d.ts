declare namespace NodeJS {
  interface ProcessEnv {
    EXPO_PUBLIC_STITCH_ASSET_BASE_URL?: string;
    EXPO_PUBLIC_STITCH_PROOF_START_SCREEN_ID?: string;
    EXPO_PUBLIC_API_BASE_URL?: string;
    EXPO_PUBLIC_MOBILE_OIDC_ISSUER?: string;
    EXPO_PUBLIC_MOBILE_OIDC_CLIENT_ID?: string;
    EXPO_PUBLIC_MOBILE_AUTH_REDIRECT_URI?: string;
    EXPO_PUBLIC_MOBILE_TENANT_ID?: string;
    EXPO_PUBLIC_MOBILE_APP_VERSION?: string;
    EXPO_PUBLIC_MOBILE_OS_VERSION?: string;
  }
}

declare const process: {
  env: NodeJS.ProcessEnv;
};
