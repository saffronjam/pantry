import type { Reader } from "./types";
import Papa from "papaparse";
import { ext, languages } from "../files";
import { jsonPage, recordsPage } from "./json";
import {
  ROWS,
  WINDOW,
  HEX_PAGE,
  TEXT_PAGE,
  type Request,
  type Page,
  type GridPage,
  type DataPage,
} from "./types";

const COLUMNS = 32;
const clip = (s: string) => (s.length > 200 ? s.slice(0, 200) + "…" : s);

async function csv({ file, cursor, name }: Request): Promise<GridPage> {
  const at = cursor?.at ?? 0;
  const bytes = new Uint8Array(await file.slice(at, at + WINDOW).arrayBuffer());
  const last = at + bytes.length === file.size;
  const text = new TextDecoder().decode(bytes);
  const bom = bytes[0] === 239 && bytes[1] === 187 && bytes[2] === 191 ? 3 : 0;
  let headers = cursor?.headers;
  const rows: string[][] = [];
  let end = 0,
    limited = false;
  Papa.parse<string[]>(text, {
    delimiter: ext(name) === "tsv" ? "\t" : ",",
    skipEmptyLines: true,
    step({ data, meta, errors }, parser) {
      // Leave an incomplete trailing record for the next window, including quoted newlines.
      if (!last && meta.cursor >= text.length) {
        parser.abort();
        return;
      }
      if (errors.length)
        throw new Error(
          errors[0].message + ". Switch to Raw to check this row.",
        );
      end = meta.cursor;
      if (data.length > COLUMNS) limited = true;
      const cells = data.slice(0, COLUMNS).map(clip);
      if (!headers) headers = cells;
      else rows.push(cells);
      if (rows.length === ROWS) parser.abort();
    },
  });
  if (!last && !end)
    throw new Error(
      "No complete record in 256 KiB. Switch to Raw to inspect this file.",
    );
  const next =
    (!last || text.slice(end).trim()) && end
      ? {
          at: at + bom + new TextEncoder().encode(text.slice(0, end)).length,
          index: (cursor?.index ?? 0) + rows.length,
          headers,
        }
      : undefined;
  const columns = Math.max(
    headers?.length ?? 0,
    ...rows.map((row) => row.length),
  );
  return {
    kind: "grid",
    headers: Array.from(
      { length: columns },
      (_, i) => headers?.[i] || "Column " + (i + 1),
    ),
    rows,
    next,
    note: limited ? "First 32 columns" : undefined,
  };
}

function cell(value: unknown) {
  if (Array.isArray(value)) return "[" + value.length + " items]";
  if (value !== null && typeof value === "object")
    return "{" + Object.keys(value).length + " keys}";
  return clip(String(value));
}
async function asTable(file: Reader, data: DataPage): Promise<GridPage> {
  const { children, next } = data;
  const first = children[0]?.start ?? 0;
  const end =
    children.findLast((child) => child.end !== undefined)?.end ?? first;
  const bytes = new Uint8Array(await file.slice(first, end).arrayBuffer());
  const decoder = new TextDecoder();
  const headers: string[] = [];
  let note: string | undefined;
  const records = children.map((child) => {
    if (!child.end) {
      note = "Large value · Open in Tree";
      return { value: "…" };
    }
    const parsed = JSON.parse(
      decoder.decode(bytes.subarray(child.start - first, child.end - first)),
    );
    return parsed !== null &&
      typeof parsed === "object" &&
      !Array.isArray(parsed)
      ? parsed
      : { value: parsed };
  });
  for (const record of records) {
    for (const key of Object.keys(record)) {
      if (headers.includes(key)) continue;
      if (headers.length === COLUMNS) {
        note = "First 32 columns";
        break;
      }
      headers.push(key);
    }
  }
  const rows = records.map((record) =>
    headers.map((key) => (Object.hasOwn(record, key) ? cell(record[key]) : "")),
  );
  return {
    kind: "grid",
    headers: headers.map(clip),
    rows,
    next,
    note,
    resumeAt: data.resumeAt,
  };
}

const hex = (n: number, digits = 2) => n.toString(16).padStart(digits, "0");
async function binary(file: Reader, page: number) {
  const start = page * HEX_PAGE;
  const bytes = new Uint8Array(
    await file.slice(start, start + HEX_PAGE).arrayBuffer(),
  );
  const lines = [];
  for (let i = 0; i < bytes.length; i += 16) {
    const block = Array.from(bytes.subarray(i, i + 16));
    lines.push(
      hex(start + i, 8) +
        "   " +
        block
          .map((b) => hex(b))
          .join(" ")
          .padEnd(47) +
        "   " +
        block
          .map((b) => (b >= 32 && b < 127 ? String.fromCharCode(b) : "·"))
          .join(""),
    );
  }
  return {
    kind: "text" as const,
    text: lines.join("\n"),
    start,
    end: start + bytes.length,
  };
}

async function source({ file, name, page = 0, mode }: Request): Promise<Page> {
  const start =
    mode === "Tail" ? Math.max(0, file.size - TEXT_PAGE) : page * TEXT_PAGE;
  const bytes = new Uint8Array(
    await file.slice(start, start + TEXT_PAGE + 3).arrayBuffer(),
  );
  // Keep split UTF-8 characters on the page where they start.
  const boundary = (i: number) => {
    const limit = Math.min(bytes.length, i + 3);
    while (i < limit && (bytes[i] & 192) === 128) i++;
    return i;
  };
  const from = boundary(0),
    to = boundary(Math.min(TEXT_PAGE, bytes.length));
  const text = new TextDecoder().decode(bytes.subarray(from, to));
  const result: Page = {
    kind: "text",
    text,
    start: start + from,
    end: start + to,
  };
  if (mode === "Code") {
    const language = languages[ext(name)];
    if (language) {
      const { default: hljs } = await import("highlight.js/lib/common");
      if (hljs.getLanguage(language)) {
        const html = hljs.highlight(text, { language }).value;
        if ((html.match(/<span/g)?.length ?? 0) < 1500) result.html = html;
        else result.note = "Dense source · plain text";
      }
    }
  }
  return result;
}

export async function inspect(
  req: Request,
  progress?: (n: number) => void,
): Promise<Page> {
  const { file, mode, inspector, node, cursor } = req;
  if (mode === "Hex") return binary(file, req.page ?? 0);
  if (mode !== "Tree" && mode !== "Table") return source(req);
  if (inspector === "csv") return csv(req);
  const data =
    inspector === "records" && !node
      ? await recordsPage(file, cursor)
      : await jsonPage(file, node, cursor, progress);
  return mode === "Table" ? asTable(file, data) : data;
}
