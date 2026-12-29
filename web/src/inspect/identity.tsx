import { useEffect, useState } from "react";
import { Copy, Check, Key, Shield, Lock } from "pixelarticons/react";
import { api, describe } from "../api";
import type { Entry } from "../files";
import { Loading } from "../loading";
import { InspectorBar, InspectorPanel } from "./panel";

type Block = {
  kind?: "age";
  title: string;
  fields: [string, string][];
  from?: number;
  until?: number;
  names?: string[];
};
type Summary = { blocks: Block[]; binary: boolean; limited: boolean };

function Fingerprint({ value }: { value: string }) {
  const [message, setMessage] = useState("");
  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(""), 1800);
    return () => clearTimeout(timer);
  }, [message]);
  return (
    <div className="fingerprint">
      <code>{value}</code>
      <button
        className="tool shrink-0"
        type="button"
        aria-label="Copy fingerprint"
        title="Copy fingerprint"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            setMessage("Copied");
          } catch {
            setMessage("Clipboard unavailable");
          }
        }}
      >
        {message === "Copied" ? (
          <Check width={17} height={17} />
        ) : (
          <Copy width={17} height={17} />
        )}
      </button>
      {message && (
        <span className="copy-result" role="status">
          {message}
        </span>
      )}
    </div>
  );
}

function Details({ block }: { block: Block }) {
  const { title, from, until, names, fields } = block;
  const certificate = from !== undefined && until !== undefined;
  const expired = certificate && Date.now() / 1000 > until;
  const Icon =
    block.kind === "age"
      ? Lock
      : certificate || title.includes("request")
        ? Shield
        : Key;
  return (
    <article className="identity-block">
      <header>
        <Icon width={24} height={24} />
        <h2>{title}</h2>
        {expired && <span className="identity-date">Expired</span>}
      </header>
      <dl>
        {fields.map(([name, value]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>
              {name === "SHA-256" || name === "Public fingerprint" ? (
                <Fingerprint value={value} />
              ) : (
                value || "—"
              )}
            </dd>
          </div>
        ))}
        {certificate && (
          <div>
            <dt>Validity (UTC)</dt>
            <dd>
              {date(from)} – {date(until)}
            </dd>
          </div>
        )}
        {!!names?.length && (
          <div>
            <dt>Alternative names</dt>
            <dd className="identity-names">
              {names.map((name, i) => (
                <code key={i}>{name}</code>
              ))}
            </dd>
          </div>
        )}
      </dl>
    </article>
  );
}
function date(seconds: number) {
  return new Date(seconds * 1000).toISOString().slice(0, 19).replace("T", " ");
}

export function IdentityPreview({ item }: { item: Entry }) {
  const [info, setInfo] = useState<Summary>();
  const [error, setError] = useState("");
  const [revealed, setRevealed] = useState(false);
  const [wrap, setWrap] = useState(true);
  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({ path: item.id, version: item.version });
    void api<Summary>("inspect?" + query, undefined, controller.signal)
      .then(setInfo)
      .catch((e) => {
        if (!controller.signal.aborted) setError(describe(e));
      });
    const hide = () => {
      if (document.hidden) setRevealed(false);
    };
    document.addEventListener("visibilitychange", hide);
    return () => {
      controller.abort();
      document.removeEventListener("visibilitychange", hide);
    };
  }, [item.id, item.version]);
  if (error) return <p role="alert">{error}</p>;
  if (!info) return <Loading>Reading details…</Loading>;
  const blocks = info.blocks;
  const classified = blocks.length > 0;
  const certificates =
    classified &&
    !info.limited &&
    blocks.every((block) => block.from !== undefined);
  const rawMode = certificates ? (info.binary ? "Hex" : "PEM") : "Reveal";
  return (
    <section className="inspector identity-preview">
      <InspectorBar
        name={item.name}
        options={["Details", rawMode]}
        mode={revealed ? rawMode : "Details"}
        onChange={(mode) =>
          setRevealed(mode !== "Details" && (certificates || !revealed))
        }
        wrap={wrap}
        onWrap={revealed && !info.binary ? setWrap : undefined}
      />
      {revealed ? (
        <InspectorPanel
          item={item}
          inspector={info.binary ? "binary" : "source"}
          revealed={{ wrap }}
        />
      ) : (
        <div className="identity-scroll">
          {classified ? (
            blocks.map((block, i) => <Details key={i} block={block} />)
          ) : (
            <div className="identity-empty">
              <Lock width={42} height={42} />
              <h2>Protected preview</h2>
              <p>Reveal only when your screen is private.</p>
            </div>
          )}
          {info.limited && (
            <p className="muted text-center">
              Details are limited to 256 KiB and 16 entries.
            </p>
          )}
        </div>
      )}
    </section>
  );
}
