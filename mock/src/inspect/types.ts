import { ext, type Entry } from "../files";

export type Inspector =
  "json" | "records" | "csv" | "source" | "log" | "binary";
export type Mode = "Tree" | "Raw" | "Table" | "Hex" | "Code" | "Text" | "Tail";
export const inspectors: Record<Inspector, Mode[]> = {
  json: ["Tree", "Raw"],
  records: ["Tree", "Table", "Raw"],
  csv: ["Table", "Raw"],
  source: ["Code"],
  log: ["Tail", "Raw"],
  binary: ["Hex"],
};
export function inspectorFor(item: Entry): Inspector | undefined {
  const suffix = ext(item.name);
  if (["jsonl", "ndjson"].includes(suffix)) return "records";
  if (suffix === "json" || item.file?.type === "application/json")
    return "json";
  if (["csv", "tsv"].includes(suffix)) return "csv";
  if (suffix === "log") return "log";
  if (item.kind === "text" || item.kind === "code") return "source";
  if (item.kind === "other") return "binary";
}
export const WINDOW = 256 * 1024;
export const ROWS = 100;
export const TEXT_PAGE = 16 * 1024;
export const HEX_PAGE = 1024;
export type Cursor = {
  container?: Node;
  at: number;
  index: number;
  skip?: boolean;
  resumeAt?: number;
  headers?: string[];
};
export type Node = {
  key: string | number;
  type: "object" | "array" | "string" | "number" | "boolean" | "null";
  value: string;
  start: number;
  end?: number;
  count?: number;
};
export const branch = (node: Node) =>
  node.type === "object" || node.type === "array";
export type DataPage = {
  kind: "data";
  root: Node;
  children: Node[];
  next?: Cursor;
  resumeAt?: number;
};
export type GridPage = {
  kind: "grid";
  headers: string[];
  rows: string[][];
  next?: Cursor;
  resumeAt?: number;
  note?: string;
};
export type TextPage = {
  kind: "text";
  text: string;
  html?: string;
  start: number;
  end: number;
  note?: string;
};
export type Page = DataPage | GridPage | TextPage;
export type Request = {
  file: Blob;
  name: string;
  inspector: Inspector;
  mode: Mode;
  node?: Node;
  cursor?: Cursor;
  page?: number;
};
export type Reply = { page: Page } | { error: string } | { progress: number };
