import { compute, navigate, Show } from "@fast/core";

import { authEndpoint, getActiveAuth } from "../active-auth";
import type { AuthInstance } from "../types";

interface BaseProps {
  auth?: AuthInstance;
  class?: string;
}

/** Derives up-to-two-letter initials from a name or email. */
function initialsFrom(text: string): string {
  const parts = text.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

/** Container that renders its children only while a session exists. */
export function UserMenu(props: BaseProps & { children?: Node | Node[] }): Node {
  const auth = props.auth ?? getActiveAuth();
  return (
    <div class={props.class}>
      <Show when={auth.signedIn}>{props.children as never}</Show>
    </div>
  );
}

/** Reactive avatar — <img> from user.image, else initials fallback. */
export function UserAvatar(props: BaseProps): Node {
  const auth = props.auth ?? getActiveAuth();
  return (
    <span class={props.class} data-fast-avatar="">
      {compute(() => {
        const u = auth.user.value;
        if (u && typeof u.image === "string" && u.image) {
          return <img src={u.image} alt={u.name ?? ""} />;
        }
        const label = u ? (u.name ?? u.email ?? "") : "";
        return <span>{initialsFrom(label)}</span>;
      })}
    </span>
  );
}

/** Reactive text — the user's name, falling back to email. */
export function UserName(props: BaseProps): Node {
  const auth = props.auth ?? getActiveAuth();
  return (
    <span class={props.class}>
      {compute(() => {
        const u = auth.user.value;
        return u ? (u.name ?? u.email ?? "") : "";
      })}
    </span>
  );
}

export interface SignOutButtonProps extends BaseProps {
  redirectTo?: string;
  children?: Node | string;
}

/** Signs out (POST /auth/sign-out), clears state, navigates to redirectTo. */
export function SignOutButton(props: SignOutButtonProps): Node {
  const auth = props.auth ?? getActiveAuth();
  const redirectTo = props.redirectTo ?? "/";
  const onClick = async (): Promise<void> => {
    await fetch(authEndpoint(auth.basePath, "/sign-out"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
    });
    auth.user.value = null;
    auth.session.value = null;
    navigate(redirectTo);
  };
  return (
    <button type="button" class={props.class} onClick={onClick}>
      {props.children ?? "Sign out"}
    </button>
  );
}
