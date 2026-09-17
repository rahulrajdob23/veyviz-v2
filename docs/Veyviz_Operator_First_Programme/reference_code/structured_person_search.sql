-- Proposed prepared query against the existing Forensics owner after migration.
-- Database table/column names must be reconciled at the actual source revision.
-- The application injects $1 tenant, $2 authorized camera IDs and all parameters.
-- $5 = ["red"]; $6 = "backpack"; $7 = ["black"].
-- A black handbag + red backpack MUST NOT match black backpack.
SELECT t.track_segment_id, t.camera_id, t.started_at, t.ended_at,
       t.best_snapshot_ref, t.recording_ref
FROM person_track_segments AS t
WHERE t.tenant_id = $1
  AND t.camera_id = ANY($2::text[])
  AND t.started_at < $4::timestamptz
  AND t.ended_at >= $3::timestamptz
  AND t.expires_at > CURRENT_TIMESTAMP
  AND t.upper_colors && $5::text[]
  AND EXISTS (
    SELECT 1
    FROM jsonb_array_elements(t.accessories) AS a(item)
    WHERE a.item->>'type' = $6
      AND EXISTS (
        SELECT 1 FROM jsonb_array_elements_text(a.item->'colors') c(color)
        WHERE c.color = ANY($7::text[])
      )
  )
ORDER BY t.started_at DESC, t.track_segment_id DESC
LIMIT $8;
-- Add stable cursor predicate for subsequent pages with same effective scope.
-- Lookup original alert/review/actions through owner API using stored baseRef.
-- Never run direct queries against other services' databases to build a story.
