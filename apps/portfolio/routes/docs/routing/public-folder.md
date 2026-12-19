---
title: "The public folder"
---

# The public folder

Files in `public/` are served at the site root as they are: `public/robots.txt` at
`/robots.txt`, `public/images/logo.png` at `/images/logo.png`.

## API

```
my-app/
  public/
    favicon.ico          -> /favicon.ico
    robots.txt           -> /robots.txt
    images/logo.png      -> /images/logo.png
    .well-known/
      security.txt       -> /.well-known/security.txt
    .env                 -> never served
  routes/
  fast.config.ts
```

```ts
// fast.config.ts
export default {
  publicDir: "public", // the default; any folder inside the app
  // publicDir: false,  // serve nothing
  publicMaxMemoryBytes: 256 * 1024, // fast start: per-file limit for holding a file in memory
  // publicMaxMemoryBytes: { file: 256 * 1024, total: 32 * 1024 * 1024 }, // both limits
};
```

| Setting                                 | Meaning                                                               |
| --------------------------------------- | --------------------------------------------------------------------- |
| `publicDir` unset                       | `public/` at the app root                                             |
| `publicDir: "static"`                   | `static/` instead: inside the app, and not holding the routes folder  |
| `publicDir: false`                      | Off: nothing is served from a folder, and `fast build` copies nothing |
| `publicMaxMemoryBytes` unset            | `fast start` holds files up to 256 KB in memory, 32 MB in all         |
| `publicMaxMemoryBytes: n`               | Files up to `n` bytes are held in memory; `0` holds none              |
| `publicMaxMemoryBytes: { file, total }` | Both limits. Files past the total stay on disk                        |

Every response carries:

| Header          | Value                                           |
| --------------- | ----------------------------------------------- |
| `Content-Type`  | From the file extension (Bun's full MIME table) |
| `Cache-Control` | `public, max-age=0, must-revalidate`            |
| `ETag`          | From the file's size and modification time      |

A request whose `If-None-Match` matches the `ETag` gets `304 Not Modified`. `HEAD`
gets the headers with no body. Other methods are not answered by the file.

Never served, always `404` or whatever a route makes of the path:

- dotfiles and dot folders (`.env`, `.git/config`), including a symlink to one. The one
  exception is a top-level `.well-known/`, which is served; anything hidden inside it
  (`.well-known/.env`) is not, and neither is a `.well-known` folder below the top
  (`docs/.well-known/`)
- `..` segments, raw or encoded, and encoded slashes (`%2F`, `%5C`)
- a symlink that resolves outside the folder
- a directory: there is no index file and no listing

## Why

**A favicon needs a home.** Before this, Fast served only its own build output, and
a favicon, `robots.txt`, an image or a downloadable PDF needed a route that read the
file by hand. Every comparable framework has this folder, under the same name.

**No hashing, so revalidate.** These names are not content-hashed, so a long
`max-age` would keep serving an old file after a deploy. `max-age=0, must-revalidate`
with an `ETag` costs one round trip that is usually a body-less `304`. Hashed assets
that should be cached for a year belong in the build, not here.

**No middleware.** Static files skip `_middleware.ts`, as Fast's own assets already
do (PRD-48). A middleware that guards `/admin` cannot guard `public/admin/report.pdf`:
put private files behind a route instead.

**A clash is an error, not a precedence rule.** A route and a file at the same URL
would mean one of them silently never answers. `fast dev` and `fast build` stop and
name both. A pattern route such as `routes/[slug].tsx` is not a clash: a public file
wins over a pattern, in dev and in production.

**Production goes through Bun's router.** `fast start` lists the files once and
hands each to `Bun.serve` `routes`, so a public file runs no JavaScript per request:
no route matching, no middleware, no page pipeline. A small file is read into memory
at startup and sent as a pre-built response, which Bun answers without touching the
disk; a large one stays a file response, streamed from disk, so a folder of videos
does not fill the process. `publicMaxMemoryBytes` sets where that line is.

## How to use

Put the file in `public/` and link to it from the root:

```tsx
<img src="/images/logo.png" alt="Logo" />
```

- `fast dev` reads the folder on every request, so an added or changed file shows at once.
- `fast build` copies the folder into `.fast/dist/public`; `fast start` serves that
  copy and never reads `public/`. A file added after the build needs a rebuild.
  The copy keeps each file's modification time, so a file that did not change keeps
  its `ETag` from one deploy to the next.
- In dev, Fast's own module, stylesheet and npm URLs are answered first; a public
  file at one of those paths is not served in dev.
- `fast start` lists the copy once at startup, with each file's `ETag`, and reads
  the files within `publicMaxMemoryBytes` into memory. Replacing a file in
  `.fast/dist/public` under a running server is not seen; restart it.

Caveats:

- `.well-known/` is served from `public/.well-known/`: ACME challenges,
  `security.txt`, `apple-app-site-association` and `assetlinks.json` all live there.
  A file with no extension, such as `apple-app-site-association`, is served as
  `application/octet-stream`; if a client needs `application/json`, answer it with a
  route instead.
- A file name containing `:` or `*` cannot be a Bun router key; it is still served,
  but not ahead of a pattern route that matches it.
- The URL is case-sensitive in dev and in `fast start`, even on a case-insensitive disk.
  Name files the way you link them.

## Compared with

|                       | Fast                                  | Next.js                             | Astro                  | TanStack Start |
| --------------------- | ------------------------------------- | ----------------------------------- | ---------------------- | -------------- |
| Folder                | `public/`, renamable, can be off      | `public/`                           | `public/`, `publicDir` | Vite `public/` |
| URL                   | Site root                             | Site root                           | Site root              | Site root      |
| Route at the same URL | Error in dev and build                | Error                               |                        |                |
| Caching               | `max-age=0, must-revalidate` + `ETag` | `max-age=0`                         | Adapter or host        | Server or host |
| Middleware            | Skipped                               | Runs unless the matcher excludes it |                        |                |

The difference that matters most is dotfiles: Fast refuses every one but a top-level
`.well-known/`, so a stray `.env` in the folder is never published.

## Examples

A favicon and a crawler policy, the two files every `create-fast` app starts with:

```
public/favicon.ico
public/robots.txt
```

```txt
# public/robots.txt
User-agent: *
Allow: /
```

A security contact and an ACME HTTP-01 challenge:

```
public/.well-known/security.txt
public/.well-known/acme-challenge/<token>
```

A download link:

```tsx
<a href="/files/price-list.pdf" download>
  Price list (PDF)
</a>
```

Serving a different folder, or none:

```ts
// fast.config.ts
export default { publicDir: "static" };
```

```ts
// fast.config.ts: a CDN serves the files instead
export default { publicDir: false };
```

What the clash error looks like:

```
✗ A route and a public file answer the same URL:
    public/robots.txt and routes/robots.txt.ts both answer /robots.txt

  Rename or remove one of each pair.
```

Revalidating by hand:

```bash
curl -sI localhost:3000/robots.txt | grep -i etag
# etag: "q-mgq3k2c1"
curl -s -o /dev/null -w "%{http_code}\n" -H 'If-None-Match: "q-mgq3k2c1"' localhost:3000/robots.txt
# 304
```
