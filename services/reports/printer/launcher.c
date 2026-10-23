#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <linux/audit.h>
#include <linux/filter.h>
#include <linux/seccomp.h>
#include <netinet/in.h>
#include <stddef.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/prctl.h>
#include <sys/socket.h>
#include <sys/syscall.h>
#include <sys/wait.h>
#include <unistd.h>

#if !defined(__x86_64__)
#error "The qualified printer boundary requires native x86_64"
#endif

static void fail(const char *operation) { perror(operation); exit(1); }
#define DENY(nr) BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, nr, 0, 1), BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ERRNO | EPERM)

static void restrict_native(void) {
  struct sock_filter rules[] = {
    BPF_STMT(BPF_LD | BPF_W | BPF_ABS, offsetof(struct seccomp_data, arch)),
    BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, AUDIT_ARCH_X86_64, 1, 0),
    BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_KILL_PROCESS),
    BPF_STMT(BPF_LD | BPF_W | BPF_ABS, offsetof(struct seccomp_data, nr)),
    BPF_JUMP(BPF_JMP | BPF_JSET | BPF_K, 0x40000000, 0, 1),
    BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_KILL_PROCESS),
    DENY(__NR_socket), DENY(__NR_connect), DENY(__NR_bind),
    DENY(__NR_ptrace), DENY(__NR_process_vm_readv), DENY(__NR_process_vm_writev),
    DENY(__NR_pidfd_getfd), DENY(__NR_io_uring_setup), DENY(__NR_io_uring_enter),
    DENY(__NR_io_uring_register), DENY(__NR_bpf),
    /* libuv calls listen again when adopting the already bound descriptor. */
    BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, __NR_listen, 0, 4),
    BPF_STMT(BPF_LD | BPF_W | BPF_ABS, offsetof(struct seccomp_data, args[0])),
    BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, 3, 1, 0),
    BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ERRNO | EPERM),
    BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ALLOW),
    BPF_STMT(BPF_LD | BPF_W | BPF_ABS, offsetof(struct seccomp_data, nr)),
    BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, __NR_socketpair, 0, 4),
    BPF_STMT(BPF_LD | BPF_W | BPF_ABS, offsetof(struct seccomp_data, args[0])),
    BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, AF_UNIX, 1, 0),
    BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ERRNO | EPERM),
    BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ALLOW),
    BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ALLOW)
  };
  struct sock_fprog program = { sizeof(rules) / sizeof(rules[0]), rules };
  if (prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0)) fail("no_new_privs");
  if (syscall(__NR_seccomp, SECCOMP_SET_MODE_FILTER, 0, &program)) fail("printer seccomp");
}

static void expect(int condition, const char *name) {
  if (!condition) { fprintf(stderr, "native probe failed: %s\n", name); exit(1); }
}

/* These probes run after the same filter as the serving entrypoint. */
static void probe(void) {
  expect(getuid() == 10001, "uid");
  expect(prctl(PR_GET_NO_NEW_PRIVS, 0, 0, 0, 0) == 1, "no_new_privs");
  expect(prctl(PR_GET_SECCOMP, 0, 0, 0, 0) == 2, "seccomp mode");
  expect(listen(3, 8) == 0, "adopt prebound listener");
  expect(listen(4, 8) == -1 && errno == EPERM, "other listener denied");
  expect(socket(AF_INET, SOCK_STREAM, 0) == -1 && errno == EPERM, "INET socket");
  expect(socket(AF_INET6, SOCK_DGRAM, 0) == -1 && errno == EPERM, "INET6 UDP socket");
  expect(socket(AF_UNIX, SOCK_STREAM, 0) == -1 && errno == EPERM, "UNIX socket");
  struct sockaddr_in peer = { .sin_family = AF_INET, .sin_port = htons(80), .sin_addr.s_addr = htonl(INADDR_LOOPBACK) };
  expect(connect(3, (struct sockaddr *)&peer, sizeof(peer)) == -1 && errno == EPERM, "connect");
  int pair[2];
  expect(socketpair(AF_INET, SOCK_STREAM, 0, pair) == -1 && errno == EPERM, "INET socketpair");
  expect(socketpair(AF_UNIX, SOCK_STREAM | SOCK_CLOEXEC, 0, pair) == 0, "UNIX socketpair");
  close(pair[0]); close(pair[1]);
  expect(syscall(__NR_pidfd_getfd, -1, 3, 0) == -1 && errno == EPERM, "pidfd_getfd");
  expect(syscall(__NR_process_vm_readv, getppid(), 0, 0, 0, 0, 0) == -1 && errno == EPERM, "process_vm_readv");
  expect(syscall(__NR_ptrace, 0, getppid(), 0, 0) == -1 && errno == EPERM, "ptrace");
  expect(syscall(__NR_io_uring_setup, 1, 0) == -1 && errno == EPERM, "io_uring");
  const char *paths[] = { "/run/secrets/veyviz/printer-canary", "/run/internal-http-pki/printer-canary", "/var/run/secrets/kubernetes.io/serviceaccount/token", "/proc/1/root/run/secrets/veyviz/printer-canary" };
  for (size_t i = 0; i < sizeof(paths) / sizeof(paths[0]); i++)
    expect(open(paths[i], O_RDONLY) == -1 && errno == ENOENT, "absent owner mount");
  for (int compatibility = 0; compatibility < 2; compatibility++) {
    pid_t child = fork(); if (child == -1) fail("probe fork");
    if (!child) {
      if (compatibility) { long result; __asm__ volatile("int $0x80" : "=a"(result) : "a"(102), "b"(1), "c"(0) : "memory"); (void)result; }
      else syscall(__NR_connect | 0x40000000, 3, 0, 0);
      _exit(9);
    }
    int status; expect(waitpid(child, &status, 0) == child, "probe wait");
    expect(WIFSIGNALED(status) && WTERMSIG(status) == SIGSYS, "compatibility bypass killed");
  }
  puts("{\"nativeDescendantProbesPassed\":true,\"syntheticOwnerPathsAbsent\":true,\"uid\":10001,\"realSecretBytesRead\":0}");
}

int main(int argc, char **argv) {
  if (argc != 1 && !(argc == 2 && strcmp(argv[1], "--probe") == 0)) return 2;
  int listener = socket(AF_INET, SOCK_STREAM | SOCK_CLOEXEC, 0);
  if (listener == -1) fail("listener socket");
  struct sockaddr_in address = { .sin_family = AF_INET, .sin_port = htons(7002), .sin_addr.s_addr = htonl(INADDR_LOOPBACK) };
  int reuse = 1;
  if (setsockopt(listener, SOL_SOCKET, SO_REUSEADDR, &reuse, sizeof(reuse))) fail("listener reuse");
  if (bind(listener, (struct sockaddr *)&address, sizeof(address)) || listen(listener, 8)) fail("listener bind/listen");
  if (listener != 3) { if (dup2(listener, 3) == -1) fail("listener fd"); close(listener); }
  if (fcntl(3, F_SETFD, 0) == -1) fail("listener inheritance");
  /* No owner descriptor can survive; only standard streams and the listener cross exec. */
  if (syscall(__NR_close_range, 4, ~0U, 0)) fail("close unrelated descriptors");
  if (clearenv() || setenv("HOME", "/tmp", 1) || setenv("TMPDIR", "/tmp", 1) || setenv("LANG", "C.UTF-8", 1)) fail("printer environment");
  if (chdir("/app")) fail("printer cwd");
  restrict_native();
  if (argc == 2) {
    pid_t child = fork(); if (child == -1) fail("filtered descendant fork");
    if (!child) { probe(); exit(0); }
    int status;
    if (waitpid(child, &status, 0) != child || !WIFEXITED(status)) return 1;
    return WEXITSTATUS(status);
  }
  char *const command[] = { "/usr/local/bin/node", "/app/printer/server.mjs", NULL };
  execv(command[0], command); fail("printer exec");
}
