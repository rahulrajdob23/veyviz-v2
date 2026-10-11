#define _GNU_SOURCE
#include <stdio.h>
#include <stdlib.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/syscall.h>
#include <unistd.h>

int main(int argc, char **argv) {
  (void)argc;
  /* Playwright supplies only UNIX pipe transport on 3/4; no listener is accepted. */
  for (int fd = 3; fd <= 4; fd++) {
    struct stat status;
    if (fstat(fd, &status)) { perror("Chromium transport descriptor"); return 1; }
    if (S_ISSOCK(status.st_mode)) {
      struct sockaddr_storage address; socklen_t length = sizeof(address);
      int listening; socklen_t size = sizeof(listening);
      if (getsockname(fd, (struct sockaddr *)&address, &length) || address.ss_family != AF_UNIX ||
          getsockopt(fd, SOL_SOCKET, SO_ACCEPTCONN, &listening, &size) || listening) return 1;
    } else if (!S_ISFIFO(status.st_mode)) return 1;
  }
  if (syscall(__NR_close_range, 5, ~0U, 0)) { perror("Chromium close unrelated descriptors"); return 1; }
  argv[0] = "/opt/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-linux64/chrome-headless-shell";
  execv(argv[0], argv); perror("Chromium exec"); return 1;
}
