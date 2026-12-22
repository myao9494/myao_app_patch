/**
 * CADファイルの解析を、Worker へ1件ずつ渡す順番待ち
 *
 * 1. Worker の解析は1件ずつしか進まないので、まとめて渡しても速くならない。
 *    待っている分のデータは手元に残し、前の1件が終わってから渡す。
 * 2. 解析に失敗した Worker は、メモリ不足などで壊れた状態のことがあるので捨てる。
 *    失敗にするのは解析中の1件だけで、待っている分は新しい Worker で解析する
 *    （同じノートの壊れたファイルに、正しいファイルを巻き込まない）。
 * 3. 渡したデータ（bytes）は Worker へ移るので、依頼した側はその後使えない。
 **/

import type { OcctReadParams, OcctResult } from "occt-import-js";

/** A parse result plus diagnostics (mesh count, OCCT logs, duration). */
export interface ParseOutcome {
  result: OcctResult;
  meshCount: number;
  logs: string[];
  ms: number;
}

export interface ParseRequest {
  bytes: Uint8Array;
  params: OcctReadParams;
  format: "step" | "brep";
}

/** 使う分だけの Worker（テストで差し替える） */
export type ParseWorker = Pick<Worker, "onmessage" | "onerror" | "postMessage" | "terminate">;

interface Job {
  id: number;
  request: ParseRequest;
  resolve: (outcome: ParseOutcome) => void;
  reject: (err: Error) => void;
}

type WorkerReply =
  | ({ id: number; ok: true } & ParseOutcome)
  | { id: number; ok: false; error: string; logs?: string[] };

export class ParseQueue {
  private worker: ParseWorker | null = null;
  private current: Job | null = null;
  private waiting: Job[] = [];
  private nextId = 1;

  /** createWorker: 解析の準備（init の送信）まで済ませた Worker を返す */
  constructor(private readonly createWorker: () => ParseWorker) {}

  run(request: ParseRequest): Promise<ParseOutcome> {
    return new Promise((resolve, reject) => {
      this.waiting.push({ id: this.nextId++, request, resolve, reject });
      this.startNext();
    });
  }

  /** 解析中と待ちの全部を失敗にし、Worker を捨てる。 */
  reset(err: Error = new Error("occt worker terminated")): void {
    const jobs = this.current ? [this.current, ...this.waiting] : this.waiting;
    this.current = null;
    this.waiting = [];
    this.dropWorker();
    for (const job of jobs) job.reject(err);
  }

  private startNext(): void {
    if (this.current) return;
    const job = this.waiting.shift();
    if (!job) return;
    this.current = job;
    const { bytes, params, format } = job.request;
    try {
      this.worker ??= this.openWorker();
      this.worker.postMessage({ type: "parse", id: job.id, bytes, params, format }, [bytes.buffer]);
    } catch (err) {
      this.failCurrent(err instanceof Error ? err : new Error(String(err)));
    }
  }

  private openWorker(): ParseWorker {
    const worker = this.createWorker();
    worker.onmessage = (ev) => {
      if (worker === this.worker) this.onReply(ev.data as WorkerReply);
    };
    worker.onerror = (ev) => {
      if (worker === this.worker) this.failCurrent(new Error(ev.message || "occt worker crashed"));
    };
    return worker;
  }

  private onReply(reply: WorkerReply): void {
    const job = this.current;
    if (!job || job.id !== reply.id) return;
    if (!reply.ok) {
      if (reply.logs?.length) console.warn("[STEP Viewer] OCCT output:\n" + reply.logs.join("\n"));
      this.failCurrent(new Error(reply.error));
      return;
    }
    this.current = null;
    job.resolve({ result: reply.result, meshCount: reply.meshCount, logs: reply.logs, ms: reply.ms });
    this.startNext();
  }

  /** 解析中の1件だけを失敗にし、待っている分は新しい Worker で続ける。 */
  private failCurrent(err: Error): void {
    const job = this.current;
    this.current = null;
    this.dropWorker();
    job?.reject(err);
    this.startNext();
  }

  private dropWorker(): void {
    this.worker?.terminate();
    this.worker = null;
  }
}
