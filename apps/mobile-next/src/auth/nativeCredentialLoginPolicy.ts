export type NativeCredentialFailure = Readonly<{ code: string; status?: number }>;

export function userSafeNativeCredentialFailure(error: NativeCredentialFailure) {
  if (
    error.status === 401 ||
    error.code === 'HTTP_401' ||
    error.code === 'MOBILE_UNAUTHENTICATED'
  ) {
    return 'The email or password is incorrect.';
  }
  if (error.status === 403 || error.code === 'HTTP_403' || error.code === 'MOBILE_FORBIDDEN') {
    return 'This account is not permitted to sign in to the selected workspace.';
  }
  if (error.status === 429 || error.code === 'HTTP_429') {
    return 'Too many sign-in attempts. Wait a moment and try again.';
  }
  if (
    error.code === 'NETWORK_ERROR' ||
    error.code === 'MOBILE_UPSTREAM_UNAVAILABLE' ||
    error.status === 503 ||
    error.code === 'HTTP_503'
  ) {
    return 'Veyviz could not reach the sign-in service. Check your connection and try again.';
  }
  if (error.status === 404 || error.code === 'HTTP_404') {
    return 'Secure sign-in is not available for this workspace.';
  }
  return 'Sign-in could not be completed. Try again.';
}
