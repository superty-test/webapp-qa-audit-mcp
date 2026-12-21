# WebApp QA Audit MCP — AI Agent Site Checker

Fast, token-efficient web QA audit for **AI coding agents, MCP clients (Claude, ChatGPT, Cursor) and CI pipelines**.

Give it one public URL. It returns one compact, deterministic JSON report: HTTP status, SEO tags, mobile viewport, accessibility basics, security headers, inline-script sanity and broken links. Your agent can check that a deploy actually works instead of guessing, and it costs far less than a screenshot-plus-vision pass.

## What it checks

| Area | Checks |
| :--- | :--- |
| Availability | HTTP status, final URL after redirects, response time (ms) |
| SEO | `<title>`, meta description, canonical, OpenGraph title/description, `<h1>` count |
| Mobile | `viewport` meta tag |
| Accessibility | Images missing `alt` text |
| Security headers | HSTS, Content-Security-Policy, X-Frame-Options, X-Content-Type-Options |
| Script sanity | Inline `<script>` blocks with unbalanced braces or parentheses |
| Links (optional) | Up to 50 unique links verified (HEAD with GET fallback); 4xx/5xx and timeouts reported |

Each finding has a `severity` (`critical`, `high`, `medium`, `low`), a stable `code` and a message, and the report carries an overall `score` from 0 to 100.

## Input

```json
{
  "url": "https://example.com",
  "checkLinks": true,
  "maxLinks": 15,
  "timeoutMs": 10000
}
```

| Field | Type | Default | Notes |
| :--- | :--- | :--- | :--- |
| `url` | string | required | Public `http://` or `https://` URL. Private and loopback addresses are blocked. |
| `checkLinks` | boolean | `true` | Verify links found on the page. |
| `maxLinks` | integer | `15` | 0 to 50. |
| `timeoutMs` | integer | `10000` | Per-request timeout, 2000 to 25000. |

## Output (one dataset item per run)

```json
{
  "url": "https://example.com/",
  "httpStatus": 200,
  "responseMs": 184,
  "score": 93,
  "issueCount": 3,
  "brokenLinkCount": 0,
  "summary": {
    "title": "Example Domain",
    "metaDescriptionLength": 120,
    "hasCanonical": true,
    "hasViewport": true,
    "hasOpenGraph": true,
    "h1Count": 1,
    "imageCount": 4,
    "missingAltCount": 0,
    "unbalancedScripts": 0,
    "checkedLinks": 15
  },
  "securityHeaders": { "hsts": true, "csp": false, "xFrameOptions": false, "xContentTypeOptions": false },
  "issues": [
    { "severity": "low", "code": "NO_CSP", "message": "Content-Security-Policy header not set." }
  ],
  "brokenLinks": [],
  "auditedAt": "2026-12-21T08:07:45.000Z"
}
```

### Issue codes

`HTTP_ERROR`, `MISSING_TITLE`, `MISSING_META_DESC`, `MISSING_CANONICAL`, `INCOMPLETE_OG`, `MISSING_VIEWPORT`, `MISSING_H1`, `MULTIPLE_H1`, `IMG_MISSING_ALT`, `NO_CSP`, `NO_XCTO`, `NO_CLICKJACK_GUARD`, `UNBALANCED_INLINE_JS`, `BROKEN_LINK`, `LINK_CHECK_FAILED`.

Static hosts such as GitHub Pages cannot set response headers, so `NO_CSP`, `NO_XCTO` and `NO_CLICKJACK_GUARD` are expected there and only cost a few points.

## Pricing (pay per event)

| Event | Price |
| :--- | :---: |
| Page audit (one per run) | $0.02 |
| Link check (per link verified) | $0.002 |

A full audit with 15 links costs about $0.05. Turn `checkLinks` off for $0.02 per page.

## Use it from an AI agent

Through the Apify MCP server (`https://mcp.apify.com`), any MCP client can call this Actor as a tool: ask your agent to "audit https://my-site.com with WebApp QA Audit" after each deploy and act on the `issues` list.

You can also call it from the Apify API, the JavaScript or Python client, n8n, Make or Zapier.

## Limits

- Audits the HTML of a single page; it does not run JavaScript or crawl the whole site.
- The script-balance check is a heuristic for obviously broken inline code, not a full parser.
- Results describe technical signals only; they are not a guarantee of SEO ranking or security.

## Feedback

Found a false positive or want a new check? Open an issue on this Actor's **Issues** tab.
