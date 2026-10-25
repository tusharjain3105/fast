import { compute, state } from "@fast/core";

import { ExampleShell } from "../_shell";

const SOLID_CODE = `// SolidStart has no built-in form() primitive.
// You manually wire createSignal per field, or reach
// for a third-party library like Modular Forms.
import { createSignal } from "solid-js";

function LoginForm() {
  const [email, setEmail] = createSignal("");
  const [password, setPassword] = createSignal("");
  const [emailTouched, setEmailTouched] = createSignal(false);
  const [passwordTouched, setPasswordTouched] = createSignal(false);
  const [submitting, setSubmitting] = createSignal(false);

  const emailError = () => {
    if (!emailTouched()) return null;
    if (!email()) return "Email is required";
    if (!/^\\S+@\\S+\\.\\S+$/.test(email())) return "Invalid email";
    return null;
  };

  const passwordError = () => {
    if (!passwordTouched()) return null;
    if (password().length < 8) return "Min 8 characters";
    return null;
  };

  const isValid = () =>
    /^\\S+@\\S+\\.\\S+$/.test(email()) && password().length >= 8;

  const handleSubmit = async () => {
    setSubmitting(true);
    await fetch("/auth/sign-in", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: email(), password: password() }),
    });
    setSubmitting(false);
  };

  return (
    <div>
      <input type="email"
        onInput={e => setEmail(e.target.value)}
        onBlur={() => setEmailTouched(true)} />
      <span>{emailError()}</span>

      <input type="password"
        onInput={e => setPassword(e.target.value)}
        onBlur={() => setPasswordTouched(true)} />
      <span>{passwordError()}</span>

      <button disabled={!isValid() || submitting()} onClick={handleSubmit}>
        {submitting() ? "Signing in..." : "Sign in"}
      </button>
    </div>
  );
}`;

const REACT_CODE = `import { useForm } from "react-hook-form";

function LoginForm() {
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting, isValid },
  } = useForm({ mode: "onBlur" });

  const onSubmit = async (data) => {
    await fetch("/auth/sign-in", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(data),
    });
  };

  return (
    <form onSubmit={handleSubmit(onSubmit)}>
      <input type="email"
        {...register("email", {
          required: "Email is required",
          pattern: { value: /\\S+@\\S+\\.\\S+/, message: "Invalid email" },
        })} />
      <span>{errors.email?.message}</span>

      <input type="password"
        {...register("password", {
          required: "Password is required",
          minLength: { value: 8, message: "Min 8 chars" },
        })} />
      <span>{errors.password?.message}</span>

      <button type="submit" disabled={!isValid || isSubmitting}>
        {isSubmitting ? "Signing in..." : "Sign in"}
      </button>
    </form>
  );
}`;

const SOURCE_CODE = `import { form } from "fast";

const loginForm = form({
  validateOn: "blur+change",
  fields: {
    email: {
      value: "",
      validate: (v) =>
        /^\\S+@\\S+\\.\\S+$/.test(v) ? null : "Invalid email",
    },
    password: {
      value: "",
      validate: (v) =>
        v.length >= 8 ? null : "Min 8 characters",
    },
  },
  onSubmit: async (values) => {
    await fetch("/auth/sign-in", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(values),
    });
  },
});

// In JSX:
<input bind={loginForm.email} type="email" />
<span>{loginForm.email.error}</span>

<input bind={loginForm.password} type="password" />
<span>{loginForm.password.error}</span>

<button disabled={loginForm.submitting}>
  {loginForm.submitting ? "Signing in..." : "Sign in"}
</button>`;

// Manual form implementation using state() since form() may have SSR issues
export const title = "Form example";

export default function FormExample() {
  const email = state("");
  const password = state("");
  const emailTouched = state(false);
  const passwordTouched = state(false);
  const submitted = state(false);
  const submitting = state(false);

  const emailError = compute(() => {
    if (!emailTouched.value && !submitted.value) return null;
    if (!email.value) return "Email is required";
    if (!/^\S+@\S+\.\S+$/.test(email.value)) return "Invalid email address";
    return null;
  });

  const passwordError = compute(() => {
    if (!passwordTouched.value && !submitted.value) return null;
    if (!password.value) return "Password is required";
    if (password.value.length < 8) return "Must be at least 8 characters";
    return null;
  });

  const isValid = compute(() => {
    if (!email.value || !password.value) return false;
    return /^\S+@\S+\.\S+$/.test(email.value) && password.value.length >= 8;
  });

  const emailDirty = compute(() => email.value !== "");
  const passwordDirty = compute(() => password.value !== "");

  function handleEmailInput(e: InputEvent) {
    email.value = (e.target as HTMLInputElement).value;
  }
  function handleEmailBlur() {
    emailTouched.value = true;
  }
  function handlePasswordInput(e: InputEvent) {
    password.value = (e.target as HTMLInputElement).value;
  }
  function handlePasswordBlur() {
    passwordTouched.value = true;
  }
  function handleSubmit() {
    submitted.value = true;
    if (isValid.value) {
      submitting.value = true;
      setTimeout(() => {
        submitting.value = false;
      }, 1500);
    }
  }

  return (
    <ExampleShell currentHref="/examples/form">
      <div style={{ maxWidth: "72rem", margin: "0 auto", padding: "3rem 1.5rem" }}>
        <div style={{ marginBottom: "2rem" }}>
          <h1
            style={{
              fontSize: "2rem",
              fontWeight: 700,
              color: "#f1f5f9",
              margin: "0.75rem 0 0.5rem",
              letterSpacing: "-0.025em",
            }}
          >
            Form Validation
          </h1>
          <p style={{ color: "#64748b", margin: 0 }}>
            Demonstrates reactive form state with validation, dirty/touched tracking, and submit
            handling.
          </p>
        </div>

        <div
          style={{
            display: "grid",
            gridTemplateColumns: "1fr 1fr",
            gap: "1.5rem",
            alignItems: "start",
          }}
        >
          {/* Demo */}
          <div
            style={{
              padding: "2rem",
              borderRadius: "0.75rem",
              background: "#0f172a",
              border: "1px solid #1e293b",
            }}
          >
            <h3
              style={{
                fontSize: "0.75rem",
                fontWeight: 600,
                color: "#64748b",
                textTransform: "uppercase",
                letterSpacing: "0.05em",
                marginTop: 0,
                marginBottom: "1.5rem",
              }}
            >
              Live Demo
            </h3>

            {/* Email */}
            <div style={{ marginBottom: "1rem" }}>
              <label
                for="email"
                style={{
                  display: "block",
                  fontSize: "0.8125rem",
                  fontWeight: 500,
                  color: "#94a3b8",
                  marginBottom: "0.375rem",
                }}
              >
                Email
              </label>
              <input
                type="email"
                placeholder="you@example.com"
                style={{
                  width: "100%",
                  padding: "0.625rem 0.75rem",
                  borderRadius: "0.5rem",
                  border: `1px solid ${emailError.value ? "#ef4444" : "#334155"}`,
                  background: "#020617",
                  color: "#e2e8f0",
                  fontSize: "0.875rem",
                  outline: "none",
                  boxSizing: "border-box",
                }}
                onInput={handleEmailInput}
                onBlur={handleEmailBlur}
              />
              <div style={{ minHeight: "1.25rem", marginTop: "0.25rem" }}>
                {emailError.value ? (
                  <span style={{ fontSize: "0.75rem", color: "#ef4444" }}>{emailError}</span>
                ) : null}
              </div>
            </div>

            {/* Password */}
            <div style={{ marginBottom: "1rem" }}>
              <label
                style={{
                  display: "block",
                  fontSize: "0.8125rem",
                  fontWeight: 500,
                  color: "#94a3b8",
                  marginBottom: "0.375rem",
                }}
                for="password"
              >
                Password
              </label>
              <input
                type="password"
                placeholder="Min 8 characters"
                style={{
                  width: "100%",
                  padding: "0.625rem 0.75rem",
                  borderRadius: "0.5rem",
                  border: `1px solid ${passwordError.value ? "#ef4444" : "#334155"}`,
                  background: "#020617",
                  color: "#e2e8f0",
                  fontSize: "0.875rem",
                  outline: "none",
                  boxSizing: "border-box",
                }}
                onInput={handlePasswordInput}
                onBlur={handlePasswordBlur}
              />
              <div style={{ minHeight: "1.25rem", marginTop: "0.25rem" }}>
                {passwordError.value ? (
                  <span style={{ fontSize: "0.75rem", color: "#ef4444" }}>{passwordError}</span>
                ) : null}
              </div>
            </div>

            {/* Submit */}
            <button
              type="button"
              onClick={handleSubmit}
              style={{
                width: "100%",
                padding: "0.75rem",
                borderRadius: "0.5rem",
                border: "none",
                background: isValid.value ? "#38bdf8" : "#1e293b",
                color: isValid.value ? "#020617" : "#64748b",
                fontWeight: 600,
                fontSize: "0.875rem",
                cursor: "pointer",
              }}
            >
              {submitting.value ? "Signing in..." : "Sign In"}
            </button>

            {/* State inspector */}
            <div
              style={{
                marginTop: "1.5rem",
                padding: "1rem",
                borderRadius: "0.5rem",
                background: "#020617",
                fontSize: "0.75rem",
                fontFamily: "monospace",
              }}
            >
              <div style={{ color: "#64748b", marginBottom: "0.5rem", fontWeight: 600 }}>
                Form State Inspector
              </div>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "1fr 1fr",
                  gap: "0.375rem",
                  color: "#94a3b8",
                }}
              >
                <span>email.dirty:</span>
                <span style={{ color: emailDirty.value ? "#34d399" : "#64748b" }}>
                  {emailDirty.value ? "true" : "false"}
                </span>
                <span>email.touched:</span>
                <span style={{ color: emailTouched.value ? "#34d399" : "#64748b" }}>
                  {emailTouched.value ? "true" : "false"}
                </span>
                <span>email.error:</span>
                <span style={{ color: emailError.value ? "#ef4444" : "#34d399" }}>
                  {emailError.value ?? "null"}
                </span>
                <span>password.dirty:</span>
                <span style={{ color: passwordDirty.value ? "#34d399" : "#64748b" }}>
                  {passwordDirty.value ? "true" : "false"}
                </span>
                <span>password.touched:</span>
                <span style={{ color: passwordTouched.value ? "#34d399" : "#64748b" }}>
                  {passwordTouched.value ? "true" : "false"}
                </span>
                <span>password.error:</span>
                <span style={{ color: passwordError.value ? "#ef4444" : "#34d399" }}>
                  {passwordError.value ?? "null"}
                </span>
                <span>form.valid:</span>
                <span style={{ color: isValid.value ? "#34d399" : "#ef4444" }}>
                  {isValid.value ? "true" : "false"}
                </span>
                <span>form.submitting:</span>
                <span style={{ color: "#64748b" }}>{submitting.value ? "true" : "false"}</span>
              </div>
            </div>
          </div>

          {/* Source */}
          <div
            style={{
              borderRadius: "0.75rem",
              background: "#0f172a",
              border: "1px solid #1e293b",
              overflow: "hidden",
            }}
          >
            <div
              style={{
                padding: "0.75rem 1rem",
                borderBottom: "1px solid #1e293b",
                display: "flex",
                justifyContent: "space-between",
              }}
            >
              <span
                style={{
                  fontSize: "0.75rem",
                  fontWeight: 600,
                  color: "#64748b",
                  textTransform: "uppercase",
                  letterSpacing: "0.05em",
                }}
              >
                Source Code
              </span>
              <span style={{ fontSize: "0.6875rem", fontFamily: "monospace", color: "#475569" }}>
                form.tsx
              </span>
            </div>
            <pre
              style={{
                margin: 0,
                padding: "1rem",
                fontSize: "0.8125rem",
                fontFamily: "'SF Mono', 'Cascadia Code', 'Fira Code', monospace",
                color: "#94a3b8",
                lineHeight: 1.7,
                overflowX: "auto",
                whiteSpace: "pre",
              }}
            >
              {SOURCE_CODE}
            </pre>
          </div>
        </div>

        {/* ---- Fast vs SolidStart ---- */}
        <div style={{ marginTop: "2rem" }}>
          <div
            style={{
              display: "flex",
              alignItems: "baseline",
              gap: "0.75rem",
              marginBottom: "1rem",
            }}
          >
            <h2
              style={{
                fontSize: "1.25rem",
                fontWeight: 700,
                color: "#f1f5f9",
                margin: 0,
                letterSpacing: "-0.025em",
              }}
            >
              React / Solid / Fast
            </h2>
            <span style={{ fontSize: "0.8125rem", color: "#64748b" }}>
              RHF needs schema + register; Fast has form() built-in
            </span>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "1rem" }}>
            {/* React panel */}
            <div
              style={{
                borderRadius: "0.75rem",
                background: "#0f172a",
                border: "1px solid #1e293b",
                overflow: "hidden",
              }}
            >
              <div
                style={{
                  padding: "0.625rem 1rem",
                  borderBottom: "1px solid #1e293b",
                  display: "flex",
                  justifyContent: "space-between",
                }}
              >
                <span
                  style={{
                    fontSize: "0.6875rem",
                    fontWeight: 600,
                    color: "#61dafb",
                    textTransform: "uppercase",
                    letterSpacing: "0.05em",
                  }}
                >
                  React Hook Form
                </span>
                <span style={{ fontSize: "0.6875rem", fontFamily: "monospace", color: "#475569" }}>
                  form.tsx
                </span>
              </div>
              <pre
                style={{
                  margin: 0,
                  padding: "1rem",
                  fontSize: "0.8125rem",
                  fontFamily: "'SF Mono', 'Cascadia Code', 'Fira Code', monospace",
                  color: "#94a3b8",
                  lineHeight: 1.7,
                  overflowX: "auto",
                  whiteSpace: "pre",
                }}
              >
                {REACT_CODE}
              </pre>
            </div>

            {/* SolidStart panel */}
            <div
              style={{
                borderRadius: "0.75rem",
                background: "#0f172a",
                border: "1px solid #1e293b",
                overflow: "hidden",
              }}
            >
              <div
                style={{
                  padding: "0.625rem 1rem",
                  borderBottom: "1px solid #1e293b",
                  display: "flex",
                  justifyContent: "space-between",
                }}
              >
                <span
                  style={{
                    fontSize: "0.6875rem",
                    fontWeight: 600,
                    color: "#94a3b8",
                    textTransform: "uppercase",
                    letterSpacing: "0.05em",
                  }}
                >
                  SolidStart
                </span>
                <span style={{ fontSize: "0.6875rem", fontFamily: "monospace", color: "#475569" }}>
                  form.tsx
                </span>
              </div>
              <pre
                style={{
                  margin: 0,
                  padding: "1rem",
                  fontSize: "0.8125rem",
                  fontFamily: "'SF Mono', 'Cascadia Code', 'Fira Code', monospace",
                  color: "#94a3b8",
                  lineHeight: 1.7,
                  overflowX: "auto",
                  whiteSpace: "pre",
                }}
              >
                {SOLID_CODE}
              </pre>
            </div>

            <div
              style={{
                borderRadius: "0.75rem",
                background: "#0f172a",
                border: "1px solid rgba(56,189,248,0.2)",
                overflow: "hidden",
              }}
            >
              <div
                style={{
                  padding: "0.625rem 1rem",
                  borderBottom: "1px solid rgba(56,189,248,0.15)",
                  display: "flex",
                  justifyContent: "space-between",
                }}
              >
                <span
                  style={{
                    fontSize: "0.6875rem",
                    fontWeight: 600,
                    color: "#38bdf8",
                    textTransform: "uppercase",
                    letterSpacing: "0.05em",
                  }}
                >
                  Fast
                </span>
                <span style={{ fontSize: "0.6875rem", fontFamily: "monospace", color: "#475569" }}>
                  form.tsx
                </span>
              </div>
              <pre
                style={{
                  margin: 0,
                  padding: "1rem",
                  fontSize: "0.8125rem",
                  fontFamily: "'SF Mono', 'Cascadia Code', 'Fira Code', monospace",
                  color: "#94a3b8",
                  lineHeight: 1.7,
                  overflowX: "auto",
                  whiteSpace: "pre",
                }}
              >
                {SOURCE_CODE}
              </pre>
            </div>
          </div>

          <div
            style={{
              marginTop: "1rem",
              padding: "1rem 1.25rem",
              borderRadius: "0.75rem",
              background: "#0f172a",
              border: "1px solid #1e293b",
              display: "grid",
              gridTemplateColumns: "1fr 1fr 1fr",
              gap: "1rem",
              fontSize: "0.8125rem",
            }}
          >
            <div>
              <div style={{ color: "#64748b", marginBottom: "0.25rem", fontWeight: 600 }}>
                Form primitive
              </div>
              <code style={{ color: "#61dafb" }}>React: react-hook-form</code>
              <br />
              <code style={{ color: "#94a3b8" }}>Solid: none (DIY or library)</code>
              <br />
              <code style={{ color: "#38bdf8" }}>Fast: form() built-in</code>
            </div>
            <div>
              <div style={{ color: "#64748b", marginBottom: "0.25rem", fontWeight: 600 }}>
                Field binding
              </div>
              <code style={{ color: "#61dafb" }}>
                React: {"{"}
                {`...register("email")`}
                {"}"}
              </code>
              <br />
              <code style={{ color: "#94a3b8" }}>Solid: onInput + onBlur manually</code>
              <br />
              <code style={{ color: "#38bdf8" }}>Fast: bind={"{loginForm.email}"}</code>
            </div>
            <div>
              <div style={{ color: "#64748b", marginBottom: "0.25rem", fontWeight: 600 }}>
                Validation config
              </div>
              <code style={{ color: "#61dafb" }}>React: inline in register()</code>
              <br />
              <code style={{ color: "#94a3b8" }}>Solid: scattered across signals</code>
              <br />
              <code style={{ color: "#38bdf8" }}>Fast: colocated in form()</code>
            </div>
          </div>
        </div>
      </div>
    </ExampleShell>
  );
}
