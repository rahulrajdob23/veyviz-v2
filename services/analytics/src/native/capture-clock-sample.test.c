#define _POSIX_C_SOURCE 200809L
#include <assert.h>
#include <stdio.h>
#include <string.h>
#include <sys/timex.h>
#include <time.h>
#include <unistd.h>

/* Cloud-only linker fixtures: --wrap=adjtimex,--wrap=clock_gettime,--wrap=fopen. */
int capture_clock_main(int argc, char **argv);
static int calls, nano_mode, state = TIME_OK, long_read;
static long maximum_error = 500;

int __wrap_clock_gettime(clockid_t id, struct timespec *value) {
  /* A separate wall read could see a different clock epoch and must never happen. */
  assert(id == CLOCK_MONOTONIC);
  value->tv_sec = calls && long_read ? 3 : 1;
  value->tv_nsec = calls++ ? 1000 : 0;
  return 0;
}
int __wrap_adjtimex(struct timex *value) {
  assert(value->modes == 0);
  value->status = nano_mode ? STA_NANO : 0;
  value->maxerror = maximum_error;
  value->precision = 1;
  value->time.tv_sec = 1700000000;
  value->time.tv_usec = nano_mode ? 123456789 : 123456;
  return state;
}
FILE *__wrap_fopen(const char *name, const char *mode) {
  assert(strcmp(name, "/proc/sys/kernel/random/boot_id") == 0 && strcmp(mode, "r") == 0);
  static char boot[] = "11111111-2222-4333-8444-555555555555\n";
  return fmemopen(boot, sizeof(boot) - 1, "r");
}
static void run_case(int expected, const char *fragment) {
  FILE *output = tmpfile();
  assert(output != NULL);
  fflush(stdout);
  int saved = dup(STDOUT_FILENO);
  assert(saved >= 0 && dup2(fileno(output), STDOUT_FILENO) >= 0);
  calls = 0;
  char *argv[] = {"capture-clock-sample", NULL};
  int result = capture_clock_main(1, argv);
  fflush(stdout);
  assert(dup2(saved, STDOUT_FILENO) >= 0);
  close(saved);
  rewind(output);
  char buffer[1024] = {0};
  assert(fread(buffer, 1, sizeof(buffer) - 1, output) > 0);
  fclose(output);
  assert(result == expected && strstr(buffer, fragment) != NULL);
}
int main(void) {
  run_case(0, "\"realtimeNs\":\"1700000000123456000\"");
  nano_mode = 1;
  run_case(0, "\"realtimeNs\":\"1700000000123456789\"");
  state = TIME_ERROR;
  run_case(1, "\"state\":\"unavailable\"");
  state = TIME_OK;
  maximum_error = 0;
  run_case(1, "\"state\":\"unavailable\"");
  maximum_error = 500;
  long_read = 1;
  run_case(1, "\"state\":\"unavailable\"");
  puts("capture-clock native fixtures: 5 passed");
  return 0;
}
