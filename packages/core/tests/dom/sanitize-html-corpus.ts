// PRD-163 task 2: the XSS corpus for sanitizeHtml, shared by the server test and
// the DOM test so both assert the same exact output for every input.

export interface CorpusCase {
  name: string;
  input: string;
  expected: string;
}

const JS_HREFS = [
  "javascript:alert(1)",
  "JaVaScRiPt:alert(1)",
  " javascript:alert(1)",
  "\tjavascript:alert(1)",
  "jav&#x09;ascript:alert(1)",
  "jav&#9;ascript:alert(1)",
  "jav&Tab;ascript:alert(1)",
  "jav&NewLine;ascript:alert(1)",
  "java\nscript:alert(1)",
  "java\rscript:alert(1)",
  "java\u0000script:alert(1)",
  "\u0001javascript:alert(1)",
  "&#14;javascript:alert(1)",
  "&#106;avascript:alert(1)",
  "&#x6A;avascript&#x3A;alert(1)",
  "&#0000106&#0000097vascript:alert(1)",
  "javascript&colon;alert(1)",
  "javascript&#58alert(1)",
  "\u00a0javascript:alert(1)",
  "\u2028javascript:alert(1)",
  "\ufeffjavascript:alert(1)",
  "vbscript:msgbox(1)",
  "VBSCRIPT:msgbox(1)",
  "data:text/html,<script>alert(1)</script>",
  "DATA:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==",
  "da&#x74;a:text/html,x",
  "//evil.test/x",
  " //evil.test/x",
  "/\\evil.test/x",
  "\\\\evil.test/x",
  "\\/evil.test/x",
  "ftp://evil.test/x",
  "tel:123",
  "x:y",
  "file:///etc/passwd",
];

const SAFE_HREFS = [
  "https://ok.test/a?b=1&amp;c=2#d",
  "http://ok.test",
  "HTTPS://OK.TEST/",
  "mailto:a@ok.test",
  "/x",
  "./x",
  "../x",
  "x",
  "x/y:z",
  "#x",
  "?x=1",
  "",
];

function escapeAttr(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll('"', "&quot;");
}

export const CORPUS: CorpusCase[] = [
  // Event handlers
  { name: "img onerror", input: "<img src=x onerror=alert(1)>", expected: '<img src="x">' },
  {
    name: "uppercase img onerror",
    input: '<IMG SRC="x" ONERROR="alert(1)">',
    expected: '<img src="x">',
  },
  {
    name: "onclick and onmouseover",
    input: '<div onclick="alert(1)" onmouseover=alert(1)>hi</div>',
    expected: "<div>hi</div>",
  },
  { name: "slash before attribute", input: "<p/onclick=alert(1)>x</p>", expected: "<p>x</p>" },
  { name: "body onload", input: "<body onload=alert(1)>x", expected: "x" },
  {
    name: "details ontoggle",
    input: "<details open ontoggle=alert(1)>s</details>",
    expected: '<details open="">s</details>',
  },
  {
    name: "onfocus autofocus",
    input: '<a href="https://ok.test" onfocus=alert(1) autofocus>a</a>',
    expected: '<a href="https://ok.test">a</a>',
  },
  {
    name: "mixed-case handler",
    input: '<p XMLNS="x" STYLE="color:red" OnClick="x" TITLE="T">x</p>',
    expected: '<p title="T">x</p>',
  },

  // URLs
  ...JS_HREFS.map((href): CorpusCase => ({
    name: `href dropped: ${JSON.stringify(href)}`,
    input: `<a href="${href.replaceAll('"', "&quot;")}">x</a>`,
    expected: "<a>x</a>",
  })),
  ...JS_HREFS.map((href): CorpusCase => ({
    name: `img src dropped: ${JSON.stringify(href)}`,
    input: `<img src="${href.replaceAll('"', "&quot;")}" alt="a">`,
    expected: '<img alt="a">',
  })),
  ...SAFE_HREFS.map((href): CorpusCase => ({
    name: `href kept: ${JSON.stringify(href)}`,
    input: `<a href="${href}">x</a>`,
    expected: `<a href="${href}">x</a>`,
  })),
  {
    name: "unquoted javascript href",
    input: "<a href=javascript:alert(1)>x</a>",
    expected: "<a>x</a>",
  },
  {
    name: "href with entity-encoded quote stays one attribute",
    input: '<a href="/x&quot; onclick=&quot;alert(1)">x</a>',
    expected: `<a href="${escapeAttr('/x" onclick="alert(1)')}">x</a>`,
  },

  // srcset
  {
    name: "srcset with a javascript candidate",
    input: '<img srcset="a.png 1x, javascript:alert(1) 2x">',
    expected: "<img>",
  },
  {
    name: "srcset normalised",
    input: '<img srcset="a.png 1x,b.png   2x" src="a.png">',
    expected: '<img srcset="a.png 1x, b.png 2x" src="a.png">',
  },
  {
    name: "srcset width descriptors",
    input: '<img srcset="/a.png 480w, /b.png 800w" sizes="50vw" alt="">',
    expected: '<img srcset="/a.png 480w, /b.png 800w" sizes="50vw" alt="">',
  },
  {
    name: "srcset protocol-relative",
    input: '<img srcset="//evil.test/a.png 1x">',
    expected: "<img>",
  },
  {
    name: "srcset data url",
    input: '<img srcset="data:image/png;base64,AAAA 1x">',
    expected: "<img>",
  },
  {
    name: "srcset comma hiding a scheme",
    input: '<img srcset="a.png,javascript:alert(1) 1x">',
    expected: "<img>",
  },
  {
    name: "srcset entity-encoded scheme",
    input: '<img srcset="a.png 1x, &#x6A;avascript:alert(1) 2x">',
    expected: "<img>",
  },
  {
    name: "srcset odd descriptor",
    input: '<img srcset="a.png onerror=alert(1)">',
    expected: "<img>",
  },
  {
    name: "picture source srcset",
    input:
      '<picture><source srcset="javascript:alert(1)" type="image/webp"><img src="a.png"></picture>',
    expected: '<picture><source type="image/webp"><img src="a.png"></picture>',
  },

  // SVG and MathML
  { name: "svg script", input: "<svg><script>alert(1)</script></svg>after", expected: "after" },
  { name: "svg onload", input: "<svg onload=alert(1)>", expected: "" },
  // The slash comes before an attribute, so the svg stays open, as in browsers.
  { name: "svg slash onload", input: "<svg/onload=alert(1)>ok", expected: "" },
  { name: "self-closing svg", input: '<svg onload="alert(1)"/>ok', expected: "ok" },
  {
    name: "svg anchor",
    input: '<svg><a href="javascript:alert(1)"><text>x</text></a></svg>',
    expected: "",
  },
  { name: "svg p breakout", input: "<svg><p><img src=x onerror=alert(1)>", expected: "" },
  {
    name: "svg style with img",
    input: "<svg><style><img src=x onerror=alert(1)></style></svg>ok",
    expected: "ok",
  },
  {
    name: "svg cdata hiding an end tag",
    input: "<svg><![CDATA[</svg><img src=x onerror=alert(1)>]]></svg>ok",
    expected: "ok",
  },
  {
    name: "math mglyph style",
    input:
      "<math><mtext><table><mglyph><style><img src=x onerror=alert(1)></style></mglyph></table></mtext></math>after",
    expected: "after",
  },
  {
    name: "math xlink href",
    input: '<math><a xlink:href="javascript:alert(1)">x</a></math>',
    expected: "",
  },
  {
    name: "math href on maction",
    input: '<math href="javascript:alert(1)"><mi>x</mi></math>ok',
    expected: "ok",
  },
  {
    name: "form inside math inside div",
    input: "<div><math><mi><form><img src=x onerror=alert(1)></form></mi></math></div>",
    expected: "<div></div>",
  },

  // Malformed markup
  {
    name: "unclosed tags",
    input: "<p>unclosed <b>bold",
    expected: "<p>unclosed <b>bold</b></p>",
  },
  { name: "mismatched nesting", input: "<b><i>x</b></i>", expected: "<b><i>x</i></b>" },
  {
    name: "block closes a paragraph",
    input: "<div><p>a<div>b</div>",
    expected: "<div><p>a</p><div>b</div></div>",
  },
  {
    name: "list items close each other",
    input: "<ul><li>a<li>b</ul>",
    expected: "<ul><li>a</li><li>b</li></ul>",
  },
  {
    name: "implicit tbody and cells",
    input: "<table><tr><td>a<td>b</table>",
    expected: "<table><tbody><tr><td>a</td><td>b</td></tr></tbody></table>",
  },
  { name: "stray end tags", input: "</div>stray<p>x</p></p>", expected: "stray<p>x</p>" },
  { name: "tag cut at end of input", input: '<img src="x" onerror="alert(1)"', expected: "" },
  { name: "unclosed attribute quote", input: '<a href="x>y</a>', expected: "" },
  {
    name: "bare angle brackets and ampersands",
    input: "a < b && c > d",
    expected: "a &lt; b &amp;&amp; c &gt; d",
  },
  { name: "double angle script", input: "<<script>alert(1)//<</script>", expected: "&lt;" },
  {
    name: "split script tag",
    input: "<scr<script>ipt>alert(1)</script>",
    expected: "ipt&gt;alert(1)",
  },
  {
    name: "nul inside tag name",
    input: "<scr\u0000ipt>alert(1)</scr\u0000ipt>",
    expected: "alert(1)",
  },
  { name: "end tag with attributes", input: '<p>a</p title=">">b', expected: "<p>a</p>b" },
  { name: "empty end tag", input: "a</>b", expected: "ab" },
  { name: "bogus end tag", input: "a</ x>b", expected: "ab" },
  { name: "br end tag", input: "a</br>b", expected: "a<br>b" },
  {
    name: "nested anchors",
    input: '<a href="/a">1<a href="/b">2</a></a>',
    expected: '<a href="/a">1</a><a href="/b">2</a>',
  },
  {
    name: "mismatched heading end tag",
    input: "<h1>a<h2>b</h1>c",
    expected: "<h1>a</h1><h2>b</h2>c",
  },
  {
    name: "td outside a table",
    input: "<td>x</td><tr>y</tr>",
    expected: "xy",
  },

  // Comments, CDATA and declarations
  {
    name: "comment hiding markup",
    input: "<!-- <img src=x onerror=alert(1)> -->ok",
    expected: "ok",
  },
  { name: "abrupt comment", input: "<!--> <b>x</b> -->", expected: " <b>x</b> --&gt;" },
  { name: "abrupt comment, dash", input: "<!---><b>x</b>", expected: "<b>x</b>" },
  { name: "comment closed by --!>", input: "<!--x--!><b>y</b>", expected: "<b>y</b>" },
  {
    name: "cdata in html content",
    input: "<![CDATA[<img src=x onerror=alert(1)>]]>",
    expected: "]]&gt;",
  },
  { name: "unclosed comment", input: "ok<!-- <script>", expected: "ok" },
  { name: "xml declaration", input: '<?xml version="1.0"?><p>x</p>', expected: "<p>x</p>" },
  { name: "doctype", input: "<!DOCTYPE html><p>x</p>", expected: "<p>x</p>" },
  { name: "fast marker comment", input: "<p>a<!--fast:hole--></p>", expected: "<p>a</p>" },
  {
    name: "conditional comment",
    input: "<!--[if IE]><script>alert(1)</script><![endif]-->ok",
    expected: "ok",
  },

  // End tags inside attributes and raw text
  {
    name: "</script> inside an attribute",
    input: '<p title="</script><script>alert(1)</script>">x</p>',
    expected: '<p title="&lt;/script&gt;&lt;script&gt;alert(1)&lt;/script&gt;">x</p>',
  },
  {
    name: "quote breakout in single-quoted attribute",
    input: "<a title='\"><img src=x onerror=alert(1)>'>x</a>",
    expected: '<a title="&quot;&gt;&lt;img src=x onerror=alert(1)&gt;">x</a>',
  },
  {
    name: "quote inside unquoted attribute",
    input: '<p title=a"b>x</p>',
    expected: '<p title="a&quot;b">x</p>',
  },
  {
    name: "style element",
    input: "<style><img src=x onerror=alert(1)></style>ok",
    expected: "ok",
  },
  {
    name: "script holding an end tag string",
    input: '<script>document.write("</p>")</script>ok',
    expected: "ok",
  },
  {
    name: "textarea",
    input: "<textarea><img src=x onerror=alert(1)></textarea>ok",
    expected: "ok",
  },
  {
    name: "title then img",
    input: "<title></title><img src=x onerror=alert(1)>",
    expected: '<img src="x">',
  },
  {
    name: "noscript end tag inside an attribute",
    input: '<noscript><p title="</noscript><img src=x onerror=alert(1)>">',
    expected: '<img src="x">"&gt;',
  },
  { name: "xmp", input: "<xmp><img src=x onerror=alert(1)></xmp>ok", expected: "ok" },
  { name: "plaintext", input: "ok<plaintext><img src=x onerror=alert(1)>", expected: "ok" },
  { name: "unclosed script", input: "ok<script>alert(1)", expected: "ok" },

  // Dangerous elements dropped with their content
  {
    name: "iframe",
    input: '<iframe src="javascript:alert(1)">x</iframe>ok',
    expected: "ok",
  },
  {
    name: "iframe srcdoc",
    input: '<iframe srcdoc="<script>alert(1)</script>"></iframe>ok',
    expected: "ok",
  },
  {
    name: "object",
    input: '<object data="x"><param name=a value=b>fallback</object>ok',
    expected: "ok",
  },
  { name: "embed", input: "<embed src=x>ok", expected: "ok" },
  {
    name: "form controls",
    input:
      '<form action="javascript:alert(1)"><input value=x><button formaction="javascript:alert(1)">go</button></form>ok',
    expected: "ok",
  },
  {
    name: "template",
    input: "<template><img src=x onerror=alert(1)></template>ok",
    expected: "ok",
  },
  {
    name: "head elements",
    input:
      '<base href="https://evil.test/"><meta http-equiv="refresh" content="0;url=javascript:alert(1)"><link rel=stylesheet href=x>ok',
    expected: "ok",
  },
  { name: "select", input: "<select><option>a</option></select>ok", expected: "ok" },
  { name: "frameset", input: "<frameset><frame src=x></frameset>ok", expected: "ok" },
  {
    name: "button with content",
    input: "<p><button onclick=alert(1)>Click <b>me</b></button>after</p>",
    expected: "<p>after</p>",
  },

  // Attributes
  {
    name: "style attribute",
    input: '<p style="background:url(javascript:alert(1))">x</p>',
    expected: "<p>x</p>",
  },
  {
    name: "forged Fast attributes",
    input: '<p data-fast-html="" data-fast-ev="click:1" data-x="1">x</p>',
    expected: "<p>x</p>",
  },
  {
    name: "forged data-fast-html with markers",
    input: '<div data-fast-html><!--fast:x--><p data-fast-ev="click">x</p></div>',
    expected: "<div><p>x</p></div>",
  },
  {
    name: "duplicate attributes",
    input: "<p class=a class=b id=c>x</p>",
    expected: '<p class="a" id="c">x</p>',
  },
  {
    name: "duplicate href, first wins",
    input: '<a href="/ok" href="javascript:alert(1)">x</a>',
    expected: '<a href="/ok">x</a>',
  },
  {
    name: "duplicate href, unsafe first",
    input: '<a href="javascript:alert(1)" href="/ok">x</a>',
    expected: "<a>x</a>",
  },
  {
    name: "target forces rel",
    input: '<a href="https://ok.test" target=_blank>x</a>',
    expected: '<a href="https://ok.test" target="_blank" rel="noopener noreferrer">x</a>',
  },
  {
    name: "target merges rel",
    input: '<a rel="nofollow" target="_blank" href="/x">x</a>',
    expected: '<a rel="nofollow noopener noreferrer" target="_blank" href="/x">x</a>',
  },
  {
    name: "srcdoc formaction xmlns dropped",
    input:
      '<img src="x" xmlns:xlink="http://www.w3.org/1999/xlink" srcdoc="<script>" formaction="x">',
    expected: '<img src="x">',
  },
  { name: "unquoted attribute", input: "<p title=x>a</p>", expected: '<p title="x">a</p>' },
  {
    name: "attribute without a value",
    input: "<ol reversed>x</ol>",
    expected: '<ol reversed="">x</ol>',
  },

  // Unknown elements are unwrapped
  {
    name: "custom element",
    input: '<custom-el foo="bar"><b>x</b></custom-el>',
    expected: "<b>x</b>",
  },
  { name: "font and center", input: "<font color=red>x</font><center>y</center>", expected: "xy" },
  {
    name: "video keeps its fallback text",
    input: "<video src=x onerror=alert(1)>fallback</video>",
    expected: "fallback",
  },

  // Entities and case
  {
    name: "escaped markup stays text",
    input: "<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>",
    expected: "<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>",
  },
  {
    name: "named and numeric entities",
    input: "<p>&amp;&copy;&hellip;&nbsp;&#169;&#xA9;&unknownentity;</p>",
    expected: "<p>&amp;\u00a9\u2026&nbsp;\u00a9\u00a9&amp;unknownentity;</p>",
  },
  {
    name: "legacy entity without semicolon",
    input: "<p>&ltscript&gt;</p>",
    expected: "<p>&lt;script&gt;</p>",
  },
  { name: "uppercase script", input: "<SCRIPT>alert(1)</SCRIPT>ok", expected: "ok" },
  { name: "mixed-case script", input: "<ScRiPt SRC=x></sCrIpT>ok", expected: "ok" },
  { name: "script end tag with space", input: "<script >alert(1)</script >ok", expected: "ok" },
  {
    name: "uppercase allowed element",
    input: "<STRONG>x</STRONG>",
    expected: "<strong>x</strong>",
  },
  {
    name: "non-ascii lookalike tag name",
    input: "<\u017fcript>alert(1)</\u017fcript>",
    expected: "&lt;\u017fcript&gt;alert(1)",
  },

  // Fast's own ids and DOM clobbering: the element stays, the id goes
  {
    name: "forged fast-state div",
    input: '<div id="fast-state">{"x":1}</div>',
    expected: '<div>{"x":1}</div>',
  },
  {
    name: "forged fast-state script",
    input: '<script id="fast-state" type="application/json">{"x":1}</script>ok',
    expected: "ok",
  },
  { name: "forged fast-flow-state", input: '<p id="fast-flow-state">x</p>', expected: "<p>x</p>" },
  {
    name: "forged step announcer",
    input: '<p id="fast-step-announcer">x</p>',
    expected: "<p>x</p>",
  },
  {
    name: "forged mini studio host",
    input: '<p id="__fast-mini-studio">x</p>',
    expected: "<p>x</p>",
  },
  { name: "uppercase Fast id", input: '<p id="FAST-STATE">x</p>', expected: "<p>x</p>" },
  { name: "padded Fast id", input: '<p id=" fast-state ">x</p>', expected: "<p>x</p>" },
  { name: "root id", input: '<p id="root">x</p>', expected: "<p>x</p>" },
  { name: "app id", input: '<p id="App">x</p>', expected: "<p>x</p>" },
  { name: "dunder id", input: '<p id="__x">x</p>', expected: "<p>x</p>" },
  ...[
    "location",
    "cookie",
    "domain",
    "document",
    "defaultView",
    "body",
    "head",
    "forms",
    "images",
    "links",
    "scripts",
    "attributes",
    "children",
    "parentNode",
    "ownerDocument",
    "innerHTML",
    "getElementById",
    "querySelector",
    "createElement",
    "write",
    "constructor",
    "prototype",
    "toString",
    "valueOf",
    "hasOwnProperty",
    "__proto__",
    "COOKIE",
  ].map((id): CorpusCase => ({
    name: `clobbering id ${id}`,
    input: `<img id="${id}" src="/a.png">`,
    expected: '<img src="/a.png">',
  })),
  { name: "ordinary id kept", input: '<h2 id="intro">x</h2>', expected: '<h2 id="intro">x</h2>' },
  {
    name: "id that only contains fast",
    input: '<h2 id="breakfast-menu">x</h2>',
    expected: '<h2 id="breakfast-menu">x</h2>',
  },

  // DOMPurify-history mutation XSS shapes
  {
    name: "math mtext mglyph style comment",
    input:
      '<math><mtext><table><mglyph><style><!--</style><img title="--&gt;&lt;img src=1 onerror=alert(1)&gt;">',
    expected: "",
  },
  {
    name: "svg end p style anchor",
    input: '<svg></p><style><a id="</style><img src=1 onerror=alert(1)>">',
    expected: "",
  },
  {
    name: "svg desc foreignObject",
    input: "<svg><desc><foreignObject><img src=x onerror=alert(1)></foreignObject></desc></svg>ok",
    expected: "ok",
  },
  {
    name: "math annotation-xml",
    input:
      '<math><annotation-xml encoding="text/html"><img src=x onerror=alert(1)></annotation-xml></math>ok',
    expected: "ok",
  },
  {
    name: "select template style",
    input: "<select><template><style><img src=x onerror=alert(1)></style></template></select>ok",
    expected: "ok",
  },
  {
    name: "noscript style end tag",
    input: "<noscript><style></noscript><img src=x onerror=alert(1)>",
    expected: '<img src="x">',
  },
  {
    name: "form nesting with math",
    input: "<form><math><mtext></form><form><mglyph><style></math><img src onerror=alert(1)>",
    expected: "",
  },
  {
    name: "script double escape",
    input: "<script><!--<script></script>alert(1)</script>ok",
    expected: "alert(1)ok",
  },

  // Legacy elements
  { name: "image element", input: "<image src=x onerror=alert(1)>ok", expected: "ok" },
  { name: "isindex", input: "<isindex action=javascript:alert(1) type=image>ok", expected: "ok" },
  { name: "marquee", input: "<marquee onstart=alert(1)>m</marquee>", expected: "m" },
  { name: "bgsound", input: "<bgsound src=javascript:alert(1)>ok", expected: "ok" },
  { name: "portal", input: '<portal src="https://evil.test">p</portal>', expected: "p" },
  { name: "keygen", input: "<keygen autofocus onfocus=alert(1)>ok", expected: "ok" },
  { name: "listing", input: "<listing>\nx<b>y</b></listing>", expected: "x<b>y</b>" },

  // OWASP filter evasions
  {
    name: "UTF-7",
    input: "+ADw-script+AD4-alert(1)+ADw-/script+AD4-",
    expected: "+ADw-script+AD4-alert(1)+ADw-/script+AD4-",
  },
  {
    name: "double-encoded angle brackets",
    input: "&amp;lt;script&amp;gt;alert(1)&amp;lt;/script&amp;gt;",
    expected: "&amp;lt;script&amp;gt;alert(1)&amp;lt;/script&amp;gt;",
  },
  { name: "percent-encoded markup", input: "%3Cscript%3E", expected: "%3Cscript%3E" },
  { name: "backtick quoting", input: "<img src=`javascript:alert(1)`>", expected: "<img>" },
  {
    name: "backtick quoting in a title",
    input: "<p title=`x`onclick=alert(1)>x</p>",
    expected: '<p title="`x`onclick=alert(1)">x</p>',
  },
  {
    name: "SMIL set and animate",
    input:
      '<svg><set attributeName="onmouseover" to="alert(1)"/><animate attributeName="href" values="javascript:alert(1)"/></svg>ok',
    expected: "ok",
  },
  {
    name: "SMIL set outside svg",
    input: "<set attributeName=href to=javascript:alert(1)>x",
    expected: "x",
  },

  // pre keeps its leading newline round trip
  {
    name: "pre with two leading newlines",
    input: "<pre>\n\ncode</pre>",
    expected: "<pre>\n\ncode</pre>",
  },
  { name: "pre with one leading newline", input: "<pre>\ncode</pre>", expected: "<pre>code</pre>" },
  { name: "carriage returns normalised", input: "a\r\nb\rc", expected: "a\nb\nc" },
];

// Element names and attribute names the default allowlist may ever produce.
export const DEFAULT_ELEMENTS = new Set([
  ..."h1 h2 h3 h4 h5 h6 p br hr ul ol li dl dt dd blockquote pre code kbd samp var em strong".split(
    " ",
  ),
  ..."b i u s del ins mark small sub sup q cite abbr time span div section article aside".split(
    " ",
  ),
  ..."header footer figure figcaption table thead tbody tfoot tr th td caption colgroup col".split(
    " ",
  ),
  ..."a img picture source details summary".split(" "),
]);
