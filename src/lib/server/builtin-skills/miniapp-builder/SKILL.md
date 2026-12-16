---
name: miniapp-builder
description: "HyperCardBookのミニアプリ（play_mode: miniapp）やブラウザで動くゲーム・ツールを新規作成する。Markedレンダリングでも動くコードの書き方（空行が<br>に変換される問題の回避）と、PapeRobo埋め込み（横330×縦480基準、横11：縦16、240×349でも操作可）に合う伸縮レイアウトを1つにまとめている。「ミニアプリを作って」「ゲームを作って」「ブラウザで動くツールを作って」「PapeRoboに埋め込むアプリ」「Markedで動かない・起動しない」「サイズや余白・横スクロールを直して」「PapeRoboのAI（paperobo.ask）を使いたい」「チャットに発言・共有したい（paperobo.say）」「チャットからの問いかけに答えたい（paperobo.listen）」と頼まれたときに使う。"
---
# ミニアプリ作成ルール（Marked対応＋PapeRobo埋め込みサイズ＋Ask/Say）

ミニアプリの作成手順・Marked対応・PapeRobo埋め込みサイズ・PapeRobo連携（Ask/Say）・表示ドメインは、このSkillにまとめてある。
データを保存して、ほかの人や端末と共有するミニアプリでは、`hyperbook-db-app` Skill も `load_skill` で読み、HyperBook DB を使う。

## 1. フロントマター
- `id`、`title`、`author: Quark`、`description`、`play_mode: miniapp`、`theme_color` を入れる。
- タイトルはフロントマターに入れる。本文にも出すときは、Markdown の `# タイトル` で書く（`<h1>` や `<div>` で書かない）。
- 「遊び方」の説明ページは、ユーザーが求めたときだけ付ける。
- 本棚の表紙色は、ミニアプリごとに `theme_color` で指定する。
- ユーザーから表紙色の指定がなければ `theme_color: '#F8C8DC'` を使う。指定があればその色を優先する。
- アプリ内の配色は、アプリの用途やユーザーの指定に合わせて CSS で設定する。

## 2. 画面サイズ（PapeRobo埋め込み）
### 基準
- デザイン基準は横330×縦480 CSS px（横11：縦16）。
- これは基準であり、330px・480pxに固定しない。実際の表示領域に合わせて伸縮させる。
- 横240×縦349 CSS px程度の小さい枠でも、主要な操作を完了できるようにする。
### 横幅
- 外枠は `width:100%; max-width:100%; box-sizing:border-box;`。
- 親コンテナに余白があるため、横幅に `100vw` を使わない。横スクロールを出さない。
- PapeRobo側の吹き出し幅82%を、アプリ側で再適用しない。
### 縦と内容
- ユーザーの指定: 左右は画面いっぱい（幅100%）、高さは `aspect-ratio` などの比率で決める。
- `100vh` からの引き算で幅や高さを決めない。ミニアプリの枠の中では `100vh` が実際の枠と合わず、盤面が細くなる失敗が起きた。
- 主要な情報と操作ボタンは、できるだけ最初の画面内に置く。
- 長い内容は縦スクロールにする。固定高や `overflow:hidden` で必要な内容を切らない。
### 余白とボタン
- アプリ内の余白は8〜12px程度。
- タッチ操作ボタンの高さは40〜44px程度を目安にする。
- Cardビューアー側の余白も考慮する。
### PapeRobo側の部品
- タイトルと閉じるボタンはPapeRobo側にあり、11：16の枠の外にある。その高さをアプリの表示領域から引かない。
- 同じ操作部品を原則として重複配置しない。
- タッチ操作が必要なアプリは、画面内にボタンを置く（キーボードだけに頼らない）。

## 3. コード（Marked対応）
### 確認できている事実
- 本文の空行は `<br>` に変換される（HyperCardBook の Markdown の仕様）。
- `<script>` の中の空行は変換されない。`<script>` の中には空行を入れてよい（2026-11-29 修正）。
- `<textarea>` の中の空行は `<br>` に変換される。コードを入れた textarea に `<br>` が混ざり、構文エラーで起動しなかったことがある。
- Card・ミニアプリのURL（`/hypercard/…`）を開いたとき（PapeRoboのチャット内も同じ）と、ワークスペースのプレビューを開いたときは、本文の `<script>` が実行される（2026-11-29 確認）。
- AIが書き換えた直後のプレビューでは、新しい `<script>` はページを読み込み直すまで実行されない。
### 決めつけないこと
- AIは実際の描画を確認できない。「動くはず」と断定せず、「確認できていない」と伝える。
### Markdown で書けるものは Markdown で書く（最優先）
- タイトル、見出し、説明文、箇条書き、表、リンク、画像、強調は Markdown で書く。`<h1>`、`<p>`、`<ul>`、`<table>` などで書かない。
- HTML は、ボタン、入力欄、canvas、JavaScript で書き換える場所など、Markdown で書けないものだけに使う。アプリ全体を1つの `<div>` で囲まない。
- 文の中の値だけを変えるときは、Markdown の文に `<strong id="…">` や `<span id="…">` だけを入れる。
- HTML の部品の間や後にも、Markdown を書いてよい。
- 基本の形:
```markdown
# タップカウンター

ボタンを押した回数を数えます。**10回**で達成です。

現在: <strong id="tapCount">0</strong> 回

<div class="tap-app">
<button type="button" id="tapAdd">数える</button>
</div>

<style>
.tap-app button { width: 100%; min-height: 44px; }
</style>

<script>
var tapTotal = 0;
document.getElementById('tapAdd').onclick = function () {
  tapTotal++;
  document.getElementById('tapCount').textContent = tapTotal;
};
</script>
```
### 記述順
- 新しく作るときは、フロントマターの後に Markdown → HTML → CSS（`<style>`）→ JavaScript（`<script>`）の順で書く。不要な部分は省いてよい。
- `<script>` は本文の最後に置く。
- 既存のミニアプリを直すときは、新しいコードを対応する部分に入れる。頼まれない限り、既存のコードは並べ替えない。
### 書き方
1. コードを入れる `<textarea>` の中には、空行を1行も入れない。
2. textareaにコードを入れる場合は、実行前に `<br>` を取り除く。例: `s.value.replace(/<br\s*\/?>/gi,'')`
3. 二重起動を防ぐ。例: 要素に `__started` のようなフラグを立てる。
4. 起動時の例外を捕まえて、画面に「起動エラー: ○○」と赤字で出す。
5. カードが画面から消えたら、ループとキー入力を止める。例: `if(!cv.isConnected)return;`
6. HTML書き出しで動いても、Markedレンダリングでも動くようにする。
### 起動方法
- `<script>` に書く。これだけで、URLで開いたとき（PapeRoboのチャット内を含む）に動く。
- `<img onerror="...">` や `new Function(...)` でコードを起動する書き方は使わない。安全対策（HTMLの洗浄）を入れると動かなくなり、他人のデータに触れる経路にもなるため。

## 4. PapeRobo連携（ask / say / listen）
いずれも PapeRobo のチャット内で開いたときだけ使える。`paperobo` は読み込み済みなので、自分で用意しない。APIキーやログインは不要。
**ask と say は Proプラン以上のみ。** Standard・Freeでは呼べず、`PLAN_REQUIRED` で失敗する。

### ask：AIに質問する
- `await paperobo.ask(prompt)`。`prompt` は平文かMarkdown（8000文字まで）。AIは、ミニアプリを開いたチャットの会話も参照して答える。戻り値はMarkdownの文字列。
- **何回でも呼べる**（1起動1回の制限は無くなった）。ユーザーの操作ごとに呼んでよい。連打に備え、待っている間はボタンを無効にして「読み込み中」を出す。

### say：チャットに発言する
- `await paperobo.say(text)`。`text` は平文かMarkdown（8000文字まで）。ミニアプリ自身が参加者として発言し、他の参加者にも見え、履歴に残る。戻り値は無し（成功すれば解決）。
- グループ・1対1・AIとのチャットで使える。
- say ではAIは自動で起動・返信しない。次にAIが呼ばれたとき、say の内容は会話履歴として参照される。
- 例：日程調整の結果を `say` で全員に共有する。

### listen：チャットからの問いかけに答える
- `paperobo.listen(async ({ action }) => 'Markdown')`。PapeRobo から問いかけが来ると関数が呼ばれ、**`return` した文章（平文かMarkdown、8000文字まで、空は不可）が返事になる**。
- `action` は頼まれた操作の名前（英数字）。無いときは、今の状態を返す。
- 登録できる関数は1つ。`listen` の戻り値の関数を呼ぶと、待ち受けをやめる。
- 例：`paperobo.listen(async () => '現在の集計は' + count + '件です。');`

### エラー
- 失敗すると `code` 付きのError。必ず `catch` して、AIやチャットなしでも使えるようにする。
  - `NOT_IN_PAPEROBO`：PapeRobo以外で開かれた（URLを直接開いた、別のタブで開いた、など）
  - `PLAN_REQUIRED`：Pro未満のプラン。「Proプランで使えます」と案内する
  - `INVALID_PROMPT`（ask）／`INVALID_TEXT`（say）：空、または長すぎる
  - `TIMEOUT`、`RATE_LIMITED`、`NOT_AVAILABLE`、`ASK_FAILED`、`SAY_FAILED`：通信・AI・チャット側の失敗
- askの答えは、HTMLとしてそのまま差し込まない（文字をエスケープしてから表示する）。AIの答えは参考情報として扱い、最終的な判断はユーザーにしてもらう。
- 例（ask）:
```html
<div id="app"><p id="msg">読み込み中…</p></div>
<script>
(async function(){var msg=document.getElementById('msg');try{var md=await paperobo.ask('# 依頼\nこれまでの会話から日程の候補をMarkdownの表で出してください。');msg.textContent=md;}catch(e){msg.textContent=e.code==='PLAN_REQUIRED'?'Proプランで使えます。':e.code==='NOT_IN_PAPEROBO'?'PapeRoboのチャットから開くと、会話から候補を読み取れます。':'AIの情報を取得できませんでした（'+(e.code||'error')+'）。';}})();
</script>
```
- 例（say）:
```html
<button id="share">結果をチャットに共有</button><p id="st"></p>
<script>
document.getElementById('share').onclick=async function(){var st=document.getElementById('st');try{await paperobo.say('候補日: 10/25 14:00');st.textContent='共有しました。';}catch(e){st.textContent=e.code==='PLAN_REQUIRED'?'Proプランで使えます。':'共有できませんでした（'+(e.code||'error')+'）。';}};
</script>
```

## 5. 表示される場所と保存
- 2026-10-18 以降に作るミニアプリは、`markdown.hypercardbook.org` から表示される（標準のテトリスも同じ）。このドメインにはログインがない。
- PapeRoboのチャット内では、保存領域（localStorage・IndexedDB）は使えない（触ると例外になる）。必ず `try` で囲み、使えないときはメモリ上で動くようにする。
- 保存領域は、同じドメインの他のミニアプリやCardと共有される。キー名にはアプリ固有の接頭辞を付け、秘密の情報（APIキー、パスワードなど）は保存しない。
- データをほかの人や端末と共有するときは、HyperBook DB を使う（`hyperbook-db-app` Skill）。
- 別の画面が必要なときは、別のCardを作り、そのURLを `window.open` やリンクで開く。開いた先では ask / say は使えない（`NOT_IN_PAPEROBO`）。渡したいデータは、URLのパラメーターで渡す。

## 6. 修正するとき
- 既存のミニアプリは、`edit_card` で該当箇所だけを置換する。Card全体を出し直さない。
- textareaやscriptの中身を、整形・改行の追加・再インデントしない（空行が増えて壊れる）。
- 完成したミニアプリの本文を、会話の説明文などで上書きしない。Skill化や解説を頼まれても、ミニアプリ本体は触らない。

## 7. 動かないとき
1. ユーザーに、レンダリング後のソースを貼ってもらう。
2. ソース内のコード部分に `<br>` や `<p>` が混ざっていないかを最初に確認する。
3. `<br>` がないのに動かないときは、CardのURLを直接開いて、ブラウザの開発者ツールのコンソールに出るエラーを貼ってもらう。
4. 原因を推測で言い切らない。

## 8. 伝え方と確認
- 実際の描画は確認できないので、「動作確認済み」とは言わない。
- ユーザーに、330×480と240×349の両方で次を確認してもらう。
  - 文字切れがない。
  - 横スクロールがない。
  - ボタンが重ならない。
  - 操作不能にならない。
