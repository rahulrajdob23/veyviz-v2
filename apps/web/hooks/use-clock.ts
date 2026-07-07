import * as React from 'react';

export function useClock(locale = 'en-GB', timeZone = 'Asia/Kolkata') {
  const [timestamp, setTimestamp] = React.useState<Date | null>(null);

  React.useEffect(() => {
    const update = () => setTimestamp(new Date());
    update();
    const interval = setInterval(update, 60_000);
    return () => clearInterval(interval);
  }, []);

  const label = React.useMemo(() => {
    if (!timestamp) {
      return '';
    }

    return new Intl.DateTimeFormat(locale, {
      timeZone,
      hour: '2-digit',
      minute: '2-digit',
      weekday: 'short',
      day: '2-digit',
      month: 'short',
    }).format(timestamp);
  }, [locale, timeZone, timestamp]);

  return {
    timestamp,
    label,
    iso: timestamp?.toISOString() ?? '',
  };
}
