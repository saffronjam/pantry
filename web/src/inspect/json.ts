import type { Reader } from "./types";
import {
  ROWS,
  WINDOW,
  branch,
  type Node,
  type DataPage,
  type Cursor,
} from "./types";

const decoder = new TextDecoder();
const SPACE = 32,
  TAB = 9,
  LF = 10,
  CR = 13,
  QUOTE = 34,
  ESCAPE = 92,
  COMMA = 44,
  COLON = 58;
const ARRAY = 91,
  OBJECT = 123,
  END_ARRAY = 93,
  END_OBJECT = 125;
const whitespace = (b: number) =>
  b === SPACE || b === TAB || b === LF || b === CR;
const close = (b: number) => b === END_ARRAY || b === END_OBJECT;
function ws(bytes: Uint8Array, i: number) {
  while (i < bytes.length && whitespace(bytes[i])) i++;
  return i;
}
function parse(text: string, at: number) {
  try {
    return JSON.parse(text);
  } catch (error) {
    const msg = (error as Error).message;
    const offset = Number(msg.match(/position (\d+)/)?.[1] ?? text.length);
    const before = text.slice(0, offset);
    const byte = at + new TextEncoder().encode(before).length;
    throw new Error(
      "Invalid JSON at " +
        (at === 0
          ? "line " +
            before.split("\n").length +
            ", column " +
            (offset - before.lastIndexOf("\n"))
          : "byte " + byte) +
        ". Switch to Raw to inspect the source.",
      { cause: error },
    );
  }
}

// Locate a single JSON value in UTF-8 bytes. Punctuation inside strings is data.
// A large child can be opened from its start before we know its end.
function scanner(first: number) {
  const compound = first === OBJECT || first === ARRAY;
  let quoted = false,
    escaped = false,
    depth = 0,
    commas = 0,
    hasContents = false;
  return {
    get count() {
      return hasContents ? commas + 1 : 0;
    },
    scan(buf: Uint8Array, start: number, last: boolean): number | undefined {
      for (let i = start; i < buf.length; i++) {
        const c = buf[i];
        if (quoted) {
          if (escaped) escaped = false;
          else if (c === ESCAPE) escaped = true;
          else if (c === QUOTE) {
            quoted = false;
            if (!compound) return i + 1;
          }
          continue;
        }
        if (!compound && (whitespace(c) || c === COMMA || close(c))) return i;
        if (depth === 1 && !whitespace(c) && !close(c)) hasContents = true;
        if (c === QUOTE) quoted = true;
        else if (c === ARRAY || c === OBJECT) depth++;
        else if (close(c)) {
          depth--;
          if (!depth) return i + 1;
        } else if (c === COMMA && depth === 1) commas++;
      }
      if (last && !compound && !quoted) return buf.length;
    },
  };
}
function node(
  buf: Uint8Array,
  start: number,
  base: number,
  last: boolean,
  key: string | number,
): Node {
  const first = buf[start];
  const s = scanner(first);
  const end = s.scan(buf, start, last);
  if (end === start || first === undefined || (!end && last))
    throw new Error("Incomplete JSON near byte " + (base + start) + ".");
  const type =
    first === ARRAY
      ? "array"
      : first === OBJECT
        ? "object"
        : first === QUOTE
          ? "string"
          : first === 110
            ? "null"
            : [102, 116].includes(first)
              ? "boolean"
              : "number";
  const result: Node = {
    type,
    key,
    start: base + start,
    end: end === undefined ? undefined : base + end,
    value: "",
  };
  if (branch(result)) {
    if (end !== undefined) result.count = s.count;
  } else {
    const until = end ?? buf.length;
    result.value =
      decoder.decode(buf.subarray(start, Math.min(start + 480, until))) +
      (!end || until - start > 480 ? "…" : "");
  }
  return result;
}
async function windowAt(file: Reader, at: number) {
  return new Uint8Array(await file.slice(at, at + WINDOW).arrayBuffer());
}

// Only requested when the user explicitly goes past a child larger than one window.
async function skipChild(
  file: Reader,
  at: number,
  progress: (n: number) => void,
) {
  let scan: ReturnType<typeof scanner> | undefined;
  const initial = at;
  let reported = 0;
  while (at < file.size) {
    const buf = await windowAt(file, at);
    scan ??= scanner(buf[0]);
    const end = scan.scan(buf, 0, at + buf.length === file.size);
    if (end !== undefined) return at + end;
    at += buf.length;
    if (at - reported >= 4 * 1024 * 1024) {
      progress((at - initial) / (file.size - initial));
      reported = at;
    }
  }
  throw new Error("Reached the end of the file inside a JSON value.");
}

export async function jsonPage(
  file: Reader,
  parent?: Node,
  cursor?: Cursor,
  progress: (n: number) => void = () => {},
): Promise<DataPage> {
  let base = cursor?.at ?? parent?.start ?? 0;
  if (cursor?.skip)
    base = cursor.resumeAt ?? (await skipChild(file, base, progress));
  const buf = await windowAt(file, base);
  const last = base + buf.length === file.size;
  let i = ws(
    buf,
    base === 0 && buf[0] === 239 && buf[1] === 187 && buf[2] === 191 ? 3 : 0,
  );
  const validated = !parent && !cursor && last;
  if (validated) parse(decoder.decode(buf), 0);
  if (!parent && i === buf.length)
    throw new Error("No JSON value found in the preview window.");
  const root = parent ?? cursor?.container ?? node(buf, i, base, last, "root");
  const children: Node[] = [];
  const page: DataPage = { kind: "data", root, children };
  if (cursor?.skip) page.resumeAt = base;
  if (!branch(root)) return page;
  const endChar = root.type === "array" ? END_ARRAY : END_OBJECT;
  let index = cursor?.index ?? 0;
  const more = () => {
    page.next = { container: root, at: base + i, index };
    return page;
  };
  if (!cursor) i = ws(buf, i + 1);
  else if (cursor.skip) {
    if (buf[i] === endChar) return page;
    if (buf[i] !== COMMA)
      throw new Error("Expected a comma after the selected value.");
    i = ws(buf, i + 1);
  }
  while (i < buf.length) {
    if (buf[i] === endChar) return page;
    if (children.length === ROWS) return more();
    const position = i;
    let key: string | number = index;
    if (root.type === "object") {
      if (buf[i] !== QUOTE)
        throw new Error("Expected a quoted key at byte " + (base + i) + ".");
      const end = scanner(QUOTE).scan(buf, i, last);
      if (!end || end - i > 16384) {
        if (!last && children.length) return more();
        throw new Error(
          "Incomplete or oversized key at byte " + (base + i) + ". Try Raw.",
        );
      }
      key = parse(decoder.decode(buf.subarray(i, end)), base + i);
      i = ws(buf, end);
      if (i < buf.length && buf[i] !== COLON)
        throw new Error("Missing colon at byte " + (base + i) + ".");
      i = ws(buf, i + 1);
      if (i >= buf.length && !last && children.length) {
        i = position;
        return more();
      }
    }
    const child = node(buf, i, base, last, key);
    // Retry an array item on the next page if this window cut its record short.
    if (child.end === undefined && root.type === "array" && children.length)
      return more();
    children.push(child);
    index++;
    if (child.end === undefined) {
      page.next = { container: root, at: child.start, index, skip: true };
      return page;
    }
    if (!validated)
      parse(decoder.decode(buf.subarray(i, child.end - base)), base + i);
    i = ws(buf, child.end - base);
    if (buf[i] === endChar) return page;
    if (i === buf.length && !last) {
      page.next = { container: root, at: child.start, index, skip: true };
      return page;
    }
    if (buf[i] !== COMMA)
      throw new Error("Expected a comma at byte " + (base + i) + ".");
    i = ws(buf, i + 1);
    if (buf[i] === endChar)
      throw new Error("Unexpected trailing comma at byte " + (base + i) + ".");
  }
  if (!last) return more();
  throw new Error("Unexpected end of JSON.");
}

export async function recordsPage(
  file: Reader,
  cursor?: Cursor,
): Promise<DataPage> {
  const base = cursor?.at ?? 0;
  const buf = await windowAt(file, base);
  const last = base + buf.length === file.size;
  const root: Node = { type: "array", key: "records", start: 0, value: "" };
  const children: Node[] = [];
  let i = ws(
      buf,
      base === 0 && buf[0] === 239 && buf[1] === 187 && buf[2] === 191 ? 3 : 0,
    ),
    index = cursor?.index ?? 0;
  while (i < buf.length && children.length < ROWS) {
    const lf = buf.indexOf(LF, i);
    if (lf === -1 && !last) {
      if (children.length) break;
      throw new Error(
        "This record exceeds 256 KiB. Use Raw to read it in pages.",
      );
    }
    const end = lf === -1 ? buf.length : lf;
    parse(decoder.decode(buf.subarray(i, end)), base + i);
    children.push(node(buf, i, base, true, index++));
    i = ws(buf, end + 1);
  }
  const next = last && i >= buf.length ? undefined : { at: base + i, index };
  if (!cursor && !next) root.count = children.length;
  return { kind: "data", root, children, next };
}
