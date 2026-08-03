# Web App (`apps/web`)

This guide is layered so anyone—from product folks to new developers—can understand, modify, and ship changes to the Veyviz Hub dashboard.

---

## 1. High-Level Primer (Plain-Language)

- **What is it?** The public-facing Veyviz dashboard built with Next.js 15.
- **What does it show?** Device health snapshots, call-to-actions, and quick entry points into the platform.
- **Who uses it?** End users and operators who need a visual overview of connected devices and services.
- **Why keep it here?** It lives beside the backend so UI and API changes can ship together.

---

## 2. Medium-Level Map (How It’s Put Together)

- **Framework**: Next.js App Router with TypeScript, Tailwind CSS, shadcn/ui components, and Radix primitives.
- **Key folders**:
  - `app/`: Routes and UI screens. Product screens live under the locale segment (`app/[locale]/dashboard/page.tsx`, `app/[locale]/devices/page.tsx`); `app/page.tsx` only redirects into the default locale.
  - `components/ui/`: Reusable shadcn-styled components (e.g., `button.tsx`).
  - `components/layout/`: Cross-cutting UI like the theme toggle.
  - `components/providers/`: React context providers (theme switching).
  - `lib/utils.ts`: Tailwind helper (`cn`) used throughout the UI.
  - `tailwind.config.ts` + `app/globals.css`: Theme tokens and Tailwind layer definitions.
- **Data contracts**: Pulls TypeScript types directly from `@veyviz/shared`, so anything typed as `Device`, `AlertEvent`, etc., stays consistent with backend expectations.
- **Build output**: `next build` produces a `.next` folder; Docker copies the standalone bundle for production images.

---

## 3. Micro-Level How-To (Hands-On Edits)

### 3.1 Run and iterate locally

```bash
pnpm --filter @veyviz/web dev     # Starts http://localhost:3000 with hot reload
pnpm --filter @veyviz/web lint    # Static analysis using Next lint rules
pnpm --filter @veyviz/web build   # Production build (generates .next)
```

### 3.2 Add a new section to the home page

1. Open `app/page.tsx`.
2. Duplicate an existing `<section>` block or add your own markup.
3. Use `Button` from `@/components/ui/button` for consistent styling.
4. Import types from `@veyviz/shared` if you need structured data.
5. Run `pnpm --filter @veyviz/web lint` to catch mistakes, then preview with `pnpm --filter @veyviz/web dev`.

### 3.3 Create a new page/route

1. Inside `app/[locale]/`, create a new folder named after the route (for `/reports`, create `app/[locale]/reports/`).
2. Add `page.tsx` with your React component.
3. Export a default function; static data is fine while APIs are stubbed.
4. If typedRoutes complains about missing links, ensure you reference the exact path (e.g., `<Link href="/reports" as={"/reports" satisfies Route}>`). For simple cases, matching the folder name is enough.

### 3.4 Theme or component tweaks

- Update colors or radii inside `tailwind.config.ts` (`extend.colors` etc.).
- Adjust base CSS tokens in `app/globals.css` (CSS variables drive dark/light mode).
- Modify `components/ui/` files to tailor shadcn components; always leave exported names unchanged so imports stay valid.

### 3.5 Deploy-ready checklist

- `pnpm --filter @veyviz/web build` should succeed (locally you may hit Windows symlink warnings—Docker builds handle them automatically).
- Commit changes with a Conventional Commit message (e.g., `feat(web): add reports section`).

---

## 4. Common Questions & Gotchas

| Symptom                                         | Resolution                                                                                                                                                                       |
| ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Lint fails with "Cannot find module '@/...'"    | Ensure `apps/web/tsconfig.json` still has `baseUrl: "."` and `paths: { "@/*": ["./*"] }`.                                                                                        |
| Type errors about a route such as `/devices`    | Routes are locale-prefixed, so the page lives at `app/[locale]/devices`. Link with the locale segment, or drop the href if the page no longer exists (there is no `/docs` page). |
| Symlink EPERM errors in `next build` on Windows | Use the Docker build (`docker compose ...`) which runs on Linux, or enable Developer Mode to permit symlinks.                                                                    |

---

## 5. Want to dig deeper?

- [Next.js App Router docs](https://nextjs.org/docs/app) for routing patterns.
- [shadcn/ui](https://ui.shadcn.com) for component recipes.
- [Tailwind CSS](https://tailwindcss.com/docs/theme) for design tokens.

Happy editing! Once changes look good, run the project under Docker to confirm it integrates with the rest of the stack.
