/**
 * 仕様: CADファイルの解析を Worker へ1件ずつ渡す順番待ちのテスト
 *
 * 1. Worker へ渡すのは1件ずつで、前の1件が終わってから次を渡すこと（待っている分のデータは手元に残す）
 * 2. 解析に成功したら、同じ Worker を使い続けること
 * 3. 1件が失敗しても、失敗にするのはその1件だけで、待っている分は新しい Worker で解析すること
 * 4. Worker が落ちたとき・作れなかったときも、3 と同じであること
 * 5. 捨てた Worker から遅れて届いた結果は、使わないこと
 * 6. reset は、解析中と待ちの全部を失敗にし、次の依頼は新しい Worker で解析すること
 **/

import { test, describe } from "node:test";
import * as assert from "node:assert";
import type { OcctResult } from "occt-import-js";
import { ParseQueue, ParseRequest, ParseWorker } from "./parseQueue";

class FakeWorker implements ParseWorker {
  onmessage: ParseWorker["onmessage"] = null;
  onerror: ParseWorker["onerror"] = null;
  terminated = false;
  readonly posted: Array<{ id: number; bytes: Uint8Array; transfer: unknown }> = [];

  postMessage(message: unknown, transfer?: unknown): void {
    const { id, bytes } = message as { id: number; bytes: Uint8Array };
    this.posted.push({ id, bytes, transfer });
  }
  terminate(): void {
    this.terminated = true;
  }
  /** 最後に受け取った依頼に、成功（部品の数）で答える。 */
  succeed(meshCount: number, id = this.posted[this.posted.length - 1].id): void {
    const result = { success: true, meshes: [] } as unknown as OcctResult;
    this.reply({ id, ok: true, result, meshCount, logs: [], ms: 1 });
  }
  /** 最後に受け取った依頼に、失敗で答える。 */
  fail(error: string): void {
    const { id } = this.posted[this.posted.length - 1];
    this.reply({ id, ok: false, error });
  }
  crash(message: string): void {
    this.onerror?.call(this as unknown as Worker, { message } as ErrorEvent);
  }
  private reply(data: unknown): void {
    this.onmessage?.call(this as unknown as Worker, { data } as MessageEvent);
  }
}

function setup(): { queue: ParseQueue; workers: FakeWorker[] } {
  const workers: FakeWorker[] = [];
  const queue = new ParseQueue(() => {
    const worker = new FakeWorker();
    workers.push(worker);
    return worker;
  });
  return { queue, workers };
}

const request = (first: number): ParseRequest => ({
  bytes: new Uint8Array([first, 0, 0]),
  params: {} as ParseRequest["params"],
  format: "step",
});

/** 結果を「成功:部品の数」「失敗:理由」の文字にする（待ちのままなら、あとの確認で「待ち」になる）。 */
function track(promise: Promise<{ meshCount: number }>): { state: string } {
  const tracked = { state: "待ち" };
  promise.then(
    (outcome) => (tracked.state = `成功:${outcome.meshCount}`),
    (err: Error) => (tracked.state = `失敗:${err.message}`),
  );
  return tracked;
}
const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

describe("ParseQueue", () => {
  test("1・2. 1件ずつ順番に、同じ Worker へ渡す", async () => {
    const { queue, workers } = setup();
    const requests = [request(1), request(2)];
    const [a, b] = requests.map((r) => track(queue.run(r)));

    assert.strictEqual(workers.length, 1);
    assert.deepStrictEqual(workers[0].posted.map((p) => p.bytes[0]), [1]);
    assert.deepStrictEqual(workers[0].posted[0].transfer, [requests[0].bytes.buffer]);

    workers[0].succeed(10);
    await settle();
    assert.strictEqual(a.state, "成功:10");
    assert.strictEqual(b.state, "待ち");
    assert.deepStrictEqual(workers[0].posted.map((p) => p.bytes[0]), [1, 2]);

    workers[0].succeed(20);
    await settle();
    assert.strictEqual(b.state, "成功:20");
    assert.strictEqual(workers.length, 1);
    assert.strictEqual(workers[0].terminated, false);
  });

  test("3. 壊れたファイルの失敗に、待っている正しいファイルを巻き込まない", async () => {
    const { queue, workers } = setup();
    const [broken, good1, good2] = [1, 2, 3].map((n) => track(queue.run(request(n))));

    workers[0].fail("occt success=false");
    await settle();
    assert.strictEqual(broken.state, "失敗:occt success=false");
    assert.strictEqual(good1.state, "待ち");
    assert.strictEqual(good2.state, "待ち");
    assert.strictEqual(workers[0].terminated, true);

    assert.strictEqual(workers.length, 2);
    workers[1].succeed(20);
    workers[1].succeed(30);
    await settle();
    assert.strictEqual(good1.state, "成功:20");
    assert.strictEqual(good2.state, "成功:30");
    assert.deepStrictEqual(workers[1].posted.map((p) => p.bytes[0]), [2, 3]);
  });

  test("4. Worker が落ちたときも、失敗にするのは解析中の1件だけ", async () => {
    const { queue, workers } = setup();
    const [a, b] = [1, 2].map((n) => track(queue.run(request(n))));

    workers[0].crash("out of memory");
    await settle();
    assert.strictEqual(a.state, "失敗:out of memory");
    assert.strictEqual(workers.length, 2);
    workers[1].succeed(20);
    await settle();
    assert.strictEqual(b.state, "成功:20");
  });

  test("4. Worker を作れなかったら、その1件を失敗にして次へ進む", async () => {
    const worker = new FakeWorker();
    let calls = 0;
    const queue = new ParseQueue(() => {
      calls += 1;
      if (calls === 1) throw new Error("cannot start");
      return worker;
    });
    const [a, b] = [1, 2].map((n) => track(queue.run(request(n))));
    await settle();
    assert.strictEqual(a.state, "失敗:cannot start");
    worker.succeed(20);
    await settle();
    assert.strictEqual(b.state, "成功:20");
  });

  test("5. 捨てた Worker から遅れて届いた結果は使わない", async () => {
    const { queue, workers } = setup();
    const [, b] = [1, 2].map((n) => track(queue.run(request(n))));
    workers[0].fail("occt success=false");
    await settle();

    workers[0].succeed(99, workers[1].posted[0].id);
    workers[0].crash("late");
    await settle();
    assert.strictEqual(b.state, "待ち");
    assert.strictEqual(workers[1].terminated, false);
    workers[1].succeed(20);
    await settle();
    assert.strictEqual(b.state, "成功:20");
  });

  test("6. reset は全部を失敗にし、次の依頼は新しい Worker で解析する", async () => {
    const { queue, workers } = setup();
    const [a, b] = [1, 2].map((n) => track(queue.run(request(n))));
    queue.reset();
    await settle();
    assert.strictEqual(a.state, "失敗:occt worker terminated");
    assert.strictEqual(b.state, "失敗:occt worker terminated");
    assert.strictEqual(workers.length, 1);
    assert.strictEqual(workers[0].terminated, true);

    const c = track(queue.run(request(3)));
    workers[1].succeed(30);
    await settle();
    assert.strictEqual(c.state, "成功:30");
  });
});
