// HTML escaping for server rendering. @fast/compiler keeps an identical copy
// (src/escape.ts, held to this file by its escape-parity test), so markup the
// compiler precomputes matches what the runtime renders.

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

// Attribute values are always double quoted. < and > are escaped too: several whole-page
// regex passes (flow forms, PPR holes) would otherwise read tag-shaped text in a value as markup.
export function escapeAttr(s: string): string {
  const length = s.length;
  let index = 0;
  for (; index < length; index++) {
    const code = s.charCodeAt(index);
    if (code === 38 || code === 34 || code === 60 || code === 62) break;
  }
  if (index === length) return s;

  let out = s.slice(0, index);
  let last = index;
  for (; index < length; index++) {
    const code = s.charCodeAt(index);
    let entity: string;
    if (code === 38) entity = "&amp;";
    else if (code === 34) entity = "&quot;";
    else if (code === 60) entity = "&lt;";
    else if (code === 62) entity = "&gt;";
    else continue;
    if (index > last) out += s.slice(last, index);
    out += entity;
    last = index + 1;
  }
  return last < length ? out + s.slice(last) : out;
}
