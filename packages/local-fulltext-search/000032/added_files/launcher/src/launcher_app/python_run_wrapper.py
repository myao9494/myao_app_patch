"""
ランチャーが .py を実行するときに挟む起動用ラッパー。

使い方: <venv などの python> python_run_wrapper.py <対象スクリプト> [引数...]

仕様:
- 対象スクリプトを `python script.py` と同じ条件で実行する（__name__ は "__main__"、sys.argv[0] は対象スクリプト、
  sys.path[0] は対象スクリプトのフォルダ。ラッパーのフォルダは import 先に残さない）。
- Windows では、コンソールの題名を「スクリプト名 - 動かしている Python のパス」にする（どの venv で動いているかを、
  出力を変えずに分かるようにする）。題名を変えられなくても実行は続ける。
- 例外で止まったら、コンソールへ通常どおりトレースバックを出し（ラッパーと runpy の行は除く）、
  末尾（例外の行を含む最大 POPUP_MAX_CHARS 文字）をポップアップで知らせる。終了コードは 1。
- sys.exit で 0 以外の終了コードになったときもポップアップで知らせ、終了コードはそのまま返す。
  sys.exit("文言") は python と同じく文言を stderr へ出して終了コード 1。
- 正常終了と Ctrl+C（KeyboardInterrupt。終了コード 130）ではポップアップを出さない。
- ポップアップは Windows が MessageBox（ctypes）、macOS が osascript の display dialog。出せなくても
  コンソールの表示と終了コードは変えない。
- ポップアップからエラー内容をクリップボードへコピーできる。コピーするのはポップアップ用に省く前の全文
  （スクリプトのパスとトレースバック全体）に、AI チャットへ貼って相談できるよう実行環境（Python のバージョンと実行ファイル、
  OS、引数）を末尾へ足したもの。実行環境はポップアップの本文には出さない。macOS は「コピー」ボタン（既定ボタンは OK）、Windows は MessageBox の
  ボタン名を変えられないため「はい」でコピー・「いいえ」で閉じる（既定ボタンは「いいえ」）。
- 実行するのは利用者の venv の Python なので、このファイルは標準ライブラリだけを使い、古い Python 3 でも動く書き方にする。
  launcher_app の他のモジュールを import しない（WPF ランチャーはこのファイルだけを取り出して使う）。
"""

import os
import platform
import runpy
import subprocess
import sys
import traceback

POPUP_MAX_CHARS = 1500
KEYBOARD_INTERRUPT_EXIT_CODE = 130
_WRAPPER_FILE = os.path.abspath(__file__)
_RUNPY_FILES = {os.path.abspath(runpy.__file__), "<frozen runpy>"}


def _applescript_string(text):
    """AppleScript の文字列リテラルに埋め込めるよう、\\ と \" を逃がして引用符で囲む。"""
    return '"' + text.replace("\\", "\\\\").replace('"', '\\"') + '"'


MAC_COPY_BUTTON = "コピー"


def build_mac_dialog_script(title, message, copy_text):
    """macOS のエラーダイアログ（「コピー」と「OK」）の AppleScript を作る。「コピー」なら copy_text をクリップボードへ入れる。"""
    return (
        "set answer to display dialog {message} with title {title} buttons {{{copy}, \"OK\"}} default button \"OK\" with icon stop\n"
        "if button returned of answer is {copy} then set the clipboard to {copy_text}"
    ).format(
        message=_applescript_string(message),
        title=_applescript_string(title),
        copy=_applescript_string(MAC_COPY_BUTTON),
        copy_text=_applescript_string(copy_text),
    )


def windows_popup_message(message):
    """Windows の MessageBox の本文。ボタン名を変えられないため、「はい」でコピーすることを末尾に書き足す。"""
    return message + "\n\n［はい］を押すと、エラー内容（全文）をクリップボードにコピーします。"


def copy_to_windows_clipboard(text):
    """Windows のクリップボードへ Unicode 文字列を入れる（標準ライブラリの ctypes だけで行う）。"""
    import ctypes

    user32 = ctypes.WinDLL("user32")
    kernel32 = ctypes.WinDLL("kernel32")
    user32.OpenClipboard.argtypes = [ctypes.c_void_p]
    user32.SetClipboardData.argtypes = [ctypes.c_uint, ctypes.c_void_p]
    user32.SetClipboardData.restype = ctypes.c_void_p
    kernel32.GlobalAlloc.argtypes = [ctypes.c_uint, ctypes.c_size_t]
    kernel32.GlobalAlloc.restype = ctypes.c_void_p
    kernel32.GlobalLock.argtypes = [ctypes.c_void_p]
    kernel32.GlobalLock.restype = ctypes.c_void_p
    kernel32.GlobalUnlock.argtypes = [ctypes.c_void_p]
    kernel32.GlobalFree.argtypes = [ctypes.c_void_p]
    gmem_moveable, cf_unicodetext = 0x0002, 13

    data = text.encode("utf-16-le") + b"\x00\x00"
    if not user32.OpenClipboard(None):
        return
    try:
        user32.EmptyClipboard()
        handle = kernel32.GlobalAlloc(gmem_moveable, len(data))
        if not handle:
            return
        pointer = kernel32.GlobalLock(handle)
        if not pointer:
            kernel32.GlobalFree(handle)
            return
        ctypes.memmove(pointer, data, len(data))
        kernel32.GlobalUnlock(handle)
        if not user32.SetClipboardData(cf_unicodetext, handle):
            # クリップボードが受け取らなかったときだけ自分で解放する（受け取ったらクリップボードの持ち物になる）
            kernel32.GlobalFree(handle)
    finally:
        user32.CloseClipboard()


def show_popup(title, message, copy_text):
    """エラーをポップアップで知らせる（閉じるまで待つ）。利用者が選べば copy_text をクリップボードへコピーする。
    対応していない OS では何もしない。"""
    if sys.platform == "win32":
        import ctypes

        mb_yesno, mb_iconerror, mb_defbutton2, mb_setforeground, mb_topmost = 0x4, 0x10, 0x100, 0x10000, 0x40000
        idyes = 6
        answer = ctypes.windll.user32.MessageBoxW(
            None, windows_popup_message(message), title, mb_yesno | mb_iconerror | mb_defbutton2 | mb_setforeground | mb_topmost
        )
        if answer == idyes:
            copy_to_windows_clipboard(copy_text)
    elif sys.platform == "darwin":
        subprocess.run(["osascript", "-e", build_mac_dialog_script(title, message, copy_text)], check=False, stdout=subprocess.DEVNULL)


def set_windows_console_title(title):
    """Windows のコンソールの題名を変える。対応していない OS では何もしない。"""
    if sys.platform == "win32":
        import ctypes

        ctypes.windll.kernel32.SetConsoleTitleW(title)


def _trim_tail(text):
    """ポップアップ用に末尾（例外の行）を残して前を省く。"""
    text = text.rstrip()
    if len(text) <= POPUP_MAX_CHARS:
        return text
    return "…（前略。全文はコンソールを見てください）\n" + text[-POPUP_MAX_CHARS:]


def _strip_wrapper_frames(tb):
    """トレースバックの先頭からラッパー自身と runpy の行を除く（python script.py と同じ見た目にする）。"""
    while tb is not None:
        filename = tb.tb_frame.f_code.co_filename
        if os.path.abspath(filename) != _WRAPPER_FILE and filename not in _RUNPY_FILES and os.path.abspath(filename) not in _RUNPY_FILES:
            break
        tb = tb.tb_next
    return tb


def runtime_environment_text(args):
    """コピー文の末尾に付ける実行環境（どの Python・OS で、どの引数で動かしたか）。"""
    return "実行環境:\n- Python: {} ({})\n- OS: {}\n- 引数: {}".format(
        sys.version.split()[0], sys.executable, platform.platform(), list(args)
    )


def _notify(show, script, message, full_text=None):
    """ポップアップを出す。message は表示用（省略あり）、full_text はコピー用の全文（省略時は message）。
    出せなくてもスクリプトの結果（表示・終了コード）は変えない。"""
    header = "スクリプト: " + script + "\n\n"
    try:
        show(
            "Python 実行エラー: " + os.path.basename(script),
            header + message,
            header + (message if full_text is None else full_text).rstrip() + "\n\n" + runtime_environment_text(sys.argv[1:]),
        )
    except Exception:
        pass


def _prepare_environment(script):
    """sys.argv と sys.path を `python script.py` と同じにそろえる。"""
    script_dir = os.path.dirname(script)
    first = os.path.abspath(sys.path[0] or os.getcwd()) if sys.path else ""
    if first == os.path.dirname(_WRAPPER_FILE):
        # python python_run_wrapper.py で起動したときに入るラッパーのフォルダを、対象スクリプトのフォルダへ置き換える
        sys.path[0] = script_dir
    else:
        sys.path.insert(0, script_dir)


def run(argv, show_popup=show_popup, set_console_title=set_windows_console_title):
    """argv（[ラッパー, 対象スクリプト, 引数...]）の対象スクリプトを実行し、終了コードを返す。"""
    if len(argv) < 2:
        sys.stderr.write("使い方: python python_run_wrapper.py <スクリプト> [引数...]\n")
        return 2
    script = os.path.abspath(argv[1])
    sys.argv = [script] + list(argv[2:])
    _prepare_environment(script)
    try:
        set_console_title("{} - {}".format(os.path.basename(script), sys.executable))
    except Exception:
        pass
    try:
        runpy.run_path(script, run_name="__main__")
    except SystemExit as exit_request:
        code = exit_request.code
        if code is None:
            return 0
        if isinstance(code, int):
            if code != 0:
                _notify(show_popup, script, "終了コード {} で終了しました。".format(code))
            return code
        sys.stderr.write(str(code) + "\n")
        lead = "終了コード 1 で終了しました。\n\n"
        _notify(show_popup, script, lead + _trim_tail(str(code)), lead + str(code))
        return 1
    except KeyboardInterrupt as interrupted:
        traceback.print_exception(type(interrupted), interrupted, _strip_wrapper_frames(interrupted.__traceback__))
        return KEYBOARD_INTERRUPT_EXIT_CODE
    except BaseException as error:
        tb = _strip_wrapper_frames(error.__traceback__)
        traceback.print_exception(type(error), error, tb)
        sys.stderr.flush()
        full_traceback = "".join(traceback.format_exception(type(error), error, tb))
        _notify(show_popup, script, _trim_tail(full_traceback), full_traceback)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(run(sys.argv))
