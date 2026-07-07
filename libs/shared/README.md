# Shared Library (`libs/shared`)

A concise guide for understanding and extending the shared TypeScript toolkit consumed by every service and the web app.

---

## 1. High-Level Primer (Plain-Language)

- **Purpose**: Store the single source of truth for common types, constants, and validation schemas.
- **Benefit**: Every package can import `@veyviz/shared` instead of duplicating interfaces; bugs get fixed once.
- **Audience**: Developers who introduce new data structures or shared configuration.

---

## 2. Medium-Level Map (What’s Inside)

- **TypeScript setup**: Compiles to CommonJS (`dist/`) for compatibility with NestJS and Node services.
- **Exports**:
  - `constants.ts`: Service names, default regions, websocket event constants.
  - `schemas/alert.ts`: Zod schemas and types for alerts.
  - `schemas/device.ts`: Zod schemas for device representation.
  - `types.ts`: Reusable utility types (UUID, pagination).
  - `index.ts`: Barrel file exporting everything above.
- **Dependencies**: Only `zod` at runtime; TypeScript as a dev dependency.
- **Consumers**: All services reference it via workspace imports (`import { Device } from '@veyviz/shared'`).

---

## 3. Micro-Level How-To (Hands-On Tasks)

### 3.1 Build and publish (locally)

```bash
pnpm --filter @veyviz/shared build   # Compiles to dist/
```

Use this before running Docker builds so downstream packages pick up the latest generated files (Docker builds run the command automatically).

### 3.2 Add a new schema or constant

1. Create a file under `src/` (e.g., `src/schemas/session.ts`).
2. Define the schema using Zod and export both the schema and inferred TypeScript types.
3. Update `src/index.ts` to re-export the new module.
4. When adding new constants, keep naming consistent (`UPPER_SNAKE_CASE` for constants, `PascalCase` for types).
5. Run `pnpm --filter @veyviz/shared build` and ensure no type errors.

### 3.3 Update an existing schema safely

1. Modify the Zod schema.
2. Bump dependent code (services/web) to handle new fields.
3. Consider adding a migration step or backward compatibility if consumers expect old shapes.
4. Communicate the change—since this package has no versioning inside the monorepo, all consumers pick it up immediately.

### 3.4 Linting/Formatting

```bash
pnpm --filter @veyviz/shared lint
pnpm --filter @veyviz/shared format:fix
```

Keep imports and naming consistent; avoid circular deps in `src/index.ts`.

---

## 4. Troubleshooting

| Issue                                   | Cause                                           | Fix                                                                            |
| --------------------------------------- | ----------------------------------------------- | ------------------------------------------------------------------------------ |
| Consumer can’t resolve `@veyviz/shared` | Build artifacts missing or pnpm install skipped | Run `pnpm install` at the repo root and rebuild the shared package.            |
| Type errors about missing exports       | Barrel file not updated                         | Ensure `src/index.ts` re-exports new modules.                                  |
| Runtime validation failures             | Schema definition mismatch                      | Inspect the rejecting schema, update either the producer or consumer to align. |

---

## 5. References

- [Zod documentation](https://zod.dev)
- [TypeScript handbook](https://www.typescriptlang.org/docs/)
- [pnpm workspaces](https://pnpm.io/workspaces)

Remember: changes here ripple everywhere. Coordinate schema updates across services and the web UI before merging.
