import occtimportjs, { OcctModule, OcctReadParams, OcctResult } from "occt-import-js";
// The .wasm is inlined into the bundle as a gzipped base64 string by the
// wasm-gzip esbuild plugin (see esbuild.config.mjs). Gzipping keeps the
// self-contained bundle under Obsidian Sync's 5 MB limit; it is inflated once,
// lazily, in `inflateWasm()`. Self-containment is required for BRAT (it only
// installs main.js/manifest.json/styles.css).
import wasmGzBase64 from "occt-import-js/dist/occt-import-js.wasm";
// The occt worker, bundled to its full IIFE source string by the inline-worker
// esbuild plugin. Turned into a Blob-URL Worker at runtime so the plugin stays
// self-contained (no separate worker file to ship).
import workerCode from "./occt.worker?worker";
import { ParseOutcome, ParseQueue, ParseRequest } from "./parseQueue";

/** Inflate the gzipped base64 WASM payload into raw bytes for emscripten. */
async function inflateWasm(): Promise<Uint8Array> {
  const gz = Uint8Array.from(atob(wasmGzBase64), (c) => c.charCodeAt(0));
  const stream = new Blob([gz])
    .stream()
    .pipeThrough(new DecompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

let wasmPromise: Promise<Uint8Array> | null = null;
function getWasm(): Promise<Uint8Array> {
  if (!wasmPromise) {
    wasmPromise = inflateWasm().catch((err) => {
      wasmPromise = null;
      throw err;
    });
  }
  return wasmPromise;
}

// --- Main-thread module (fallback when Web Workers are unavailable) ----------

let cached: Promise<OcctModule> | null = null;
function getModule(): Promise<OcctModule> {
  if (!cached) {
    cached = getWasm()
      .then((wasmBinary) => occtimportjs({ wasmBinary }))
      .catch((err) => {
        cached = null;
        throw err;
      });
  }
  return cached;
}

// --- Worker-backed parsing ---------------------------------------------------

/** Log parse diagnostics to the console so failures are debuggable from the field. */
function logDiagnostics(where: string, meshCount: number, ms: number, logs: string[]): void {
  console.info(`[STEP Viewer] parse (${where}): ${meshCount} meshes in ${ms} ms`);
  if (logs.length) console.warn("[STEP Viewer] OCCT output:\n" + logs.join("\n"));
}

let workerUrl: string | null = null;
let parseQueue: ParseQueue | null = null;

function workerSupported(): boolean {
  return (
    typeof Worker !== "undefined" &&
    typeof Blob !== "undefined" &&
    typeof URL !== "undefined" &&
    typeof URL.createObjectURL === "function"
  );
}

/** Start an occt worker and hand it the WASM binary, so its module loads before the first parse. */
function createParseWorker(wasmBinary: Uint8Array): Worker {
  workerUrl ??= URL.createObjectURL(new Blob([workerCode], { type: "text/javascript" }));
  const worker = new Worker(workerUrl);
  // Structured-cloned (not transferred) so the main thread keeps its copy for
  // the next worker (a failed parse drops the current one).
  worker.postMessage({ type: "init", wasmBinary });
  return worker;
}

async function parseInWorker(request: ParseRequest): Promise<ParseOutcome> {
  const wasmBinary = await getWasm();
  parseQueue ??= new ParseQueue(() => createParseWorker(wasmBinary));
  const outcome = await parseQueue.run(request);
  logDiagnostics("worker", outcome.meshCount, outcome.ms, outcome.logs);
  return outcome;
}

export const OcctLoader = {
  /**
   * Parse a STEP file into an occt result.
   *
   * Runs in a Web Worker when available (keeps the UI responsive and isolates
   * the 2 GB WASM heap from the renderer), otherwise synchronously on the main
   * thread. NOTE: on the worker path the input `bytes` buffer is transferred and
   * must not be used after this call — decode any text you need beforehand.
   */
  async parseStep(bytes: Uint8Array, params: OcctReadParams): Promise<ParseOutcome> {
    if (workerSupported()) {
      return parseInWorker({ bytes, params, format: "step" });
    }
    const occt = await getModule();
    const t0 = typeof performance !== "undefined" ? performance.now() : 0;
    const result = occt.ReadStepFile(bytes, params);
    const ms = Math.round((typeof performance !== "undefined" ? performance.now() : 0) - t0);
    if (!result || !result.success) {
      throw new Error("Could not parse this STEP file (occt success=false).");
    }
    const meshCount = (result.meshes ?? []).length;
    logDiagnostics("main-thread", meshCount, ms, []);
    return { result, meshCount, logs: [], ms };
  },

  /**
   * Parse one OpenCASCADE BREP shape into an occt result. FreeCAD .FCStd files
   * store each object's geometry as a native BREP entry inside a ZIP; the
   * FreeCAD loader unzips the archive and calls this once per visible object.
   * Same worker/main-thread split as `parseStep`; `bytes` is transferred on the
   * worker path and must not be reused.
   */
  async parseBrep(bytes: Uint8Array, params: OcctReadParams): Promise<ParseOutcome> {
    if (workerSupported()) {
      return parseInWorker({ bytes, params, format: "brep" });
    }
    const occt = await getModule();
    if (!occt.ReadBrepFile) {
      throw new Error("This occt build lacks BREP support (ReadBrepFile).");
    }
    const t0 = typeof performance !== "undefined" ? performance.now() : 0;
    const result = occt.ReadBrepFile(bytes, params);
    const ms = Math.round((typeof performance !== "undefined" ? performance.now() : 0) - t0);
    if (!result || !result.success) {
      throw new Error("Could not parse this BREP shape (occt success=false).");
    }
    const meshCount = (result.meshes ?? []).length;
    logDiagnostics("main-thread", meshCount, ms, []);
    return { result, meshCount, logs: [], ms };
  },

  /** Testing/cleanup helper — drops cached module + worker. */
  reset(): void {
    cached = null;
    wasmPromise = null;
    parseQueue?.reset();
    parseQueue = null;
    if (workerUrl) URL.revokeObjectURL(workerUrl);
    workerUrl = null;
  },
};
