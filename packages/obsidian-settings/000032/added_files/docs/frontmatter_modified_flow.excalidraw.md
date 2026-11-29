---

excalidraw-plugin: parsed
tags: [excalidraw]

---
<!--
/**
 * 01_data の下のノートのフロントマターの modified（最終編集日時・JST）の処理の流れ
 *
 * 1. ノートを開いたとき: modified が無ければ、ファイルの最終更新日時で足す（取得できなければ推測せず通知）
 * 2. ノートを編集したとき: 最後の入力から1秒後、内容が変わっていれば今の日時に書き換える
 * 詳細: docs/frontmatter_modified_spec.md
 **/
-->
==⚠  Switch to EXCALIDRAW VIEW in the MORE OPTIONS menu of this document. ⚠== You can decompress Drawing data with the command palette: 'Decompress current Excalidraw file'. For more info check in plugin settings under 'Saving'

# Excalidraw Data

## Text Elements
フロントマターの modified（最終編集日時・JST） ^u8jzPde0

ノートを開いたとき（file-open） ^Ld6GncfB

ノートを編集したとき（editor-change） ^pfJBd0Kh

ノートを開く
（300ms 待って確かめる） ^AjIhKtJ0

01_data の下のノート？
（Excalidraw・MarkMind は
対象外） ^NnFRIBXu

modified に値がある？ ^HF4vUCsM

最終更新日時（mtime）
を取得できる？ ^9QeWJKY4

mtime を JST にして
modified を書く
（無ければフロントマターも作る） ^ESQedUSt

推測せず書かない
「取得できない」と通知 ^NhFdnXsi

何もしない ^0B3JrTAw

はい ^S2G8NPRV

いいえ ^zzgEOzdm

はい ^8xNbe3nN

いいえ ^DEEtfjgV

はい ^SI6bWHtP

本文を入力 ^NZYW2mZp

最後の入力から1秒待つ
（入力し始めたときの
ファイルの内容を読んでおく） ^qmSM9wCZ

modified の行のほかに
内容が変わった？ ^E6PwZPf1

modified を今の日時（JST）
に書き換える ^Z8UzDzV8

何もしない
（読み込みなど） ^Q7wjJJib

編集モード: エディタを書き換え（Undo に入れない）
それ以外: ファイルを書き換え
自分の書き換えの editor-change は数えない ^qnsGpWLu

はい ^uRHHJEYX

いいえ ^CuNGMGmS

%%
## Drawing
```json
{
  "type": "excalidraw",
  "version": 2,
  "source": "https://github.com/zsviczian/obsidian-excalidraw-plugin",
  "elements": [
    {
      "id": "u8jzPde0",
      "type": "text",
      "x": 40,
      "y": 10,
      "width": 700,
      "height": 35,
      "angle": 0,
      "strokeColor": "#1e1e1e",
      "backgroundColor": "transparent",
      "fillStyle": "solid",
      "strokeWidth": 2,
      "strokeStyle": "solid",
      "roughness": 1,
      "opacity": 100,
      "groupIds": [],
      "frameId": null,
      "roundness": null,
      "seed": 404285458,
      "version": 1,
      "versionNonce": 1570621945,
      "isDeleted": false,
      "boundElements": [],
      "updated": 1,
      "link": null,
      "locked": false,
      "text": "フロントマターの modified（最終編集日時・JST）",
      "rawText": "フロントマターの modified（最終編集日時・JST）",
      "originalText": "フロントマターの modified（最終編集日時・JST）",
      "fontSize": 28,
      "fontFamily": 5,
      "textAlign": "left",
      "verticalAlign": "top",
      "containerId": null,
      "autoResize": true,
      "lineHeight": 1.25
    },
    {
      "id": "Ld6GncfB",
      "type": "text",
      "x": 40,
      "y": 70,
      "width": 400,
      "height": 25,
      "angle": 0,
      "strokeColor": "#1e1e1e",
      "backgroundColor": "transparent",
      "fillStyle": "solid",
      "strokeWidth": 2,
      "strokeStyle": "solid",
      "roughness": 1,
      "opacity": 100,
      "groupIds": [],
      "frameId": null,
      "roundness": null,
      "seed": 1796035740,
      "version": 1,
      "versionNonce": 300026768,
      "isDeleted": false,
      "boundElements": [],
      "updated": 1,
      "link": null,
      "locked": false,
      "text": "ノートを開いたとき（file-open）",
      "rawText": "ノートを開いたとき（file-open）",
      "originalText": "ノートを開いたとき（file-open）",
      "fontSize": 20,
      "fontFamily": 5,
      "textAlign": "left",
      "verticalAlign": "top",
      "containerId": null,
      "autoResize": true,
      "lineHeight": 1.25
    },
    {
      "id": "pfJBd0Kh",
      "type": "text",
      "x": 620,
      "y": 70,
      "width": 400,
      "height": 25,
      "angle": 0,
      "strokeColor": "#1e1e1e",
      "backgroundColor": "transparent",
      "fillStyle": "solid",
      "strokeWidth": 2,
      "strokeStyle": "solid",
      "roughness": 1,
      "opacity": 100,
      "groupIds": [],
      "frameId": null,
      "roundness": null,
      "seed": 958804058,
      "version": 1,
      "versionNonce": 265695474,
      "isDeleted": false,
      "boundElements": [],
      "updated": 1,
      "link": null,
      "locked": false,
      "text": "ノートを編集したとき（editor-change）",
      "rawText": "ノートを編集したとき（editor-change）",
      "originalText": "ノートを編集したとき（editor-change）",
      "fontSize": 20,
      "fontFamily": 5,
      "textAlign": "left",
      "verticalAlign": "top",
      "containerId": null,
      "autoResize": true,
      "lineHeight": 1.25
    },
    {
      "id": "KLzdocJ2",
      "type": "rectangle",
      "x": 40,
      "y": 110,
      "width": 300,
      "height": 70,
      "angle": 0,
      "strokeColor": "#1e1e1e",
      "backgroundColor": "#a5d8ff",
      "fillStyle": "solid",
      "strokeWidth": 2,
      "strokeStyle": "solid",
      "roughness": 1,
      "opacity": 100,
      "groupIds": [],
      "frameId": null,
      "roundness": {
        "type": 3
      },
      "seed": 571981486,
      "version": 1,
      "versionNonce": 1243862423,
      "isDeleted": false,
      "boundElements": [
        {
          "type": "text",
          "id": "AjIhKtJ0"
        },
        {
          "type": "arrow",
          "id": "jfljoQoa"
        }
      ],
      "updated": 1,
      "link": null,
      "locked": false
    },
    {
      "id": "AjIhKtJ0",
      "type": "text",
      "x": 50,
      "y": 120.0,
      "width": 280,
      "height": 50,
      "angle": 0,
      "strokeColor": "#1e1e1e",
      "backgroundColor": "transparent",
      "fillStyle": "solid",
      "strokeWidth": 2,
      "strokeStyle": "solid",
      "roughness": 1,
      "opacity": 100,
      "groupIds": [],
      "frameId": null,
      "roundness": null,
      "seed": 776213900,
      "version": 1,
      "versionNonce": 442620899,
      "isDeleted": false,
      "boundElements": [],
      "updated": 1,
      "link": null,
      "locked": false,
      "text": "ノートを開く\n（300ms 待って確かめる）",
      "rawText": "ノートを開く\n（300ms 待って確かめる）",
      "originalText": "ノートを開く\n（300ms 待って確かめる）",
      "fontSize": 20,
      "fontFamily": 5,
      "textAlign": "center",
      "verticalAlign": "middle",
      "containerId": "KLzdocJ2",
      "autoResize": true,
      "lineHeight": 1.25
    },
    {
      "id": "LKOmxgJT",
      "type": "rectangle",
      "x": 40,
      "y": 230,
      "width": 300,
      "height": 95,
      "angle": 0,
      "strokeColor": "#1e1e1e",
      "backgroundColor": "#fff3bf",
      "fillStyle": "solid",
      "strokeWidth": 2,
      "strokeStyle": "solid",
      "roughness": 1,
      "opacity": 100,
      "groupIds": [],
      "frameId": null,
      "roundness": {
        "type": 3
      },
      "seed": 269676600,
      "version": 1,
      "versionNonce": 255985077,
      "isDeleted": false,
      "boundElements": [
        {
          "type": "text",
          "id": "NnFRIBXu"
        },
        {
          "type": "arrow",
          "id": "jfljoQoa"
        },
        {
          "type": "arrow",
          "id": "qsajAIxN"
        }
      ],
      "updated": 1,
      "link": null,
      "locked": false
    },
    {
      "id": "NnFRIBXu",
      "type": "text",
      "x": 50,
      "y": 240.0,
      "width": 280,
      "height": 75,
      "angle": 0,
      "strokeColor": "#1e1e1e",
      "backgroundColor": "transparent",
      "fillStyle": "solid",
      "strokeWidth": 2,
      "strokeStyle": "solid",
      "roughness": 1,
      "opacity": 100,
      "groupIds": [],
      "frameId": null,
      "roundness": null,
      "seed": 1999744785,
      "version": 1,
      "versionNonce": 1946412081,
      "isDeleted": false,
      "boundElements": [],
      "updated": 1,
      "link": null,
      "locked": false,
      "text": "01_data の下のノート？\n（Excalidraw・MarkMind は\n対象外）",
      "rawText": "01_data の下のノート？\n（Excalidraw・MarkMind は\n対象外）",
      "originalText": "01_data の下のノート？\n（Excalidraw・MarkMind は\n対象外）",
      "fontSize": 20,
      "fontFamily": 5,
      "textAlign": "center",
      "verticalAlign": "middle",
      "containerId": "LKOmxgJT",
      "autoResize": true,
      "lineHeight": 1.25
    },
    {
      "id": "xtpYlSXp",
      "type": "diamond",
      "x": 40,
      "y": 380,
      "width": 300,
      "height": 80,
      "angle": 0,
      "strokeColor": "#1e1e1e",
      "backgroundColor": "#fff3bf",
      "fillStyle": "solid",
      "strokeWidth": 2,
      "strokeStyle": "solid",
      "roughness": 1,
      "opacity": 100,
      "groupIds": [],
      "frameId": null,
      "roundness": {
        "type": 2
      },
      "seed": 351564608,
      "version": 1,
      "versionNonce": 1289560150,
      "isDeleted": false,
      "boundElements": [
        {
          "type": "text",
          "id": "HF4vUCsM"
        },
        {
          "type": "arrow",
          "id": "qsajAIxN"
        },
        {
          "type": "arrow",
          "id": "53X83RZJ"
        },
        {
          "type": "arrow",
          "id": "E1SkHbn8"
        }
      ],
      "updated": 1,
      "link": null,
      "locked": false
    },
    {
      "id": "HF4vUCsM",
      "type": "text",
      "x": 50,
      "y": 407.5,
      "width": 280,
      "height": 25,
      "angle": 0,
      "strokeColor": "#1e1e1e",
      "backgroundColor": "transparent",
      "fillStyle": "solid",
      "strokeWidth": 2,
      "strokeStyle": "solid",
      "roughness": 1,
      "opacity": 100,
      "groupIds": [],
      "frameId": null,
      "roundness": null,
      "seed": 314395343,
      "version": 1,
      "versionNonce": 507088657,
      "isDeleted": false,
      "boundElements": [],
      "updated": 1,
      "link": null,
      "locked": false,
      "text": "modified に値がある？",
      "rawText": "modified に値がある？",
      "originalText": "modified に値がある？",
      "fontSize": 20,
      "fontFamily": 5,
      "textAlign": "center",
      "verticalAlign": "middle",
      "containerId": "xtpYlSXp",
      "autoResize": true,
      "lineHeight": 1.25
    },
    {
      "id": "GAkWvj7F",
      "type": "rectangle",
      "x": 40,
      "y": 520,
      "width": 300,
      "height": 90,
      "angle": 0,
      "strokeColor": "#1e1e1e",
      "backgroundColor": "#fff3bf",
      "fillStyle": "solid",
      "strokeWidth": 2,
      "strokeStyle": "solid",
      "roughness": 1,
      "opacity": 100,
      "groupIds": [],
      "frameId": null,
      "roundness": {
        "type": 3
      },
      "seed": 1811180650,
      "version": 1,
      "versionNonce": 168393880,
      "isDeleted": false,
      "boundElements": [
        {
          "type": "text",
          "id": "9QeWJKY4"
        },
        {
          "type": "arrow",
          "id": "53X83RZJ"
        },
        {
          "type": "arrow",
          "id": "CkhvMdga"
        },
        {
          "type": "arrow",
          "id": "Oq9wMxEh"
        }
      ],
      "updated": 1,
      "link": null,
      "locked": false
    },
    {
      "id": "9QeWJKY4",
      "type": "text",
      "x": 50,
      "y": 540.0,
      "width": 280,
      "height": 50,
      "angle": 0,
      "strokeColor": "#1e1e1e",
      "backgroundColor": "transparent",
      "fillStyle": "solid",
      "strokeWidth": 2,
      "strokeStyle": "solid",
      "roughness": 1,
      "opacity": 100,
      "groupIds": [],
      "frameId": null,
      "roundness": null,
      "seed": 1347535309,
      "version": 1,
      "versionNonce": 1460814403,
      "isDeleted": false,
      "boundElements": [],
      "updated": 1,
      "link": null,
      "locked": false,
      "text": "最終更新日時（mtime）\nを取得できる？",
      "rawText": "最終更新日時（mtime）\nを取得できる？",
      "originalText": "最終更新日時（mtime）\nを取得できる？",
      "fontSize": 20,
      "fontFamily": 5,
      "textAlign": "center",
      "verticalAlign": "middle",
      "containerId": "GAkWvj7F",
      "autoResize": true,
      "lineHeight": 1.25
    },
    {
      "id": "SwMFLZDe",
      "type": "rectangle",
      "x": 40,
      "y": 670,
      "width": 300,
      "height": 95,
      "angle": 0,
      "strokeColor": "#1e1e1e",
      "backgroundColor": "#b2f2bb",
      "fillStyle": "solid",
      "strokeWidth": 2,
      "strokeStyle": "solid",
      "roughness": 1,
      "opacity": 100,
      "groupIds": [],
      "frameId": null,
      "roundness": {
        "type": 3
      },
      "seed": 401991736,
      "version": 1,
      "versionNonce": 1159380354,
      "isDeleted": false,
      "boundElements": [
        {
          "type": "text",
          "id": "ESQedUSt"
        },
        {
          "type": "arrow",
          "id": "CkhvMdga"
        }
      ],
      "updated": 1,
      "link": null,
      "locked": false
    },
    {
      "id": "ESQedUSt",
      "type": "text",
      "x": 50,
      "y": 680.0,
      "width": 280,
      "height": 75,
      "angle": 0,
      "strokeColor": "#1e1e1e",
      "backgroundColor": "transparent",
      "fillStyle": "solid",
      "strokeWidth": 2,
      "strokeStyle": "solid",
      "roughness": 1,
      "opacity": 100,
      "groupIds": [],
      "frameId": null,
      "roundness": null,
      "seed": 1914012529,
      "version": 1,
      "versionNonce": 1222328496,
      "isDeleted": false,
      "boundElements": [],
      "updated": 1,
      "link": null,
      "locked": false,
      "text": "mtime を JST にして\nmodified を書く\n（無ければフロントマターも作る）",
      "rawText": "mtime を JST にして\nmodified を書く\n（無ければフロントマターも作る）",
      "originalText": "mtime を JST にして\nmodified を書く\n（無ければフロントマターも作る）",
      "fontSize": 20,
      "fontFamily": 5,
      "textAlign": "center",
      "verticalAlign": "middle",
      "containerId": "SwMFLZDe",
      "autoResize": true,
      "lineHeight": 1.25
    },
    {
      "id": "Ty4Qwb8D",
      "type": "rectangle",
      "x": 380,
      "y": 535,
      "width": 220,
      "height": 70,
      "angle": 0,
      "strokeColor": "#1e1e1e",
      "backgroundColor": "#ffc9c9",
      "fillStyle": "solid",
      "strokeWidth": 2,
      "strokeStyle": "solid",
      "roughness": 1,
      "opacity": 100,
      "groupIds": [],
      "frameId": null,
      "roundness": {
        "type": 3
      },
      "seed": 1526706730,
      "version": 1,
      "versionNonce": 721762279,
      "isDeleted": false,
      "boundElements": [
        {
          "type": "text",
          "id": "NhFdnXsi"
        },
        {
          "type": "arrow",
          "id": "Oq9wMxEh"
        }
      ],
      "updated": 1,
      "link": null,
      "locked": false
    },
    {
      "id": "NhFdnXsi",
      "type": "text",
      "x": 390,
      "y": 545.0,
      "width": 200,
      "height": 50,
      "angle": 0,
      "strokeColor": "#1e1e1e",
      "backgroundColor": "transparent",
      "fillStyle": "solid",
      "strokeWidth": 2,
      "strokeStyle": "solid",
      "roughness": 1,
      "opacity": 100,
      "groupIds": [],
      "frameId": null,
      "roundness": null,
      "seed": 1063497604,
      "version": 1,
      "versionNonce": 1708957521,
      "isDeleted": false,
      "boundElements": [],
      "updated": 1,
      "link": null,
      "locked": false,
      "text": "推測せず書かない\n「取得できない」と通知",
      "rawText": "推測せず書かない\n「取得できない」と通知",
      "originalText": "推測せず書かない\n「取得できない」と通知",
      "fontSize": 20,
      "fontFamily": 5,
      "textAlign": "center",
      "verticalAlign": "middle",
      "containerId": "Ty4Qwb8D",
      "autoResize": true,
      "lineHeight": 1.25
    },
    {
      "id": "z63FfkCz",
      "type": "rectangle",
      "x": 380,
      "y": 390,
      "width": 220,
      "height": 60,
      "angle": 0,
      "strokeColor": "#1e1e1e",
      "backgroundColor": "#e9ecef",
      "fillStyle": "solid",
      "strokeWidth": 2,
      "strokeStyle": "solid",
      "roughness": 1,
      "opacity": 100,
      "groupIds": [],
      "frameId": null,
      "roundness": {
        "type": 3
      },
      "seed": 1193309984,
      "version": 1,
      "versionNonce": 588093311,
      "isDeleted": false,
      "boundElements": [
        {
          "type": "text",
          "id": "0B3JrTAw"
        },
        {
          "type": "arrow",
          "id": "E1SkHbn8"
        }
      ],
      "updated": 1,
      "link": null,
      "locked": false
    },
    {
      "id": "0B3JrTAw",
      "type": "text",
      "x": 390,
      "y": 407.5,
      "width": 200,
      "height": 25,
      "angle": 0,
      "strokeColor": "#1e1e1e",
      "backgroundColor": "transparent",
      "fillStyle": "solid",
      "strokeWidth": 2,
      "strokeStyle": "solid",
      "roughness": 1,
      "opacity": 100,
      "groupIds": [],
      "frameId": null,
      "roundness": null,
      "seed": 1633982922,
      "version": 1,
      "versionNonce": 991070208,
      "isDeleted": false,
      "boundElements": [],
      "updated": 1,
      "link": null,
      "locked": false,
      "text": "何もしない",
      "rawText": "何もしない",
      "originalText": "何もしない",
      "fontSize": 20,
      "fontFamily": 5,
      "textAlign": "center",
      "verticalAlign": "middle",
      "containerId": "z63FfkCz",
      "autoResize": true,
      "lineHeight": 1.25
    },
    {
      "id": "jfljoQoa",
      "type": "arrow",
      "x": 190.0,
      "y": 180,
      "width": 0.0,
      "height": 50,
      "angle": 0,
      "strokeColor": "#1e1e1e",
      "backgroundColor": "transparent",
      "fillStyle": "solid",
      "strokeWidth": 2,
      "strokeStyle": "solid",
      "roughness": 1,
      "opacity": 100,
      "groupIds": [],
      "frameId": null,
      "roundness": {
        "type": 2
      },
      "seed": 2082899072,
      "version": 1,
      "versionNonce": 783156688,
      "isDeleted": false,
      "boundElements": [],
      "updated": 1,
      "link": null,
      "locked": false,
      "points": [
        [
          0,
          0
        ],
        [
          0.0,
          50
        ]
      ],
      "lastCommittedPoint": null,
      "startBinding": {
        "elementId": "KLzdocJ2",
        "focus": 0,
        "gap": 4
      },
      "endBinding": {
        "elementId": "LKOmxgJT",
        "focus": 0,
        "gap": 4
      },
      "startArrowhead": null,
      "endArrowhead": "arrow",
      "elbowed": false
    },
    {
      "id": "qsajAIxN",
      "type": "arrow",
      "x": 190.0,
      "y": 325,
      "width": 0.0,
      "height": 55,
      "angle": 0,
      "strokeColor": "#1e1e1e",
      "backgroundColor": "transparent",
      "fillStyle": "solid",
      "strokeWidth": 2,
      "strokeStyle": "solid",
      "roughness": 1,
      "opacity": 100,
      "groupIds": [],
      "frameId": null,
      "roundness": {
        "type": 2
      },
      "seed": 1368426742,
      "version": 1,
      "versionNonce": 538981927,
      "isDeleted": false,
      "boundElements": [],
      "updated": 1,
      "link": null,
      "locked": false,
      "points": [
        [
          0,
          0
        ],
        [
          0.0,
          55
        ]
      ],
      "lastCommittedPoint": null,
      "startBinding": {
        "elementId": "LKOmxgJT",
        "focus": 0,
        "gap": 4
      },
      "endBinding": {
        "elementId": "xtpYlSXp",
        "focus": 0,
        "gap": 4
      },
      "startArrowhead": null,
      "endArrowhead": "arrow",
      "elbowed": false
    },
    {
      "id": "S2G8NPRV",
      "type": "text",
      "x": 198.0,
      "y": 340.5,
      "width": 60,
      "height": 25,
      "angle": 0,
      "strokeColor": "#1e1e1e",
      "backgroundColor": "transparent",
      "fillStyle": "solid",
      "strokeWidth": 2,
      "strokeStyle": "solid",
      "roughness": 1,
      "opacity": 100,
      "groupIds": [],
      "frameId": null,
      "roundness": null,
      "seed": 231897702,
      "version": 1,
      "versionNonce": 1961269854,
      "isDeleted": false,
      "boundElements": [],
      "updated": 1,
      "link": null,
      "locked": false,
      "text": "はい",
      "rawText": "はい",
      "originalText": "はい",
      "fontSize": 16,
      "fontFamily": 5,
      "textAlign": "left",
      "verticalAlign": "top",
      "containerId": null,
      "autoResize": true,
      "lineHeight": 1.25
    },
    {
      "id": "53X83RZJ",
      "type": "arrow",
      "x": 190.0,
      "y": 460,
      "width": 0.0,
      "height": 60,
      "angle": 0,
      "strokeColor": "#1e1e1e",
      "backgroundColor": "transparent",
      "fillStyle": "solid",
      "strokeWidth": 2,
      "strokeStyle": "solid",
      "roughness": 1,
      "opacity": 100,
      "groupIds": [],
      "frameId": null,
      "roundness": {
        "type": 2
      },
      "seed": 1685254564,
      "version": 1,
      "versionNonce": 1709696036,
      "isDeleted": false,
      "boundElements": [],
      "updated": 1,
      "link": null,
      "locked": false,
      "points": [
        [
          0,
          0
        ],
        [
          0.0,
          60
        ]
      ],
      "lastCommittedPoint": null,
      "startBinding": {
        "elementId": "xtpYlSXp",
        "focus": 0,
        "gap": 4
      },
      "endBinding": {
        "elementId": "GAkWvj7F",
        "focus": 0,
        "gap": 4
      },
      "startArrowhead": null,
      "endArrowhead": "arrow",
      "elbowed": false
    },
    {
      "id": "zzgEOzdm",
      "type": "text",
      "x": 198.0,
      "y": 478.0,
      "width": 60,
      "height": 25,
      "angle": 0,
      "strokeColor": "#1e1e1e",
      "backgroundColor": "transparent",
      "fillStyle": "solid",
      "strokeWidth": 2,
      "strokeStyle": "solid",
      "roughness": 1,
      "opacity": 100,
      "groupIds": [],
      "frameId": null,
      "roundness": null,
      "seed": 289255806,
      "version": 1,
      "versionNonce": 896631051,
      "isDeleted": false,
      "boundElements": [],
      "updated": 1,
      "link": null,
      "locked": false,
      "text": "いいえ",
      "rawText": "いいえ",
      "originalText": "いいえ",
      "fontSize": 16,
      "fontFamily": 5,
      "textAlign": "left",
      "verticalAlign": "top",
      "containerId": null,
      "autoResize": true,
      "lineHeight": 1.25
    },
    {
      "id": "CkhvMdga",
      "type": "arrow",
      "x": 190.0,
      "y": 610,
      "width": 0.0,
      "height": 60,
      "angle": 0,
      "strokeColor": "#1e1e1e",
      "backgroundColor": "transparent",
      "fillStyle": "solid",
      "strokeWidth": 2,
      "strokeStyle": "solid",
      "roughness": 1,
      "opacity": 100,
      "groupIds": [],
      "frameId": null,
      "roundness": {
        "type": 2
      },
      "seed": 649677952,
      "version": 1,
      "versionNonce": 435786141,
      "isDeleted": false,
      "boundElements": [],
      "updated": 1,
      "link": null,
      "locked": false,
      "points": [
        [
          0,
          0
        ],
        [
          0.0,
          60
        ]
      ],
      "lastCommittedPoint": null,
      "startBinding": {
        "elementId": "GAkWvj7F",
        "focus": 0,
        "gap": 4
      },
      "endBinding": {
        "elementId": "SwMFLZDe",
        "focus": 0,
        "gap": 4
      },
      "startArrowhead": null,
      "endArrowhead": "arrow",
      "elbowed": false
    },
    {
      "id": "8xNbe3nN",
      "type": "text",
      "x": 198.0,
      "y": 628.0,
      "width": 60,
      "height": 25,
      "angle": 0,
      "strokeColor": "#1e1e1e",
      "backgroundColor": "transparent",
      "fillStyle": "solid",
      "strokeWidth": 2,
      "strokeStyle": "solid",
      "roughness": 1,
      "opacity": 100,
      "groupIds": [],
      "frameId": null,
      "roundness": null,
      "seed": 1615892811,
      "version": 1,
      "versionNonce": 638019486,
      "isDeleted": false,
      "boundElements": [],
      "updated": 1,
      "link": null,
      "locked": false,
      "text": "はい",
      "rawText": "はい",
      "originalText": "はい",
      "fontSize": 16,
      "fontFamily": 5,
      "textAlign": "left",
      "verticalAlign": "top",
      "containerId": null,
      "autoResize": true,
      "lineHeight": 1.25
    },
    {
      "id": "Oq9wMxEh",
      "type": "arrow",
      "x": 340,
      "y": 565.0,
      "width": 40,
      "height": 5.0,
      "angle": 0,
      "strokeColor": "#1e1e1e",
      "backgroundColor": "transparent",
      "fillStyle": "solid",
      "strokeWidth": 2,
      "strokeStyle": "solid",
      "roughness": 1,
      "opacity": 100,
      "groupIds": [],
      "frameId": null,
      "roundness": {
        "type": 2
      },
      "seed": 495439556,
      "version": 1,
      "versionNonce": 2096236325,
      "isDeleted": false,
      "boundElements": [],
      "updated": 1,
      "link": null,
      "locked": false,
      "points": [
        [
          0,
          0
        ],
        [
          40,
          5.0
        ]
      ],
      "lastCommittedPoint": null,
      "startBinding": {
        "elementId": "GAkWvj7F",
        "focus": 0,
        "gap": 4
      },
      "endBinding": {
        "elementId": "Ty4Qwb8D",
        "focus": 0,
        "gap": 4
      },
      "startArrowhead": null,
      "endArrowhead": "arrow",
      "elbowed": false
    },
    {
      "id": "DEEtfjgV",
      "type": "text",
      "x": 368.0,
      "y": 555.5,
      "width": 60,
      "height": 25,
      "angle": 0,
      "strokeColor": "#1e1e1e",
      "backgroundColor": "transparent",
      "fillStyle": "solid",
      "strokeWidth": 2,
      "strokeStyle": "solid",
      "roughness": 1,
      "opacity": 100,
      "groupIds": [],
      "frameId": null,
      "roundness": null,
      "seed": 1471609727,
      "version": 1,
      "versionNonce": 1137122203,
      "isDeleted": false,
      "boundElements": [],
      "updated": 1,
      "link": null,
      "locked": false,
      "text": "いいえ",
      "rawText": "いいえ",
      "originalText": "いいえ",
      "fontSize": 16,
      "fontFamily": 5,
      "textAlign": "left",
      "verticalAlign": "top",
      "containerId": null,
      "autoResize": true,
      "lineHeight": 1.25
    },
    {
      "id": "E1SkHbn8",
      "type": "arrow",
      "x": 340,
      "y": 420.0,
      "width": 40,
      "height": 0.0,
      "angle": 0,
      "strokeColor": "#1e1e1e",
      "backgroundColor": "transparent",
      "fillStyle": "solid",
      "strokeWidth": 2,
      "strokeStyle": "solid",
      "roughness": 1,
      "opacity": 100,
      "groupIds": [],
      "frameId": null,
      "roundness": {
        "type": 2
      },
      "seed": 1553714998,
      "version": 1,
      "versionNonce": 629653100,
      "isDeleted": false,
      "boundElements": [],
      "updated": 1,
      "link": null,
      "locked": false,
      "points": [
        [
          0,
          0
        ],
        [
          40,
          0.0
        ]
      ],
      "lastCommittedPoint": null,
      "startBinding": {
        "elementId": "xtpYlSXp",
        "focus": 0,
        "gap": 4
      },
      "endBinding": {
        "elementId": "z63FfkCz",
        "focus": 0,
        "gap": 4
      },
      "startArrowhead": null,
      "endArrowhead": "arrow",
      "elbowed": false
    },
    {
      "id": "SI6bWHtP",
      "type": "text",
      "x": 368.0,
      "y": 408.0,
      "width": 60,
      "height": 25,
      "angle": 0,
      "strokeColor": "#1e1e1e",
      "backgroundColor": "transparent",
      "fillStyle": "solid",
      "strokeWidth": 2,
      "strokeStyle": "solid",
      "roughness": 1,
      "opacity": 100,
      "groupIds": [],
      "frameId": null,
      "roundness": null,
      "seed": 390887331,
      "version": 1,
      "versionNonce": 1121481225,
      "isDeleted": false,
      "boundElements": [],
      "updated": 1,
      "link": null,
      "locked": false,
      "text": "はい",
      "rawText": "はい",
      "originalText": "はい",
      "fontSize": 16,
      "fontFamily": 5,
      "textAlign": "left",
      "verticalAlign": "top",
      "containerId": null,
      "autoResize": true,
      "lineHeight": 1.25
    },
    {
      "id": "Hx6kwXoI",
      "type": "rectangle",
      "x": 660,
      "y": 110,
      "width": 300,
      "height": 70,
      "angle": 0,
      "strokeColor": "#1e1e1e",
      "backgroundColor": "#a5d8ff",
      "fillStyle": "solid",
      "strokeWidth": 2,
      "strokeStyle": "solid",
      "roughness": 1,
      "opacity": 100,
      "groupIds": [],
      "frameId": null,
      "roundness": {
        "type": 3
      },
      "seed": 1415900355,
      "version": 1,
      "versionNonce": 957956675,
      "isDeleted": false,
      "boundElements": [
        {
          "type": "text",
          "id": "NZYW2mZp"
        },
        {
          "type": "arrow",
          "id": "1id6Vw5D"
        }
      ],
      "updated": 1,
      "link": null,
      "locked": false
    },
    {
      "id": "NZYW2mZp",
      "type": "text",
      "x": 670,
      "y": 132.5,
      "width": 280,
      "height": 25,
      "angle": 0,
      "strokeColor": "#1e1e1e",
      "backgroundColor": "transparent",
      "fillStyle": "solid",
      "strokeWidth": 2,
      "strokeStyle": "solid",
      "roughness": 1,
      "opacity": 100,
      "groupIds": [],
      "frameId": null,
      "roundness": null,
      "seed": 1720926263,
      "version": 1,
      "versionNonce": 973838694,
      "isDeleted": false,
      "boundElements": [],
      "updated": 1,
      "link": null,
      "locked": false,
      "text": "本文を入力",
      "rawText": "本文を入力",
      "originalText": "本文を入力",
      "fontSize": 20,
      "fontFamily": 5,
      "textAlign": "center",
      "verticalAlign": "middle",
      "containerId": "Hx6kwXoI",
      "autoResize": true,
      "lineHeight": 1.25
    },
    {
      "id": "mHFwUbbY",
      "type": "rectangle",
      "x": 660,
      "y": 230,
      "width": 300,
      "height": 95,
      "angle": 0,
      "strokeColor": "#1e1e1e",
      "backgroundColor": "#d0bfff",
      "fillStyle": "solid",
      "strokeWidth": 2,
      "strokeStyle": "solid",
      "roughness": 1,
      "opacity": 100,
      "groupIds": [],
      "frameId": null,
      "roundness": {
        "type": 3
      },
      "seed": 1200093500,
      "version": 1,
      "versionNonce": 2028255630,
      "isDeleted": false,
      "boundElements": [
        {
          "type": "text",
          "id": "qmSM9wCZ"
        },
        {
          "type": "arrow",
          "id": "1id6Vw5D"
        },
        {
          "type": "arrow",
          "id": "IjHGb3CX"
        }
      ],
      "updated": 1,
      "link": null,
      "locked": false
    },
    {
      "id": "qmSM9wCZ",
      "type": "text",
      "x": 670,
      "y": 240.0,
      "width": 280,
      "height": 75,
      "angle": 0,
      "strokeColor": "#1e1e1e",
      "backgroundColor": "transparent",
      "fillStyle": "solid",
      "strokeWidth": 2,
      "strokeStyle": "solid",
      "roughness": 1,
      "opacity": 100,
      "groupIds": [],
      "frameId": null,
      "roundness": null,
      "seed": 1501175504,
      "version": 1,
      "versionNonce": 1566099206,
      "isDeleted": false,
      "boundElements": [],
      "updated": 1,
      "link": null,
      "locked": false,
      "text": "最後の入力から1秒待つ\n（入力し始めたときの\nファイルの内容を読んでおく）",
      "rawText": "最後の入力から1秒待つ\n（入力し始めたときの\nファイルの内容を読んでおく）",
      "originalText": "最後の入力から1秒待つ\n（入力し始めたときの\nファイルの内容を読んでおく）",
      "fontSize": 20,
      "fontFamily": 5,
      "textAlign": "center",
      "verticalAlign": "middle",
      "containerId": "mHFwUbbY",
      "autoResize": true,
      "lineHeight": 1.25
    },
    {
      "id": "fogoEmvn",
      "type": "rectangle",
      "x": 660,
      "y": 380,
      "width": 300,
      "height": 90,
      "angle": 0,
      "strokeColor": "#1e1e1e",
      "backgroundColor": "#fff3bf",
      "fillStyle": "solid",
      "strokeWidth": 2,
      "strokeStyle": "solid",
      "roughness": 1,
      "opacity": 100,
      "groupIds": [],
      "frameId": null,
      "roundness": {
        "type": 3
      },
      "seed": 2072980150,
      "version": 1,
      "versionNonce": 8196149,
      "isDeleted": false,
      "boundElements": [
        {
          "type": "text",
          "id": "E6PwZPf1"
        },
        {
          "type": "arrow",
          "id": "IjHGb3CX"
        },
        {
          "type": "arrow",
          "id": "XZjljENU"
        },
        {
          "type": "arrow",
          "id": "pmrcXgGC"
        }
      ],
      "updated": 1,
      "link": null,
      "locked": false
    },
    {
      "id": "E6PwZPf1",
      "type": "text",
      "x": 670,
      "y": 400.0,
      "width": 280,
      "height": 50,
      "angle": 0,
      "strokeColor": "#1e1e1e",
      "backgroundColor": "transparent",
      "fillStyle": "solid",
      "strokeWidth": 2,
      "strokeStyle": "solid",
      "roughness": 1,
      "opacity": 100,
      "groupIds": [],
      "frameId": null,
      "roundness": null,
      "seed": 514982154,
      "version": 1,
      "versionNonce": 1668748296,
      "isDeleted": false,
      "boundElements": [],
      "updated": 1,
      "link": null,
      "locked": false,
      "text": "modified の行のほかに\n内容が変わった？",
      "rawText": "modified の行のほかに\n内容が変わった？",
      "originalText": "modified の行のほかに\n内容が変わった？",
      "fontSize": 20,
      "fontFamily": 5,
      "textAlign": "center",
      "verticalAlign": "middle",
      "containerId": "fogoEmvn",
      "autoResize": true,
      "lineHeight": 1.25
    },
    {
      "id": "YTWmE4lB",
      "type": "rectangle",
      "x": 660,
      "y": 530,
      "width": 300,
      "height": 80,
      "angle": 0,
      "strokeColor": "#1e1e1e",
      "backgroundColor": "#b2f2bb",
      "fillStyle": "solid",
      "strokeWidth": 2,
      "strokeStyle": "solid",
      "roughness": 1,
      "opacity": 100,
      "groupIds": [],
      "frameId": null,
      "roundness": {
        "type": 3
      },
      "seed": 1428150522,
      "version": 1,
      "versionNonce": 372587780,
      "isDeleted": false,
      "boundElements": [
        {
          "type": "text",
          "id": "Z8UzDzV8"
        },
        {
          "type": "arrow",
          "id": "XZjljENU"
        },
        {
          "type": "arrow",
          "id": "GIZEG8pS"
        }
      ],
      "updated": 1,
      "link": null,
      "locked": false
    },
    {
      "id": "Z8UzDzV8",
      "type": "text",
      "x": 670,
      "y": 545.0,
      "width": 280,
      "height": 50,
      "angle": 0,
      "strokeColor": "#1e1e1e",
      "backgroundColor": "transparent",
      "fillStyle": "solid",
      "strokeWidth": 2,
      "strokeStyle": "solid",
      "roughness": 1,
      "opacity": 100,
      "groupIds": [],
      "frameId": null,
      "roundness": null,
      "seed": 364725392,
      "version": 1,
      "versionNonce": 682281554,
      "isDeleted": false,
      "boundElements": [],
      "updated": 1,
      "link": null,
      "locked": false,
      "text": "modified を今の日時（JST）\nに書き換える",
      "rawText": "modified を今の日時（JST）\nに書き換える",
      "originalText": "modified を今の日時（JST）\nに書き換える",
      "fontSize": 20,
      "fontFamily": 5,
      "textAlign": "center",
      "verticalAlign": "middle",
      "containerId": "YTWmE4lB",
      "autoResize": true,
      "lineHeight": 1.25
    },
    {
      "id": "kibjL5DZ",
      "type": "rectangle",
      "x": 1000,
      "y": 390,
      "width": 200,
      "height": 70,
      "angle": 0,
      "strokeColor": "#1e1e1e",
      "backgroundColor": "#e9ecef",
      "fillStyle": "solid",
      "strokeWidth": 2,
      "strokeStyle": "solid",
      "roughness": 1,
      "opacity": 100,
      "groupIds": [],
      "frameId": null,
      "roundness": {
        "type": 3
      },
      "seed": 627813882,
      "version": 1,
      "versionNonce": 2037347502,
      "isDeleted": false,
      "boundElements": [
        {
          "type": "text",
          "id": "Q7wjJJib"
        },
        {
          "type": "arrow",
          "id": "pmrcXgGC"
        }
      ],
      "updated": 1,
      "link": null,
      "locked": false
    },
    {
      "id": "Q7wjJJib",
      "type": "text",
      "x": 1010,
      "y": 400.0,
      "width": 180,
      "height": 50,
      "angle": 0,
      "strokeColor": "#1e1e1e",
      "backgroundColor": "transparent",
      "fillStyle": "solid",
      "strokeWidth": 2,
      "strokeStyle": "solid",
      "roughness": 1,
      "opacity": 100,
      "groupIds": [],
      "frameId": null,
      "roundness": null,
      "seed": 61172930,
      "version": 1,
      "versionNonce": 441402618,
      "isDeleted": false,
      "boundElements": [],
      "updated": 1,
      "link": null,
      "locked": false,
      "text": "何もしない\n（読み込みなど）",
      "rawText": "何もしない\n（読み込みなど）",
      "originalText": "何もしない\n（読み込みなど）",
      "fontSize": 20,
      "fontFamily": 5,
      "textAlign": "center",
      "verticalAlign": "middle",
      "containerId": "kibjL5DZ",
      "autoResize": true,
      "lineHeight": 1.25
    },
    {
      "id": "HV7iB3m0",
      "type": "rectangle",
      "x": 560,
      "y": 670,
      "width": 500,
      "height": 95,
      "angle": 0,
      "strokeColor": "#1e1e1e",
      "backgroundColor": "#e7f5ff",
      "fillStyle": "solid",
      "strokeWidth": 2,
      "strokeStyle": "solid",
      "roughness": 1,
      "opacity": 100,
      "groupIds": [],
      "frameId": null,
      "roundness": {
        "type": 3
      },
      "seed": 906419965,
      "version": 1,
      "versionNonce": 120232147,
      "isDeleted": false,
      "boundElements": [
        {
          "type": "text",
          "id": "qnsGpWLu"
        },
        {
          "type": "arrow",
          "id": "GIZEG8pS"
        }
      ],
      "updated": 1,
      "link": null,
      "locked": false
    },
    {
      "id": "qnsGpWLu",
      "type": "text",
      "x": 570,
      "y": 680.0,
      "width": 480,
      "height": 75,
      "angle": 0,
      "strokeColor": "#1e1e1e",
      "backgroundColor": "transparent",
      "fillStyle": "solid",
      "strokeWidth": 2,
      "strokeStyle": "solid",
      "roughness": 1,
      "opacity": 100,
      "groupIds": [],
      "frameId": null,
      "roundness": null,
      "seed": 1113963314,
      "version": 1,
      "versionNonce": 1799645191,
      "isDeleted": false,
      "boundElements": [],
      "updated": 1,
      "link": null,
      "locked": false,
      "text": "編集モード: エディタを書き換え（Undo に入れない）\nそれ以外: ファイルを書き換え\n自分の書き換えの editor-change は数えない",
      "rawText": "編集モード: エディタを書き換え（Undo に入れない）\nそれ以外: ファイルを書き換え\n自分の書き換えの editor-change は数えない",
      "originalText": "編集モード: エディタを書き換え（Undo に入れない）\nそれ以外: ファイルを書き換え\n自分の書き換えの editor-change は数えない",
      "fontSize": 20,
      "fontFamily": 5,
      "textAlign": "center",
      "verticalAlign": "middle",
      "containerId": "HV7iB3m0",
      "autoResize": true,
      "lineHeight": 1.25
    },
    {
      "id": "1id6Vw5D",
      "type": "arrow",
      "x": 810.0,
      "y": 180,
      "width": 0.0,
      "height": 50,
      "angle": 0,
      "strokeColor": "#1e1e1e",
      "backgroundColor": "transparent",
      "fillStyle": "solid",
      "strokeWidth": 2,
      "strokeStyle": "solid",
      "roughness": 1,
      "opacity": 100,
      "groupIds": [],
      "frameId": null,
      "roundness": {
        "type": 2
      },
      "seed": 1806584668,
      "version": 1,
      "versionNonce": 561623934,
      "isDeleted": false,
      "boundElements": [],
      "updated": 1,
      "link": null,
      "locked": false,
      "points": [
        [
          0,
          0
        ],
        [
          0.0,
          50
        ]
      ],
      "lastCommittedPoint": null,
      "startBinding": {
        "elementId": "Hx6kwXoI",
        "focus": 0,
        "gap": 4
      },
      "endBinding": {
        "elementId": "mHFwUbbY",
        "focus": 0,
        "gap": 4
      },
      "startArrowhead": null,
      "endArrowhead": "arrow",
      "elbowed": false
    },
    {
      "id": "IjHGb3CX",
      "type": "arrow",
      "x": 810.0,
      "y": 325,
      "width": 0.0,
      "height": 55,
      "angle": 0,
      "strokeColor": "#1e1e1e",
      "backgroundColor": "transparent",
      "fillStyle": "solid",
      "strokeWidth": 2,
      "strokeStyle": "solid",
      "roughness": 1,
      "opacity": 100,
      "groupIds": [],
      "frameId": null,
      "roundness": {
        "type": 2
      },
      "seed": 786442398,
      "version": 1,
      "versionNonce": 16889874,
      "isDeleted": false,
      "boundElements": [],
      "updated": 1,
      "link": null,
      "locked": false,
      "points": [
        [
          0,
          0
        ],
        [
          0.0,
          55
        ]
      ],
      "lastCommittedPoint": null,
      "startBinding": {
        "elementId": "mHFwUbbY",
        "focus": 0,
        "gap": 4
      },
      "endBinding": {
        "elementId": "fogoEmvn",
        "focus": 0,
        "gap": 4
      },
      "startArrowhead": null,
      "endArrowhead": "arrow",
      "elbowed": false
    },
    {
      "id": "XZjljENU",
      "type": "arrow",
      "x": 810.0,
      "y": 470,
      "width": 0.0,
      "height": 60,
      "angle": 0,
      "strokeColor": "#1e1e1e",
      "backgroundColor": "transparent",
      "fillStyle": "solid",
      "strokeWidth": 2,
      "strokeStyle": "solid",
      "roughness": 1,
      "opacity": 100,
      "groupIds": [],
      "frameId": null,
      "roundness": {
        "type": 2
      },
      "seed": 516841822,
      "version": 1,
      "versionNonce": 265236939,
      "isDeleted": false,
      "boundElements": [],
      "updated": 1,
      "link": null,
      "locked": false,
      "points": [
        [
          0,
          0
        ],
        [
          0.0,
          60
        ]
      ],
      "lastCommittedPoint": null,
      "startBinding": {
        "elementId": "fogoEmvn",
        "focus": 0,
        "gap": 4
      },
      "endBinding": {
        "elementId": "YTWmE4lB",
        "focus": 0,
        "gap": 4
      },
      "startArrowhead": null,
      "endArrowhead": "arrow",
      "elbowed": false
    },
    {
      "id": "uRHHJEYX",
      "type": "text",
      "x": 818.0,
      "y": 488.0,
      "width": 60,
      "height": 25,
      "angle": 0,
      "strokeColor": "#1e1e1e",
      "backgroundColor": "transparent",
      "fillStyle": "solid",
      "strokeWidth": 2,
      "strokeStyle": "solid",
      "roughness": 1,
      "opacity": 100,
      "groupIds": [],
      "frameId": null,
      "roundness": null,
      "seed": 455736474,
      "version": 1,
      "versionNonce": 244051093,
      "isDeleted": false,
      "boundElements": [],
      "updated": 1,
      "link": null,
      "locked": false,
      "text": "はい",
      "rawText": "はい",
      "originalText": "はい",
      "fontSize": 16,
      "fontFamily": 5,
      "textAlign": "left",
      "verticalAlign": "top",
      "containerId": null,
      "autoResize": true,
      "lineHeight": 1.25
    },
    {
      "id": "pmrcXgGC",
      "type": "arrow",
      "x": 960,
      "y": 425.0,
      "width": 40,
      "height": 0.0,
      "angle": 0,
      "strokeColor": "#1e1e1e",
      "backgroundColor": "transparent",
      "fillStyle": "solid",
      "strokeWidth": 2,
      "strokeStyle": "solid",
      "roughness": 1,
      "opacity": 100,
      "groupIds": [],
      "frameId": null,
      "roundness": {
        "type": 2
      },
      "seed": 119682499,
      "version": 1,
      "versionNonce": 272167094,
      "isDeleted": false,
      "boundElements": [],
      "updated": 1,
      "link": null,
      "locked": false,
      "points": [
        [
          0,
          0
        ],
        [
          40,
          0.0
        ]
      ],
      "lastCommittedPoint": null,
      "startBinding": {
        "elementId": "fogoEmvn",
        "focus": 0,
        "gap": 4
      },
      "endBinding": {
        "elementId": "kibjL5DZ",
        "focus": 0,
        "gap": 4
      },
      "startArrowhead": null,
      "endArrowhead": "arrow",
      "elbowed": false
    },
    {
      "id": "CuNGMGmS",
      "type": "text",
      "x": 988.0,
      "y": 413.0,
      "width": 60,
      "height": 25,
      "angle": 0,
      "strokeColor": "#1e1e1e",
      "backgroundColor": "transparent",
      "fillStyle": "solid",
      "strokeWidth": 2,
      "strokeStyle": "solid",
      "roughness": 1,
      "opacity": 100,
      "groupIds": [],
      "frameId": null,
      "roundness": null,
      "seed": 1190502837,
      "version": 1,
      "versionNonce": 1942810372,
      "isDeleted": false,
      "boundElements": [],
      "updated": 1,
      "link": null,
      "locked": false,
      "text": "いいえ",
      "rawText": "いいえ",
      "originalText": "いいえ",
      "fontSize": 16,
      "fontFamily": 5,
      "textAlign": "left",
      "verticalAlign": "top",
      "containerId": null,
      "autoResize": true,
      "lineHeight": 1.25
    },
    {
      "id": "GIZEG8pS",
      "type": "arrow",
      "x": 810.0,
      "y": 610,
      "width": 0.0,
      "height": 60,
      "angle": 0,
      "strokeColor": "#1e1e1e",
      "backgroundColor": "transparent",
      "fillStyle": "solid",
      "strokeWidth": 2,
      "strokeStyle": "solid",
      "roughness": 1,
      "opacity": 100,
      "groupIds": [],
      "frameId": null,
      "roundness": {
        "type": 2
      },
      "seed": 1114940396,
      "version": 1,
      "versionNonce": 870111104,
      "isDeleted": false,
      "boundElements": [],
      "updated": 1,
      "link": null,
      "locked": false,
      "points": [
        [
          0,
          0
        ],
        [
          0.0,
          60
        ]
      ],
      "lastCommittedPoint": null,
      "startBinding": {
        "elementId": "YTWmE4lB",
        "focus": 0,
        "gap": 4
      },
      "endBinding": {
        "elementId": "HV7iB3m0",
        "focus": 0,
        "gap": 4
      },
      "startArrowhead": null,
      "endArrowhead": "arrow",
      "elbowed": false
    }
  ],
  "appState": {
    "gridSize": null,
    "viewBackgroundColor": "#ffffff"
  },
  "files": {}
}
```
%%
