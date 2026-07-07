# Encoding and Sanitization Model

## Canonical input handling
- Request parameters are parsed by framework primitives (`URLSearchParams`, Next.js request helpers, JSON bodies) and then validated by explicit schemas before business logic executes.
- The web BFF inspects query parameters directly from `req.nextUrl.searchParams` and rejects forbidden security-sensitive keys before forwarding.
- Backend controllers validate request bodies with Zod schemas and do not perform a second decode step after validation.

## Output encoding model
- React/Next.js JSX rendering is the default output path for browser HTML and text content, so escaping is performed by the framework interpreter at render time.
- Deployable client code is scanned for dangerous HTML rendering sinks such as `dangerouslySetInnerHTML`, `DOMParser`, rich-text editors, and similar dynamic code-evaluation primitives.
- JSON responses are emitted through `NextResponse.json()` or explicit `Content-Type: application/json` responses at the BFF and gateway layers.

## Dynamic URL construction
- Redirect and logout URLs are normalized to safe same-origin paths before use.
- Tenant-aware IdP URLs are constructed with `URL`, `URLSearchParams`, and `encodeURIComponent` rather than string concatenation of raw untrusted protocols.
- Query-token parameters that would place credentials in URLs are rejected at the BFF edge.

## Unsupported dangerous content classes
- The deployable product does not accept user-authored HTML, Markdown, BBCode, scriptable SVG, XPath/XSLT, or other templating content that is later rendered in a browser or template interpreter.
- The repository-wide technology-surface scan is the authoritative proof artifact for absence of those dangerous interpreters and sinks in deployable components.

## Deserialization safeguards
- Untrusted JSON/session payloads are treated as plain data and validated for expected fields before use.
- Malformed server-side session records are discarded and deleted instead of being deserialized into arbitrary object graphs.
- No insecure binary object deserialization framework is present in the deployable application stack.
