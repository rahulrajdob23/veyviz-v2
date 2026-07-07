export default function AlertsLoading() {
  return (
    <div className="space-y-3">
      {Array.from({ length: 6 }).map((_, index) => (
        <div
          key={index}
          className="border-border/50 bg-muted/30 h-12 animate-pulse rounded-lg border"
        />
      ))}
    </div>
  );
}
