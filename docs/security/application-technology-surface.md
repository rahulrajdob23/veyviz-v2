# Application Technology Surface

This document records the technology classes that are in scope for the Veyviz Enterprise application and the classes that are not present in the product codebase. It exists to support ASVS applicability decisions with repeatable repository evidence instead of ad hoc reviewer judgment.

## Runtime stack in scope

- Deployable application code in this repository is implemented in TypeScript/JavaScript services and a small set of Python utilities and services.
- The repository does not contain deployable C, C++, Rust, Go, Java, Kotlin, Scala, PHP, Ruby, or .NET application components.
- The web user interface is implemented with React/Next.js where default JSX rendering escapes text content unless a dangerous HTML sink is introduced explicitly.

## Security-relevant technology classes not present

- No LDAP integration is present in the repository, so LDAP injection controls are not applicable to this product boundary.
- No XPath, XSLT, or XML processing assets are present in the repository, so XPath injection and XML parser hardening controls are not applicable to this product boundary.
- No JNDI integration is present in the repository, so JNDI injection controls are not applicable to this product boundary.
- No LaTeX processing pipeline or TeX assets are present in the repository, so LaTeX injection controls are not applicable to this product boundary.
- No memcache or memcached integration is present in the repository, so memcache injection controls are not applicable to this product boundary.
- No rich HTML editors or dangerous HTML rendering sinks are present in deployable application code, so controls that only apply to accepting or rendering user-authored HTML are out of scope unless such a feature is introduced later.

## Repository-enforced safe defaults

- Deployable sources are scanned for `eval(` and `new Function(` to prove that dynamic code execution primitives are not used in product runtime code.
- Deployable runtime sources are scanned for `child_process`, `exec*`, `spawn*`, and `fork()` usage to prove that product runtime components do not shell out to the operating system.
- Deployable web sources are scanned for `dangerouslySetInnerHTML`, `DOMParser`, and `postMessage(` to identify browser sinks that would require additional ASVS controls.
- Deployable runtime sources are scanned for dynamic regular-expression builders and format-string interpreter primitives so metacharacter- and format-string-driven controls are tied to actual implementation evidence.
- The repository is scanned for scriptable template or markup engines such as Handlebars, Mustache, Nunjucks, Markdown, or BBCode so ASVS applicability decisions are tied to actual technology usage.
- The machine-readable output of that scan is generated into `docs/security/asvs/v5.0.0-L2/evidence/technology-surface-check.json`.

## Evidence source

- Run `node tools/security/asvs/technology-surface-check.mjs` to regenerate the repository-surface evidence.
- Use the generated evidence file and this document together when recording `PASS` or `N/A` applicability decisions for ASVS controls that depend on the presence of specific parser, interpreter, or runtime technology classes.
