---
name: verify-ui
description: "MarkdownAI の入力欄（テキスト、日付、チェック、ラジオ、スライダー、選択肢、メール送信ボタン、手書きサイン）で、入力すると Card に保存される画面アプリを作ります。保存先は Card です。「申込フォーム」「アンケート」「チェックリスト」「入力画面」「記入して保存できる Card」のときに使います。署名して確定する契約書・証明書は contract-certificate を使います。"
---
# MarkdownAI の入力画面（Verify UI）の作り方

`{{MarkdownUI…}}` を Card の本文に書くと、その場所が入力欄になります。ユーザーが入力すると、値は `=` の後ろに入って Card に保存されます。JavaScript を書かなくても、入力して保存できる画面になります。

新しく作るときは、入力欄は必ず `{{MarkdownUI…}}` と書きます。古い書き方の `{{MarkdownAI…}}` もいまは同じように動きますが、MarkdownAI サーバーに移る予定のものです。ただし手書きサインの欄は MarkdownAI Verify なので、`{{MarkdownAIverify}}` などと書きます（`MarkdownUIverify` にはしない）。すでにある Card を直すときは、書かれている書き方のままにします（`MarkdownAI` と `MarkdownUI` を勝手に書き換えない）。

## 基本の形

```markdown
---
id: event-signup
title: Event Sign-up
play_mode: card
---
# Event Sign-up

Name: {{MarkdownUIinput}}

Date: {{MarkdownUIinput:date}}

Session: {{MarkdownUIselect}}
- Morning
- Afternoon
{{/MarkdownUIselect}}

Lunch: {{MarkdownUIcheck}}

Satisfaction: {{MarkdownUIslider:1,5}}

Comments: {{MarkdownUIinput:textarea}}

{{MarkdownUIbutton:mailto:office@example.com}}
```

## 入力欄

| 書き方 | 内容 |
|---|---|
| `{{MarkdownUIinput}}` | 1行のテキスト |
| `{{MarkdownUIinput:xxxx}}` / `:XXXX` / `:nnnn` / `:NNNN` | 4文字まで / ちょうど4文字 / 数字4桁まで / ちょうど4桁（数は変えられます） |
| `{{MarkdownUIinput:date}}` / `:time` / `:textarea` | 日付 / 時刻 / 複数行 |
| `{{MarkdownUIcheck}}` | チェックボックス（`{{MarkdownUIcheck:x}}` で最初からオン） |
| `{{MarkdownUIradio}}` | ラジオボタン。続けて書いた行が1グループ（`:x` で最初から選択） |
| `{{MarkdownUIslider:0,100}}` | 最小〜最大の整数 |
| `{{MarkdownUIselect}}` + Markdown のリスト + `{{/MarkdownUIselect}}` | 選択肢 |
| `{{MarkdownUIbutton:mailto}}` / `{{MarkdownUIbutton:mailto:a@example.com,b@example.com}}` | Card の内容を本文にしてメールアプリを開くボタン |
| `{{MarkdownUIimg}}` | 画像のリンク。「Image URL」ボタンで画像の URL を入力すると、その画像が通常の Markdown 画像と同じように表示され、変更・削除もできます（表の中でも使えます）。画像はアップロードされず、保存されるのは URL だけ：`{{MarkdownUIimg=https://…/photo.png}}`。URL の先の画像は、あとで変わることがあります |
| `{{MarkdownUIcalc=B2*C2}}` | 計算式。結果が表示され、式は画面から何度でも変えられます。表のセルを Excel と同じ A1 形式で参照します（表の1行目＝ヘッダー行が1行目、`\|---\|` の行は数えません）。絶対参照 `$B$2`（`$B2`、`B$2` も可）、範囲 `D2:D5`、列全体 `D:D`（その表の D 列すべて）、`+ - * /`、括弧、比較 `= <> < > <= >=`、関数 SUM / AVERAGE / MAX / MIN / COUNT / ROUND / ROUNDUP / ROUNDDOWN / ABS / IF / XLOOKUP。XLOOKUP は完全一致で最初に見つかった値を返します（縦・横どちらも可、見つからなければ `#N/A`）：同じ表なら `XLOOKUP(A5,A2:A4,C2:C4)`、別の Card・Book なら `XLOOKUP(A2,"https://www.hypercardbook.org/hypercard/price-list",1,A2:A100,C2:C100)`（検索値、URL、表の番号＝その文書で何番目の表か（テンプレート DB は 1）、検索範囲、取得範囲）。URL の文書は、開いている人が見られるもの（公開・リンク共有・自分の文書）と、同じ持ち主の文書（式に書いた範囲だけ）が読めます。読めなければ `#REF!`。コピーされた文書（テンプレートから作られた DB や契約書）は開いた人の持ち物なので、作った人の非公開の文書は読めません。配布先でも使う参照先は公開かリンク共有にします。計算に使うのは、セルに書いた数値と `{{MarkdownUIinput}}` の値です。式にスペースは書けません |
| `{{MarkdownUIbutton:new}}` / `{{MarkdownUIbutton:delete}}` | HyperBook 専用。そのページの次に新しいページを追加するボタン / 確認のあとそのページを削除するボタン（Card では押せません） |
| `{{MarkdownUIskill:pdfmake="このCardをPDFにして"}}` / `ret = {{MarkdownUIskill:pdfmake="…"}}` | Skill を起動するボタン（`:` の後ろは Skill 名、`"…"` はプロンプト。プロンプトに `"` は書けません）。押すとダイアログが開き、押した人の Skill がプロンプトと文書の全文で動きます（チャットと同じく、Skill の添付ファイルの読み込みとスクリプトの実行もできます）。上のログに実行中の様子と結果が出て、下のプロンプトを書き直して Run again で再実行できます。Apply を押すと、Skill が返した全文で文書が置き換わります。前に `ret = ` を付けると（名前は JavaScript の変数名の規則、文書の中で1回）、Skill は全文（なくてもよい）と値を分けて返し、Apply で全文があれば文書を置き換えたあと、値が `MarkdownAI.vars.ret` に入り、`document` に `markdownai:skill` イベント（`e.detail.name`、`e.detail.value`）が届きます。値は JSON ならそのオブジェクト、それ以外は文字列です。Card の JavaScript や _hyperscript（`on markdownai:skill(name, value) from document`）で使えます。押すにはログインが必要です |
| `{{MarkdownAIverify}}` / `{{myMarkdownAIverify}}` / `{{your MarkdownAIverify}}` | 手書きサイン（だれでも / 作った本人 / 相手）。何度でも書き直せます |

- これらは何度でも書き換えられ、変えるたびに Card に保存されます。
- 値を最初から入れておくときは `=` の後ろに書きます：`{{MarkdownUIinput=Taro}}`、`{{MarkdownUIcheck=x}}`、`{{MarkdownUIslider:0,100=50}}`、選択肢の項目は末尾に `=x`。
- ` ``` ` のコードブロックや `` ` `` の中に書いたものは入力欄になりません。

## 気をつけること

- **Markdown で書けるものは Markdown で書きます。** タイトル、見出し、説明文、箇条書き、表などに HTML を使いません。HTML は Markdown で書けないものだけに使います。
- 値がどこに保存されるかは、署名欄（`MarkdownAIverify`）があるかどうかで変わります。
  - **署名欄なし**：その Card に直接保存されます。書き換えられるのは、Private と Public では持ち主だけ、リンク共有では UUID のリンクを知っている人です。Public の Card は、持ち主もワークスペースで書き換えます。
  - **署名欄なしで、フロントマターに `db_mode: template`**：テンプレートになります。持ち主がワークスペースの外で開くと、入力用の Card（1回の記入につき1つ）が作られ、値はそちらに保存されます。同じ用紙を何度も使うときに書きます。
  - **署名欄あり**：いつもテンプレートになります（`db_mode` は不要）。
- `Confirm` 付きの入力欄（`{{MarkdownUIinputConfirm}}` など）は、一度確定すると画面からは変えられません。署名欄のない Card でも使えます。確定する署名 `{{MarkdownAIverifyConfirm}}` のある契約書・証明書は、`contract-certificate` Skill を使います。
- 署名欄のない Card には、入力欄の CSS が付きません（ブラウザ標準の見た目）。Card の `<style>` で整えます。署名文書と同じ見た目にするときは、`<link rel="stylesheet" href="/hypercard/markdownai-verify-css">` を書き、本文を `<div class="markdown-verify">` と `</div>` で囲みます（どちらのタグも前後に空行を入れます）。
- 見た目を整えるときは `card-app` Skill のルール（Markdown → HTML → CSS → JavaScript の順で書く、`<style>` を外側のクラスで囲む、HTML の中に空行を入れない）に従います。
- 新しく作るときは Card 全体を1つの markdown コードブロックで出します。直すときは `edit_card` で、頼まれたところだけを変えます。
