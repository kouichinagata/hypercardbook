---
id: markdownai-api
title: MarkdownAI Public API
play_mode: card
theme_color: white
description: What MarkdownAI gives you for Cards, Books and MiniApps, how to use it, and the MarkdownWeb coding conventions. For engineers and AI.
---
# MarkdownAI Public API

For engineers and AI assistants that write Cards, Books and MiniApps on HyperCardBook.

## What MarkdownAI gives you

| Part | What it is for |
|---|---|
| 1. **MarkdownUI** | Fields in Markdown. People update the Markdown file from the screen, without JavaScript |
| 2. **MarkdownAIVerify** | Fields plus signatures: contracts and certificates |
| 3. **MiniApp** | An app in a PapeRobo chat. It exchanges information with the other people through the chat and its AI |
| 4. **Database** | **HyperBook DB**: a card-type database used on screen. **HyperBook DB API**: the same data for programs, over HTTP. **Secret DB**: a safe place for API keys |
| 5. **Component** | Dynamic pages with htmx instead of React, Cards as JS, CSS and Web Components. **Skills as server programs**: your JavaScript or Python runs on the server |

### One file, one program

One Card is one file and one program: its Markdown, HTML, CSS and JavaScript are together, so people and AI can read all of it at once. Start this way.

When a program grows, split it into Cards:

| To split | Use |
|---|---|
| Screens | A link to another Card: `[Orders](/hypercard/{id})` |
| Parts of a screen | Web Components, each in its own Card |
| Content that changes without reloading | htmx, with each fragment in its own Card |
| Large CSS and JavaScript | A Card that holds only CSS, and a Card that holds only JavaScript |
| Work for the server | A Skill as a server program |

Part 5 shows how to write each of them.

### Front matter

A document starts with YAML front matter.

```yaml
---
id: my-card
title: My Card
play_mode: card
---
```

| Key | Value |
|---|---|
| `id` | The name in the URL: letters, digits, `-` and `_` |
| `title`, `author`, `description` | Text about the document |
| `play_mode` | `card`, `book` or `miniapp`. In a Book, a line with only `***` starts a new page |
| `theme_color` | `white`, `black`, `blue`, `pink` or `gold` |
| `cover_image` | The URL of the cover image |
| `is_public` | `true` to publish |
| `db_mode` | `template`: see Templates and HyperBook DB |
| `secret`, `skill`, `hosts` | See Secret DB |

## 1. MarkdownUI

Write a variable in the Markdown and it becomes a field. What people enter is saved in the Markdown itself, after `=`. A variable inside a code block or inline code is shown as text.

The samples on this page work. Nothing is saved: reload the page to reset them.

Write the variables as `{{MarkdownUI…}}`, as below. The older `{{MarkdownAI…}}` form (`{{MarkdownAIinput}}`, `{{MarkdownAIverifyConfirm}}`, …) still works the same today, but those documents are to move to the MarkdownAI server; `{{MarkdownUI…}}` documents stay here. A value is saved in the form the variable was written in.

| Name | Sample | Syntax | Description |
|---|---|---|---|
| input | {{MarkdownUIinput=Taro}} | `{{MarkdownUIinput}}` | One line of text |
| input, length | {{MarkdownUIinput:xxxx=abcd}} | `{{MarkdownUIinput:xxxx}}` `{{MarkdownUIinput:XXXX}}` | Up to 4 / exactly 4 characters |
| input, digits | {{MarkdownUIinput:nnnn=1234}} | `{{MarkdownUIinput:nnnn}}` `{{MarkdownUIinput:NNNN}}` | Up to 4 / exactly 4 digits |
| input, date | {{MarkdownUIinput:date=2026/12/16}} | `{{MarkdownUIinput:date}}` | Date |
| input, time | {{MarkdownUIinput:time=09:30}} | `{{MarkdownUIinput:time}}` | Time |
| input, textarea | {{MarkdownUIinput:textarea=Hello}} | `{{MarkdownUIinput:textarea}}` | Several lines |
| check | {{MarkdownUIcheck=x}} | `{{MarkdownUIcheck}}` | Check box; `=x` when checked |
| radio | See below | `{{MarkdownUIradio}}` | Radio button; consecutive lines form one group |
| slider | {{MarkdownUIslider:0,100=50}} | `{{MarkdownUIslider:0,100}}` | A whole number from min to max |
| select | See below | `{{MarkdownUIselect}}` list `{{/MarkdownUIselect}}` | A choice from a Markdown list |
| img | {{MarkdownUIimg}} | `{{MarkdownUIimg}}` | An image by URL. The image is not uploaded |
| mail button | | `{{MarkdownUIbutton:mailto:office@example.com}}` | Opens the mail app with the document as the body |
| calc | {{MarkdownUIcalc=1+2}} | `{{MarkdownUIcalc=B2*C2}}` | A formula in a table |
| skill button | | `{{MarkdownUIskill:name="prompt"}}` | Runs a Skill with AI on the document |

Sample of radio:
{{MarkdownUIradio=x}} Morning
{{MarkdownUIradio}} Afternoon

Sample of select: {{MarkdownUIselect}}
- Morning=x
- Afternoon
{{/MarkdownUIselect}}

### Values

```markdown
Name: {{MarkdownUIinput=Taro}}

Date: {{MarkdownUIinput:date=2026/12/16}}

Lunch: {{MarkdownUIcheck=x}}

{{MarkdownUIradio=x}} Morning
{{MarkdownUIradio}} Afternoon

Score: {{MarkdownUIslider:1,5=4}}

Session: {{MarkdownUIselect}}
- Morning=x
- Afternoon
{{/MarkdownUIselect}}
```

### Confirm

Add `Confirm` to the name and the value is fixed once it is confirmed: `{{MarkdownUIinputConfirm}}`. Use it for decisions, reports and check lists. It works with every variable above except the skill button.

Sample: {{MarkdownUIinputConfirm=Taro}}

### Who can change the values

The values are saved in the document itself.

| Sharing | Who can change it |
|---|---|
| Private | The owner |
| Anyone with the link | Everyone who has the link |
| Public | The owner, in the workspace |

For data in a MiniApp, use HyperBook DB API instead.

### Templates

Add `db_mode: template` to the front matter to use a document as a blank form. When its owner opens it outside the workspace, a new copy is made and the values go into the copy. This needs the Standard plan or above. The template itself is edited only in the workspace.

### Style

The fields have no styles: they are the browser's own. Write your own CSS, or load the stylesheet of MarkdownAIVerify. Keep the blank lines, because Markdown follows the `div`:

```html
&lt;link rel="stylesheet" href="/hypercard/markdownai-verify-css">

&lt;div class="markdown-verify">

Name: {{MarkdownUIinput}}

&lt;/div>
```

### calc

Cells are named as in Excel: the header row is row 1, the first column is A, and the `---` line is not counted. A formula has no spaces.

- Operators: `+ - * /`, brackets, `= <> < > <= >=`
- References: `B2`, `$B$2`, `D2:D5`, `D:D`
- Functions: SUM, AVERAGE, MAX, MIN, COUNT, ROUND, ROUNDUP, ROUNDDOWN, ABS, IF, XLOOKUP

```markdown
| Item | Price | Count | Total |
|---|---|---|---|
| Pen | 120 | {{MarkdownUIinput:nnnn=3}} | {{MarkdownUIcalc=B2*C2}} |
| Note | 200 | {{MarkdownUIinput:nnnn=2}} | {{MarkdownUIcalc=B3*C3}} |
| Sum | | | {{MarkdownUIcalc=SUM(D2:D3)}} |
```

Sample. Change a count and the totals follow:

| Item | Price | Count | Total |
|---|---|---|---|
| Pen | 120 | {{MarkdownUIinput:nnnn=3}} | {{MarkdownUIcalc=B2*C2}} |
| Note | 200 | {{MarkdownUIinput:nnnn=2}} | {{MarkdownUIcalc=B3*C3}} |
| Sum | | | {{MarkdownUIcalc=SUM(D2:D3)}} |

XLOOKUP finds a value in the same table, or in a table of another Card or Book:

| Where | Formula |
|---|---|
| Same table | `XLOOKUP(A5,A2:A4,C2:C4)`: value, search range, result range |
| Another document | `XLOOKUP(A2,"https://www.hypercardbook.org/hypercard/price-list",1,A2:A100,C2:C100)`: value, URL, table number, search range, result range |

| Error | Meaning |
|---|---|
| `#VALUE!` | Not a number, or a wrong argument |
| `#REF!` | The cell or the document cannot be read |
| `#N/A` | XLOOKUP found nothing |
| `#DIV/0!` | Division by zero |
| `#NAME?` | An unknown function |
| `#CYCLE!` | The formula refers to itself |

### Skill button

The button runs the Skill of the person who presses it, who must be signed in. Apply replaces the document with the Markdown the Skill returned. The name has only `a-z`, `0-9` and `-`. The prompt cannot contain `"`.

Put a name before it and the Skill also hands a value to JavaScript:

```markdown
ret = {{MarkdownUIskill:sales-summary="Return the monthly totals as JSON"}}
```

```js
document.addEventListener('markdownai:skill', (e) => {
  if (e.detail.name === 'ret') console.log(e.detail.value);
});
```

After that the value is also in `MarkdownAI.vars.ret`. JSON arrives as an object, anything else as a string.

## 2. MarkdownAIVerify

Add a signature to a document and it becomes a contract, a certificate or another document to sign. Every field of MarkdownUI can be used in it.

| Syntax | Who signs |
|---|---|
| `{{MarkdownAIverify}}` | Anyone |
| `{{myMarkdownAIverify}}` | The owner |
| `{{your MarkdownAIverify}}` | The other person |

These can be signed again. With `Confirm`, as in `{{MarkdownAIverifyConfirm}}`, a signature is final. When the last one is signed, the document is complete.

| | MarkdownUI | MarkdownAIVerify |
|---|---|---|
| Values are saved in | The document itself, or a copy with `db_mode: template` | Always a copy: the document is a template |
| Who can fill the copy | Everyone who has its link, signed in or not | Everyone who has its link, signed in or not |
| Style | None | The Verify stylesheet |

## 3. MiniApp

A MiniApp (`play_mode: miniapp`) is a Card that opens in a PapeRobo chat. It can ask the chat's AI, post to the people in the chat, wait for their replies, and answer PapeRobo. Votes, scheduling, quizzes and order forms are good examples.

Making a MiniApp and calling `ask` and `say` need the Pro plan or above.

`paperobo` is already loaded: do not add a script for it.

| Name | Syntax | Description |
|---|---|---|
| ask | `await paperobo.ask(prompt)` | Asks PapeRobo's AI, which also sees the chat. Returns Markdown |
| say | `await paperobo.say(text)` | Posts to the chat as the MiniApp. Returns nothing |
| say with reply | `await paperobo.say(text, { reply: true })` | Posts and waits for a reply. Returns `{ name, markdown }` |
| listen | `paperobo.listen(async ({ action }) => markdown)` | Answers PapeRobo. What the function returns is the reply |

- Text is plain text or Markdown, up to 8000 characters.
- `ask` waits up to 3 minutes, `say` 30 seconds, and `say` with a reply 4 minutes 30 seconds. Then they fail with `TIMEOUT`.
- `listen` keeps one function. It returns a function that stops listening. `action` is the name of the requested operation, or undefined when only the current state is wanted.
- Show answers with `textContent`, or escape them. Never insert them as HTML.

```js
async function askAi() {
  try {
    out.textContent = await paperobo.ask('List the dates we discussed as a Markdown table.');
  } catch (e) {
    out.textContent = e.code === 'PLAN_REQUIRED' ? 'This needs the Pro plan.' : 'Error: ' + e.code;
  }
}
async function askPeople() {
  const { name, markdown } = await paperobo.say('Who can join on Friday?', { reply: true });
  out.textContent = name + ': ' + markdown;
}
paperobo.listen(async () => 'Votes so far: ' + votes);
```

Error codes: `NOT_IN_PAPEROBO`, `PLAN_REQUIRED`, `INVALID_PROMPT`, `INVALID_TEXT`, `TIMEOUT`, `RATE_LIMITED`, or another code from PapeRobo.

A MiniApp runs in a sandboxed frame without sign-in. `localStorage` may throw, so wrap it in `try`. Keep shared data in HyperBook DB API.

## 4. Database

A Book is a database, and one page is one record. The same Book is used in two ways:

| Name | Used by | How |
|---|---|---|
| **HyperBook DB** | People | Open the Book. Each page is a card with fields |
| **HyperBook DB API** | Programs | HTTP requests to the Book |

### HyperBook DB

With `db_mode: template`, page 1 defines the fields and the layout. Every other page holds only values, in the same order, and is shown in the layout of page 1.

```markdown
---
id: staff-db
title: Staff List
play_mode: book
db_mode: template
---
Name: {{MarkdownUIinput}}

Joined: {{MarkdownUIinput:date}}

{{MarkdownUIbutton:new}} {{MarkdownUIbutton:delete}}

***

{{MarkdownUIinput=Yamada Taro}}

{{MarkdownUIinput:date=2024/04/01}}
```

- `{{MarkdownUIbutton:new}}` adds a page after the current one. `{{MarkdownUIbutton:delete}}` deletes the current page.
- For calc, all pages are one table: page 2 is row 2, and the first field is column A. `{{MarkdownUIcalc=SUM(D:D)}}` is the total of every page.
- The template itself is never written. Open it once and use the copy. In PapeRobo, the person who posted the MiniApp in the chat gets a DB made from the template, and everyone who opens the MiniApp in that chat shares it.

Without `db_mode`, a Book is a free-layout DB: each page is any Markdown, and the Book itself is written.

### HyperBook DB API

Page numbers start at 1. In a template DB, page 1 is the definition, so the data starts at page 2.

| Name | Request | Response |
|---|---|---|
| add | `POST /hyperbook/{id}/db?action=add` | `{ ok, page, pages, version }` |
| get all | `GET /hyperbook/{id}/db?action=get` | `{ pages: [{ page, markdown }], count }` |
| get one | `GET /hyperbook/{id}/db?action=get&page=3` | `{ page, markdown }` |
| search | `GET /hyperbook/{id}/db?action=search&keyword=Yamada` | `{ results: [{ page, markdown }] }` |
| update a page | `PATCH /hyperbook/{id}/db?action=update&page=3` | `{ ok, pages, version }` |
| update a field | `PATCH /hyperbook/{id}/db?action=update&page=3&input(2)` | `{ ok, pages, version }` |
| delete | `DELETE /hyperbook/{id}/db?action=delete&page=3` | `{ ok, pages, version }` |

- `{id}` is the Book's UUID or id. In a MiniApp, it is the id of the template.
- The body is Markdown: `Content-Type: text/markdown; charset=utf-8`.
- `input(2)` is the second `input` on the page. The other kinds work the same way: `input:date(1)`, `check(1)`, `select(1)`.
- A failure returns `{ error }` with an HTTP status. The limit is 120 requests a minute.

| Caller | How |
|---|---|
| A Card with the same owner as the Book | No key. Use a relative URL and `referrerPolicy: 'same-origin'` |
| A MiniApp in PapeRobo | Send the `paperobo_share` parameter of its own URL as the `X-PapeRobo-Share` header |
| An outside program | `Authorization: Bearer <API key>`. Never write the key in a Card |

Read and write:

```js
async function db(method, query, body) {
  const headers = { 'Content-Type': 'text/markdown; charset=utf-8' };
  const ticket = new URLSearchParams(location.search).get('paperobo_share');
  if (ticket) headers['X-PapeRobo-Share'] = ticket;
  const res = await fetch('/hyperbook/staff-db/db?' + query, { method, headers, body, referrerPolicy: 'same-origin' });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'HTTP ' + res.status);
  return data;
}
// A value as a field. The two opening braces are split: otherwise the text becomes a field of this Card.
const field = (kind, value) => '{' + '{MarkdownUI' + kind + '=' + value + '}}';
// The values of a page, in order: [{ kind: 'input', value: 'Yamada Taro' }, { kind: 'input:date', value: '2024/04/01' }]
function values(markdown) {
  const marker = /\{\{Markdown(?:AI|UI)(input|check|radio|slider)(:[^\s{}=]+)?(?:=([^}]*))?\}\}/g;
  return [...markdown.matchAll(marker)].map((m) => ({ kind: m[1] + (m[2] || ''), value: m[3] || '' }));
}

await db('POST', 'action=add', field('input', 'Yamada Taro') + '\n\n' + field('input:date', '2024/04/01'));
const { pages } = await db('GET', 'action=get');
const staff = pages.slice(1).map((p) => ({ page: p.page, name: values(p.markdown)[0].value }));
```

For `select`, the chosen item is the line of the list that ends with `=x`.

### Secret DB

**Never write an API key, a password or a token as plain text in Markdown, HTML or JavaScript.** Everyone who can open a Card can read its source. Keep them in a Secret DB: a document with `secret: true`. The values are encrypted on the server and are never in the Markdown, and the document is always private.

| Name | Syntax | Description |
|---|---|---|
| secret | `$API_KEY={{MarkdownUIsecret}}` | The owner can show, copy and change it |
| secretConfirm | `$API_KEY={{MarkdownUIsecretConfirm}}` | Entered once, never shown again, used only by the Skill |

```markdown
---
id: weather-secret
title: Weather Secret
play_mode: card
secret: true
skill: weather
hosts: api.example.com
---
$API_KEY={{MarkdownUIsecretConfirm}}
```

`skill` is the only Skill that may use the values. `hosts` are the only hosts it may connect to, separated by commas. If the Skill or `hosts` changes, a `secretConfirm` value must be entered again. The program that uses the key is in part 5: A Skill as a server program.

## 5. Component

### Dynamic pages with htmx

htmx replaces a part of the page with HTML from another Card, without reloading the page. You write attributes in HTML instead of a React program, and there is nothing to build. Requested by htmx, a Card returns its body as an HTML fragment. Load htmx in the Card that uses it:

```html
&lt;button hx-get="/hypercard/{id}" hx-target="#detail">Show details&lt;/button>
&lt;div id="detail">&lt;/div>
&lt;div hx-get="/hypercard/{id}" hx-trigger="load">&lt;/div>
&lt;script src="https://cdn.jsdelivr.net/npm/htmx.org@2.0.11/dist/htmx.min.js">&lt;/script>
```

- Use a relative URL.
- A Card with variables or signatures is not returned (status 422).
- HyperBook DB API answers in JSON, not HTML: show its data with JavaScript.
- htmx does not work in a MiniApp inside PapeRobo, because of the sandbox. Use JavaScript there.

### _hyperscript

_hyperscript writes small behavior in the HTML itself, in the `_` attribute. It works alone or together with htmx.

```html
&lt;button _="on click toggle .open on #faq">Show the answer&lt;/button>
&lt;button _="on click put 'Saved' into #msg then wait 2s then put '' into #msg">Save&lt;/button>
&lt;p id="faq" class="answer">42&lt;/p>
&lt;p id="msg">&lt;/p>
&lt;style>
.answer { display: none; }
.answer.open { display: block; }
&lt;/style>
&lt;script src="https://cdn.jsdelivr.net/npm/hyperscript.org@0.9.94/dist/_hyperscript.min.js">&lt;/script>
```

It can also receive the value of a skill button:

```html
&lt;p id="total" _="on markdownai:skill(name, value) from document if name is 'ret' put value into me end">&lt;/p>
```

### CSS and JavaScript in their own Cards

When the code is large, or several Cards share it, put it in a Card of its own. After the front matter, write only CSS, or only JavaScript. The front matter is removed when the Card is loaded.

```css
---
id: shop-css
title: Shop CSS
play_mode: card
---
.shop-list { display: grid; gap: 12px; }
.shop-item { padding: 12px; border: 1px solid #ccc; }
```

```html
&lt;link rel="stylesheet" href="/hypercard/{id of the CSS Card}">
&lt;script src="/hypercard/{id of the JavaScript Card}">&lt;/script>
```

Use the Card's UUID as `{id}`, and make the Card public or link-shared if other people open your page. A loaded Card runs with the rights of your page: load only Cards you trust.

### Web Components

A Card can define a Web Component:

```js
---
id: hello-card
title: Hello Card
play_mode: card
---
if (!customElements.get('hello-card')) {
  customElements.define('hello-card', class extends HTMLElement {
    connectedCallback() {
      this.textContent = 'Hello, ' + (this.getAttribute('name') || 'World') + '!';
    }
  });
}
```

Any Card can then use it:

```html
&lt;hello-card name="Taro">&lt;/hello-card>
&lt;script src="/hypercard/{id}">&lt;/script>
```

### A Skill as a server program

A Skill is not only for AI. `POST /api/skill-exec` runs a JavaScript or Python script of your own Skill on the server, without AI, and returns what it prints. A Card is the screen and the Skill is its server program, so you need no server of your own.

| Use | Example |
|---|---|
| Server processing | Calculate, convert or check data in Python or JavaScript |
| Code that stays on the server | Rules and formulas that are not in the source of the Card |
| Calling another service | Use an API key from the Secret DB. The key reaches the script as an environment variable and never reaches the Card |

The Secret DB document names the Skill to run, so one is needed even when there is no key:

```markdown
---
id: estimate-server
title: Estimate Server
play_mode: card
secret: true
skill: estimate
---
# Runs the Skill "estimate"
```

Add `hosts` to connect to other services, and `$API_KEY=` to use a key. Without `hosts`, the script has no network.

This example calls another service with a key.

In the Card:

```js
const res = await fetch('/api/skill-exec', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ doc: 'weather-secret', script: 'scripts/main.js', args: ['Tokyo'] })
});
const data = await res.json(); // { success, exitCode, stdout, stderr, error }
if (data.success) console.log(JSON.parse(data.stdout));
```

In the Skill, `scripts/main.js`:

```js
async function main() {
  const city = process.argv[2]; // args[0]
  const res = await fetch('https://api.example.com/weather?city=' + encodeURIComponent(city), {
    headers: { Authorization: 'Bearer ' + process.env.API_KEY } // $API_KEY in the Secret DB
  });
  console.log(JSON.stringify(await res.json())); // becomes stdout
}
main().catch((e) => { console.error(e.message); process.exit(1); });
```

- `doc` is the id or UUID of the Secret DB document, which names the Skill.
- `script` is a `.js` or `.py` file in the Skill's `scripts/` folder. It can read the other files of the Skill.
- `args` is a list of strings: up to 20, each up to 1000 characters.
- Only the owner can run it, signed in on `www.hypercardbook.org`, with the Pro plan or above.
- One run takes up to 30 seconds, and the output up to 20,000 characters. The limit is 30 runs a minute.
- Every run starts new and keeps no files. Save results in HyperBook DB API from the Card.

## MarkdownWeb coding conventions

These are recommendations. Nothing enforces them.

1. **Do in Markdown what Markdown can do.** Use HTML only for what Markdown cannot express.
2. **Write in this order: Markdown, HTML, CSS, JavaScript.** A normal HTML page starts with CSS. A MarkdownWeb page starts with what people read.
3. **htmx and _hyperscript are available, not required.** Choose whichever makes the finished page easier to read.

### Good to know when you write HTML in Markdown

- Leave no blank line inside HTML. A blank line ends the HTML block and the rest is read as Markdown. The exception is Markdown inside a `div`: put a blank line before and after it. Inside a `<script>` block, blank lines are fine.
- In a code block that shows HTML, write `&lt;` for `<`. Otherwise the HTML in the sample runs.
- CSS applies to the whole page. Start each selector with a class of your own.
- Give ids and global functions a prefix of your own.
