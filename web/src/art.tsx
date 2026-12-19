// All of the artwork uses whole units so the pixel edges stay clean when scaled.
function Insert({ id }: { id: string }) {
  if (id === "photos" || id === "camera" || id === "travel")
    return (
      <>
        <path fill="#403440" d="M12 1h15v14H12z" />
        <path fill="#fffdf5" d="M13 2h13v11H13z" />
        <path fill="#93c9f8" d="M14 3h11v8H14z" />
        <path fill="#ffed96" d="M16 4h2v2h-2z" />
        <path fill="#649e78" d="M14 10V8h2V7h2v1h2V6h1V5h2v1h1v1h1v3z" />
      </>
    );
  if (id === "music")
    return (
      <>
        <path fill="#302b37" d="M15 1h8v1h2v2h2v2h1v6H10V6h1V4h2V2h2z" />
        <path
          fill="#565367"
          d="M16 2h3v3h-2v1h-2v2h-3V6h1V5h1V4h2zM23 3h1v1h1v1h-1V4h-1z"
        />
        <path fill="#ffdc7f" d="M18 5h4v1h1v4h-7V7h1V6h1z" />
        <path fill="#4a373a" d="M19 7h1v1h-1z" />
      </>
    );
  if (id === "projects" || id === "design")
    return (
      <>
        <path fill="#49382a" d="M16 1h10v13H15V2h1z" />
        <path fill="#fffbea" d="M16 3h1V2h8v10h-9z" />
        <path fill="#ff9d59" d="M17 3h7v1h-7z" />
        <path fill="#895d4d" d="M18 5h1v1h-1zm3 0h3v1h-3z" />
        <path
          fill="#413432"
          d="M9 10V6h1V5h1V4h1V3h1V2h1V1h3v3h-1v1h-1v1h-1v1h-1v1h-1v2z"
        />
        <path fill="#ffb047" d="M10 8V6h1V5h1V4h1V3h2v1h-1v1h-1v1h-1v1h-1v1z" />
        <path fill="#fa857b" d="M14 2h2v2h-2z" />
      </>
    );
  return (
    <>
      <path fill="#433837" d="M12 1h11v1h1v1h1v1h1v8H12z" />
      <path fill="#fffdf1" d="M13 2h9v3h3v7H13z" />
      <path fill="#8997a6" d="M15 4h5v1h-5zm0 2h8v1h-8z" />
    </>
  );
}
function Stamp({ id }: { id: string }) {
  if (id === "music")
    return (
      <path d="M16 13h3v-1h2v7h-1v1h-3v-2h1v-1h2v-3h-2v1h-3v5h-1v1h-3v-2h1v-1h2v-5z" />
    );
  if (id === "photos" || id === "camera" || id === "travel")
    return (
      <path
        fillRule="evenodd"
        d="M11 13h10v7H11zm1 1v4h1v-1h1v-1h1v1h1v1h1v-2h1v-1h1v1h1v-2zm1 1h1v1h-1z"
      />
    );
  if (id === "projects" || id === "design")
    return (
      <path d="M13 14h1v1h-1v1h-1v1h1v1h1v1h-1v-1h-1v-1h-1v-1h1v-1h1zm6 0h-1v1h1v1h1v1h-1v1h-1v1h1v-1h1v-1h1v-1h-1v-1h-1zM16 13h1v3h-1v4h-1v-4h1z" />
    );
  return (
    <path
      fillRule="evenodd"
      d="M13 12h5v1h1v1h1v7h-7zm1 1v7h5v-5h-2v-2zm1 3h3v1h-3zm0 2h3v1h-3z"
    />
  );
}
export function FolderArt({
  id,
  color = "amber",
}: {
  id?: string;
  color?: string;
}) {
  return (
    <svg
      viewBox="0 0 32 26"
      className={"folder-art " + color}
      aria-hidden="true"
      shapeRendering="crispEdges"
    >
      <path fill="var(--art-edge)" d="M3 3h9v1h1v1h15v1h1v6H2V4h1z" />
      <path fill="var(--art-shade)" d="M3 4h9v1h1v1h15v6H3z" />
      <path fill="var(--art-lit)" d="M3 4h8v1H3z" />
      <g className="folder-insert">
        <Insert id={id ?? ""} />
      </g>
      <path
        fill="var(--art-edge)"
        d="M1 7h11v1h2v1h3V8h13v1h1v6h-1v8h-1v1H3v-1H2v-8H1z"
      />
      <path fill="var(--art-base)" d="M2 8h10v1h2v1h3V9h13v6h-1v8H3v-8H2z" />
      <path
        fill="var(--art-lit)"
        d="M2 8h10v1H2zm10 1h2v1h-2zm2 1h3v1h-3zm3-1h13v1H17zM3 10h1v4H3zm1 5h1v3H4z"
      />
      <path
        fill="var(--art-shade)"
        d="M3 21h2v1h22v-1h1v-7h1v-4h1v5h-1v8H3zM6 20h1v1H6zm2 1h1v1H8zm18-1h1v1h-1zm-2 1h1v1h-1z"
      />
      {id && (
        <g fill="var(--art-mark)">
          <Stamp id={id} />
        </g>
      )}
    </svg>
  );
}

export function MiniFolder({ color }: { color?: string }) {
  return (
    <svg
      viewBox="0 0 18 16"
      className={"pin " + color}
      aria-hidden="true"
      shapeRendering="crispEdges"
    >
      <path fill="var(--art-edge)" d="M2 2h5v1h1v1h8v1h1v9H1V3h1z" />
      <path fill="var(--art-base)" d="M2 3h5v1h1v1h8v8H2z" />
      <path fill="var(--art-lit)" d="M2 6h14v1H2z" />
      <path fill="var(--art-shade)" d="M2 12h14v1H2z" />
    </svg>
  );
}

export function NappingCat() {
  return (
    <svg
      className="cat"
      aria-hidden="true"
      viewBox="0 0 40 19"
      shapeRendering="crispEdges"
    >
      <path
        fill="var(--cat-edge)"
        d="M5 18v-1H3v-2H2V8h1V6h2v1h1v1h2V7h3V6h2v3h2V8h2V7h7v1h3v1h2v2h1v3h-1v1h3v-1h1v-3h1v-1h2v1h1v4h-1v1h-1v1h-3v1z"
      />
      <path
        fill="var(--cat)"
        d="M4 7h1v1h1v1h4V8h2v5h1v3h-2v1H5v-1H4v-1H3V9h1zM14 10h2V9h2V8h6v1h3v1h1v1h1v3h-1v2h-3v1H14v-2h1v-3h-1zm14 6h4v-1h2v-4h2v4h-1v1h-3v1h-4z"
      />
      <path
        fill="#a898b8"
        d="M4 8h1v2H4zm7 1h1v1h-1zm7-1h5v1h-5zm-2 1h2v1h-2z"
        opacity=".6"
      />
      <path
        fill="#fff1d7"
        d="M4 12h3v1H4zm5 0h3v1H9zm-1 4h3v1H8zm5 0h2v1h-2z"
      />
      <path fill="#ff996d" d="M7 14h2v1H7z" />
      <path
        fill="currentColor"
        d="M18 2h3v2h-1V3h-2zm1 2h1v1h-1zm-1 1h3v1h-3zM24 0h5v2h-1V1h-4zm3 2h1v1h-1zm-1 1h1v1h-1zm-1 1h1v1h-1zm-1 1h5v1h-5z"
      />
    </svg>
  );
}

export function Starred({ size = 16 }: { size?: number }) {
  return (
    <svg
      viewBox="0 0 16 16"
      aria-hidden="true"
      width={size}
      height={size}
      shapeRendering="crispEdges"
    >
      <path
        fill="#985615"
        d="M7 1h2v2h1v2h5v3h-1v1h-1v1h-1v2h1v3h-3v-1H9v-1H7v1H6v1H3v-3h1v-2H3V9H2V8H1V5h5V3h1z"
      />
      <path
        fill="#ffbf3d"
        d="M7 3h2v2h1v1h4v2h-1v1h-1v1h-1v2h1v2h-2v-1H9v-1H7v1H6v1H4v-2h1v-2H4V9H3V8H2V6h4V5h1z"
      />
      <path fill="#ffed9a" d="M3 6h4v1H3zm4-1h1v1H7z" />
    </svg>
  );
}
