---
id: test-secret-card
title: Test Secret Card
play_mode: card
---

# Secret Test

<div class="tst-app">
<button type="button" onclick="tstRun()">Run Skill</button>
<pre id="tstOut">Not run yet.</pre>
</div>

<script>
async function tstRun() {
  const out = document.getElementById('tstOut');
  out.textContent = 'Running...';
  try {
    const res = await fetch('/api/skill-exec', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ doc: 'test-secret-db', script: 'scripts/main.js', args: [] })
    });
    const data = await res.json();
    out.textContent = [data.stdout, data.stderr, data.error].filter(Boolean).join('\n') || 'No output.';
  } catch (err) {
    out.textContent = 'Error: ' + err.message;
  }
}
</script>
