// HTML escaping for server rendering. The runtime renderer (h.ts) and the
// compiler's SSR target (@fast/compiler, ssr-templates.ts) both escape with
// these, so markup the compiler precomputes matches what the runtime renders.

// One pass over the string, and no copy at all when nothing needs escaping, which
// is most text. Escapes exactly &, < and >; quotes are left alone in text.
export function escapeHtml(s: string): string {
  const length = s.length;
  let index = 0;
  for (; index < length; index++) {
    const code = s.charCodeAt(index);
    if (code === 38 || code === 60 || code === 62) break;
  }
  if (index === length) return s;

  let out = s.slice(0, index);
  let last = index;
  for (; index < length; index++) {
    const code = s.charCodeAt(index);
    let entity: string;
    if (code === 38) entity = "&amp;";
    else if (code === 60) entity = "&lt;";
    else if (code === 62) entity = "&gt;";
    else continue;
    if (index > last) out += s.slice(last, index);
    out += entity;
    last = index + 1;
  }
  return last < length ? out + s.slice(last) : out;
}

// Attribute values are always double quoted, so only & and " need escaping.
export function escapeAttr(s: string): string {
  const length = s.length;
  let index = 0;
  for (; index < length; index++) {
    const code = s.charCodeAt(index);
    if (code === 38 || code === 34) break;
  }
  if (index === length) return s;

  let out = s.slice(0, index);
  let last = index;
  for (; index < length; index++) {
    const code = s.charCodeAt(index);
    let entity: string;
    if (code === 38) entity = "&amp;";
    else if (code === 34) entity = "&quot;";
    else continue;
    if (index > last) out += s.slice(last, index);
    out += entity;
    last = index + 1;
  }
  return last < length ? out + s.slice(last) : out;
}
