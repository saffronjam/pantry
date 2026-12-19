import { useEffect, useRef, useState } from "react";
import {
  getDocument,
  GlobalWorkerOptions,
  type PDFDocumentProxy,
} from "pdfjs-dist";
import type { Entry } from "./files";
GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
export default function Pdf({ item }: { item: Entry }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [doc, setDoc] = useState<PDFDocumentProxy>();
  const [page, setPage] = useState(1);
  const [error, setError] = useState(false);
  useEffect(() => {
    const task = getDocument({
      url: item.src,
      disableAutoFetch: true,
      disableStream: true,
      rangeChunkSize: 65536,
      maxImageSize: 24000000,
    });
    task.promise.then(setDoc).catch(() => setError(true));
    return () => {
      void task.destroy();
    };
  }, [item.src]);
  useEffect(() => {
    let stop = false;
    let cancel: (() => void) | undefined;
    if (doc)
      void doc
        .getPage(page)
        .then((p) => {
          if (stop || !canvas.current) return;
          const c = canvas.current;
          const rect = p.getViewport({ scale: 1 });
          const viewport = p.getViewport({
            scale: Math.min(2, 2400 / Math.max(rect.width, rect.height)),
          });
          c.width = viewport.width;
          c.height = viewport.height;
          const render = p.render({ canvas: c, viewport });
          cancel = () => render.cancel();
          return render.promise;
        })
        .catch(() => {
          if (!stop) setError(true);
        });
    return () => {
      stop = true;
      cancel?.();
    };
  }, [doc, page]);
  if (error)
    return <p>Cannot preview this PDF. Download to open it locally.</p>;
  return (
    <div className="pdf-pages">
      <canvas ref={canvas} />
      <div>
        <button disabled={page === 1} onClick={() => setPage(page - 1)}>
          Previous
        </button>
        {page} / {doc?.numPages || "…"}
        <button
          disabled={!doc || page === doc.numPages}
          onClick={() => setPage(page + 1)}
        >
          Next
        </button>
      </div>
    </div>
  );
}
