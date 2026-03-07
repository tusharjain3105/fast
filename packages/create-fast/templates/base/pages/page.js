import { state } from "@fast/core";
import { jsx as _jsx, jsxs as _jsxs } from "@fast/core/jsx-runtime";
export default function Page() {
  const count = state(0);
  return _jsxs("div", {
    style: {
      display: "flex",
      flexDirection: "column",
      alignItems: "center",
      justifyContent: "center",
      height: "100vh",
      fontFamily: "system-ui, sans-serif",
      background: "#0f172a",
      color: "white",
    },
    children: [
      _jsx("h1", { style: { fontSize: "3rem", color: "#38bdf8" }, children: "\u26A1 Fast" }),
      _jsx("p", {
        style: { fontSize: "1.25rem", color: "#94a3b8" },
        children: "Fine-grained reactivity, zero effort.",
      }),
      _jsx("div", {
        style: { marginTop: "2rem" },
        children: _jsxs("button", {
          type: "button",
          onClick: () => count.value++,
          style: {
            padding: "0.75rem 1.5rem",
            fontSize: "1rem",
            background: "#38bdf8",
            border: "none",
            borderRadius: "0.5rem",
            color: "#0f172a",
            fontWeight: "bold",
            cursor: "pointer",
          },
          children: ["Count: ", count],
        }),
      }),
    ],
  });
}
