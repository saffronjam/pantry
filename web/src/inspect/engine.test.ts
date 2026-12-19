import { expect, test, spyOn } from "bun:test";
import { inspect } from "./engine";
import { jsonPage, recordsPage } from "./json";
import { WINDOW, ROWS, TEXT_PAGE, HEX_PAGE, type Request } from "./types";

test("large JSON opens a bounded window, then navigates directly to a nested array", async () => {
  const row = JSON.stringify({ name: "🫙", str: 'a\\",}]', items: [1, null] });
  const file = new Blob([
    '{"meta":"ä","rows":[',
    (row + ",").repeat(20000),
    row,
    '],"end":true}',
  ]);
  const reads = spyOn(file, "slice");
  const root = await jsonPage(file);
  expect(reads.mock.calls).toEqual([[0, WINDOW]]);
  expect(root.children.map((n) => n.key)).toEqual(["meta", "rows"]);
  expect(root.next?.skip).toBe(true);
  const array = root.children[1];
  const first = await jsonPage(file, array);
  expect(first.children.length).toBe(ROWS);
  const second = await jsonPage(file, array, first.next);
  expect(second.children[0].key).toBe(100);
  const record = await jsonPage(file, second.children[0]);
  expect(record.children.map((n) => n.key)).toEqual(["name", "str", "items"]);
  expect(record.children[2].count).toBe(2);
  expect(
    reads.mock.calls.every(([start, end]) => end! - start! <= WINDOW),
  ).toBe(true);
  expect(reads.mock.calls.length).toBe(4);
  const tail = await jsonPage(file, undefined, root.next);
  expect(tail.children[0].value).toBe("true");
  reads.mockClear();
  await jsonPage(file, undefined, { ...root.next!, resumeAt: tail.resumeAt });
  expect(reads.mock.calls.length).toBe(1);
});
test("escaped delimiters, numbers, empty objects and UTF-8 byte ranges", async () => {
  const file = new Blob([
    '\uFEFF { "😀": [1,{},null,"a,]"], "empty": {}, "num": 9007199254740993 }',
  ]);
  const data = await jsonPage(file);
  expect(data.root.count).toBe(3);
  expect(data.children[1].count).toBe(0);
  expect(data.children[2].value).toBe("9007199254740993");
  const arr = await jsonPage(file, data.children[0]);
  expect(arr.children[3].value).toBe('"a,]"');
  const { start, end } = arr.children[1];
  expect(await file.slice(start, end).text()).toBe("{}");
});
test("a quoted value split at an escape can be skipped without losing the next key", async () => {
  const file = new Blob([
    '{"msg":"',
    "x".repeat(WINDOW - 2),
    '\\"},]","ok":42}',
  ]);
  const first = await jsonPage(file);
  const second = await jsonPage(file, undefined, first.next);
  expect(second.children.map((n) => n.key)).toEqual(["ok"]);
});
test("large array items cut by the window are retried on the next page", async () => {
  const file = new Blob([
    JSON.stringify([
      { text: "a".repeat(150000) },
      { text: "b".repeat(150000) },
    ]),
  ]);
  const first = await jsonPage(file);
  expect(first.children.length).toBe(1);
  const second = await jsonPage(file, undefined, first.next);
  expect(second.children[0].key).toBe(1);
  expect(second.children[0].end).toBe(file.size - 1);
});
test("incomplete or invalid JSON offers a raw view", async () => {
  await expect(jsonPage(new Blob(['{\n"oops":]']))).rejects.toThrow("Raw");
});
test("JSON Lines handles CRLF, a BOM, blank lines and nested objects", async () => {
  const file = new Blob(['\uFEFF{"a":[1,2]}\r\n\r\n{"a":[3]}']);
  const page = await recordsPage(file);
  expect(page.children.length).toBe(2);
  expect((await jsonPage(file, page.children[0])).children[0].count).toBe(2);
  const table = await inspect({
    file,
    name: "rows.jsonl",
    inspector: "records",
    mode: "Table",
  });
  expect(table.kind === "grid" && table.rows).toEqual([
    ["[2 items]"],
    ["[1 items]"],
  ]);
});
test("quoted CSV retains headers and byte position through UTF-8 and embedded newlines", async () => {
  const file = new Blob([
    "\uFEFFname,count\r\n",
    '"å,ä\nö",3\r\n'.repeat(100),
    "end,4",
  ]);
  const request: Request = {
    file,
    inspector: "csv",
    mode: "Table",
    name: "test.csv",
  };
  const first = await inspect(request);
  if (first.kind !== "grid") throw new Error("Missing table");
  expect(first.rows.length).toBe(100);
  expect(first.rows[0][0]).toBe("å,ä\nö");
  const second = await inspect({ ...request, cursor: first.next });
  expect(second.kind === "grid" && second.headers).toEqual(["name", "count"]);
  expect(second.kind === "grid" && second.rows).toEqual([["end", "4"]]);
});
test("TSV works and oversized CSV records fall back to Raw", async () => {
  const req: Request = {
    file: new Blob(["x\ty\n1\t2"]),
    name: "test.tsv",
    inspector: "csv",
    mode: "Table",
  };
  const page = await inspect(req);
  expect(page.kind === "grid" && page.rows).toEqual([["1", "2"]]);
  await expect(
    inspect({ ...req, file: new Blob(["x".repeat(WINDOW + 1)]) }),
  ).rejects.toThrow("Raw");
});
test("paged source preserves UTF-8 across boundaries, and tail and hex only show slices", async () => {
  const text = "a".repeat(TEXT_PAGE - 1) + "🫙end";
  const req: Request = {
    file: new Blob([text]),
    name: "example.log",
    inspector: "log",
    mode: "Raw",
  };
  const first = await inspect(req),
    second = await inspect({ ...req, page: 1 });
  expect(
    first.kind === "text" && second.kind === "text" && first.text + second.text,
  ).toBe(text);
  const tail = await inspect({ ...req, mode: "Tail" });
  expect(tail.kind === "text" && tail.end - tail.start).toBe(TEXT_PAGE);
  const binary = await inspect({ ...req, mode: "Hex", page: 1 });
  expect(binary.kind === "text" && binary.start).toBe(HEX_PAGE);
});
