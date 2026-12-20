import { cpSync, rmSync, readdirSync } from "node:fs";
rmSync("dist", { recursive: true, force: true });
import tailwind from "bun-plugin-tailwind";
const build = await Bun.build({
  entrypoints: ["src/main.tsx", "src/inspector-worker.ts", "src/styles.css"],
  outdir: "./dist",
  plugins: [tailwind],
  target: "browser",
  minify: true,
  splitting: true,
  define: {
    "process.env.NODE_ENV": JSON.stringify("production"),
    "process.env.PANTRY_VERSION": JSON.stringify(
      process.env.PANTRY_VERSION || "local",
    ),
  },
});
if (!build.success) throw new AggregateError(build.logs);
await Bun.write("dist/index.html", Bun.file("src/index.html"));
cpSync("public", "dist", { recursive: true });
cpSync("assets", "dist/assets", { recursive: true });
cpSync(
  "node_modules/pdfjs-dist/build/pdf.worker.min.mjs",
  "dist/pdf.worker.min.mjs",
);
const shell = [
  "/",
  ...readdirSync("dist", { recursive: true, encoding: "utf8" })
    .filter((p) => /\.(js|css|woff2|webmanifest|png|svg)$/.test(p))
    .map((p) => "/" + p),
];
await Bun.write(
  "dist/sw.js",
  "self.shell=" +
    JSON.stringify(shell) +
    ";self.cacheName='pantry-" +
    crypto.randomUUID() +
    "';\n" +
    (await Bun.file("src/sw.js").text()),
);
