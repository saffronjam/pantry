export type Kind =
  "folder" | "image" | "video" | "audio" | "code" | "pdf" | "text" | "other";
export type Entry = {
  id: string;
  name: string;
  kind: Kind;
  parent: string;
  size: number;
  time: number;
  color?: string;
  src?: string;
  poster?: string;
  content?: string;
  file?: File;
  starred?: boolean;
  pinned?: boolean;
  trash?: boolean;
};
export const sections: Record<string, string> = {
  home: "My files",
  recent: "Recent",
  starred: "Starred",
  trash: "Trash",
  media: "Media",
  backups: "Backups",
};
export const kinds: Record<Kind, string> = {
  folder: "Folder",
  image: "Image",
  video: "Video",
  audio: "Audio",
  code: "Code",
  pdf: "PDF",
  text: "Text",
  other: "File",
};
export const languages: Record<string, string> = {
  rs: "rust",
  js: "javascript",
  jsx: "javascript",
  ts: "typescript",
  tsx: "typescript",
  py: "python",
  html: "xml",
  css: "css",
  sql: "sql",
  yaml: "yaml",
  yml: "yaml",
  toml: "ini",
  sh: "bash",
  json: "json",
  go: "go",
  md: "markdown",
  xml: "xml",
  c: "c",
  cpp: "cpp",
  java: "java",
};
export const ext = (name: string) => name.toLowerCase().split(".").pop() || "";
export function classify(file: File): Kind {
  const type = file.type.split("/")[0];
  if (type === "audio" || type === "video" || type === "image") return type;
  if (file.type === "application/pdf") return "pdf";
  if (
    file.type === "application/json" ||
    Object.hasOwn(languages, ext(file.name))
  )
    return "code";
  if (
    type === "text" ||
    ["log", "txt", "jsonl", "ndjson", "csv", "tsv"].includes(ext(file.name))
  )
    return "text";
  return "other";
}
export const formatSize = (n: number) => {
  if (n < 1000) return n + " B";
  const unit = Math.min(4, Math.floor(Math.log10(n) / 3));
  return (
    Number((n / 1000 ** unit).toFixed(1)) +
    " " +
    ["B", "KB", "MB", "GB", "TB"][unit]
  );
};
export const date = (time: number) => {
  const now = new Date(),
    dt = new Date(time);
  if (now.toDateString() === dt.toDateString()) return "Today";
  now.setDate(now.getDate() - 1);
  if (now.toDateString() === dt.toDateString()) return "Yesterday";
  return dt.toLocaleDateString("en-US", { month: "short", day: "numeric" });
};
const rust = `use axum::{routing::get, Router};
use tokio::net::TcpListener;

#[tokio::main]
async fn main() {
    let app = Router::new()
        .route("/health", get(health));

    let address = "127.0.0.1:8080";
    let listener = TcpListener::bind(address)
        .await
        .expect("address available");

    axum::serve(listener, app).await.unwrap();
}

async fn health() -> &'static str {
    "Ready"
}
`;
const start = Date.now();
const day = 86400000;
function folder(
  id: string,
  name: string,
  color: string,
  parent = "home",
  pinned = false,
): Entry {
  return {
    id,
    name,
    color,
    parent,
    pinned,
    kind: "folder",
    size: 0,
    time: start - day,
  };
}
function sample(
  id: string,
  name: string,
  kind: Kind,
  days: number,
  size: number,
  parent = "home",
  file?: string,
  other?: Partial<Entry>,
): Entry {
  return {
    id,
    name,
    kind,
    parent,
    time: start - days * day,
    size,
    src: file ? "/assets/" + file : undefined,
    ...other,
  };
}
const batches = Array.from({ length: 135 }, (_, i) => ({
  batch: 3100 + i,
  recipe: ["Cardamom bun", "Saffron knot", "Cinnamon roll", "Rye loaf"][i % 4],
  quantity: 8 + ((i * 3) % 24),
  ready: i % 3 !== 0,
  tags: ["morning", i % 2 ? "spiced" : "fresh"],
}));
const bakery = JSON.stringify(
  {
    name: "Saffronbun",
    location: { city: "Stockholm", timezone: "Europe/Stockholm" },
    open: true,
    recipes: ["Cardamom bun", "Saffron knot", "Cinnamon roll", "Rye loaf"],
    batches,
    rating: 4.9,
    notes: null,
  },
  null,
  2,
);
const orders = [
  "Batch,Recipe,Quantity,Ready",
  ...batches.map((b) => [b.batch, b.recipe, b.quantity, b.ready].join(",")),
].join("\n");
const records = batches.map((b) => JSON.stringify(b)).join("\n");
export const samples: Entry[] = [
  folder("docs", "Documents", "amber"),
  folder("photos", "Photos", "purple"),
  folder("projects", "Projects", "green"),
  folder("music", "Music", "coral"),
  folder("camera", "Camera roll", "purple", "photos", true),
  folder("design", "Design", "blue", "projects", true),
  folder("travel", "Travel", "green", "photos", true),
  sample(
    "alpine",
    "Alpine glow.jpg",
    "image",
    0,
    4200000,
    "home",
    "alpine.jpg",
    { starred: true },
  ),
  sample("coast", "Coastline.mp4", "video", 0, 6542130, "home", "coast.mp4", {
    poster: "/assets/coast.jpg",
  }),
  sample("brief", "Project brief.pdf", "pdf", 1, 48000, "home", "project.pdf", {
    poster: "/assets/project.png",
  }),
  sample("bakery", "Bakery.json", "code", 1, bakery.length, "home", undefined, {
    content: bakery,
  }),
  sample("forest", "Evergreen.jpg", "image", 1, 3800000, "home", "pines.jpg"),
  sample(
    "musicfile",
    "Afterglow.mp3",
    "audio",
    2,
    747693,
    "home",
    "afterglow.mp3",
  ),
  sample("server", "server.rs", "code", 3, 397, "home", undefined, {
    content: rust,
    starred: true,
  }),
  sample("mist", "Morning haze.jpg", "image", 4, 3100000, "home", "layers.jpg"),
  sample("studio", "Studio.jpg", "image", 5, 4600000, "home", "studio.jpg"),
  sample("stars", "Milky Way.jpg", "image", 6, 4400000, "home", "sky.jpg"),
  sample("route", "Itinerary.md", "code", 6, 214, "home", undefined, {
    content:
      "# The Dolomites\n\n## Day 1\n- Explore the lakeshore\n- Lunch in the village\n\n## Day 2\n- Hike the high trail\n- Photograph the valley at sunset",
  }),
  sample("boat", "Lago di Braies.jpg", "image", 7, 2900000, "home", "lake.jpg"),
  sample(
    "peaks",
    "Above the clouds.jpg",
    "image",
    8,
    2600000,
    "home",
    "summit.jpg",
  ),
  sample("orders", "Orders.csv", "text", 8, orders.length, "home", undefined, {
    content: orders,
  }),
  sample(
    "batches",
    "Batches.jsonl",
    "text",
    9,
    records.length,
    "home",
    undefined,
    { content: records },
  ),
  sample("doc1", "Northline.pdf", "pdf", 7, 48000, "docs", "project.pdf", {
    poster: "/assets/project.png",
  }),
  sample("doc2", "Packing list.txt", "text", 8, 89, "docs", undefined, {
    content:
      "Trip checklist\n\nCamera and batteries\nTripod\nField recorder\nRain shell\nTrail map",
  }),
  sample(
    "design1",
    "Workspace.jpg",
    "image",
    8,
    4600000,
    "design",
    "studio.jpg",
  ),
  sample("cam1", "IMG_4389.jpg", "image", 3, 3100000, "camera", "layers.jpg"),
  sample("cam2", "IMG_4391.jpg", "image", 3, 3800000, "camera", "pines.jpg"),
  sample("italy", "Lake view.jpg", "image", 4, 2900000, "travel", "lake.jpg"),
  sample("italy2", "Sunset.jpg", "image", 7, 2600000, "travel", "summit.jpg"),
  sample("dev", "config.json", "code", 7, 130, "projects", undefined, {
    content: '{\n  "name": "pantry",\n  "theme": "light",\n  "view": "grid"\n}',
  }),
  sample(
    "song",
    "Evening mix.mp3",
    "audio",
    8,
    747693,
    "music",
    "afterglow.mp3",
  ),
  sample("video2", "Sea spray.mp4", "video", 8, 6542130, "media", "coast.mp4", {
    poster: "/assets/coast.jpg",
  }),
  sample(
    "audio2",
    "Instrumental.mp3",
    "audio",
    10,
    747693,
    "media",
    "afterglow.mp3",
  ),
  sample("backup1", "manifest.json", "code", 1, 160, "backups", undefined, {
    content: '{\n  "dataset": "media",\n  "status": "complete"\n}',
  }),
  sample("removed", "Outtake.jpg", "image", 16, 4600000, "home", "studio.jpg", {
    trash: true,
  }),
];
export function download(entry: Entry) {
  const a = document.createElement("a");
  a.download = entry.name;
  a.href =
    entry.src ||
    URL.createObjectURL(
      new Blob([entry.content ?? ""], { type: "text/plain" }),
    );
  a.click();
  if (!entry.src) setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
