# cacheprobe-cli

Reads a file of URLs, sends one request per URL and prints what the response
says about caching: max-age, remaining ttl, the validator it carries and the
verdict (fresh, revalidate, uncacheable or unknown).

```
node --experimental-strip-types src/cli.ts urls.txt --method HEAD
```

Blank lines and lines starting with `#` in the url file are skipped.
`--concurrency`, `--timeout` and `--json` are optional; `--json` prints one
object per line.

Tests: `node --test --experimental-strip-types test/`

Source: https://github.com/sbhub-x4YEt/cacheprobe-cli
