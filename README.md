# Veyviz Hub

Monorepo for the Veyviz hub platform. It contains the web app, API gateway, and domain services that power alerts, watchlists, realtime signaling, topology, and MQTT bridging.

## Repository Layout

- `apps/web`: Next.js web app and BFF layer
- `services/api-gateway`: internal gateway, auth, and service boundary enforcement
- `services/alerts`: alert ingestion, classification, and notifications
- `services/watchlist`: watchlist CRUD, face storage, and match ingestion
- `services/signaling`: realtime signaling
- `services/topology`: occupancy, agents, cameras, and topology state
- `services/mqtt-bridge`: MQTT integration and event fanout
- `libs/shared`: shared schemas, DTOs, and defaults

## Prerequisites

- Node.js 20 or newer
- `pnpm` 9
- Access to the configured backing services for local development

## Common Commands

- `pnpm install`
- `pnpm dev` to start the web app locally
- `pnpm build` to build all packages
- `pnpm test` to run the workspace test suite
- `pnpm run lint` to run linting across the repo

## Service Notes

- Tenant identity is part of the application boundary. Alert, watchlist, and reporting flows are expected to stay tenant-scoped end to end.
- Runtime services rely on environment variables for Redis, GCS, and internal service tokens. See the package-level `.env` examples and service configs before running locally.
- The shared package defines the canonical alert types, enums, and DTO schemas used by all services.

## Verification

For focused changes, run package-level tests and builds from the owning service directory instead of the full monorepo when possible.
