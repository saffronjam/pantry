import { readdirSync } from "node:fs";
import "./build.ts";

const paths = new Map<string, string>([["/", "dist/index.html"]]);
for (const dir of ["assets", "dist"]) {
  for (const name of readdirSync(dir)) {
    paths.set((dir === "assets" ? "/assets/" : "/") + name, dir + "/" + name);
  }
}
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: Number(Bun.env.PORT || 4173),
  async fetch(req) {
    const url = new URL(req.url).pathname;
    const path =
      paths.get(url) ??
      (/^\/[\w-]+\.(js|css)$/.test(url) ? "dist" + url : undefined);
    if (!path || !["GET", "HEAD"].includes(req.method))
      return new Response("Not found", { status: 404 });
    const file = Bun.file(path);
    if (!(await file.exists()))
      return new Response("Not found", { status: 404 });
    const headers = new Headers({
      "Content-Type": file.type,
      "Cache-Control": "no-store",
      "Accept-Ranges": "bytes",
    });
    const range = req.headers.get("Range")?.match(/^bytes=(\d+)-(\d*)$/);
    if (range) {
      const start = Number(range[1]);
      const end = Math.min(
        file.size - 1,
        range[2] ? Number(range[2]) : file.size - 1,
      );
      if (start > end)
        return new Response(null, {
          status: 416,
          headers: { "Content-Range": "bytes */" + file.size },
        });
      headers.set(
        "Content-Range",
        "bytes " + start + "-" + end + "/" + file.size,
      );
      headers.set("Content-Length", String(end - start + 1));
      return new Response(file.slice(start, end + 1), { status: 206, headers });
    }
    return new Response(file, { headers });
  },
});
console.log("Pantry preview", server.url.href, process.pid);
