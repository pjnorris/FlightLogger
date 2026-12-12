import { test } from 'node:test';
import assert from 'node:assert/strict';
import { htmlToText, safeHref, sanitizeHtml } from '../src/richtext.ts';

test('rich text keeps plain formatting and rewrites synonyms', () => {
  assert.equal(sanitizeHtml('<p>Hello <b>bold</b> <i>it</i> <u>u</u> <strike>gone</strike></p>'), '<p>Hello <strong>bold</strong> <em>it</em> <u>u</u> <s>gone</s></p>');
  assert.equal(sanitizeHtml('<h1>Big</h1><h3>Small</h3><ul><li>a</li><li>b</li></ul><ol><li>1</li></ol><blockquote>q</blockquote><hr>'),
    '<h2>Big</h2><h3>Small</h3><ul><li>a</li><li>b</li></ul><ol><li>1</li></ol><blockquote>q</blockquote><hr>');
  assert.equal(sanitizeHtml('<div>line<br/>two</div>'), '<p>line<br>two</p>');
});

test('rich text drops script, styles, event handlers and attributes', () => {
  assert.equal(sanitizeHtml('<p onclick="alert(1)" style="color:red" class="x">hi</p>'), '<p>hi</p>');
  assert.equal(sanitizeHtml('a<script>alert(1)</script>b'), 'ab');
  assert.equal(sanitizeHtml('a<SCRIPT src=x>alert(1)</SCRIPT >b'), 'ab');
  assert.equal(sanitizeHtml('a<script>never closed'), 'a');
  assert.equal(sanitizeHtml('<style>p{}</style><iframe src="x"></iframe><svg><script>1</script></svg>ok'), 'ok');
  assert.equal(sanitizeHtml('<img src=x onerror=alert(1)>text'), 'text');
  assert.equal(sanitizeHtml('<!-- <script>alert(1)</script> -->fine'), 'fine');
  assert.equal(sanitizeHtml('<p title="a>b" onmouseover=alert(1)>x</p>'), '<p>x</p>');
  assert.equal(sanitizeHtml('<custom-el>keep text</custom-el>'), 'keep text');
});

test('rich text escapes stray markup characters and keeps entities as text', () => {
  assert.equal(sanitizeHtml('1 < 2 & 3 > 2'), '1 &lt; 2 &amp; 3 &gt; 2');
  assert.equal(sanitizeHtml('&lt;script&gt;alert(1)&lt;/script&gt;'), '&lt;script&gt;alert(1)&lt;/script&gt;');
  assert.equal(sanitizeHtml('caf&eacute; &amp; &#169;'), 'caf&amp;eacute; &amp; ©');
});

test('links: only http, https and mailto, however the scheme is disguised', () => {
  assert.equal(sanitizeHtml('<a href="https://example.com/a?b=1&amp;c=2">x</a>'), '<a href="https://example.com/a?b=1&amp;c=2" target="_blank" rel="noopener noreferrer nofollow">x</a>');
  assert.equal(sanitizeHtml('<a href="mailto:ops@club.test">mail</a>'), '<a href="mailto:ops@club.test" target="_blank" rel="noopener noreferrer nofollow">mail</a>');
  for (const bad of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'java\tscript:alert(1)', '&#106;avascript:alert(1)', '&#x6A;avascript:alert(1)', ' javascript:alert(1)', 'data:text/html,<script>1</script>', 'vbscript:x', '//evil.test', '/relative']) {
    assert.equal(sanitizeHtml(`<a href="${bad}">t</a>`), 't', bad);
  }
  assert.equal(sanitizeHtml('<a onclick="x" href=\'https://a.test\' target="_self">t</a>'), '<a href="https://a.test" target="_blank" rel="noopener noreferrer nofollow">t</a>');
  assert.equal(safeHref('https://a.test/"onmouseover="x'), 'https://a.test/"onmouseover="x');
  assert.equal(sanitizeHtml('<a href=\'https://a.test/"x\'>t</a>'), '<a href="https://a.test/&quot;x" target="_blank" rel="noopener noreferrer nofollow">t</a>');
});

test('rich text closes open tags and ignores stray closing ones', () => {
  assert.equal(sanitizeHtml('<p><strong>bold'), '<p><strong>bold</strong></p>');
  assert.equal(sanitizeHtml('</p>text</strong>'), 'text');
  assert.equal(sanitizeHtml('<ul><li>a<li>b</ul>'), '<ul><li>a<li>b</li></li></ul>');
  assert.equal(sanitizeHtml(''), '');
  assert.equal(sanitizeHtml(null as unknown as string), '');
});

test('empty paragraphs from the editor are dropped', () => {
  assert.equal(sanitizeHtml('<p>Text</p><p><br></p><p></p><h2> </h2><p>&nbsp;</p><p>More</p>'), '<p>Text</p><p>More</p>');
});

test('plain text from rich text', () => {
  assert.equal(htmlToText('<h2>Title</h2><p>One &amp; two<br>three</p><ul><li>a</li><li>b</li></ul>'), 'Title\nOne & two\nthree\n• a\n• b');
});

test('photos and videos: only in notices, only the app\'s own uploads, with a known size', () => {
  const id = '0f8fad5b-d9cb-469f-a165-70867728950e';
  const img = `<p><img src="/api/notices/media/${id}" alt="The new &quot;hangar&quot;" data-size="l" onerror="alert(1)" style="x"></p>`;
  assert.equal(sanitizeHtml(img), '', 'not allowed without the media option');
  assert.equal(sanitizeHtml(img, { media: true }), `<p><img src="/api/notices/media/${id}" alt="The new &quot;hangar&quot;" data-size="l"></p>`);
  assert.equal(sanitizeHtml(`<img src="/api/notices/media/${id}" data-size="huge">`, { media: true }), `<img src="/api/notices/media/${id}" alt="" data-size="m">`);
  for (const bad of ['https://evil.test/x.png', 'javascript:alert(1)', `/api/notices/media/${id}/../../admin`, `/api/notices/media/${id}?x=1`, 'data:image/png;base64,AAAA'])
    assert.equal(sanitizeHtml(`<img src="${bad}"><video src="${bad}"></video>`, { media: true }), '', bad);
  assert.equal(sanitizeHtml(`<video src="/api/notices/media/${id}" data-size="full" autoplay onplay="x"><source src="https://evil.test/v.mp4"><script>alert(1)</script>Fallback</video>after`, { media: true }),
    `<video src="/api/notices/media/${id}" data-size="full" controls preload="metadata" playsinline></video>after`);
});
