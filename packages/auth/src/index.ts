export { createAuth } from "./create-auth";
export { ConfigError } from "./errors";
export { createGuards } from "./guards";
export { migrateAuth } from "./migrate";
export {
  apple,
  discord,
  emailPassword,
  github,
  google,
  magicLink,
  microsoft,
  otp,
  twitter,
} from "./providers";
export type {
  AuthGuards,
  AuthInstance,
  AuthPages,
  AuthProvider,
  AuthSession,
  AuthSessionConfig,
  AuthUser,
  CreateAuthCallbacks,
  CreateAuthConfig,
  EmailPasswordOptions,
  EmailPasswordProvider,
  Guard,
  GuardRequestContext,
  MagicLinkOptions,
  MagicLinkPayload,
  MagicLinkProvider,
  OAuthOptions,
  OAuthProvider,
  OAuthProviderId,
  OtpOptions,
  OtpPayload,
  OtpProvider,
  OtpVia,
  UserModelConfig,
} from "./types";
