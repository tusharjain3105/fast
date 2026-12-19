export { getActiveAuth, setActiveAuth } from "./active-auth";
export { OAuthButtons, type OAuthButtonsProps } from "./components/oauth-buttons";
export { MagicLinkForm, OTPForm, type OTPFormProps } from "./components/passwordless-forms";
export { SignIn, type SignInProps } from "./components/sign-in";
export { SignUp, type SignUpProps } from "./components/sign-up";
export {
  SignOutButton,
  type SignOutButtonProps,
  UserAvatar,
  UserMenu,
  UserName,
} from "./components/user-menu";
export { createAuth } from "./create-auth";
export { ConfigError } from "./errors";
export { createGuards, requireAuth, requireGuest, requirePlan, requireRole } from "./guards";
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
  AuthDatabase,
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
  ServerAuthInstance,
  SessionAccount,
  OtpVia,
  UserModelConfig,
} from "./types";
