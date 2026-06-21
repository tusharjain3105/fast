// ---------------------------------------------------------------------------
// Cart Store — Global reactive cart using Fast's store() and compute().
//
// This is the primary showcase of Fast's reactivity engine:
// - store() provides deep, property-level reactive tracking via Proxy
// - compute() auto-tracks dependencies and memoizes derived values
// - No hooks, no context providers — just import and use anywhere
// ---------------------------------------------------------------------------

import { compute, store } from "@fast/core";

import type { Product } from "../db/schema";

// ─── Types ───────────────────────────────────────────────────────────────

export interface CartItem {
  product: Product;
  quantity: number;
}

// ─── Reactive State ──────────────────────────────────────────────────────

/**
 * Global cart store. Because store() returns a deep Proxy, mutating
 * `cart.items` (push, splice, index assignment) triggers fine-grained
 * updates only for the DOM nodes that read those specific properties.
 *
 * This replaces an entire React Context + useReducer + Provider tree
 * with a single module-level declaration.
 */
export const cart = store<{ items: CartItem[] }>({
  items: [],
});

// ─── Derived Values (auto-tracked, lazy, memoized) ───────────────────────

/** Total number of items in cart — used for the nav badge. */
export const cartCount = compute(() => cart.items.reduce((sum, item) => sum + item.quantity, 0));

/** Subtotal before tax. */
export const subtotal = compute(() =>
  cart.items.reduce((sum, item) => sum + item.product.price * item.quantity, 0),
);

/** NYC sales tax rate. */
const TAX_RATE = 0.08875;

/** Computed tax amount — auto-tracks subtotal. */
export const tax = compute(() => {
  const sub = subtotal.value;
  return Math.round(sub * TAX_RATE * 100) / 100;
});

/** Computed grand total — auto-tracks subtotal and tax. */
export const total = compute(() => {
  return Math.round((subtotal.value + tax.value) * 100) / 100;
});

// ─── Mutations ───────────────────────────────────────────────────────────

/**
 * Add a product to the cart. If the product already exists, increment
 * its quantity. Only the DOM nodes subscribed to cart.items will update.
 */
export function addToCart(product: Product, qty = 1): void {
  const existing = cart.items.find((item) => item.product.id === product.id);
  if (existing) {
    existing.quantity += qty;
  } else {
    cart.items.push({ product, quantity: qty });
  }
}

/** Remove a product entirely from the cart. */
export function removeFromCart(productId: number): void {
  const index = cart.items.findIndex((item) => item.product.id === productId);
  if (index !== -1) {
    cart.items.splice(index, 1);
  }
}

/** Update the quantity for a specific product. Removes if qty <= 0. */
export function updateQuantity(productId: number, qty: number): void {
  if (qty <= 0) {
    removeFromCart(productId);
    return;
  }
  const existing = cart.items.find((item) => item.product.id === productId);
  if (existing) {
    existing.quantity = qty;
  }
}

/** Empty the cart entirely. */
export function clearCart(): void {
  cart.items.splice(0, cart.items.length);
}
