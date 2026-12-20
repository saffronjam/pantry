import { ProtectedContent, sensitiveText } from "./sensitive";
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
  if (suffix === "json") return "json";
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
  file: Reader;
  revealed?: boolean;
  name: string;
  inspector: Inspector;
  mode: Mode;
  node?: Node;
  cursor?: Cursor;
  page?: number;
};
export type Reply =
  | { protected: true }
  | { page: Page }
  | { error: string }
  | { progress: number };

export type Reader = {
  size: number;
  url?: string;
  slice: (start: number, end?: number) => Pick<Blob, "arrayBuffer" | "text">;
};
export class Remote implements Reader {
  constructor(
    public url: string,
    public size: number,
    private revealed = false,
  ) {}
  slice(start: number, until = this.size) {
    const end = Math.min(until, this.size);
    const arrayBuffer = async () => {
      if (start >= end) return new ArrayBuffer(0);
      if (start < 0 || end - start > WINDOW)
        throw new Error("Invalid preview size.");
      const r = await fetch(this.url, {
        headers: { Range: "bytes=" + start + "-" + (end - 1) },
        cache: "no-store",
      });
      if (
        r.status !== 206 ||
        Number(r.headers.get("content-length")) !== end - start
      )
        throw new Error(
          r.status === 401
            ? "Session expired."
            : "File unavailable or changed. Reopen the preview.",
        );
      const bytes = await r.arrayBuffer();
      if (!this.revealed && sensitiveText(new TextDecoder().decode(bytes)))
        throw new ProtectedContent();
      return bytes;
    };
    return {
      arrayBuffer,
      text: async () => new TextDecoder().decode(await arrayBuffer()),
    };
  }
}
