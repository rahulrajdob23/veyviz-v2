export default function SettingsLoading() {
  return (
    <div className="space-y-4">
      {Array.from({ length: 4 }).map((_, index) => (
        <div
          key={index}
          className="border-border/50 bg-muted/30 h-20 animate-pulse rounded-xl border"
        />
      ))}
    </div>
  );
}
