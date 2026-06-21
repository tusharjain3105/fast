import type {
  EmailPasswordOptions,
  EmailPasswordProvider,
  MagicLinkOptions,
  MagicLinkProvider,
  OAuthOptions,
  OAuthProvider,
  OAuthProviderId,
  OtpOptions,
  OtpProvider,
} from "./types";

/**
 * Email/password provider with optional verification and password reset.
 *
 * Pass the result into createAuth({ providers: [emailPassword()] }).
 */
export function emailPassword(options: EmailPasswordOptions = {}): EmailPasswordProvider {
  return { type: "emailPassword", options };
}

// ---------------------------------------------------------------------------
// OAuth / social provider factories — thin wrappers over Better Auth's
// built-in socialProviders. Each returns a tagged config object that
// createAuth() maps into betterAuth({ socialProviders }).
// ---------------------------------------------------------------------------

function oauthProvider(provider: OAuthProviderId, options: OAuthOptions): OAuthProvider {
  return {
    type: "oauth",
    provider,
    clientId: options.clientId,
    clientSecret: options.clientSecret,
    scopes: options.scopes,
  };
}

export function google(options: OAuthOptions): OAuthProvider {
  return oauthProvider("google", options);
}

export function github(options: OAuthOptions): OAuthProvider {
  return oauthProvider("github", options);
}

export function discord(options: OAuthOptions): OAuthProvider {
  return oauthProvider("discord", options);
}

export function twitter(options: OAuthOptions): OAuthProvider {
  return oauthProvider("twitter", options);
}

export function apple(options: OAuthOptions): OAuthProvider {
  return oauthProvider("apple", options);
}

export function microsoft(options: OAuthOptions): OAuthProvider {
  return oauthProvider("microsoft", options);
}

// ---------------------------------------------------------------------------
// Passwordless provider factories — wrap Better Auth's magic-link and email-OTP
// plugins. The send transport is optional: omit it in dev and createAuth() logs
// the link/code to the console (see resolveMagicLinkTransport / resolveOtpTransport).
// ---------------------------------------------------------------------------

export function magicLink(options: MagicLinkOptions = {}): MagicLinkProvider {
  return { type: "magicLink", sendMagicLink: options.sendMagicLink };
}

export function otp(options: OtpOptions = {}): OtpProvider {
  return { type: "otp", via: options.via ?? "email", sendOTP: options.sendOTP };
}
