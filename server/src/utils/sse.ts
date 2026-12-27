import type { Response } from 'express';

// Server-Sent Events helpers for the chat stream. Headers disable proxy
// buffering (X-Accel-Buffering) so tokens reach the browser as they arrive.
export function initSse(res: Response): void {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  // Flush headers immediately so the client knows the stream is open even
  // while we wait for the provider's first token.
  res.flushHeaders();
}

export function sendSseEvent(res: Response, event: string, data: unknown): void {
  if (res.writableEnded) return;
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

export function sendSseComment(res: Response, comment: string): void {
  if (res.writableEnded) return;
  res.write(`: ${comment}\n\n`);
}
