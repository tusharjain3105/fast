import express from "express";

import {
  JSON_BODY,
  PLAINTEXT,
  PUBLIC_DIR,
  SHELL_HEAD,
  SHELL_TAIL,
  SSR_ITEMS,
  userBody,
} from "../shared/page.ts";

function escapeText(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function itemsHtml(): string {
  const items = SSR_ITEMS.map(
    (item) => `<li data-id="${item.id}">${escapeText(item.name)}</li>`,
  ).join("");
  return `<main><h1>Items</h1><ul>${items}</ul></main>`;
}

const app = express();
app.use(express.json());
app.get("/plaintext", (_req, res) => {
  res.type("text/plain").send(PLAINTEXT);
});
app.get("/json", (_req, res) => {
  res.json(JSON_BODY);
});
app.get("/users/:id", (req, res) => {
  res.json(userBody(req.params.id));
});
app.post("/echo", (req, res) => {
  res.json(req.body);
});
app.get("/ssr", (_req, res) => {
  res.type("html").send(SHELL_HEAD + itemsHtml() + SHELL_TAIL);
});
// PRD-106: the static files, through express.static.
app.use(express.static(PUBLIC_DIR));
app.listen(Number(process.env.PORT ?? 3000));
