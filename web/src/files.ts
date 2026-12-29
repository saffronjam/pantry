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
  version: string;
  mode: number;
  uid: number;
  gid: number;
  owned: boolean;
  starred?: boolean;
  pinned?: boolean;
  trash?: boolean;
};
export const sections: Record<string, string> = {
  home: "My files",
  recent: "Recent",
  starred: "Starred",
  trash: "Trash",
  "@transfers": "Transfers",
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
  svg: "xml",
  rb: "ruby",
  php: "php",
  ini: "ini",
  h: "c",
  swift: "swift",
  cs: "csharp",
  kt: "kotlin",
  lua: "lua",
  diff: "diff",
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

export function prepare(item: Entry) {
  item.src =
    "/api/v1/content?" +
    new URLSearchParams({ path: item.id, version: item.version });
  return item;
}
export function download(item: Entry) {
  downloadFrom(item.src + "&download=1", item.name);
}
export function downloadFrom(url: string, name = "") {
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
}
