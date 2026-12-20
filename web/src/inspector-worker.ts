import { ProtectedContent } from "./inspect/sensitive";
import { Remote } from "./inspect/types";
import { inspect } from "./inspect/engine";
import type { Request, Reply } from "./inspect/types";

const reply = (data: Reply) => globalThis.postMessage(data);
globalThis.onmessage = async ({ data }: MessageEvent<Request>) => {
  try {
    data.file = new Remote(data.file.url!, data.file.size, data.revealed);
    reply({ page: await inspect(data, (progress) => reply({ progress })) });
  } catch (err) {
    if (err instanceof ProtectedContent) return reply({ protected: true });
    reply({
      error: err instanceof Error ? err.message : "Could not read the file.",
    });
  }
};
