# WebApp QA Audit MCP (Apify Pay-Per-Event Actor)

Fast, lightweight, **token-efficient web QA auditor** built specifically for **AI coding agents, MCP workflows (Claude, ChatGPT, Cursor, n8n), and automated CI checks**.

Stops coding agents from suffering **"execution hallucination"** (claiming a site works when links are broken, tags are missing, or inline JS is unbalanced) — at **`$0.02` per audit** instead of burning `$0.50+` in multimodal vision tokens.

---

## Features Returned as Compact JSON
- HTTP status & response latency (`ms`)
- SEO metadata (`title`, `meta description`, `canonical`, OpenGraph, `<h1>` count)
- Mobile readiness (`viewport` meta tag)
- Accessibility basics (images missing `alt`)
- Security headers (`HSTS`, `CSP`, `X-Frame-Options`, `X-Content-Type-Options`)
- Structural inline `<script>` brace/paren balance check
- Bounded dead-link verification (`HEAD` with `GET` fallback) + SSRF private/loopback IP guard
- Deterministic `score` (`0–100`) & itemized `issues` list

---

## Pay-Per-Event Pricing (80% Developer Revenue Share on Apify Store)
| Event Name | Title | Suggested Price |
| :--- | :--- | :---: |
| `audit-page` *(Primary)* | Full Page QA Audit | **`$0.02`** |
| `link-check` | Link Verification Check | **`$0.002`** |

---

## 3-Step Cloud Deployment (Zero Local Node/Docker Required)
1. Push this folder (`d:\Money\projects\apify-webapp-qa-mcp\`) to a GitHub repository.
2. In **Apify Console** → **Actors** → **Create new** → **Import from GitHub**.
3. Click **Build** → configure Pay-Per-Event pricing matching `.actor/pay_per_event.json` → **Publish to Apify Store** (automatically discoverable via `mcp.apify.com`!).

## Example Input
```json
{
  "url": "https://example.com",
  "checkLinks": true,
  "maxLinks": 15,
  "timeoutMs": 10000
}
```
