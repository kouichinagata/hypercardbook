---
name: card-app
description: "Markdown の Card に HTML・CSS・JavaScript を書き込んで、動く Web アプリ（計算機、クイズ、フォーム、ツール、ゲームなど）を作ります。「Card でアプリを作って」「ボタンで動く Card」「JavaScript を使った Card」など、Card を対話的なアプリにしたいときに使います。"
---
# Card アプリの作り方

Card は Markdown 1枚で、その中に HTML・CSS・JavaScript をそのまま書けます。本文は Marked で HTML に変換されます。Marked は HTML を消さずにそのまま通すので、`<div>`、`<style>`、`<script>` は書いたとおりに動きます。

## 基本の形

```markdown
---
id: tip-calculator
title: Tip Calculator
play_mode: card
theme_color: white
description: Splits a bill and adds a tip.
---
# Tip Calculator

Enter the amount and the number of people.

<div class="tip-app">
<label>Amount <input id="tipAmount" type="number" value="100"></label>
<label>People <input id="tipPeople" type="number" value="2"></label>
<button type="button" onclick="tipCalc()">Calculate</button>
<p id="tipOut"></p>
</div>

<style>
.tip-app { display: flex; flex-direction: column; gap: 8px; max-width: 480px; }
.tip-app button { padding: 8px 16px; }
</style>

<script>
function tipCalc() {
  const amount = Number(document.getElementById('tipAmount').value);
  const people = Number(document.getElementById('tipPeople').value) || 1;
  document.getElementById('tipOut').textContent = 'Each: ' + (amount * 1.1 / people).toFixed(2);
}
</script>
```

## 守るルール

**Markdown で書けるものは Markdown で書く（最優先）：** タイトル、見出し、説明文、箇条書き、表、リンク、画像、強調は Markdown で書きます。`<h1>`、`<p>`、`<ul>`、`<table>` などで書きません。HTML は、ボタン、入力欄、canvas、JavaScript で書き換える場所など、Markdown で書けないものだけに使います。アプリ全体を1つの `<div>` で囲みません。HTML の部品の間や後にも Markdown を書けます。

**記述順：** 新しく作るときは、フロントマターの後に Markdown → HTML → CSS（`<style>`）→ JavaScript（`<script>`）の順で書きます。不要な部分は省きます。既存の Card を直すときは、新しいコードを対応する部分に入れ、頼まれない限り既存のコードは並べ替えません。

1. **HTML のかたまりの中に空行を入れない。** Markdown では空行で HTML ブロックが終わり、続きが Markdown として扱われて崩れます。1つの `<div>…</div>` の中は空行なしで書きます。Markdown の文章と HTML の間には空行を1つ入れます。例外として、`<div>` の中に Markdown を書くときは、その Markdown の前後に空行を入れます。
2. **`<style>` はアプリの外側のクラスで囲む。** Card の `<style>` はページ全体に効きます。`.tip-app button` のように、アプリの一番外側の要素のクラスを先頭に付けて、ほかの表示を変えないようにします。`html` や `body` には書きません。
3. **`<script>` は本文の最後に置く。** HTML の要素より後に置くと、要素ができた後に実行されます。関数はグローバルに定義し、ボタンからは `onclick="関数名()"` で呼びます。`addEventListener` を使う場合も、本文の最後の `<script>` の中で呼べば要素は取得できます。
4. **ID と関数名には、アプリ固有の接頭辞を付ける。**（例：`tipAmount`、`tipCalc`）ほかの Card やページの部品と名前がぶつからないようにします。
5. **JavaScript の文字列に `{{` を書かない。** `{{MarkdownUI…}}` は Card の入力欄に変換されます。どうしても必要なら `'{' + '{'` のように分けて書きます。
6. **`***` だけの行、` ``` ` で始まる行を HTML や JavaScript の中に書かない。** ページ区切りやコードブロックとして解釈されます。
7. **データの保存。** 端末の中だけでよければ `localStorage` を使い、使えない場合に備えて `try { … } catch` で囲み、メモリ上の値で動き続けるようにします。複数の人や端末で共有するデータは HyperBook DB を使います（別の Skill）。
8. **存在しない API を作らない。** `fetch` で呼んでよいのは、ユーザーが指定した外部 API か、HyperCardBook に実在する API だけです。キーやパスワードを Card に書きません（Card は公開されることがあります）。
9. **ページ全体を読み込み直したときに `<script>` は実行されます。** 編集で新しく足した `<script>` は、ページを読み込み直すと動きます。

## 見た目

- 幅は `max-width` と `%` で決め、狭い画面でも横スクロールが出ないようにします。
- ボタンや入力欄は押しやすい大きさ（高さ 40px 前後）にします。
- 結果の表示には `textContent` を使います。ユーザーの入力を `innerHTML` に入れる場合は HTML をエスケープします。

## 書き方の流れ

1. 新しく作るときは、上の「基本の形」のように frontmatter から本文まで、Card 全体を1つの markdown コードブロックで出します。
2. 直すときは `edit_card` で、頼まれたところだけを変えます。HTML・CSS・JavaScript の既存の構造や名前は、頼まれない限り変えません。
