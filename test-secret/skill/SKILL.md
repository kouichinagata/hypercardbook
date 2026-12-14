---
name: test-secret-skill
description: "Test skill: checks that secret values arrive as environment variables."
---
scripts/main.js reads API_KEY and SAFE_KEY from the environment and reports OK or NG for each. It never prints a value on purpose, except in the last line, which checks that a printed value is masked.
