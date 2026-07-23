import fs from "node:fs";
import path from "node:path";
import type http from "node:http";

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".map": "application/json",
};

/**
 * Serve a static file from `rootDir` for the given URL, falling back to
 * index.html for client-side routes. Returns true if the response was handled.
 * Path traversal outside `rootDir` is rejected.
 */
export function serveStatic(
  rootDir: string,
  reqUrl: string,
  res: http.ServerResponse,
): boolean {
  const root = path.resolve(rootDir);
  let rel = decodeURIComponent((reqUrl.split("?")[0] ?? "/"));
  if (rel === "/" || rel === "") rel = "/index.html";

  const filePath = path.resolve(root, "." + rel);
  if (filePath !== root && !filePath.startsWith(root + path.sep)) {
    res.writeHead(403);
    res.end("forbidden");
    return true;
  }

  const target =
    fs.existsSync(filePath) && fs.statSync(filePath).isFile()
      ? filePath
      : path.join(root, "index.html"); // SPA fallback

  if (!fs.existsSync(target)) return false;

  const ext = path.extname(target).toLowerCase();
  res.writeHead(200, { "content-type": MIME[ext] ?? "application/octet-stream" });
  fs.createReadStream(target).pipe(res);
  return true;
}
