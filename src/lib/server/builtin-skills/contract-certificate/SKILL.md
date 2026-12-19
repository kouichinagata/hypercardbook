---
name: contract-certificate
description: "MarkdownAI Verify で、署名して確定する契約書・証明書・同意書・クーポンなどの書類テンプレートを作ります。作成者と相手の署名欄、一度だけ確定する入力欄を置き、全員が署名すると完了して Verify に記録されます。「契約書を作って」「証明書」「同意書」「サインをもらう書類」のときに使います。"
---
# 契約書・証明書の作り方

契約書も証明書も、同じ「契約書」の仕組み1つで作ります。証明書・同意書・クーポンなども、書類の文面が違うだけで扱いは同じです。

署名欄は MarkdownAI Verify の `{{MarkdownAIverify…}}` で書きます（`{{MarkdownUIverify…}}` にはしない）。入力欄は、新しく作るときは `{{MarkdownUI…}}` と書きます。すでにある書類を直すときは、書かれている書き方のままにします。

## 仕組み

1. Card で**テンプレート**を作ります（下の署名欄・入力欄を置いた Card）。
2. テンプレートを開くと、1回の署名ごとに**契約書**（非公開のコピー）が作られます。テンプレート本体は、持ち主しか書き換えられません。
3. 相手は契約書に入力し、署名します。
4. 一度だけ確定する署名欄（`Confirm`）がすべて署名されると、契約書は完了し、Verify に記録されます。作成者以外の署名者の本棚にも、署名済みのコピーが保存されます。

## 署名欄

| 書き方 | だれが | 回数 |
|---|---|---|
| `{{myMarkdownAIverifyConfirm}}` | 作った本人 | 一度だけ。完了の条件になる |
| `{{your MarkdownAIverifyConfirm}}` | 相手 | 一度だけ。完了の条件になる |
| `{{MarkdownAIverifyConfirm}}` | だれでも | 一度だけ。完了の条件になる |
| `{{myMarkdownAIverify}}` / `{{your MarkdownAIverify}}` / `{{MarkdownAIverify}}` | 同上 | 何度でも書き直せる。完了の条件にならない |

署名すると、その場所が署名の画像になります。

## 一度だけ確定する入力欄

| 書き方 | 確定した後 |
|---|---|
| `{{MarkdownUIinputConfirm}}`（`:date`、`:time`、`:textarea`、`:nnnn` なども使える） | 入力した文字 |
| `{{MarkdownUIcheckConfirm}}` | ☑ / ☐ |
| `{{MarkdownUIradioConfirm}}`（続けて書いた行が1グループ） | ◉（選んだもの）/ ○ |
| `{{MarkdownUIsliderConfirm:1,10}}` | 数字 |
| `{{MarkdownUIselectConfirm}}` + Markdown のリスト + `{{/MarkdownUIselectConfirm}}` | 選んだ項目 |
| `{{MarkdownUIimgConfirm}}` | 入力した URL の画像（`![](https://…/photo.png)`）。確定されるのは URL だけで、URL の先の画像は確定後に変わることがあります |
| `{{MarkdownUIcalcConfirm}}`（式の書き方は `verify-ui` Skill の `MarkdownUIcalc` と同じ） | `{{MarkdownUIcalcConfirm:B2*C2}}`：式はもう変えられず、結果が表示され、再計算は続きます |
| `{{MarkdownUIbuttonConfirm:mailto:a@example.com}}` | 「Sent by email to … on …」 |

input・img・calc の Confirm 版は、`=` の後に初期値を書けます：`{{MarkdownUIinputConfirm=Taro}}`、`{{MarkdownUIinputConfirm:date=2026/12/06}}`、`{{MarkdownUIimgConfirm=https://…/photo.png}}`、`{{MarkdownUIcalcConfirm=B3*C3}}`。初期値が入った状態で表示されますが、Confirm を押すまでは確定しません（最後の署名の前に、すべて確定が必要です）。calc の初期値の式は、確定前から計算され、表の他のセルからも使えます。

何度でも書き換えられる入力欄（`Confirm` なし）も混ぜられます。書き方は `verify-ui` Skill と同じです。

## 例

```markdown
---
id: service-agreement
title: Service Agreement
play_mode: card
---
# Service Agreement

This agreement is made between the Provider and the Client.

Client name: {{MarkdownUIinputConfirm}}

Start date: {{MarkdownUIinputConfirm:date}}

Plan: {{MarkdownUIradioConfirm}} Basic
{{MarkdownUIradioConfirm}} Pro

I agree to the terms above: {{MarkdownUIcheckConfirm}}

Provider: {{myMarkdownAIverifyConfirm}}

Client: {{your MarkdownAIverifyConfirm}}
```

## 気をつけること

- **Markdown で書けるものは Markdown で書きます。** タイトル、見出し、説明文、箇条書き、表などに HTML を使いません。HTML は Markdown で書けないものだけに使います。
- 署名欄は ` ``` ` のコードブロックや `` ` `` の中に書くと、署名欄になりません。
- 書類の文面（当事者、内容、期間、金額など）は、ユーザーから聞いた内容で書きます。法律上の有効性は保証しないので、大事な契約は専門家に確認してもらうよう一言添えます。
- 見た目を整えるときは `card-app` Skill のルール（Markdown → HTML → CSS → JavaScript の順で書く、など）に従います。
- 新しく作るときは Card 全体を1つの markdown コードブロックで出します。直すときは `edit_card` で、頼まれたところだけを変えます。
