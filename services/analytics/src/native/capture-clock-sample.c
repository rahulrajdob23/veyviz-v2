#define _POSIX_C_SOURCE 200809L
#include <inttypes.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include <sys/timex.h>
#include <time.h>

static int unavailable(void) {
  puts("{\"version\":1,\"state\":\"unavailable\"}");
  return 1;
}

static int nanos(const struct timespec *value, uint64_t *result) {
  if (value->tv_sec < 0 || value->tv_nsec < 0 || value->tv_nsec >= 1000000000L ||
      (uint64_t)value->tv_sec > (UINT64_MAX - (uint64_t)value->tv_nsec) / 1000000000ULL)
    return 0;
  *result = (uint64_t)value->tv_sec * 1000000000ULL + (uint64_t)value->tv_nsec;
  return 1;
}

int main(int argc, char **argv) {
  (void)argv;
  if (argc != 1) return unavailable();
  struct timex clock = {0};
  struct timespec before, after;
  uint64_t lo, rt, hi;
  /* modes remains zero: this syscall reads kernel state and never sets the clock. */
  if (clock_gettime(CLOCK_MONOTONIC, &before) != 0 || adjtimex(&clock) != TIME_OK ||
      (clock.status & (STA_UNSYNC | STA_CLOCKERR)) != 0 || clock.maxerror <= 0 ||
      clock.maxerror > 60000000L || clock.precision < 0 || clock.precision > 60000000L ||
      clock_gettime(CLOCK_MONOTONIC, &after) != 0 || !nanos(&before, &lo) ||
      !nanos(&after, &hi) || hi < lo || hi - lo > 1000000000ULL)
    return unavailable();
  /* Use the wall timestamp returned with its clock state, not a later wall-clock read. */
  int nanosecond_mode = (clock.status & STA_NANO) != 0;
  long limit = nanosecond_mode ? 1000000000L : 1000000L;
  if (clock.time.tv_usec < 0 || clock.time.tv_usec >= limit) return unavailable();
  struct timespec real = {.tv_sec = clock.time.tv_sec,
    .tv_nsec = clock.time.tv_usec * (nanosecond_mode ? 1L : 1000L)};
  if (!nanos(&real, &rt)) return unavailable();
  char boot[37] = {0};
  FILE *file = fopen("/proc/sys/kernel/random/boot_id", "r");
  if (file == NULL) return unavailable();
  int read = fscanf(file, "%36[0-9a-f-]", boot);
  fclose(file);
  if (read != 1 || strlen(boot) != 36) return unavailable();
  printf("{\"version\":1,\"state\":\"synchronized\",\"bootId\":\"%s\","
         "\"realtimeNs\":\"%" PRIu64 "\",\"monotonicBeforeNs\":\"%" PRIu64 "\","
         "\"monotonicAfterNs\":\"%" PRIu64 "\",\"maxErrorUs\":%ld,"
         "\"precisionUs\":%ld,\"resolutionNs\":%d}\n",
         boot, rt, lo, hi, clock.maxerror, clock.precision, nanosecond_mode ? 1 : 1000);
  return 0;
}
