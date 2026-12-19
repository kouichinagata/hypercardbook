---
name: hyperbook-db-app
description: "HyperBook DB を共有データベースとして読み書きするアプリ（Card・ミニアプリ）を作ります。ページの追加・検索・取得・更新・削除を HTTP で行います。「DB を使うアプリ」「データを保存して一覧するアプリ」「名簿に登録するフォーム」「みんなでデータを共有するミニアプリ」のときに使います。"
---
# HyperBook DB を使うアプリの作り方

アプリは Card（またはミニアプリ）で作り、JavaScript の `fetch` で HyperBook DB を読み書きします。先に `card-app` Skill を `load_skill` で読み、ミニアプリなら `miniapp-builder` Skill も読みます。DB の Book の書き方は `hyperbook-db` Skill にあります。

## API

`/hyperbook/{id}/db`（`{id}` は Book の UUID か id）。本文は Markdown（`Content-Type: text/markdown; charset=utf-8`）、答えは JSON です。

| 操作 | メソッドと URL | 本文 | 答え |
|---|---|---|---|
| 追加 | `POST ?action=add` | 新しいページ（テンプレートなら値付きの入力欄） | `{ ok, page, pages, version }` |
| 全件 | `GET ?action=get` | なし | `{ pages: [{ page, markdown }], count }` |
| 1件 | `GET ?action=get&page=3` | なし | `{ page, markdown }` |
| 検索 | `GET ?action=search&keyword=Yamada` | なし | `{ results: [{ page, markdown }] }`（大文字小文字を区別しない） |
| 更新 | `PATCH ?action=update&page=3` | ページ（テンプレートなら値付きの入力欄） | `{ ok, pages, version }` |
| 1項目 | `PATCH ?action=update&page=3&input(2)` | `{{MarkdownUIinput=Sales}}` | `{ ok, pages, version }` |
| 削除 | `DELETE ?action=delete&page=3` | なし | `{ ok, pages, version }` |

- ページ番号は 1 から。テンプレートの1ページ目は項目の定義で、消せません。
- 1項目の指定は「種類(順番)」：`input(1)`、`input:date(1)`、`input:textarea(1)`、`check(1)`、`radio(2)`、`select(1)`、`slider:0,100(1)`、`calc(1)`（計算式。値は式そのもの：`{{MarkdownUIcalc=B2*C2}}`）。
- テンプレートに送る本文は、1ページ目と同じ種類の入力欄を同じ順番で、値付きで書きます。書かなかった項目は変わりません。
- 失敗すると `{ error }` と HTTP ステータスが返ります。必ず表示します。1分に120回までです（超えると 429）。

### JavaScript で `{{` を書くとき
Card の本文に `{{MarkdownUI…}}` と書くと入力欄に変わってしまうので、JavaScript の中では `'{' + '{MarkdownUIinput=' + name + '}}'` のように分けて書きます。

## DB の項目に合わせる（テンプレート DB）

送る本文も、読み取る値も、DB の1ページ目の項目と**同じ種類・同じ順番**で扱います。種類は `input`、`input:date`、`input:time`、`input:textarea`、`check`、`radio`、`slider:1,5`、`select` のように、`:` の後ろまで含めて区別されます。

1. **アプリを書く前に、DB の1ページ目の項目（種類と順番）を知る。** 会話の中に DB の Markdown があればそれを使い、なければユーザーに聞きます。推測で項目を決めません。
2. `get` の答えには、テンプレートの1ページ目（項目の定義）も `page: 1` として入っています。データとして一覧に出すのは2ページ目からです。
3. 値に `}}` や改行（`input:textarea` 以外）を入れないよう、送る前に取り除きます。

```js
// 1つの項目: dbField('input', 'Taro') → {{MarkdownUIinput=Taro}}、dbField('slider:1,5', 4) → {{MarkdownUIslider:1,5=4}}
function dbField(key, value) {
  return '{' + '{MarkdownUI' + key + '=' + value + '}}';
}
// 追加・更新の本文: 1ページ目と同じ順番で並べる
// dbBody([['input', title], ['input', author], ['input:date', '2026/11/29'], ['slider:1,5', 4], ['input:textarea', memo]])
function dbBody(items) {
  return items.map(function (it) { return dbField(it[0], it[1]); }).join('\n\n');
}
// ページの値を順番に読む: [{ key: 'input', value: 'Taro' }, { key: 'input:date', value: '2026/10/05' }, …]
// check と radio は選ばれているとき value が 'x'
function dbValues(markdown) {
  const re = new RegExp('\\{\\{\\s*Markdown(?:AI|UI)(input|check|radio|slider)(?::([^\\s{}=]+))?(?:\\s*=([^}\\n]*))?\\s*\\}\\}', 'g');
  const out = [];
  let m;
  while ((m = re.exec(markdown)) !== null) out.push({ key: m[2] ? m[1] + ':' + m[2] : m[1], value: (m[3] || '').trim() });
  return out;
}
```

`select` は、`{{MarkdownUIselect}}` の後のリストで末尾に `=x` が付いた項目が選ばれた値です。送るときは、1ページ目と同じリストを書き、選ぶ項目の末尾に `=x` を付けます。

## 誰が呼べるか

- **Book の持ち主の Card**：Card と Book の持ち主が同じなら、API キーなしで呼べます（サーバーは呼び出し元のページで Card を見分けます）。`fetch` は同じサイトの相対 URL で呼び、`referrerPolicy: 'same-origin'` を付けます。
- **PapeRobo の中（ミニアプリ）**：自分の URL の `paperobo_share` パラメーターを、`X-PapeRobo-Share` ヘッダーで送ります。
- **外部のプログラム**：`Authorization: Bearer <持ち主の API キー>`。API キーを Card に書いてはいけません。

```js
function dbHeaders() {
  const h = { 'Content-Type': 'text/markdown; charset=utf-8' };
  const ticket = new URLSearchParams(location.search).get('paperobo_share');
  if (ticket) h['X-PapeRobo-Share'] = ticket;
  return h;
}
async function dbCall(method, query, body) {
  const res = await fetch('/hyperbook/' + encodeURIComponent(DB_ID) + '/db?' + query, { method, headers: dbHeaders(), referrerPolicy: 'same-origin', body });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));
  return data;
}
```

## テンプレート DB とユーザーごとのデータ

`db_mode: template` の Book はテンプレート（DB の型）で、テンプレートそのものには書き込めません。

- **PapeRobo の中**：テンプレートの持ち主が作ったミニアプリが、テンプレートの id で呼ぶと、チャットにミニアプリを貼った人の DB がテンプレートから自動で作られ（1人1テンプレートにつき1冊）、そのチャットで開いた人は全員その DB に読み書きします。ミニアプリはテンプレートの id のまま呼び続けます。
- **PapeRobo の外**：テンプレートの id では呼べません（401）。テンプレートの Book を開くと自分用の DB が作られるので、その DB の id で呼びます。
- `db_mode` のないフリーレイアウトの Book はテンプレートではないので（入力欄があっても）、その Book の id でそのまま読み書きできます。

## 作るときの注意

- **Markdown で書けるものは Markdown で書きます。** タイトル、見出し、説明文、箇条書き、表などに HTML を使いません。HTML は Markdown で書けないものだけに使います。
- Markdown → HTML → CSS（`<style>`）→ JavaScript（`<script>`）の順で書きます。上の `dbCall` などの関数は、最後の `<script>` に入れます。
- DB の id（`DB_ID`）は、ユーザーに確認してから Card に書きます。分からなければ聞きます。
- 一覧・検索の結果は Markdown です。画面に出すときは HTML をエスケープするか、`textContent` を使います。
- 追加・更新・削除の後は、結果（`page` や `error`）を画面に表示します。
