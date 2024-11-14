import { readFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { build } from "esbuild";

const root = path.join(__dirname, "fixtures");

/** Serves the fixtures and a bundled React page at /react.html. */
export async function serveFixtures(): Promise<{ url: string; close: () => Promise<void> }> {
  const bundle = await build({
    entryPoints: [path.join(root, "react-dialog.tsx")],
    bundle: true,
    write: false,
    jsx: "automatic",
    define: { "process.env.NODE_ENV": '"production"' },
  });
  const script = bundle.outputFiles[0]!.text;
  const server: Server = createServer((request, response) => {
    const { pathname } = new URL(request.url ?? "/", "http://localhost");
    const send = (type: string, body: string | Buffer) => response.setHeader("Content-Type", type).end(body);
    if (pathname === "/react.js") return void send("text/javascript", script);
    if (pathname === "/react.html") {
      return void send(
        "text/html",
        '<!doctype html><html lang="en"><title>React</title><style>button{min-height:32px}</style><div id="root"></div><script src="/react.js"></script></html>',
      );
    }
    readFile(path.join(root, path.basename(pathname))).then(
      (body) => send("text/html; charset=utf-8", body),
      () => response.writeHead(404).end("not found"),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}
