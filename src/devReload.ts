/** Development only (DEV_RELOAD=1): reloads open browser tabs when a file in public/ changes or the server restarts. */
import { watch } from 'node:fs';
import type { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';

const CLIENT = `const es = new EventSource('/__reload');
let dropped = false;
es.addEventListener('change', () => location.reload());
es.onerror = () => { dropped = true; };
es.onopen = () => { if (dropped) location.reload(); };
`;

export function devReload(app: Hono<any>, publicDir: string): (html: string) => string {
  const clients = new Set<() => void>();
  let timer: NodeJS.Timeout | undefined;
  watch(publicDir, { recursive: true }, () => {
    clearTimeout(timer);
    timer = setTimeout(() => clients.forEach((f) => f()), 80);
  }).unref();

  app.get('/__reload.js', (c) => { c.header('Content-Type', 'text/javascript; charset=utf-8'); return c.body(CLIENT); });
  app.get('/__reload', (c) => streamSSE(c, async (stream) => {
    const ping = () => { void stream.writeSSE({ event: 'change', data: '1' }); };
    clients.add(ping);
    stream.onAbort(() => { clients.delete(ping); });
    await stream.writeSSE({ event: 'hello', data: '1' });
    while (!stream.aborted) { await stream.sleep(15000); await stream.writeSSE({ event: 'ping', data: '1' }); }
  }));
  return (html) => html.replace('</body>', '<script src="/__reload.js"></script></body>');
}
