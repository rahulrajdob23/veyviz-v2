# End-to-end alert flow check

Use these steps to push a blacklist/watchlist alert with a snapshot through the API gateway and confirm it shows up in the UI.

## 1) Seed alert types (only needed once)

```bash
curl -X POST http://localhost:3001/api/alert-types ^
  -H "Content-Type: application/json" ^
  -d "{\"key\":\"watchlist_match\",\"label\":\"Watchlist match\",\"category\":\"operational\",\"defaultSeverity\":\"high\"}"
```

If the type already exists, the API will respond with a validation error you can ignore for this flow.

## 2) Post a sample alert

```bash
curl -X POST http://localhost:3001/api/alerts ^
  -H "Content-Type: application/json" ^
  -d "{
        \"cameraId\": \"floor-1-cam-2\",
        \"ts\": 1730000000000,
        \"type\": \"watchlist_match\",
        \"category\": \"operational\",
        \"severity\": \"high\",
        \"snapshotUrl\": \"https://picsum.photos/seed/watchlist-e2e/640/360\",
        \"watchlistPersonId\": \"watchlist-e2e-01\",
        \"payload\": {
          \"similarity\": 0.64,
          \"snapshotUrl\": \"https://picsum.photos/seed/watchlist-e2e/640/360\",
          \"watchlistPersonId\": \"watchlist-e2e-01\",
          \"notes\": \"E2E sample alert\"
        }
      }"
```

Expected response: `{"id":"<new-id>"}`. If the alerts microservice is running, you should also see a TCP log entry there.

## 3) Verify in UI

1. Open the web app and navigate to **Alerts**.
2. The new alert should appear at the top with category `operational`, severity `high`, and a thumbnail. Click the row to open the drawer and the full snapshot.
3. On the dashboard experience, the alert card in the right-hand panel should also render the snapshot and category badge.

If the alert does not appear, reload the page to refetch history and ensure the API gateway logs show the POST request succeeded.
