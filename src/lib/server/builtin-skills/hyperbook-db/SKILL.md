---
name: hyperbook-db
description: "HyperBook（Book）をデータベースとして作ります。1ページが1件のデータで、1ページ目に入力欄（名前、日付、選択肢、チェックなど）を定義するテンプレート形式の DB を作れます。「DB を作って」「名簿」「一覧を管理する Book」「データを貯める Book」のときに使います。DB を読み書きするアプリを作るときは hyperbook-db-app を使います。"
---
# HyperBook DB の作り方

HyperBook DB は、普通の Book（`play_mode: book`）です。`***` だけの行でページを区切り、1ページが1件のデータになります。

## 2つの形

### 1. テンプレート（`db_mode: template`）— 決まった項目のデータ
1ページ目で項目（MarkdownAI の入力欄）を定義します。2ページ目からは、項目の値だけを持ちます。表示では、どのページも1ページ目と同じレイアウトで出ます。

```markdown
---
id: staff-db
title: Staff List
play_mode: book
db_mode: template
---

# Staff List

Name: {{MarkdownAIinput}}

Joined: {{MarkdownAIinput:date}}

Department: {{MarkdownAIselect}}
- Sales
- Development
- Support
{{/MarkdownAIselect}}

Remote work: {{MarkdownAIcheck}}

Plan: {{MarkdownAIradio}} Basic
{{MarkdownAIradio}} Standard
{{MarkdownAIradio}} Pro

Score: {{MarkdownAIslider:0,100}}

Note: {{MarkdownAIinput:textarea}}

***

# Yamada Taro

{{MarkdownAIinput=Yamada Taro}}

{{MarkdownAIinput:date=2024/04/01}}

{{MarkdownAIselect}}
- Sales=x
- Development
- Support
{{/MarkdownAIselect}}

{{MarkdownAIcheck=x}}

{{MarkdownAIradio}}

{{MarkdownAIradio=x}}

{{MarkdownAIradio}}

{{MarkdownAIslider:0,100=72}}

{{MarkdownAIinput:textarea=Team leader}}
```

- 2ページ目からは、1ページ目と**同じ種類の入力欄を同じ順番で**、値付きで書きます。見出しなどの文章は自由です。
- 値は種類ごと・順番で1ページ目の項目に対応します。書かなかった項目は空のままです。
- 1ページ目はテンプレートの定義なので、データとして消せません。

#### 計算（`{{MarkdownAIcalc}}`）— DB 全体が1つの表
テンプレート DB は、**1ページが1レコード（Excel の1行）、全ページで1つの表**です。1ページを1つの表としては扱いません。

- 行＝ページ：1行目が1ページ目（テンプレート）、2行目が2ページ目、…
- 列＝項目：ページの1つ目の項目が A、2つ目が B、…（1ページ目の項目の順番）
- `{{MarkdownAIcalc=B2*C2}}` は2ページ目の B と C。ページをまたいで計算できます。
- **全ページの合計は `{{MarkdownAIcalc=SUM(D:D)}}`**（`D:D` は D 列すべて＝全ページ）。どのページでも同じ合計になり、ページを足しても全部入ります。合計を置く項目そのものの列は入れません（自分を参照して `#CYCLE!`）。
- 1ページ目に `{{MarkdownAIcalc=B1*C1}}` と書くと、新しいページにはその行にずらした式（3ページ目なら `B3*C3`）が入ります。`$` を付けた行（`$C$2`、`C$2`）はずらしません（Excel の絶対参照と同じ）。
- ページを途中に追加・削除すると、Excel の行の挿入・削除と同じように式の行番号が付け直されます。消したページを指すセルは `#REF!` になります。
- 計算に使う値は、input の値と calc の結果です。それ以外の項目は空として扱います。
- 別の Card・Book の表から値を引くときは `XLOOKUP(A2,"URL",1,A2:A100,B2:B100)`（書き方は `verify-ui` Skill の `MarkdownAIcalc`）。テンプレート DB を URL で指すときは、表の番号は 1（全ページの表）です。

### 2. フリーレイアウト（`db_mode` なし）— ページごとに自由
各ページが自由な Markdown です。入力欄を置いてもよく、ページごとに違ってかまいません。

## 入力欄（値は `=` の後ろに入ります）

| 書き方 | 内容 | 値の例 |
|---|---|---|
| `{{MarkdownAIinput}}` | 1行のテキスト | `{{MarkdownAIinput=Taro}}` |
| `{{MarkdownAIinput:xxxx}}` / `:XXXX` / `:nnnn` / `:NNNN` | 4文字まで / ちょうど4文字 / 数字4桁まで / ちょうど4桁 | `{{MarkdownAIinput:nnnn=1234}}` |
| `{{MarkdownAIinput:date}}` | 日付 | `{{MarkdownAIinput:date=2026/10/21}}` |
| `{{MarkdownAIinput:time}}` | 時刻 | `{{MarkdownAIinput:time=09:30}}` |
| `{{MarkdownAIinput:textarea}}` | 複数行のテキスト | `{{MarkdownAIinput:textarea=Memo}}` |
| `{{MarkdownAIcheck}}` | チェックボックス | `{{MarkdownAIcheck=x}}`（オン） |
| `{{MarkdownAIradio}}` | ラジオボタン。続けて書いた行が1グループ | 選んだものに `=x` |
| `{{MarkdownAIslider:0,100}}` | 最小〜最大の整数 | `{{MarkdownAIslider:0,100=72}}` |
| `{{MarkdownAIselect}}` … `{{/MarkdownAIselect}}` | 中に Markdown のリストを書く選択肢 | 選んだ項目の末尾に `=x` |

- 入力欄はユーザーが何度でも書き換えられ、値は Book に保存されます。
- `Confirm` の付いた入力欄（`{{MarkdownAIinputConfirm}}` など）は、一度確定すると変えられません。DB の項目には使いません。
- ` ``` ` のコードブロックや `` ` `` の中に書いた `{{MarkdownAI…}}` は入力欄になりません。

## 気をつけること

- **Markdown で書けるものは Markdown で書きます。** タイトル、見出し、説明文、箇条書き、表などに HTML を使いません。HTML は Markdown で書けないものだけに使います。
- `db_mode: template` の Book はテンプレートとして扱われ、Book のページを開くと、そのテンプレートから自分用の DB が作られます。データはその DB に入ります。`db_mode` のない Book は、その Book にそのまま保存されます。
- ページ区切りの `***` は、コードブロックの外で、その行に `***` だけを書きます。
- 新しく作るときは、Book 全体を1つの markdown コードブロックで出します。直すときは `edit_book` で、頼まれたところだけを変えます。
