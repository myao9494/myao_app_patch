// @vitest-environment jsdom
/**
 * サーバーターミナルの画面操作テスト（xterm.js と WebSocket は偽物に置き換える）
 * - どのシェルで開いたかを表示する（ネットワークの場所だけ PowerShell になるため）
 * - Git のボタンで、入力中の行を置き換えて読み取り専用のコマンドを実行する
 * - 文字の大きさを変えて記憶する・画面を消す
 * - Windows では Ctrl+C（選択中）でコピー、Ctrl+V で貼り付けをブラウザに任せる
 * - 複数行の貼り付けは、最後の行だけ実行せずに残す
 */
import "@testing-library/jest-dom/vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ServerTerminal } from "./ServerTerminal";

const fakes = vi.hoisted(() => {
  class FakeXterm {
    static last: FakeXterm;
    options: { fontSize?: number };
    cols = 80;
    rows = 24;
    selection = "";
    keyHandler: (event: KeyboardEvent) => boolean = () => true;
    emitData: (data: string) => void = () => undefined;
    clear = vi.fn();
    clearSelection = vi.fn();
    constructor(options: { fontSize?: number }) {
      this.options = options;
      FakeXterm.last = this;
    }
    loadAddon() {}
    open() {}
    focus() {}
    write() {}
    writeln() {}
    dispose() {}
    hasSelection() { return this.selection !== ""; }
    attachCustomKeyEventHandler(handler: (event: KeyboardEvent) => boolean) { this.keyHandler = handler; }
    onData(handler: (data: string) => void) {
      this.emitData = handler;
      return { dispose() {} };
    }
    onResize() { return { dispose() {} }; }
  }
  class FakeSocket extends EventTarget {
    static OPEN = 1;
    static CONNECTING = 0;
    static last: FakeSocket;
    readyState = 1;
    sent: { type: string; data?: string }[] = [];
    constructor(public url: string) {
      super();
      FakeSocket.last = this;
    }
    send(text: string) { this.sent.push(JSON.parse(text)); }
    close() { this.readyState = 3; }
  }
  return { FakeXterm, FakeSocket };
});

vi.mock("@xterm/xterm", () => ({ Terminal: fakes.FakeXterm }));
vi.mock("@xterm/addon-fit", () => ({ FitAddon: class { fit() {} } }));
vi.mock("../utils/sessionToken", () => ({ refreshSessionToken: async () => "token" }));

beforeEach(() => {
  vi.stubGlobal("WebSocket", fakes.FakeSocket);
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

async function connect(ready: { localEcho: boolean; shell: string }) {
  const previous = fakes.FakeSocket.last;
  const user = userEvent.setup();
  render(<ServerTerminal leftCwd="//server/share/left" centerCwd="//server/share/repo" />);
  await waitFor(() => expect(fakes.FakeSocket.last).not.toBe(previous));
  const socket = fakes.FakeSocket.last;
  act(() => {
    socket.dispatchEvent(new MessageEvent("message", {
      data: JSON.stringify({ type: "ready", cwd: "\\\\server\\share\\repo", ...ready }),
    }));
  });
  const inputs = () => socket.sent.filter((message) => message.type === "input").map((message) => message.data);
  return { user, xterm: fakes.FakeXterm.last, inputs };
}

describe("ServerTerminal", () => {
  it("どのシェルで開いたかを表示する", async () => {
    await connect({ localEcho: true, shell: "PowerShell" });

    expect(screen.getByText("PowerShell")).toBeInTheDocument();
  });

  it("つながるまで Git のボタンは押せない", () => {
    render(<ServerTerminal leftCwd="/a" centerCwd="/b" />);

    expect(screen.getByRole("button", { name: "Status" })).toBeDisabled();
  });

  it("Git のボタンは、入力中の行を置き換えて色付きで実行する", async () => {
    const { user, xterm, inputs } = await connect({ localEcho: true, shell: "PowerShell" });
    act(() => xterm.emitData("git push"));

    await user.click(screen.getByRole("button", { name: "Status" }));

    expect(inputs()).toEqual([
      "git --no-pager -c color.ui=always -c core.quotepath=false status -sb",
      "\r",
    ]);
  });

  it.each([
    ["zsh", "\u0015"],
    ["cmd", "\u001B"],
  ])("PTY の %s では、入力中の行をシェル側で消してから実行する", async (shell, clearLine) => {
    const { user, inputs } = await connect({ localEcho: false, shell });

    await user.click(screen.getByRole("button", { name: "Log" }));

    expect(inputs()).toHaveLength(1);
    expect(inputs()[0]?.startsWith(`${clearLine}git `)).toBe(true);
    expect(inputs()[0]?.endsWith("\r")).toBe(true);
  });

  it("文字の大きさを変えると、次に開いたときも同じ大きさになる", async () => {
    const { user, xterm } = await connect({ localEcho: true, shell: "cmd" });
    await user.click(screen.getByRole("button", { name: "文字を大きく" }));
    expect(xterm.options.fontSize).toBe(14);

    cleanup();
    const reopened = await connect({ localEcho: true, shell: "cmd" });
    expect(reopened.xterm.options.fontSize).toBe(14);
  });

  it("画面を消す", async () => {
    const { user, xterm } = await connect({ localEcho: true, shell: "cmd" });
    xterm.clear.mockClear();

    await user.click(screen.getByRole("button", { name: "画面を消す" }));

    expect(xterm.clear).toHaveBeenCalledOnce();
  });

  it("Windows の Ctrl+C は選択中だけコピーになり、Ctrl+V は貼り付けになる", async () => {
    vi.spyOn(navigator, "platform", "get").mockReturnValue("Win32");
    const { xterm } = await connect({ localEcho: true, shell: "cmd" });
    const press = (key: string) => xterm.keyHandler(new KeyboardEvent("keydown", { key, ctrlKey: true }));

    expect(press("c")).toBe(true);
    xterm.selection = "abc";
    expect(press("c")).toBe(false);
    expect(press("v")).toBe(false);
    await waitFor(() => expect(xterm.clearSelection).toHaveBeenCalled());
  });

  it("Mac の Ctrl+C は、選択中でも中断のまま", async () => {
    vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
    const { xterm } = await connect({ localEcho: true, shell: "zsh" });
    xterm.selection = "abc";

    expect(xterm.keyHandler(new KeyboardEvent("keydown", { key: "c", ctrlKey: true }))).toBe(true);
  });

  it("複数行の貼り付けは順に実行し、最後の行は Enter を待つ", async () => {
    const { xterm, inputs } = await connect({ localEcho: true, shell: "cmd" });

    act(() => xterm.emitData("git add .\rgit commit -m x\r"));
    expect(inputs()).toEqual(["git add .", "\r"]);

    act(() => xterm.emitData("\r"));
    expect(inputs()).toEqual(["git add .", "\r", "git commit -m x", "\r"]);
  });
});
