/* Starts the engine and carries DevTools messages between it and whoever
 * started this program. Both sides use descriptors 3 and 4, and each message
 * ends with a zero byte. What the messages mean is decided in Blood. */
#define _GNU_SOURCE
#include <malloc.h>
#include <errno.h>
#include <fcntl.h>
#include <poll.h>
#include <signal.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <sys/prctl.h>
#include <sys/stat.h>
#include <sys/wait.h>
#include <unistd.h>

#define MOST (64u << 20)
typedef struct { int fd; char *p; size_t n, cap, at, seen; } In;
static In in[2] = { { 3 }, { -1 } }; /* 0: the owner's side, 1: the engine */
static int out[2] = { 4, -1 };
static pid_t child;

/* args: the program and its arguments, each ending with a zero byte. */
int32_t bs_start(const uint8_t *args, size_t n) {
  char *copy = malloc(n + 1), *argv[256];
  int argc = 0, to[2], from[2];
  if (!copy || !n) return 0;
  memcpy(copy, args, n); copy[n] = 0;
  for (size_t i = 0; i < n && argc < 255; i += strlen(copy + i) + 1) argv[argc++] = copy + i;
  argv[argc] = NULL;
  signal(SIGPIPE, SIG_IGN);
  mallopt(M_MMAP_THRESHOLD, 131072);
  mallopt(M_TRIM_THRESHOLD, 262144);
  mallopt(M_ARENA_MAX, 1);
  umask(0077); /* What it keeps is for its own account only. */
  if (fcntl(3, F_GETFD) < 0 || fcntl(4, F_GETFD) < 0) return 0;
  if (pipe2(to, O_CLOEXEC) || pipe2(from, O_CLOEXEC)) return 0;
  pid_t parent = getpid();
  child = fork();
  if (child < 0) return 0;
  if (!child) {
    prctl(PR_SET_PDEATHSIG, SIGKILL);
    if (getppid() != parent) _exit(1);
    int r = fcntl(to[0], F_DUPFD, 10), w = fcntl(from[1], F_DUPFD, 10);
    dup2(r, 3); dup2(w, 4);
    close(r); close(w);
    signal(SIGPIPE, SIG_DFL);
    /* Memory that a page no longer uses goes back to the device. Without this about 20 MB stay after each picture. */
    setenv("MALLOC_ARENA_MAX", "2", 0);
    setenv("MALLOC_MMAP_THRESHOLD_", "131072", 0);
    setenv("MALLOC_TRIM_THRESHOLD_", "262144", 0);
    setenv("MALLOC_TOP_PAD_", "65536", 0);
    execv(argv[0], argv);
    _exit(127);
  }
  free(copy);
  close(to[0]); close(from[1]);
  in[1].fd = from[0]; out[1] = to[1];
  fcntl(3, F_SETFD, FD_CLOEXEC); fcntl(4, F_SETFD, FD_CLOEXEC);
  return 1;
}

/* How many milliseconds bs_next waits before it returns -2. Less than none: for ever. */
static int32_t patience = -1;
void bs_patience(int32_t ms) { patience = ms; }

/* Waits for a message. Returns its length and who sent it, or -1 at the end.
 * It is copied only if it fits; otherwise the same one comes again. */
int64_t bs_next(uint8_t *buf, size_t cap, int32_t *who) {
  for (;;) {
    for (int i = 0; i < 2; i++) {
      In *s = &in[i];
      char *end = s->n > s->seen ? memchr(s->p + s->seen, 0, s->n - s->seen) : NULL;
      s->seen = end ? (size_t)(end - s->p) : s->n;
      if (!end) continue;
      size_t len = s->seen - s->at;
      *who = i;
      if (len > cap) return (int64_t)len;
      memcpy(buf, s->p + s->at, len);
      s->at = s->seen + 1; s->seen = s->at;
      if (s->at == s->n) {
        s->at = s->n = s->seen = 0;
        if (s->cap > 1u << 20) { free(s->p); s->p = NULL; s->cap = 0; } /* One big picture must not cost memory for ever. */
      }
      return (int64_t)len;
    }
    struct pollfd p[2] = { { in[0].fd, POLLIN, 0 }, { in[1].fd, POLLIN, 0 } };
    int got = poll(p, 2, in[0].at < in[0].n || in[1].at < in[1].n ? -1 : (int)patience);
    if (got < 0) { if (errno == EINTR) continue; return -1; }
    if (!got) return -2;
    for (int i = 0; i < 2; i++) {
      if (!p[i].revents) continue;
      In *s = &in[i];
      if (s->at) { memmove(s->p, s->p + s->at, s->n - s->at); s->n -= s->at; s->seen -= s->at; s->at = 0; }
      if (s->cap - s->n < 65536) {
        size_t want = s->cap ? s->cap * 2 : 131072;
        char *q = want > MOST * 2u ? NULL : realloc(s->p, want);
        if (!q) return -1;
        s->p = q; s->cap = want;
      }
      ssize_t n = read(s->fd, s->p + s->n, s->cap - s->n);
      if (n < 0 && errno == EINTR) continue;
      if (n <= 0) return -1;
      s->n += (size_t)n;
    }
  }
}

void bs_pause(int32_t ms) { poll(NULL, 0, ms); }

int32_t bs_send(int32_t who, const uint8_t *s, size_t n) {
  static const char zero;
  const char *part[2] = { (const char *)s, &zero };
  size_t len[2] = { n, 1 };
  for (int i = 0; i < 2; i++)
    for (size_t at = 0; at < len[i];) {
      ssize_t w = write(out[who], part[i] + at, len[i] - at);
      if (w < 0 && errno == EINTR) continue;
      if (w <= 0) return 0;
      at += (size_t)w;
    }
  return 1;
}

/* Ends the engine and returns its exit code. */
int32_t bs_stop(void) {
  int status = 0;
  close(out[1]); close(in[1].fd);
  for (int i = 0; i < 30; i++) {
    if (waitpid(child, &status, WNOHANG) == child) return WIFEXITED(status) ? WEXITSTATUS(status) : 1;
    usleep(100000);
  }
  kill(child, SIGKILL);
  waitpid(child, &status, 0);
  return 0;
}

/* Becomes another program, for questions such as --version. */
void bs_become(const uint8_t *args, size_t n) {
  char *copy = calloc(1, n + 1), *argv[256];
  int argc = 0;
  if (!copy) return;
  memcpy(copy, args, n);
  for (size_t i = 0; i < n && argc < 255; i += strlen(copy + i) + 1) argv[argc++] = copy + i;
  argv[argc] = NULL;
  if (argc) execv(argv[0], argv);
}
