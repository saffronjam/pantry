import { useDelayed } from "../loading";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Search,
  ArrowBarLeft,
  ArrowBarRight,
} from "pixelarticons/react";
import { ext, formatSize, languages, type Entry } from "../files";
import {
  type Reader,
  Remote,
  branch,
  inspectors,
  HEX_PAGE,
  TEXT_PAGE,
  type Cursor,
  type DataPage,
  type GridPage,
  type Node,
  type Inspector,
  type Mode,
  type Request,
  type Reply,
} from "./types";

type Frame = { node?: Node; steps: Cursor[]; snapshot?: DataPage };
type View = { mode: Mode; frames: Frame[]; page: number };

function usePage(request: Request, requested: View) {
  // Scans are opt-in. Remember the resulting offset for subsequent Tree/Table switches.
  const scans = useRef(new Map<number, number>());
  const [state, setState] = useState<{
    request: Request;
    view: View;
    reply: Reply;
  }>();
  useEffect(() => {
    const worker = new Worker("/inspector-worker.js", { type: "module" });
    worker.onmessage = ({ data }: MessageEvent<Reply>) => {
      if (
        request.cursor?.skip &&
        "page" in data &&
        data.page.kind !== "text" &&
        data.page.resumeAt !== undefined
      ) {
        scans.current.set(request.cursor.at, data.page.resumeAt);
      }
      setState({ request, view: requested, reply: data });
      if (!("progress" in data)) worker.terminate();
    };
    worker.onerror = () => {
      setState({
        request,
        view: requested,
        reply: { error: "Could not start the preview reader." },
      });
      worker.terminate();
    };
    const cursor = request.cursor;
    worker.postMessage(
      cursor?.skip
        ? {
            ...request,
            cursor: { ...cursor, resumeAt: scans.current.get(cursor.at) },
          }
        : request,
    );
    return () => worker.terminate();
  }, [request, requested]);
  const pending = request !== state?.request;
  const slow = useDelayed(pending ? request : undefined);
  const retain =
    pending &&
    (!slow || !request.cursor?.skip) &&
    state?.request.file === request.file &&
    "page" in state.reply;
  return {
    view: retain ? state.view : requested,
    reply: !pending || retain ? state?.reply : undefined,
    slow,
    pending,
  };
}

function segment(key: Node["key"]) {
  return typeof key === "number"
    ? "[" + key + "]"
    : /^[a-zA-Z_$][\w$]*$/.test(key)
      ? "." + key
      : "[" + JSON.stringify(key) + "]";
}
function summary(node: Node) {
  if (!branch(node)) return node.value;
  const array = node.type === "array";
  if (node.count === undefined) return array ? "[ … ]" : "{ … }";
  const label = array ? "item" : "key";
  return (
    (array ? "[ " : "{ ") +
    node.count.toLocaleString() +
    " " +
    label +
    (node.count !== 1 ? "s" : "") +
    (array ? " ]" : " }")
  );
}
type Line = { node: Node; depth: number; path: string; expanded: boolean };
function Tree({
  frames,
  data,
  filter,
  file,
  jump,
  expand,
  copy,
}: {
  frames: Frame[];
  data: DataPage;
  filter: string;
  file: Reader;
  jump: (depth: number) => void;
  expand: (depth: number, node: Node) => void;
  copy: (s: string, label: string) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [collapsed, setCollapsed] = useState(false);
  const lines: Line[] = [];
  const root = frames[0].snapshot?.root ?? data.root;
  lines.push({ node: root, depth: 0, path: "$", expanded: !collapsed });
  let active = 0;
  const visit = (depth: number, path: string) => {
    const page = frames[depth].snapshot ?? data;
    for (const node of page.children) {
      const expanded = frames[depth + 1]?.node?.start === node.start;
      if (
        filter &&
        !expanded &&
        (depth !== frames.length - 1 ||
          !(node.key + " " + summary(node)).toLowerCase().includes(filter))
      )
        continue;
      const next = path + segment(node.key);
      lines.push({ node, depth: depth + 1, path: next, expanded });
      if (expanded) {
        active = lines.length - 1;
        visit(depth + 1, next);
      }
    }
  };
  if (!collapsed) visit(0, "$");
  const virtual = useVirtualizer({
    count: lines.length,
    getScrollElement: () => ref.current,
    estimateSize: () => 36,
    overscan: 6,
  });
  useEffect(() => {
    virtual.scrollToIndex(active, { align: "start" });
  }, [virtual, active, filter, data]);
  return (
    <div ref={ref} className="tree-scroll">
      <div style={{ height: virtual.getTotalSize(), position: "relative" }}>
        {virtual.getVirtualItems().map(({ index, start }) => {
          const { node, depth, path, expanded } = lines[index];
          const open = branch(node);
          const Arrow = expanded ? ChevronDown : ChevronRight;
          const label =
            depth === 0
              ? "root"
              : typeof node.key === "number"
                ? "[" + node.key + "]"
                : node.key || '""';
          const content = (
            <>
              {open ? (
                <Arrow width={18} height={18} />
              ) : (
                <span className="twig" />
              )}
              <span className="node-key">{label}</span>
              {!open && <span className="separator">:</span>}
              <span className={"node-value " + node.type} title={summary(node)}>
                {summary(node)}
              </span>
            </>
          );
          return (
            <div
              key={path + "-" + node.start}
              className={"tree-line" + (expanded && open ? " unfolded" : "")}
              style={{
                transform: "translateY(" + start + "px)",
                paddingLeft: 14 + Math.min(depth, 6) * 17,
              }}
            >
              {open ? (
                <button
                  className="node"
                  aria-expanded={expanded}
                  onClick={() => {
                    if (depth === 0) {
                      setCollapsed(!collapsed);
                      if (frames.length > 1) jump(0);
                    } else if (expanded) jump(depth - 1);
                    else expand(depth, node);
                  }}
                >
                  {content}
                </button>
              ) : (
                <div className="node">{content}</div>
              )}
              <button
                className="line-action"
                aria-label={"Copy path " + path}
                title={"Copy " + path}
                onClick={() => copy(path, "Path")}
              >
                $
              </button>
              {node.end !== undefined && (
                <button
                  className="line-action"
                  aria-label={"Copy value " + path}
                  title="Copy JSON value"
                  onClick={async () =>
                    copy(await file.slice(node.start, node.end).text(), "Value")
                  }
                >
                  <Copy width={17} height={17} />
                </button>
              )}
            </div>
          );
        })}
      </div>
      {filter && lines.length === frames.length && (
        <p className="page-note">No matches on this page.</p>
      )}
    </div>
  );
}

function Table({
  data,
  filter,
  index,
}: {
  data: GridPage;
  filter: string;
  index: number;
}) {
  const [sort, setSort] = useState<{ col: number; direction: number }>();
  const rows = data.rows
    .map((row, i) => ({ row, i }))
    .filter(
      ({ row }) =>
        row.some((value) => value.toLowerCase().includes(filter)) || !filter,
    );
  if (sort) {
    const collator = new Intl.Collator(undefined, { numeric: true });
    rows.sort(
      (a, b) =>
        sort.direction *
        collator.compare(a.row[sort.col] ?? "", b.row[sort.col] ?? ""),
    );
  }
  return (
    <div className="table-scroll">
      <table>
        <thead>
          <tr>
            <th>#</th>
            {data.headers.map((name, i) => (
              <th
                key={i}
                aria-sort={
                  sort?.col === i
                    ? sort.direction === 1
                      ? "ascending"
                      : "descending"
                    : "none"
                }
              >
                <button
                  title="Sort this page"
                  onClick={() =>
                    setSort({
                      col: i,
                      direction: sort?.col === i ? -sort.direction : 1,
                    })
                  }
                >
                  {name}{" "}
                  <span>
                    {sort?.col === i ? (sort.direction === 1 ? "↑" : "↓") : "↕"}
                  </span>
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ row, i }) => (
            <tr key={i}>
              <th>{index + i + 1}</th>
              {data.headers.map((_, j) => (
                <td key={j} title={row[j]}>
                  {row[j]}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {!rows.length && (
        <p className="page-note">
          {filter ? "No matches on this page." : "No rows to display."}
        </p>
      )}
    </div>
  );
}

export function InspectorBar<M extends string>({
  name,
  options,
  mode,
  onChange,
  children,
  wrap,
  onWrap,
}: {
  name: string;
  options: M[];
  mode: M;
  onChange: (mode: M) => void;
  children?: ReactNode;
  wrap?: boolean;
  onWrap?: (wrap: boolean) => void;
}) {
  return (
    <div className="inspect-bar">
      <div className="modes" role="group" aria-label="Preview mode">
        {options.map((m) => (
          <button
            type="button"
            key={m}
            aria-pressed={mode === m}
            onClick={() => onChange(m)}
          >
            {m}
          </button>
        ))}
      </div>
      <span className="file-format">{ext(name).toUpperCase()}</span>
      {children}
      {onWrap && (
        <button
          type="button"
          className="wrap-toggle"
          aria-pressed={wrap}
          onClick={() => onWrap(!wrap)}
        >
          Wrap lines
        </button>
      )}
    </div>
  );
}

export function InspectorPanel({
  item,
  inspector,
  onProtected,
  revealed: raw,
}: {
  item: Entry;
  inspector: Inspector;
  onProtected?: () => void;
  // The protected preview owns the toolbar and only mounts this reader on reveal.
  revealed?: { wrap: boolean };
}) {
  const revealed = raw !== undefined;
  const modes = inspectors[inspector];
  const first =
    inspector === "source" && (revealed || !languages[ext(item.name)])
      ? "Text"
      : modes[0];
  const [requested, setView] = useState<View>({
    mode: first,
    frames: [{ steps: [] }],
    page: 0,
  });
  const file = useMemo(
    () => new Remote(item.src!, item.size),
    [item.src, item.size],
  );
  const request = useMemo(() => {
    const frame = requested.frames.at(-1)!;
    return {
      file,
      name: item.name,
      inspector,
      revealed,
      mode: requested.mode,
      page: requested.page,
      node: frame.node,
      cursor: frame.steps.at(-1),
    };
  }, [file, item.name, inspector, requested, revealed]);
  const { reply, view, slow, pending } = usePage(request, requested);
  useEffect(() => {
    if (reply && "protected" in reply) onProtected?.();
  }, [reply, onProtected]);
  const { mode, frames, page } = view;
  const frame = frames.at(-1)!;
  const cursor = frame.steps.at(-1);
  const data = reply && "page" in reply ? reply.page : undefined;
  const [filter, setFilter] = useState("");
  const [wrap, setWrap] = useState(mode !== "Code" && mode !== "Hex");
  const [message, setMessage] = useState("");
  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(""), 1800);
    return () => clearTimeout(timer);
  }, [message]);
  async function copy(value: string, label: string) {
    try {
      await navigator.clipboard.writeText(value);
      setMessage(label + " copied");
    } catch {
      setMessage("Clipboard unavailable");
    }
  }
  function change(update: Partial<View>) {
    setFilter("");
    setView({ ...view, ...update });
  }
  function jump(depth: number) {
    const target = frames[depth];
    change({
      frames: [...frames.slice(0, depth), { ...target, snapshot: undefined }],
      mode: "Tree",
    });
  }
  function expand(depth: number, node: Node) {
    if (data?.kind !== "data") return;
    const parent = frames[depth - 1];
    change({
      frames: [
        ...frames.slice(0, depth - 1),
        { ...parent, snapshot: parent.snapshot ?? data },
        { node, steps: [] },
      ],
    });
  }
  function steps(next: Cursor[]) {
    change({ frames: [...frames.slice(0, -1), { ...frame, steps: next }] });
  }
  const previous = () => steps(frame.steps.slice(0, -1));
  const current =
    frame.node ??
    cursor?.container ??
    (data?.kind === "data" ? data.root : undefined);
  const options: Mode[] =
    inspector === "json" && (current?.type === "array" || mode === "Table")
      ? ["Tree", "Table", "Raw"]
      : inspector === "records" && current?.type === "object"
        ? ["Tree", "Raw"]
        : inspector === "source"
          ? [first]
          : modes;
  const structured = mode === "Tree" || mode === "Table";
  const index = cursor?.index ?? 0;
  const count =
    data?.kind === "data"
      ? data.children.length
      : data?.kind === "grid"
        ? data.rows.length
        : 0;
  const pages = Math.max(
    1,
    Math.ceil(file.size / (mode === "Hex" ? HEX_PAGE : TEXT_PAGE)),
  );
  const search = filter.toLowerCase().trim();
  const path =
    "$" +
    frames
      .slice(1)
      .map((f) => segment(f.node!.key))
      .join("");
  return (
    <section className="inspector" aria-busy={pending}>
      {slow && data && (
        <span className="pending-note" role="status">
          Reading preview…
        </span>
      )}
      {!revealed && (
        <InspectorBar
          name={item.name}
          options={options}
          mode={mode}
          onChange={(mode) => change({ mode, page: 0 })}
          wrap={wrap}
          onWrap={structured || mode === "Hex" ? undefined : setWrap}
        >
          {structured && (
            <label className="filter-page">
              <Search width={16} height={16} />
              <input
                aria-label="Filter page"
                type="search"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder="Filter page"
              />
            </label>
          )}
        </InspectorBar>
      )}
      {structured && inspector !== "csv" && (
        <div className="tree-breadcrumb">
          <div>
            <button onClick={() => jump(0)}>$</button>
            {frames.slice(1).map((f, i) => (
              <button key={i} onClick={() => jump(i + 1)}>
                {segment(f.node!.key)}
              </button>
            ))}
          </div>
          <button
            onClick={() => copy(path, "Path")}
            aria-label="Copy current path"
          >
            <Copy width={15} height={15} />
            Copy path
          </button>
        </div>
      )}
      {message && (
        <div role="status" className="copy-result">
          {message}
        </div>
      )}
      {data?.kind === "data" ? (
        <Tree
          frames={frames}
          data={data}
          file={file}
          filter={search}
          jump={jump}
          expand={expand}
          copy={copy}
        />
      ) : data?.kind === "grid" ? (
        <Table data={data} index={index} filter={search} />
      ) : data?.kind === "text" ? (
        <div className="code-frame">
          <pre className={"syntax" + ((raw?.wrap ?? wrap) ? " wrap" : "")}>
            {data.html ? (
              <code dangerouslySetInnerHTML={{ __html: data.html }} />
            ) : (
              <code>{data.text}</code>
            )}
          </pre>
          {!file.size && <p>Empty file</p>}
        </div>
      ) : (
        <div className="reader-message" role="status">
          {reply && "error" in reply ? (
            <>
              <p>{reply.error}</p>
              {options.includes("Raw") && mode !== "Raw" && (
                <button onClick={() => change({ mode: "Raw", page: 0 })}>
                  View raw source
                </button>
              )}
            </>
          ) : cursor?.skip && structured && (slow || reply) ? (
            <>
              <p>
                Scanning for the next field…{" "}
                {reply && "progress" in reply
                  ? Math.round(reply.progress * 100) + "%"
                  : ""}
              </p>
              <button onClick={previous}>Cancel scan</button>
            </>
          ) : (
            slow && <p>Reading preview…</p>
          )}
          {frame.steps.length > 0 && reply && "error" in reply && (
            <button onClick={previous}>Previous page</button>
          )}
        </div>
      )}
      {data && (
        <div className="page-controls">
          {data.kind === "text" ? (
            <>
              <span>
                {formatSize(data.start)} – {formatSize(data.end)} of{" "}
                {formatSize(file.size)}
              </span>
              {mode !== "Tail" && pages > 1 && (
                <div>
                  <button
                    aria-label="First page"
                    onClick={() => change({ page: 0 })}
                    disabled={!page}
                  >
                    <ArrowBarLeft />
                  </button>
                  <button
                    aria-label="Previous page"
                    disabled={!page}
                    onClick={() => change({ page: page - 1 })}
                  >
                    <ChevronLeft />
                  </button>
                  <form
                    key={page}
                    onSubmit={(e) => {
                      e.preventDefault();
                      const n = Number(
                        new FormData(e.currentTarget).get("page"),
                      );
                      if (Number.isInteger(n) && n >= 1 && n <= pages)
                        change({ page: n - 1 });
                    }}
                  >
                    <input
                      aria-label="Page number"
                      name="page"
                      inputMode="numeric"
                      defaultValue={page + 1}
                      size={String(pages).length + 1}
                    />{" "}
                    / {pages.toLocaleString()}
                  </form>
                  <button
                    aria-label="Next page"
                    disabled={page + 1 >= pages}
                    onClick={() => change({ page: page + 1 })}
                  >
                    <ChevronRight />
                  </button>
                  <button
                    aria-label="Last page"
                    onClick={() => change({ page: pages - 1 })}
                    disabled={page + 1 >= pages}
                  >
                    <ArrowBarRight />
                  </button>
                </div>
              )}
            </>
          ) : (
            <>
              <span>
                {count
                  ? (index + 1).toLocaleString() +
                    "–" +
                    (index + count).toLocaleString() +
                    (current?.count !== undefined
                      ? " of " + current.count.toLocaleString()
                      : "")
                  : data.kind === "data" && !branch(data.root)
                    ? "Single value"
                    : "End of data"}{" "}
                {count
                  ? data.kind === "grid"
                    ? "rows"
                    : current?.type === "object"
                      ? "keys"
                      : "items"
                  : ""}
              </span>
              {(cursor || data.next) && (
                <div>
                  <button
                    disabled={!cursor}
                    aria-label="Previous page"
                    onClick={previous}
                  >
                    <ChevronLeft />
                  </button>
                  <button
                    disabled={!data.next}
                    aria-label={
                      data.next?.skip ? "Scan for next fields" : "Next page"
                    }
                    onClick={() =>
                      data.next && steps([...frame.steps, data.next])
                    }
                  >
                    {data.next?.skip ? "Scan for next fields" : "Next"}
                    <ChevronRight />
                  </button>
                </div>
              )}
            </>
          )}
          {"note" in data && data.note && <span>{data.note}</span>}
        </div>
      )}
    </section>
  );
}
