// ---------------------------------------------------------------------------
// Checkout Page — Multi-step checkout using form() primitive.
//
// Demonstrates:
// - form() for reactive form state with validation
// - Two-way binding with <input bind={field} />
// - Cart store integration — reads compute() values for order summary
// - Multi-step UI driven by state()
// ---------------------------------------------------------------------------

import { For, form, Show, state } from "@fast/core";
import type { CartItem } from "../../lib/cart";
import { cart, cartCount, clearCart, subtotal, tax, total } from "../../lib/cart";

export const config = { render: "ssr" };

// ─── Checkout Steps ──────────────────────────────────────────────────────
const STEPS = ["Shipping", "Review", "Confirm"] as const;
type Step = (typeof STEPS)[number];

// ─── Component (runs ONCE) ───────────────────────────────────────────────

export default function CheckoutPage() {
  const currentStep = state<Step>("Shipping");

  // ── Form Primitive ──────────────────────────────────────────
  // form() creates reactive fields with built-in validation,
  // dirty/touched tracking, and submit handling. No external
  // form library needed — it's a core Fast primitive.
  const checkoutForm = form({
    validateOn: "blur+change",
    fields: {
      email: {
        value: "",
        validate: (v: string) =>
          /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? null : "Please enter a valid email",
      },
      firstName: {
        value: "",
        validate: (v: string) => (v.trim().length > 0 ? null : "First name is required"),
      },
      lastName: {
        value: "",
        validate: (v: string) => (v.trim().length > 0 ? null : "Last name is required"),
      },
      address: {
        value: "",
        validate: (v: string) => (v.trim().length > 0 ? null : "Address is required"),
      },
      city: {
        value: "",
        validate: (v: string) => (v.trim().length > 0 ? null : "City is required"),
      },
      zip: {
        value: "",
        validate: (v: string) => (/^\d{5}(-\d{4})?$/.test(v) ? null : "Enter a valid ZIP code"),
      },
    },
    onSubmit: async (values) => {
      // Simulate order submission
      await new Promise((resolve) => setTimeout(resolve, 1500));
      console.log("Order placed:", { ...values, items: cart.items });
      clearCart();
      currentStep.value = "Confirm";
    },
  });

  function goToReview() {
    currentStep.value = "Review";
  }

  function goToShipping() {
    currentStep.value = "Shipping";
  }

  // ── Input Field Helper ──────────────────────────────────────
  // Renders a form field with label, bind, and error display.
  function FormField({
    label,
    field,
    type = "text",
    placeholder = "",
    id,
    // biome-ignore lint/suspicious/noExplicitAny: form field type is complex
  }: {
    label: string;
    field: any;
    type?: "text" | "email" | "tel" | "password";
    placeholder?: string;
    id: string;
  }) {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: "0.35rem" }}>
        <label
          for={id}
          style={{
            fontSize: "0.8rem",
            fontWeight: "600",
            color: "#a8a29e",
            letterSpacing: "0.02em",
          }}
        >
          {label}
        </label>
        <input
          id={id}
          bind={field}
          type={type}
          placeholder={placeholder}
          style={{
            padding: "0.75rem 1rem",
            borderRadius: "0.75rem",
            border: "1px solid",
            borderColor: field.error ? "rgba(239, 68, 68, 0.5)" : "rgba(168, 162, 158, 0.15)",
            background: "#1c1917",
            color: "#fafaf9",
            fontSize: "0.9rem",
            outline: "none",
            fontFamily: "inherit",
            transition: "border-color 0.2s ease",
          }}
        />
        <Show when={field.error}>
          <span style={{ fontSize: "0.75rem", color: "#ef4444" }}>{field.error}</span>
        </Show>
      </div>
    );
  }

  return (
    <div style={{ maxWidth: "1280px", margin: "0 auto", padding: "2.5rem 1.5rem" }}>
      <h1
        style={{
          fontSize: "2rem",
          fontWeight: "700",
          letterSpacing: "-0.03em",
          color: "#fafaf9",
          margin: "0 0 2rem",
        }}
      >
        Checkout
      </h1>

      {/* ── Step Indicator ──────────────────────────────────────── */}
      <div
        style={{
          display: "flex",
          gap: "0.5rem",
          marginBottom: "2.5rem",
        }}
      >
        {STEPS.map((step, i) => (
          <div
            key={step}
            style={{
              display: "flex",
              alignItems: "center",
              gap: "0.5rem",
            }}
          >
            <div
              style={{
                width: "28px",
                height: "28px",
                borderRadius: "50%",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                fontSize: "0.75rem",
                fontWeight: "700",
                background:
                  currentStep.value === step
                    ? "linear-gradient(135deg, #d97706, #f59e0b)"
                    : STEPS.indexOf(currentStep.value) > i
                      ? "rgba(34, 197, 94, 0.2)"
                      : "#1c1917",
                color:
                  currentStep.value === step
                    ? "#0c0a09"
                    : STEPS.indexOf(currentStep.value) > i
                      ? "#22c55e"
                      : "#78716c",
                border: `1px solid ${
                  currentStep.value === step
                    ? "#d97706"
                    : STEPS.indexOf(currentStep.value) > i
                      ? "rgba(34, 197, 94, 0.3)"
                      : "rgba(168,162,158,0.15)"
                }`,
              }}
            >
              {STEPS.indexOf(currentStep.value) > i ? "✓" : i + 1}
            </div>
            <span
              style={{
                fontSize: "0.85rem",
                fontWeight: currentStep.value === step ? "600" : "400",
                color: currentStep.value === step ? "#fafaf9" : "#78716c",
              }}
            >
              {step}
            </span>
            {i < STEPS.length - 1 && (
              <div
                style={{
                  width: "40px",
                  height: "1px",
                  background: "rgba(168,162,158,0.15)",
                  margin: "0 0.25rem",
                }}
              />
            )}
          </div>
        ))}
      </div>

      <Show when={cartCount.value === 0 && currentStep.value !== "Confirm"}>
        <div
          style={{
            textAlign: "center",
            padding: "4rem",
            color: "#78716c",
          }}
        >
          <p style={{ fontSize: "3rem", marginBottom: "1rem" }}>🛒</p>
          <h2 style={{ color: "#a8a29e", fontSize: "1.25rem", marginBottom: "0.5rem" }}>
            Your cart is empty
          </h2>
          <a
            href="/products"
            style={{
              display: "inline-block",
              marginTop: "1rem",
              padding: "0.75rem 2rem",
              borderRadius: "9999px",
              background: "linear-gradient(135deg, #d97706, #f59e0b)",
              color: "#0c0a09",
              fontWeight: "600",
              textDecoration: "none",
            }}
          >
            Start Shopping
          </a>
        </div>
      </Show>

      <Show when={cartCount.value > 0 || currentStep.value === "Confirm"}>
        <div style={{ display: "flex", gap: "2.5rem", flexWrap: "wrap" }}>
          {/* ── Main Form Area ──────────────────────────────────── */}
          <div style={{ flex: "1 1 400px" }}>
            {/* Step 1: Shipping */}
            <Show when={currentStep.value === "Shipping"}>
              <div
                style={{
                  padding: "2rem",
                  borderRadius: "1rem",
                  background: "#1c1917",
                  border: "1px solid rgba(168,162,158,0.08)",
                }}
              >
                <h2
                  style={{
                    fontSize: "1.25rem",
                    fontWeight: "600",
                    color: "#fafaf9",
                    margin: "0 0 1.5rem",
                  }}
                >
                  Shipping Information
                </h2>

                <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
                  <FormField
                    id="checkout-email"
                    label="Email Address"
                    field={checkoutForm.email}
                    type="email"
                    placeholder="you@example.com"
                  />

                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "1rem" }}>
                    <FormField
                      id="checkout-first-name"
                      label="First Name"
                      field={checkoutForm.firstName}
                      placeholder="Jane"
                    />
                    <FormField
                      id="checkout-last-name"
                      label="Last Name"
                      field={checkoutForm.lastName}
                      placeholder="Doe"
                    />
                  </div>

                  <FormField
                    id="checkout-address"
                    label="Street Address"
                    field={checkoutForm.address}
                    placeholder="123 Main St"
                  />

                  <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr", gap: "1rem" }}>
                    <FormField
                      id="checkout-city"
                      label="City"
                      field={checkoutForm.city}
                      placeholder="New York"
                    />
                    <FormField
                      id="checkout-zip"
                      label="ZIP Code"
                      field={checkoutForm.zip}
                      placeholder="10001"
                    />
                  </div>
                </div>

                <button
                  type="button"
                  id="continue-to-review"
                  onClick={goToReview}
                  disabled={!checkoutForm.valid}
                  style={{
                    width: "100%",
                    marginTop: "2rem",
                    padding: "0.875rem",
                    borderRadius: "9999px",
                    border: "none",
                    background: checkoutForm.valid
                      ? "linear-gradient(135deg, #d97706, #f59e0b)"
                      : "#292524",
                    color: checkoutForm.valid ? "#0c0a09" : "#57534e",
                    fontWeight: "700",
                    fontSize: "0.95rem",
                    cursor: checkoutForm.valid ? "pointer" : "not-allowed",
                    fontFamily: "inherit",
                    transition: "all 0.2s ease",
                  }}
                >
                  Continue to Review
                </button>
              </div>
            </Show>

            {/* Step 2: Review */}
            <Show when={currentStep.value === "Review"}>
              <div
                style={{
                  padding: "2rem",
                  borderRadius: "1rem",
                  background: "#1c1917",
                  border: "1px solid rgba(168,162,158,0.08)",
                }}
              >
                <h2
                  style={{
                    fontSize: "1.25rem",
                    fontWeight: "600",
                    color: "#fafaf9",
                    margin: "0 0 1.5rem",
                  }}
                >
                  Review Order
                </h2>

                {/* Shipping summary */}
                <div
                  style={{
                    padding: "1rem",
                    borderRadius: "0.75rem",
                    background: "#0c0a09",
                    marginBottom: "1.5rem",
                    fontSize: "0.85rem",
                  }}
                >
                  <p style={{ margin: "0 0 0.25rem", color: "#78716c" }}>Ship to:</p>
                  <p style={{ margin: "0", color: "#a8a29e", fontWeight: "500" }}>
                    {checkoutForm.firstName.value} {checkoutForm.lastName.value}
                  </p>
                  <p style={{ margin: "0.15rem 0 0", color: "#78716c" }}>
                    {checkoutForm.address.value}, {checkoutForm.city.value} {checkoutForm.zip.value}
                  </p>
                  <p style={{ margin: "0.15rem 0 0", color: "#78716c" }}>
                    {checkoutForm.email.value}
                  </p>
                </div>

                {/* Cart items */}
                <For each={cart.items}>
                  {(item: CartItem) => (
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: "1rem",
                        padding: "0.75rem 0",
                        borderBottom: "1px solid rgba(168,162,158,0.06)",
                      }}
                    >
                      <img
                        src={item.product.image}
                        alt={item.product.name}
                        style={{
                          width: "48px",
                          height: "48px",
                          borderRadius: "0.5rem",
                          objectFit: "cover",
                        }}
                      />
                      <div style={{ flex: "1" }}>
                        <p
                          style={{
                            margin: "0",
                            fontSize: "0.85rem",
                            color: "#fafaf9",
                            fontWeight: "500",
                          }}
                        >
                          {item.product.name}
                        </p>
                        <p style={{ margin: "0.15rem 0 0", fontSize: "0.75rem", color: "#78716c" }}>
                          Qty: {item.quantity}
                        </p>
                      </div>
                      <span style={{ fontSize: "0.9rem", fontWeight: "600", color: "#f59e0b" }}>
                        ${(item.product.price * item.quantity).toFixed(2)}
                      </span>
                    </div>
                  )}
                </For>

                <div style={{ display: "flex", gap: "0.75rem", marginTop: "1.5rem" }}>
                  <button
                    type="button"
                    onClick={goToShipping}
                    style={{
                      flex: "1",
                      padding: "0.75rem",
                      borderRadius: "9999px",
                      border: "1px solid rgba(168,162,158,0.15)",
                      background: "transparent",
                      color: "#a8a29e",
                      fontWeight: "600",
                      cursor: "pointer",
                      fontFamily: "inherit",
                    }}
                  >
                    ← Back
                  </button>
                  <button
                    type="button"
                    id="place-order"
                    onClick={() => checkoutForm.submit()}
                    disabled={checkoutForm.submitting}
                    style={{
                      flex: "2",
                      padding: "0.75rem",
                      borderRadius: "9999px",
                      border: "none",
                      background: "linear-gradient(135deg, #d97706, #f59e0b)",
                      color: "#0c0a09",
                      fontWeight: "700",
                      fontSize: "0.95rem",
                      cursor: checkoutForm.submitting ? "wait" : "pointer",
                      fontFamily: "inherit",
                    }}
                  >
                    {checkoutForm.submitting ? "Placing Order..." : "Place Order"}
                  </button>
                </div>
              </div>
            </Show>

            {/* Step 3: Confirmation */}
            <Show when={currentStep.value === "Confirm"}>
              <div
                style={{
                  padding: "3rem 2rem",
                  borderRadius: "1rem",
                  background: "#1c1917",
                  border: "1px solid rgba(34, 197, 94, 0.15)",
                  textAlign: "center",
                }}
              >
                <div
                  style={{
                    width: "64px",
                    height: "64px",
                    margin: "0 auto 1.5rem",
                    borderRadius: "50%",
                    background: "rgba(34, 197, 94, 0.1)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    fontSize: "1.75rem",
                  }}
                >
                  ✓
                </div>
                <h2
                  style={{
                    fontSize: "1.5rem",
                    fontWeight: "700",
                    color: "#fafaf9",
                    margin: "0 0 0.5rem",
                  }}
                >
                  Order Confirmed!
                </h2>
                <p style={{ color: "#78716c", margin: "0 0 2rem" }}>
                  Thank you for shopping with Aura Home. Your items are on their way.
                </p>
                <a
                  href="/products"
                  style={{
                    display: "inline-block",
                    padding: "0.75rem 2rem",
                    borderRadius: "9999px",
                    background: "linear-gradient(135deg, #d97706, #f59e0b)",
                    color: "#0c0a09",
                    fontWeight: "600",
                    textDecoration: "none",
                  }}
                >
                  Continue Shopping
                </a>
              </div>
            </Show>
          </div>

          {/* ── Order Summary Sidebar ───────────────────────────── */}
          <Show when={currentStep.value !== "Confirm"}>
            <div style={{ flex: "0 0 320px" }}>
              <div
                style={{
                  position: "sticky",
                  top: "5rem",
                  padding: "1.5rem",
                  borderRadius: "1rem",
                  background: "#1c1917",
                  border: "1px solid rgba(168,162,158,0.08)",
                }}
              >
                <h3
                  style={{
                    fontSize: "1rem",
                    fontWeight: "600",
                    color: "#fafaf9",
                    margin: "0 0 1.25rem",
                  }}
                >
                  Order Summary
                </h3>

                {/* Cart items compact list */}
                <For each={cart.items}>
                  {(item: CartItem) => (
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        padding: "0.5rem 0",
                        borderBottom: "1px solid rgba(168,162,158,0.06)",
                        fontSize: "0.8rem",
                      }}
                    >
                      <div style={{ flex: "1" }}>
                        <span style={{ color: "#a8a29e" }}>{item.product.name}</span>
                        <span style={{ color: "#78716c" }}> × {item.quantity}</span>
                      </div>
                      <span style={{ color: "#fafaf9", fontWeight: "500" }}>
                        ${(item.product.price * item.quantity).toFixed(2)}
                      </span>
                    </div>
                  )}
                </For>

                {/* Totals — these are compute() values that auto-update
                    when cart.items changes. Only these text nodes re-render. */}
                <div
                  style={{
                    marginTop: "1rem",
                    display: "flex",
                    flexDirection: "column",
                    gap: "0.5rem",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      fontSize: "0.85rem",
                    }}
                  >
                    <span style={{ color: "#78716c" }}>Subtotal</span>
                    <span style={{ color: "#a8a29e" }}>${subtotal.value.toFixed(2)}</span>
                  </div>
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      fontSize: "0.85rem",
                    }}
                  >
                    <span style={{ color: "#78716c" }}>Tax (8.875%)</span>
                    <span style={{ color: "#a8a29e" }}>${tax.value.toFixed(2)}</span>
                  </div>
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      fontSize: "0.85rem",
                      color: "#78716c",
                    }}
                  >
                    <span>Shipping</span>
                    <span style={{ color: "#22c55e" }}>Free</span>
                  </div>
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      marginTop: "0.5rem",
                      paddingTop: "0.75rem",
                      borderTop: "1px solid rgba(168,162,158,0.1)",
                      fontSize: "1.1rem",
                      fontWeight: "700",
                    }}
                  >
                    <span style={{ color: "#fafaf9" }}>Total</span>
                    <span style={{ color: "#f59e0b" }}>${total.value.toFixed(2)}</span>
                  </div>
                </div>
              </div>
            </div>
          </Show>
        </div>
      </Show>
    </div>
  );
}
