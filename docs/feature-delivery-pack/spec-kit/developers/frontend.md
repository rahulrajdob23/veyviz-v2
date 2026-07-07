# Frontend Role Contract

Use this role when the feature changes browser UI, BFF routes, hooks, dashboard behavior, or websocket user experience.

## You own

- browser-visible behavior
- page and component changes
- BFF route changes in `apps/web`
- optimistic UI, polling, realtime subscriptions, and empty/error states

## You must always verify

- route and permission assumptions match backend truth
- websocket reconnect and ticketing behavior stay correct
- mobile/tablet/desktop behavior stays usable
- feature state does not rely on stale client assumptions

## Do not

- enforce security only in the browser
- invent hidden backend contract changes
- bypass documented BFF/auth patterns

## Minimum completion bar

- browser flow works end to end
- loading, empty, error, and unauthorized states are covered
- regression impact on existing pages is checked
