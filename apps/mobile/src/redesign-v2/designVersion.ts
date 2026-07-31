export type DesignVersionEnv = {
  EXPO_PUBLIC_MOBILE_DESIGN_VERSION?: string;
};

export function isRedesignV2Enabled(env: DesignVersionEnv = process.env): boolean {
  return env.EXPO_PUBLIC_MOBILE_DESIGN_VERSION?.trim().toLowerCase() === 'v2';
}
