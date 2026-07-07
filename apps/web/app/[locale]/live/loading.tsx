export default function LiveLoading() {
  return (
    <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
      {Array.from({ length: 8 }).map((_, index) => (
        <div
          key={index}
          className="border-border/60 bg-muted/30 h-40 animate-pulse rounded-xl border"
        />
      ))}
    </div>
  );
}
