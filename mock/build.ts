import tailwind from "bun-plugin-tailwind";
const build = await Bun.build({
  entrypoints: ["src/main.tsx", "src/inspector-worker.ts", "src/styles.css"],
  outdir: "./dist",
  plugins: [tailwind],
  target: "browser",
  minify: true,
  splitting: true,
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
});
if (!build.success) throw new AggregateError(build.logs);
await Bun.write("dist/index.html", Bun.file("src/index.html"));
