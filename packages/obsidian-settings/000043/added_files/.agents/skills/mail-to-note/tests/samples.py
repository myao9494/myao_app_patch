"""テスト・試し用の、添付つきのメール (.eml、.msg) を組み立てる (標準ライブラリだけ。本物の Outlook・Office は使わない)。

    python .agents/skills/mail-to-note/tests/samples.py <出力フォルダ>   # 見積の件.eml と、作れれば 見積の件.msg を書く

添付: Word (見出し・表・画像)、Excel 2 つ (シート 3 枚のものと 1 枚のもの)、PowerPoint (スライド 2 枚、画像つき)、
PNG、PDF (文字つき)、添付のメール (.eml)、壊れた Word、古い Excel (.xls)。
"""
from __future__ import annotations

import datetime as dt
import io
import struct
import sys
import zipfile
import zlib
from email.message import EmailMessage
from email.utils import format_datetime
from pathlib import Path

W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"'
S = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"'
P = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"'
REL = "http://schemas.openxmlformats.org/package/2006/relationships"
SENT = dt.datetime(2026, 12, 8, 10, 30, tzinfo=dt.timezone(dt.timedelta(hours=9)))


def png(width: int = 64, height: int = 48, color: tuple[int, int, int] = (40, 120, 200), noise: bool = True) -> bytes:
    """単色 (+ 縞) の PNG。noise=True で 2 KB を超える大きさにする (doc-convert が飾りとして飛ばさないように)。"""
    rows = b""
    for y in range(height):
        row = bytearray([0])
        for x in range(width):
            shade = (x * 7 + y * 13) % 256 if noise else 0
            row += bytes(((color[0] + shade) % 256, color[1], (color[2] + shade // 2) % 256))
        rows += bytes(row)

    def chunk(tag: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(rows, 0)) + chunk(b"IEND", b"")


def rels(items: dict[str, tuple[str, str]]) -> str:
    body = "".join(f'<Relationship Id="{rid}" Type="http://x/{kind}" Target="{target}"/>' for rid, (kind, target) in items.items())
    return f'<?xml version="1.0"?><Relationships xmlns="{REL}">{body}</Relationships>'


def build_zip(files: dict[str, bytes | str]) -> bytes:
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        for name, content in files.items():
            archive.writestr(name, content)
    return buffer.getvalue()


def docx() -> bytes:
    def para(text: str, style: str | None = None) -> str:
        ppr = f'<w:pPr><w:pStyle w:val="{style}"/></w:pPr>' if style else ""
        return f"<w:p>{ppr}<w:r><w:t>{text}</w:t></w:r></w:p>"

    def cell(text: str) -> str:
        return f"<w:tc><w:p><w:r><w:t>{text}</w:t></w:r></w:p></w:tc>"

    table = "<w:tbl>" + "".join(f"<w:tr>{cell(a)}{cell(b)}</w:tr>" for a, b in [("工程", "期日"), ("基礎", "2027-01-20"), ("上屋", "2027-02-15")]) + "</w:tbl>"
    body = para("工事の手順", "Heading1") + para("基礎の打設の前に、配筋の検査を受ける。") + table + para("注意", "Heading1") + para("雨天の打設は中止する。")
    styles = f'<?xml version="1.0"?><w:styles {W}><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:pPr><w:outlineLvl w:val="0"/></w:pPr></w:style></w:styles>'
    return build_zip({
        "word/document.xml": f'<?xml version="1.0"?><w:document {W}><w:body>{body}</w:body></w:document>',
        "word/styles.xml": styles,
        "word/_rels/document.xml.rels": rels({"rId5": ("image", "media/image1.png")}),
        "word/media/image1.png": png(80, 60, (200, 80, 40)),
    })


def xlsx(sheets: list[tuple[str, str, list[list[str]]]]) -> bytes:
    """sheets: (名前, 状態 visible/hidden, 行の一覧)。セルは文字のまま (inlineStr)。"""
    tags = "".join(f'<sheet name="{n}" sheetId="{i}" state="{st}" r:id="rId{i}"/>' for i, (n, st, _) in enumerate(sheets, 1))
    files: dict[str, bytes | str] = {
        "xl/workbook.xml": f'<?xml version="1.0"?><workbook {S}><sheets>{tags}</sheets></workbook>',
        "xl/_rels/workbook.xml.rels": rels({f"rId{i}": ("worksheet", f"worksheets/sheet{i}.xml") for i in range(1, len(sheets) + 1)}),
    }
    for i, (_, _, rows) in enumerate(sheets, 1):
        xml_rows = []
        for r, values in enumerate(rows, 1):
            cells = "".join(f'<c r="{chr(65 + c)}{r}" t="inlineStr"><is><t>{v}</t></is></c>' for c, v in enumerate(values))
            xml_rows.append(f'<row r="{r}">{cells}</row>')
        files[f"xl/worksheets/sheet{i}.xml"] = f'<?xml version="1.0"?><worksheet {S}><sheetData>{"".join(xml_rows)}</sheetData></worksheet>'
    return build_zip(files)


def pptx() -> bytes:
    def shape(text: str, kind: str) -> str:
        return (f'<p:sp><p:nvSpPr><p:cNvPr id="2" name="s"/><p:cNvSpPr/><p:nvPr><p:ph type="{kind}"/></p:nvPr></p:nvSpPr>'
                f'<p:txBody><a:p><a:r><a:t>{text}</a:t></a:r></a:p></p:txBody></p:sp>')

    slides = [shape("工程表", "title") + shape("基礎 1 月、上屋 2 月", "body"), shape("現場の配置", "title") + shape("クレーンは北側に置く", "body")]
    files: dict[str, bytes | str] = {
        "ppt/presentation.xml": f'<?xml version="1.0"?><p:presentation {P}><p:sldIdLst>' + "".join(f'<p:sldId id="{255 + i}" r:id="rId{i}"/>' for i in (1, 2)) + "</p:sldIdLst></p:presentation>",
        "ppt/_rels/presentation.xml.rels": rels({f"rId{i}": ("slide", f"slides/slide{i}.xml") for i in (1, 2)}),
        "ppt/media/image1.png": png(120, 80, (30, 160, 60)),
        "ppt/slides/_rels/slide2.xml.rels": rels({"rId1": ("image", "../media/image1.png")}),
    }
    for i, tree in enumerate(slides, 1):
        files[f"ppt/slides/slide{i}.xml"] = f'<?xml version="1.0"?><p:sld {P}><p:cSld><p:spTree>{tree}</p:spTree></p:cSld></p:sld>'
    return build_zip(files)


def pdf(lines: list[str]) -> bytes:
    """文字が取れる 1 ページの PDF (英数字だけ。日本語のフォントは埋め込まない)。"""
    text = "BT /F1 12 Tf 72 720 Td " + " ".join(f"({line}) Tj 0 -16 Td" for line in lines) + " ET"
    objects = [
        "<< /Type /Catalog /Pages 2 0 R >>",
        "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
        f"<< /Length {len(text)} >>\nstream\n{text}\nendstream",
        "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ]
    out = bytearray(b"%PDF-1.4\n")
    offsets = []
    for number, body in enumerate(objects, 1):
        offsets.append(len(out))
        out += f"{number} 0 obj\n{body}\nendobj\n".encode("latin-1")
    xref = len(out)
    out += f"xref\n0 {len(objects) + 1}\n0000000000 65535 f \n".encode() + "".join(f"{o:010d} 00000 n \n" for o in offsets).encode()
    out += f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode()
    return bytes(out)


def attachments() -> list[tuple[str, bytes]]:
    inner = EmailMessage()
    inner["Subject"] = "RE: 工程の確認"
    inner["From"] = "現場 次郎 <genba@example.com>"
    inner["To"] = "山田 太郎 <yamada@example.com>"
    inner["Date"] = format_datetime(SENT - dt.timedelta(days=1))
    inner.set_content("工程表の 2 月の欄を確認しました。上屋は 2 月 15 日で問題ありません。")
    return [
        ("施工手順書.docx", docx()),
        ("見積.xlsx", xlsx([("集計", "visible", [["項目", "金額"], ["基礎", "1,200,000"], ["上屋", "3,400,000"]]),
                           ("明細", "visible", [["品名", "数量"], ["生コン", "40"]]),
                           ("作業用", "hidden", [["メモ", "社内用"]])])),
        ("単価表.xlsx", xlsx([("単価", "visible", [["品名", "単価"], ["生コン", "18,000"]])])),
        ("工程表.pptx", pptx()),
        ("現場写真.png", png(96, 64, (150, 150, 40))),
        ("仕様書.pdf", pdf(["Spec sheet v2", "Concrete strength 24 N/mm2", "Slump 18 cm"])),
        ("RE 工程の確認.eml", bytes(inner)),
        ("壊れた資料.docx", b"this is not a zip file"),
        ("古い集計.xls", b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1" + b"\x00" * 600),
    ]


BODY = """佐藤様

お世話になっております。山田です。
A 社倉庫新築工事の見積と工程表を送ります。

・見積の有効期限は 2026 年 12 月 25 日です。
・工程表の 2 月の上屋の工程について、12 月 18 日までにご意見をください。
・施工手順書は社外秘です。社外に転送しないでください。

よろしくお願いします。
"""


def memo_docx(lines: list[str]) -> bytes:
    """段落だけの Word。"""
    body = "".join(f"<w:p><w:r><w:t>{line}</w:t></w:r></w:p>" for line in lines)
    return build_zip({"word/document.xml": f'<?xml version="1.0"?><w:document {W}><w:body>{body}</w:body></w:document>'})


TASK_BODY = """佐藤様、田中様

お世話になっております。山田です。
先週の打合せの結果をまとめました。A 社倉庫の工事は 1 月に着工します。全体の予算は 460 万円です。

・佐藤様: 配筋検査の日程を 12 月 18 日までにご回答ください。
・田中様: 生コンの見積を 12 月 20 日までに取り直してください。
・鈴木は、現場の写真を整理しておきます。

よろしくお願いします。

-----Original Message-----
From: 佐藤 花子
Sent: Monday, December 7, 2026 9:00 AM
打合せの資料を 12 月 7 日までに送ってください。
"""


def build_task_eml(to: str = "佐藤 花子 <sato@example.com>, 田中 三郎 <tanaka@example.com>") -> bytes:
    """本人(佐藤)・ほかの人(田中、鈴木)の作業、経緯、過去のやり取りが混ざったメール。添付 1 にも本人の作業が 1 つある。添付 2 は壊れている。"""
    message = EmailMessage()
    message["Subject"] = "RE: A社倉庫 打合せの結果"
    message["From"] = "山田 太郎 <yamada@example.com>"
    message["To"] = to
    message["Cc"] = "鈴木 一郎 <suzuki@example.com>"
    message["Date"] = format_datetime(SENT)
    message.set_content(TASK_BODY)
    memo = memo_docx(["打合せのメモ", "工期は 2 月末まで。", "佐藤さんは、構造計算書を 12 月 25 日までに提出する。", "田中さんは、足場の図面を直す。"])
    for name, data in (("打合せメモ.docx", memo), ("壊れた資料.docx", b"this is not a zip file")):
        message.add_attachment(data, maintype="application", subtype="octet-stream", filename=name)
    return bytes(message)


def build_eml() -> bytes:
    message = EmailMessage()
    message["Subject"] = "RE: [外部] A社倉庫 見積と工程表の送付 #123"
    message["From"] = "山田 太郎 <yamada@example.com>"
    message["To"] = "佐藤 花子 <sato@example.com>"
    message["Cc"] = "鈴木 一郎 <suzuki@example.com>"
    message["Date"] = format_datetime(SENT)
    message.set_content(BODY)
    for name, data in attachments():
        message.add_attachment(data, maintype="application", subtype="octet-stream", filename=name)
    return bytes(message)


def build_msg(builder_dir: Path | None = None) -> bytes | None:
    """OpenCode のハーネスの、テスト用の .msg の組み立て (doc-convert/tests/mail_builder.py) があれば、同じ中身の .msg を作る。"""
    candidates = [builder_dir] if builder_dir else [Path.home() / ".config" / "opencode" / "skills" / "doc-convert" / "tests"]
    for folder in candidates:
        if folder and (folder / "mail_builder.py").is_file():
            sys.path.insert(0, str(folder))
            import mail_builder as mb  # noqa: E402
            props = [
                (0x0037, mb.PT_UNICODE, "RE: [外部] A社倉庫 見積と工程表の送付 #123"),
                (0x0C1A, mb.PT_UNICODE, "山田 太郎"),
                (0x5D01, mb.PT_UNICODE, "yamada@example.com"),
                (0x0039, mb.PT_SYSTIME, SENT.astimezone(dt.timezone.utc)),
                (0x001A, mb.PT_UNICODE, "IPM.Note"),
                (0x1000, mb.PT_UNICODE, BODY),
            ]
            recipients = [[(0x3001, mb.PT_UNICODE, "佐藤 花子"), (0x39FE, mb.PT_UNICODE, "sato@example.com"), (0x0C15, mb.PT_LONG, 1)]]
            files = [{"props": [(0x3707, mb.PT_UNICODE, name), (0x3705, mb.PT_LONG, 1), (0x3701, mb.PT_BINARY, data)]} for name, data in attachments() if not name.endswith(".eml")]
            return mb.build_msg(props, recipients, files)
    return None


def main() -> int:
    out = Path(sys.argv[1] if len(sys.argv) > 1 else ".")
    out.mkdir(parents=True, exist_ok=True)
    (out / "見積の件.eml").write_bytes(build_eml())
    print(out / "見積の件.eml")
    data = build_msg()
    if data:
        (out / "見積の件.msg").write_bytes(data)
        print(out / "見積の件.msg")
    return 0


if __name__ == "__main__":
    sys.exit(main())
