// The bare routes with /ssr as a full-stack framework writes it: its own document and scripts
// around the list, Solid's hydration keys on each element and a bare `>` in text. With
// --wrong-list one item's name differs.
import {
  expectedSsrMarkup,
  JSON_BODY,
  PLAINTEXT,
  PUBLIC_DIR,
  STATIC_IMAGE_PATH,
  STATIC_TEXT_PATH,
  userBody,
} from "../../apps/shared/page";

const wrongList = process.argv.includes("--wrong-list");

function ssrPage(): string {
  let key = 0;
  let markup = expectedSsrMarkup()
    .replace(/<(main|li)/g, (_match, tag: string) => `<${tag} data-hk="0000${key++}"`)
    .replaceAll("&gt;", ">");
  if (wrongList) markup = markup.replace("Item 7 ", "Item seven ");
  return `<!DOCTYPE html><html><head><script>self.$R=[]</script></head><body><div id="app">${markup}</div><script type="module" src="/_build/entry.js"></script></body></html>`;
}

Bun.serve({
  port: Number(process.env.PORT ?? 3000),
  async fetch(request): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === "/plaintext") return new Response(PLAINTEXT);
    if (pathname === "/json") return Response.json(JSON_BODY);
    if (pathname.startsWith("/users/")) return Response.json(userBody(pathname.slice(7)));
    if (pathname === "/echo") return Response.json(await request.json());
    if (pathname === "/ssr") {
      return new Response(ssrPage(), { headers: { "content-type": "text/html" } });
    }
    if (pathname === STATIC_TEXT_PATH || pathname === STATIC_IMAGE_PATH) {
      return new Response(Bun.file(`${PUBLIC_DIR}${pathname.slice(1)}`));
    }
    return new Response("not found", { status: 404 });
  },
});
