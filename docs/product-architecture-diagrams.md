# Veyviz Hub Product Architecture (Beginner-Friendly)

This guide explains the product in simple layers, then shows one complete end-to-end diagram.

## How to read this

- Think of the system as: `UI` -> `API` -> `Data/Realtime` -> `Streaming` -> `Auth/Infra`.
- SD = lightweight preview stream.
- HD = high-quality live stream.

## 1) Web App (What users interact with)

`apps/web` is the dashboard operators use for live cameras, alerts, analytics, recordings, inventory, and settings.

```mermaid
flowchart LR
  U[User] --> B[Browser]
  B --> UI[Next.js Web App]

  UI --> MW[middleware auth and role checks]
  UI --> AUTH[NextAuth routes]
  AUTH --> KC[Keycloak OIDC login]

  UI --> PAGES[Dashboard, Live, Alerts, Analytics, Recordings, Inventory, Settings]
  PAGES --> DATA[Hooks and stores]

  DATA -->|HTTPS /api/*| API[API Gateway]
  DATA -->|WS /ws/alerts| API
  DATA -->|WS /ws/sd| BRIDGE[MQTT Bridge]
  DATA -->|HTTP /bridge/ptz| BRIDGE

  PAGES --> HD[WebRTCPlayer]
  HD -->|POST /api/live/hd| API
  HD -->|WHEP| MTX[MediaMTX]
  HD -->|ICE / TURN fallback| TURN[TURN Server]
```

## 2) API + Alerts Backend (Core business logic)

`services/api-gateway` is the backend front door.  
`services/alerts` handles alert notification workflows.

```mermaid
flowchart TD
  C[Client or Web App] -->|HTTP /api/*| G[API Gateway]
  G --> AUTH[OIDC auth and tenant extraction]
  AUTH --> VAL[Validation and business rules]
  VAL --> DB[(MongoDB)]
  VAL -->|TCP alerts.notify| AMS[Alerts Microservice]

  AMS --> HANDLE[Alert handler]
  HANDLE --> NTFY[Email or WhatsApp notification]
  HANDLE -->|publish alerts realtime| R[(Redis)]

  R --> WS[Gateway Realtime WS service]
  C -->|WS /ws/alerts| WS
  WS -->|tenant-filtered push| C
```

## 3) Realtime and Streaming (SD + HD lanes)

This part delivers camera visuals and realtime state.

```mermaid
flowchart LR
  AG[Edge Agent or Camera] -->|RTSP SD publish| MTX[MediaMTX]

  CP[Cloud Processor] -->|pull SD RTSP| MTX
  CP -->|publish JPEG and state| MQTT[(MQTT Broker)]
  MQTT --> MB[MQTT Bridge]
  B[Browser] -->|WS /ws/sd and /ws/state| MB
  MB -->|SD frames and state| B

  B -->|WHEP offer| MTX
  MTX -->|WHEP answer and media| B
  B <-->|ICE fallback| TURN[TURN Server]
  MTX <-->|relay if needed| TURN

  B -. signaling fallback .-> SIG[Signaling Service]
  SIG <-->|offer answer ice topics| MQTT
  SIG <-->|cluster sync| R[(Redis)]
```

## 4) Analytics Architecture (AI stream to dashboard insights)

Analytics is a separate pipeline from video transport:

- AI/edge analytics publishes to Redis streams (`analytics:perimeter`, `analytics:footfall`).
- `AnalyticsService` in API Gateway consumes these streams, normalizes records, and writes:
- `Perimeter` current state (latest counts, totals).
- `PerimeterEvent` time history for trends/reports.
- Web analytics page calls `/api/analytics/*` endpoints for KPIs, trends, leaderboards, directory, and camera analytics.
- Live analytics deltas are pushed to browser via WebSocket (`kind: analytics_update`).

```mermaid
flowchart LR
  AIS[AI Analytics Producer] -->|XADD analytics:perimeter and analytics:footfall| R[(Redis)]

  R --> AS[API Gateway AnalyticsService]
  AS -->|upsert latest state| P[(Mongo Perimeter collection)]
  AS -->|append history samples| PE[(Mongo PerimeterEvent collection)]
  AS -->|broadcast analytics_update| WS[Realtime WS]

  B[Browser Analytics Page] -->|GET /api/analytics/global-kpis| API[API Gateway AnalyticsController]
  B -->|GET /api/analytics/trends and leaderboards| API
  B -->|GET /api/analytics/directory and camera-analytics| API
  B -->|WS subscribe| WS

  API --> P
  API --> PE
  WS -->|live deltas for KPI counters| B
```

## 5) Identity, Data, and Shared Contracts

This layer keeps access secure, data tenant-scoped, and data formats consistent.

```mermaid
flowchart LR
  U[User or Service Client] --> WEB[Web App]
  WEB -->|login by tenant realm| KC[Keycloak]
  KC -->|JWT with roles| WEB
  WEB -->|Bearer token| API[API Gateway]

  API -->|validate JWT| KC
  API -->|tenant-scoped reads and writes| M[(MongoDB)]
  API -->|realtime pubsub and streams| R[(Redis)]

  KC --> KDB[(Keycloak Postgres)]

  SH[Shared contracts library] --- WEB
  SH --- API
  SH --- AL[Alerts Service]
```

## 6) Edge, Deployment, and Operations

Infrastructure runs on one VM using Docker Compose.

```mermaid
flowchart TB
  subgraph Internet
    U[Users]
    AG[Edge Agents]
  end

  subgraph VM[Single VM]
    C[Caddy 80 and 443]
    W[Web]
    API[API Gateway]
    MB[MQTT Bridge]
    A[Alerts]
    SIG[Signaling]
    KC[Keycloak]
    KDB[(Keycloak Postgres)]
    M[(MongoDB)]
    R[(Redis)]
    MQTT[(VerneMQ)]
    CP[Cloud Processor]
    MTX[MediaMTX]
    TURN[TURN]
    PT[Promtail]
    LK[Loki]
  end

  U --> C
  C --> W
  C --> API
  C --> MB
  C --> KC
  C --> MTX

  API --> A
  API --> M
  API --> R
  API --> MQTT
  API --> SIG
  W --> API
  W --> KC
  MB --> MQTT
  CP --> MQTT
  CP --> MTX
  KC --> KDB

  AG --> MTX
  U --> TURN
  PT --> LK
```

## Final: End-to-End Product Architecture

This merges all parts into one picture.

```mermaid
flowchart LR
  subgraph Users[Users and Devices]
    U[Operator Browser]
    AG[Edge Agent or Camera]
    AIS[AI Service Client]
  end

  subgraph EdgeLayer[Public Entry]
    C[Caddy Reverse Proxy]
  end

  subgraph AppLayer[Application]
    W[Web App]
    API[API Gateway]
    AL[Alerts Microservice]
    MB[MQTT Bridge]
    SIG[Signaling]
    CP[Cloud Processor]
    AN[Analytics Service in API]
  end

  subgraph StreamLayer[Streaming and Messaging]
    MTX[MediaMTX]
    TURN[TURN]
    MQTT[(MQTT Broker)]
  end

  subgraph DataLayer[Data and Identity]
    M[(MongoDB)]
    R[(Redis)]
    KC[Keycloak]
    KDB[(Keycloak Postgres)]
    SH[Shared Types and Schemas]
  end

  subgraph Ops[Operations]
    PT[Promtail]
    LK[Loki]
  end

  U --> C
  AG --> MTX
  AIS --> C

  C --> W
  C --> API
  C --> MB
  C --> KC
  C --> MTX

  W -->|OIDC login| KC
  KC --> KDB
  W -->|API and WS| API
  W -->|SD WS| MB
  W -->|HD WHEP| MTX
  W <-->|ICE fallback| TURN

  API -->|persist business data| M
  API -->|fast state and pubsub| R
  API -->|alerts.notify| AL
  API -->|publish or subscribe| MQTT
  API --> SIG
  API --> AN

  AL -->|realtime event publish| R
  AL -->|optional notifications| N[Email and WhatsApp]

  AIS -->|analytics:perimeter and analytics:footfall| R
  AN -->|consume analytics streams| R
  AN -->|write perimeter and event history| M
  AN -->|analytics_update websocket| W

  CP -->|pull SD RTSP| MTX
  CP -->|publish JPEG and state| MQTT
  MB -->|consume topics| MQTT
  SIG <-->|signaling topics| MQTT
  SIG <-->|cluster coordination| R

  SH --- W
  SH --- API
  SH --- AL

  PT --> LK
```

## One-line mental model

Users log in through Keycloak, use the Web dashboard, the API Gateway coordinates data and alerts, streaming services deliver SD/HD video, and shared contracts keep all services speaking the same data language.
