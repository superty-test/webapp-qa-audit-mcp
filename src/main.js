import { Actor } from 'apify';
import * as cheerio from 'cheerio';
import net from 'node:net';
import dns from 'node:dns/promises';

function isPrivateIp(ip) {
    if (!ip) return true;
    const normalized = ip.toLowerCase();
    if (normalized === '::1' || normalized.startsWith('fe80:') || normalized.startsWith('fc') || normalized.startsWith('fd')) {
        return true;
    }
    if (normalized.startsWith('::ffff:')) {
        return isPrivateIp(normalized.slice(7));
    }
    const parts = normalized.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
        return false;
    }
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
}

async function assertPublicHttpUrl(rawUrl) {
    let parsed;
    try {
        parsed = new URL(rawUrl);
    } catch {
        throw new Error(`Invalid URL: ${rawUrl}`);
    }
    if (!['http:', 'https:'].includes(parsed.protocol)) {
        throw new Error('Only http:// and https:// URLs are allowed.');
    }
    const host = parsed.hostname.toLowerCase();
    if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
        throw new Error('Local/internal hostnames are blocked by SSRF guard.');
    }
    if (net.isIP(host)) {
        if (isPrivateIp(host)) {
            throw new Error('Private or loopback IP addresses are blocked by SSRF guard.');
        }
        return parsed;
    }
    const records = await dns.lookup(host, { all: true });
    if (!records.length || records.some((r) => isPrivateIp(r.address))) {
        throw new Error('Target domain resolves to a private/loopback IP address and is blocked.');
    }
    return parsed;
}

async function fetchWithTimeout(url, options, timeoutMs) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        return await fetch(url, { ...options, signal: controller.signal, redirect: 'follow' });
    } finally {
        clearTimeout(timer);
    }
}

function checkInlineScriptBalance(scriptText) {
    let braces = 0;
    let parens = 0;
    let inSingle = false;
    let inDouble = false;
    let inBacktick = false;
    let escaped = false;
    for (let i = 0; i < scriptText.length; i++) {
        const ch = scriptText[i];
        if (escaped) {
            escaped = false;
            continue;
        }
        if (ch === '\\' && (inSingle || inDouble || inBacktick)) {
            escaped = true;
            continue;
        }
        if (!inDouble && !inBacktick && ch === "'") {
            inSingle = !inSingle;
            continue;
        }
        if (!inSingle && !inBacktick && ch === '"') {
            inDouble = !inDouble;
            continue;
        }
        if (!inSingle && !inDouble && ch === '`') {
            inBacktick = !inBacktick;
            continue;
        }
        if (inSingle || inDouble || inBacktick) continue;
        if (ch === '{') braces++;
        if (ch === '}') braces--;
        if (ch === '(') parens++;
        if (ch === ')') parens--;
    }
    return braces === 0 && parens === 0;
}

function addIssue(issues, severity, code, message, deduction) {
    issues.push({ severity, code, message });
    return deduction;
}

await Actor.init();

try {
    const input = (await Actor.getInput()) ?? {};
    const targetUrl = String(input.url ?? '').trim();
    const checkLinks = input.checkLinks !== false;
    const maxLinks = Math.max(0, Math.min(50, Number(input.maxLinks ?? 15)));
    const timeoutMs = Math.max(2000, Math.min(25000, Number(input.timeoutMs ?? 10000)));

    if (!targetUrl) {
        throw new Error('Input field "url" is required.');
    }

    const parsedUrl = await assertPublicHttpUrl(targetUrl);
    const startMs = Date.now();
    const res = await fetchWithTimeout(
        parsedUrl.href,
        {
            method: 'GET',
            headers: {
                'user-agent': 'WebApp-QA-Audit-MCP/1.0 (+https://apify.com)',
                accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
            },
        },
        timeoutMs,
    );
    const responseMs = Date.now() - startMs;
    const html = await res.text();

    await Actor.charge({ eventName: 'audit-page', count: 1 });

    const $ = cheerio.load(html);
    const issues = [];
    let score = 100;

    // 1. HTTP status check
    if (res.status >= 400) {
        score -= addIssue(issues, 'critical', 'HTTP_ERROR', `Page returned HTTP ${res.status}.`, 45);
    }

    // 2. SEO & meta checks
    const title = $('title').first().text().trim();
    const metaDesc = ($('meta[name="description"]').attr('content') ?? '').trim();
    const canonical = ($('link[rel="canonical"]').attr('href') ?? '').trim();
    const ogTitle = ($('meta[property="og:title"]').attr('content') ?? '').trim();
    const ogDesc = ($('meta[property="og:description"]').attr('content') ?? '').trim();
    const viewport = ($('meta[name="viewport"]').attr('content') ?? '').trim();
    const h1Count = $('h1').length;

    if (!title) score -= addIssue(issues, 'high', 'MISSING_TITLE', 'Missing <title> tag.', 10);
    if (!metaDesc) score -= addIssue(issues, 'medium', 'MISSING_META_DESC', 'Missing meta description.', 6);
    if (!canonical) score -= addIssue(issues, 'low', 'MISSING_CANONICAL', 'Missing canonical link tag.', 3);
    if (!ogTitle || !ogDesc) score -= addIssue(issues, 'low', 'INCOMPLETE_OG', 'OpenGraph og:title or og:description missing.', 3);
    if (!viewport) score -= addIssue(issues, 'high', 'MISSING_VIEWPORT', 'Missing mobile viewport meta tag.', 8);
    if (h1Count === 0) score -= addIssue(issues, 'medium', 'MISSING_H1', 'No <h1> heading found.', 5);
    if (h1Count > 1) score -= addIssue(issues, 'low', 'MULTIPLE_H1', `Found ${h1Count} <h1> headings.`, 2);

    // 3. Accessibility basics (images without alt)
    const images = $('img');
    let missingAltCount = 0;
    images.each((_, el) => {
        const alt = $(el).attr('alt');
        if (alt === undefined || alt.trim() === '') missingAltCount++;
    });
    if (missingAltCount > 0) {
        score -= addIssue(issues, 'medium', 'IMG_MISSING_ALT', `${missingAltCount} image(s) missing alt text.`, Math.min(8, missingAltCount * 2));
    }

    // 4. Security headers check
    const securityHeaders = {
        hsts: res.headers.get('strict-transport-security'),
        csp: res.headers.get('content-security-policy'),
        xFrameOptions: res.headers.get('x-frame-options'),
        xContentTypeOptions: res.headers.get('x-content-type-options'),
    };
    if (!securityHeaders.csp) score -= addIssue(issues, 'low', 'NO_CSP', 'Content-Security-Policy header not set.', 3);
    if (!securityHeaders.xContentTypeOptions) score -= addIssue(issues, 'low', 'NO_XCTO', 'X-Content-Type-Options header not set.', 2);
    if (!securityHeaders.xFrameOptions && !securityHeaders.csp) {
        score -= addIssue(issues, 'low', 'NO_CLICKJACK_GUARD', 'Neither X-Frame-Options nor CSP frame-ancestors detected.', 2);
    }

    // 5. Inline script structural balance check
    let unbalancedScripts = 0;
    $('script:not([src])').each((_, el) => {
        const type = ($(el).attr('type') ?? '').toLowerCase();
        if (type.includes('json')) return;
        const body = $(el).html() ?? '';
        if (body.trim() && !checkInlineScriptBalance(body)) {
            unbalancedScripts++;
        }
    });
    if (unbalancedScripts > 0) {
        score -= addIssue(issues, 'high', 'UNBALANCED_INLINE_JS', `${unbalancedScripts} inline <script> block(s) appear to have unbalanced braces/parens.`, 12);
    }

    // 6. Bounded link verification (Pay-Per-Event per checked link)
    const linkResults = [];
    if (checkLinks && maxLinks > 0) {
        const uniqueUrls = new Set();
        $('a[href]').each((_, el) => {
            if (uniqueUrls.size >= maxLinks) return false;
            const href = ($(el).attr('href') ?? '').trim();
            if (!href || href.startsWith('#') || href.startsWith('mailto:') || href.startsWith('tel:') || href.startsWith('javascript:')) {
                return;
            }
            try {
                const resolved = new URL(href, res.url || parsedUrl.href);
                if (['http:', 'https:'].includes(resolved.protocol)) {
                    uniqueUrls.add(resolved.href);
                }
            } catch {
                // Skip malformed href strings
            }
            return undefined;
        });

        for (const linkUrl of uniqueUrls) {
            try {
                await assertPublicHttpUrl(linkUrl);
                let linkRes = await fetchWithTimeout(linkUrl, { method: 'HEAD' }, Math.min(6000, timeoutMs));
                if (linkRes.status === 405 || linkRes.status === 403) {
                    linkRes = await fetchWithTimeout(linkUrl, { method: 'GET' }, Math.min(6000, timeoutMs));
                }
                const ok = linkRes.status < 400;
                linkResults.push({ url: linkUrl, status: linkRes.status, ok });
                if (!ok) {
                    score -= addIssue(issues, 'medium', 'BROKEN_LINK', `Broken link (${linkRes.status}): ${linkUrl}`, 4);
                }
                await Actor.charge({ eventName: 'link-check', count: 1 });
            } catch (err) {
                linkResults.push({ url: linkUrl, status: 0, ok: false, error: err.message });
                score -= addIssue(issues, 'low', 'LINK_CHECK_FAILED', `Link unreachable: ${linkUrl}`, 2);
            }
        }
    }

    const brokenLinkCount = linkResults.filter((l) => !l.ok).length;
    const report = {
        url: res.url || parsedUrl.href,
        httpStatus: res.status,
        responseMs,
        score: Math.max(0, Math.min(100, Math.round(score))),
        issueCount: issues.length,
        brokenLinkCount,
        summary: {
            title,
            metaDescriptionLength: metaDesc.length,
            hasCanonical: Boolean(canonical),
            hasViewport: Boolean(viewport),
            hasOpenGraph: Boolean(ogTitle && ogDesc),
            h1Count,
            imageCount: images.length,
            missingAltCount,
            unbalancedScripts,
            checkedLinks: linkResults.length,
        },
        securityHeaders: {
            hsts: Boolean(securityHeaders.hsts),
            csp: Boolean(securityHeaders.csp),
            xFrameOptions: Boolean(securityHeaders.xFrameOptions),
            xContentTypeOptions: Boolean(securityHeaders.xContentTypeOptions),
        },
        issues,
        brokenLinks: linkResults.filter((l) => !l.ok),
        auditedAt: new Date().toISOString(),
    };

    await Actor.pushData(report);
    console.log(`Audit complete: ${report.url} | score=${report.score}/100 | issues=${report.issueCount}`);
} finally {
    await Actor.exit();
}
