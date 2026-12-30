/* The one C file of Blood Browser. Blood can't fill in C++-style tables of
 * function pointers yet, so this file does it: it turns the engine's callbacks
 * into a queue of events, and offers small functions that Blood calls.
 * All decisions are made in Blood. */
#define _GNU_SOURCE
#define CEF_API_VERSION 15200
#include "include/capi/cef_app_capi.h"
#include "include/capi/cef_browser_capi.h"
#include "include/capi/cef_client_capi.h"
#include "include/capi/cef_command_line_capi.h"
#include "include/capi/cef_scheme_capi.h"
#include "include/capi/cef_browser_process_handler_capi.h"
#include "include/cef_api_hash.h"
#include <stdatomic.h>
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#ifdef _WIN32
#include <windows.h>
#include "include/cef_sandbox_win.h"
#else
#include <dlfcn.h>
#include <pthread.h>
#include <time.h>
#include <unistd.h>
#endif

/* ---- What differs between Windows and Linux ----------------------------- */

#ifdef _WIN32
#define SLASH "\\"
static SRWLOCK mutex = SRWLOCK_INIT;
static void hold(void) { AcquireSRWLockExclusive(&mutex); }
static void let_go(void) { ReleaseSRWLockExclusive(&mutex); }
#define strtok_r strtok_s
#define strdup _strdup

/* Windows' own text, UTF-16. The caller frees it. */
static wchar_t *wide(const char *s, size_t n) {
  int w = n ? MultiByteToWideChar(CP_UTF8, 0, s, (int)n, NULL, 0) : 0;
  wchar_t *out = calloc((size_t)w + 1, sizeof *out);
  if (out && w) MultiByteToWideChar(CP_UTF8, 0, s, (int)n, out, w);
  return out;
}
static void *open_engine(const char *dir) {
  char path[4200];
  int n = snprintf(path, sizeof path, "%s\\libcef.dll", dir);
  for (char *c = path; *c; c++) if (*c == '/') *c = '\\';
  wchar_t *w = wide(path, (size_t)n);
  HMODULE h = w ? LoadLibraryExW(w, NULL, LOAD_WITH_ALTERED_SEARCH_PATH) : NULL;
  if (!h) fprintf(stderr, "blood-browser: %s: error %lu\n", path, GetLastError());
  free(w);
  return (void *)h;
}
static void *find(void *h, const char *name) { return (void *)GetProcAddress((HMODULE)h, name); }

/* The path of this program, or 0. */
static size_t self_path(char *buf, size_t cap) {
  static wchar_t w[32768];
  DWORD n = GetModuleFileNameW(NULL, w, 32768);
  if (!n || n >= 32768) return 0;
  int out = WideCharToMultiByte(CP_UTF8, 0, w, (int)n, buf, (int)cap, NULL, NULL);
  return out > 0 ? (size_t)out : 0;
}
static void nap(int32_t ms) { MsgWaitForMultipleObjectsEx(0, NULL, (DWORD)ms, QS_ALLINPUT, MWMO_INPUTAVAILABLE); }

/* CEF's own small program, renamed to blood-browser.exe, opens blood-browser.dll
 * and calls this. It has to come first, because it sets up the engine's sandbox. */
static HINSTANCE instance;
static void *box;
int32_t bb_main(void);
__declspec(dllexport) int RunWinMain(HINSTANCE h, LPWSTR line, int show, void *sandbox, cef_version_info_t *version) {
  (void)line; (void)show; (void)version;
  instance = h; box = sandbox;
  return bb_main();
}
#else
#define SLASH "/"
static pthread_mutex_t mutex = PTHREAD_MUTEX_INITIALIZER;
static void hold(void) { pthread_mutex_lock(&mutex); }
static void let_go(void) { pthread_mutex_unlock(&mutex); }
static void *open_engine(const char *dir) {
  char path[4200];
  snprintf(path, sizeof path, "%s/libcef.so", dir);
  void *h = dlopen(path, RTLD_NOW | RTLD_GLOBAL);
  if (!h) fprintf(stderr, "blood-browser: %s\n", dlerror());
  return h;
}
static void *find(void *h, const char *name) { return dlsym(h, name); }
static size_t self_path(char *buf, size_t cap) {
  ssize_t n = readlink("/proc/self/exe", buf, cap);
  return n > 0 ? (size_t)n : 0;
}
static void nap(int32_t ms) {
  struct timespec t = { 0, ms * 1000000L };
  nanosleep(&t, NULL);
}
static void *box;
#endif

/* ---- The engine's library, opened while running ------------------------ */

#define FUNCS(X) \
  X(cef_api_hash) X(cef_execute_process) X(cef_initialize) X(cef_shutdown) \
  X(cef_do_message_loop_work) X(cef_string_utf8_to_utf16) X(cef_string_utf16_to_utf8) \
  X(cef_string_utf16_clear) X(cef_string_utf8_clear) X(cef_string_userfree_utf16_free) \
  X(cef_browser_host_create_browser) X(cef_register_scheme_handler_factory)
#define DECL(f) static __typeof__(&f) p_##f;
FUNCS(DECL)

static int load_engine(const char *dir) {
  void *h = open_engine(dir);
  if (!h) return 0;
#define GET(f) if (!(p_##f = (__typeof__(p_##f))find(h, #f))) { fprintf(stderr, "blood-browser: the engine has no %s\n", #f); return 0; }
  FUNCS(GET)
  return 1;
}

/* ---- Text -------------------------------------------------------------- */

static cef_string_t text(const char *s, size_t n) {
  cef_string_t out = {0};
  p_cef_string_utf8_to_utf16(s, n, &out);
  return out;
}

static int copy_z(char *to, size_t cap, const uint8_t *s, size_t n) {
  if (n >= cap) return 0;
  memcpy(to, s, n); to[n] = 0;
  return 1;
}

/* ---- Events for Blood -------------------------------------------------- */

typedef struct Event { struct Event *next; size_t len; char data[]; } Event;
static Event *first, **last = &first;

static void emit(const char *name, int id, const char *data, size_t n) {
  char head[64];
  int h = snprintf(head, sizeof head, "%s\t%d\t", name, id);
  Event *e = malloc(sizeof *e + h + n);
  if (!e) return;
  memcpy(e->data, head, h);
  if (n) memcpy(e->data + h, data, n);
  e->len = h + n;
  e->next = NULL;
  hold();
  *last = e;
  last = &e->next;
  let_go();
}
/* The next event's length, or -1. It is copied only if it fits. */
int64_t bb_next(uint8_t *buf, size_t cap) {
  hold();
  Event *e = first;
  int64_t n = e ? (int64_t)e->len : -1;
  int take = e && e->len <= cap;
  if (take && !(first = e->next)) last = &first;
  let_go();
  if (!take) return n;
  memcpy(buf, e->data, e->len);
  free(e);
  return n;
}

/* ---- Counted objects ---------------------------------------------------- */
/* Tables made here live as long as the program, so counting them is idle. */

static void CEF_CALLBACK ref_add(cef_base_ref_counted_t *b) { (void)b; }
static int CEF_CALLBACK ref_no(cef_base_ref_counted_t *b) { (void)b; return 0; }
static int CEF_CALLBACK ref_yes(cef_base_ref_counted_t *b) { (void)b; return 1; }
static void own(void *o, size_t size) {
  cef_base_ref_counted_t *b = o;
  b->size = size; b->add_ref = ref_add; b->release = ref_no;
  b->has_one_ref = ref_no; b->has_at_least_one_ref = ref_yes;
}
static void drop(void *o) { if (o) ((cef_base_ref_counted_t *)o)->release(o); }

/* ---- Browser windows and tabs ------------------------------------------- */
/* The engine draws the windows and tabs. Every page in them shares one client,
 * and the program ends when the last one closes. */

static cef_client_t client;
static cef_life_span_handler_t life;
static cef_browser_process_handler_t process;
static int alive;

static void CEF_CALLBACK s_made(cef_life_span_handler_t *self, cef_browser_t *b) {
  (void)self; drop(b);
  if (!alive++) emit("ready", 0, NULL, 0);
}
static void CEF_CALLBACK s_closed(cef_life_span_handler_t *self, cef_browser_t *b) {
  (void)self; drop(b);
  if (!--alive) emit("gone", 0, NULL, 0);
}
static cef_life_span_handler_t *CEF_CALLBACK c_life(cef_client_t *c) { (void)c; return &life; }
static cef_client_t *CEF_CALLBACK p_client(cef_browser_process_handler_t *self) { (void)self; return &client; }

/* The program was started again while it runs: open what it was given. */
static int CEF_CALLBACK p_again(cef_browser_process_handler_t *self, cef_command_line_t *line, const cef_string_t *dir) {
  (void)self; (void)dir; drop(line);
  return 0; /* The engine opens a window itself. */
}

/* Opens a browser window with tabs. */
int32_t bb_open(const uint8_t *url, size_t n) {
  cef_window_info_t info = { .size = sizeof info };
  info.runtime_style = CEF_RUNTIME_STYLE_CHROME;
#ifdef _WIN32
  info.style = WS_OVERLAPPEDWINDOW | WS_CLIPCHILDREN | WS_CLIPSIBLINGS | WS_VISIBLE;
  info.bounds = (cef_rect_t){ CW_USEDEFAULT, CW_USEDEFAULT, CW_USEDEFAULT, CW_USEDEFAULT };
#endif
  cef_browser_settings_t settings = { .size = sizeof settings };
  cef_string_t u = text((const char *)url, n);
  int ok = p_cef_browser_host_create_browser(&info, &client, &u, &settings, NULL, NULL);
  p_cef_string_utf16_clear(&u);
  return ok;
}

/* ---- blood:// addresses, answered by Blood -------------------------------- */

typedef struct Ask {
  cef_resource_handler_t h; /* first */
  atomic_int refs;
  int id, status, stopped;
  char mime[64], allow[128];
  char *body;
  size_t len, at;
  cef_callback_t *go;
  struct Ask *next;
} Ask;
static Ask *asks;
static int ask_id;
static cef_scheme_handler_factory_t factory;

static void CEF_CALLBACK k_add(cef_base_ref_counted_t *b) { atomic_fetch_add(&((Ask *)b)->refs, 1); }
static int CEF_CALLBACK k_drop(cef_base_ref_counted_t *b) {
  Ask *k = (Ask *)b;
  if (atomic_fetch_sub(&k->refs, 1) != 1) return 0;
  free(k->body); free(k);
  return 1;
}
static int CEF_CALLBACK k_one(cef_base_ref_counted_t *b) { return atomic_load(&((Ask *)b)->refs) == 1; }
static int CEF_CALLBACK k_any(cef_base_ref_counted_t *b) { return atomic_load(&((Ask *)b)->refs) > 0; }

typedef struct { char *p; size_t n, cap; } Buf;
static void put(Buf *b, const void *p, size_t n) {
  if (b->n + n + 1 > b->cap) {
    size_t cap = (b->n + n + 1) * 2;
    char *q = realloc(b->p, cap);
    if (!q) return;
    b->p = q; b->cap = cap;
  }
  memcpy(b->p + b->n, p, n); b->n += n;
}
static void put16(Buf *b, cef_string_userfree_t s) {
  if (!s) return;
  cef_string_utf8_t u = {0};
  p_cef_string_utf16_to_utf8(s->str, s->length, &u);
  put(b, u.str, u.length);
  p_cef_string_utf8_clear(&u);
  p_cef_string_userfree_utf16_free(s);
}

#define MOST (256u << 20)

/* Tells Blood "method address", a line feed, and what was sent. */
static int CEF_CALLBACK k_open(cef_resource_handler_t *self, cef_request_t *r, int *handled, cef_callback_t *go) {
  Ask *k = (Ask *)self;
  Buf b = {0};
  put16(&b, r->get_method(r)); put(&b, " ", 1);
  put16(&b, r->get_url(r));
  put(&b, "\n", 1);
  cef_post_data_t *post = r->get_post_data(r);
  if (post) {
    size_t n = post->get_element_count(post);
    cef_post_data_element_t **list = calloc(n ? n : 1, sizeof *list);
    post->get_elements(post, &n, list);
    for (size_t i = 0; i < n; i++) {
      size_t size = list[i]->get_type(list[i]) == PDE_TYPE_BYTES ? list[i]->get_bytes_count(list[i]) : 0;
      char *part = size && b.n + size < MOST ? malloc(size) : NULL;
      if (part) { put(&b, part, list[i]->get_bytes(list[i], size, part)); free(part); }
      drop(list[i]);
    }
    free(list);
    drop(post);
  }
  drop(r);
  *handled = 0;
  hold();
  k->go = go;
  k->id = ++ask_id;
  k_add(&self->base); /* The list's own reference. */
  k->next = asks; asks = k;
  int id = k->id;
  let_go();
  emit("ask", id, b.p, b.n);
  free(b.p);
  return 1;
}
static void CEF_CALLBACK k_head(cef_resource_handler_t *self, cef_response_t *r, int64_t *len, cef_string_t *redirect) {
  (void)redirect;
  Ask *k = (Ask *)self;
  r->set_status(r, k->status);
  cef_string_t s = text(k->mime, strlen(k->mime));
  r->set_mime_type(r, &s);
  p_cef_string_utf16_clear(&s);
  const char *head[][2] = { { "Access-Control-Allow-Origin", k->allow }, { "Cache-Control", "no-store" }, { "X-Content-Type-Options", "nosniff" } };
  for (size_t i = k->allow[0] ? 0 : 1; i < 3; i++) {
    cef_string_t name = text(head[i][0], strlen(head[i][0])), value = text(head[i][1], strlen(head[i][1]));
    r->set_header_by_name(r, &name, &value, 1);
    p_cef_string_utf16_clear(&name); p_cef_string_utf16_clear(&value);
  }
  *len = (int64_t)k->len;
  drop(r);
}
static int CEF_CALLBACK k_read(cef_resource_handler_t *self, void *out, int want, int *got, cef_resource_read_callback_t *later) {
  Ask *k = (Ask *)self;
  size_t n = k->len - k->at < (size_t)want ? k->len - k->at : (size_t)want;
  drop(later);
  if (n) memcpy(out, k->body + k->at, n);
  k->at += n;
  *got = (int)n;
  return n > 0;
}
static void CEF_CALLBACK k_stop(cef_resource_handler_t *self) { ((Ask *)self)->stopped = 1; }

static cef_resource_handler_t *CEF_CALLBACK f_make(cef_scheme_handler_factory_t *self, cef_browser_t *b, cef_frame_t *f, const cef_string_t *scheme, cef_request_t *r) {
  (void)self; (void)scheme; drop(b); drop(f); drop(r);
  Ask *k = calloc(1, sizeof *k);
  if (!k) return NULL;
  k->h.base = (cef_base_ref_counted_t){ sizeof k->h, k_add, k_drop, k_one, k_any };
  atomic_init(&k->refs, 1);
  k->h.open = k_open; k->h.get_response_headers = k_head; k->h.read = k_read; k->h.cancel = k_stop;
  return &k->h;
}

/* allow: the origin that may read the answer, or empty. */
void bb_reply(int32_t id, int32_t status, const uint8_t *allow, size_t allow_n, const uint8_t *mime, size_t mime_n, const uint8_t *body, size_t n) {
  hold();
  Ask **at = &asks;
  while (*at && (*at)->id != id) at = &(*at)->next;
  Ask *k = *at;
  if (k) *at = k->next;
  let_go();
  if (!k) return;
  k->status = status;
  copy_z(k->allow, sizeof k->allow, allow, allow_n);
  copy_z(k->mime, sizeof k->mime, mime, mime_n);
  k->body = malloc(n ? n : 1);
  if (k->body) { memcpy(k->body, body, n); k->len = n; }
  if (!k->stopped) k->go->cont(k->go);
  drop(k->go);
  k_drop(&k->h.base);
}

/* ---- Start, run, stop --------------------------------------------------- */

static cef_app_t app;
static void CEF_CALLBACK a_scheme(cef_app_t *self, cef_scheme_registrar_t *r) {
  (void)self;
  cef_string_t s = text("blood", 5);
  r->add_custom_scheme(r, &s, CEF_SCHEME_OPTION_STANDARD | CEF_SCHEME_OPTION_SECURE | CEF_SCHEME_OPTION_CORS_ENABLED | CEF_SCHEME_OPTION_FETCH_ENABLED);
  p_cef_string_utf16_clear(&s);
}
static cef_browser_process_handler_t *CEF_CALLBACK a_process(cef_app_t *self) { (void)self; return &process; }
static char switches[16384];
static void CEF_CALLBACK a_line(cef_app_t *self, const cef_string_t *type, cef_command_line_t *line) {
  (void)self;
  if (!type || !type->length) {
    /* "name" or "name=value", one on each line. */
    char *copy = strdup(switches), *at = NULL;
    for (char *s = strtok_r(copy, "\n", &at); s; s = strtok_r(NULL, "\n", &at)) {
      char *eq = strchr(s, '=');
      if (eq) *eq = 0;
      cef_string_t name = text(s, strlen(s));
      if (eq) {
        cef_string_t value = text(eq + 1, strlen(eq + 1));
        line->append_switch_with_value(line, &name, &value);
        p_cef_string_utf16_clear(&value);
      } else line->append_switch(line, &name);
      p_cef_string_utf16_clear(&name);
    }
    free(copy);
  }
  drop(line);
}

/* Zero or more: this process was one of the engine's helpers, and that is its
 * exit code. -1: the browser may start. -2: the engine is missing or does not fit. */
int32_t bb_enter(const uint8_t *engine, size_t engine_n, const uint8_t *list, size_t list_n) {
  char dir[4096];
  if (!copy_z(dir, sizeof dir, engine, engine_n) || !copy_z(switches, sizeof switches, list, list_n)) return -2;
  if (!load_engine(dir)) return -2;
  if (strcmp(p_cef_api_hash(CEF_API_VERSION, 0), CEF_API_HASH_PLATFORM)) { fprintf(stderr, "blood-browser: this engine's version does not fit\n"); return -2; }
  own(&app, sizeof app);
  app.on_before_command_line_processing = a_line;
  app.on_register_custom_schemes = a_scheme;
  app.get_browser_process_handler = a_process;
  own(&process, sizeof process);
  process.get_default_client = p_client;
  process.on_already_running_app_relaunch = p_again;
  own(&client, sizeof client);
  client.get_life_span_handler = c_life;
  own(&life, sizeof life);
  life.on_after_created = s_made;
  life.on_before_close = s_closed;
  own(&factory, sizeof factory);
  factory.create = f_make;

  static cef_main_args_t args;
#ifdef _WIN32
  args.instance = instance;
#else
  static char raw[262144];
  static char *argv[4096];
  FILE *f = fopen("/proc/self/cmdline", "r");
  size_t n = f ? fread(raw, 1, sizeof raw - 1, f) : 0;
  if (f) fclose(f);
  for (size_t i = 0; i < n && args.argc < 4095; i += strlen(raw + i) + 1) argv[args.argc++] = raw + i;
  args.argv = argv;
#endif
  return p_cef_execute_process(&args, &app, box);
}

int32_t bb_start(const uint8_t *engine, size_t engine_n, const uint8_t *home, size_t home_n, int32_t sandbox) {
  char exe[4096];
  size_t e = self_path(exe, sizeof exe);
  if (!e) return 0;
  cef_settings_t s = { .size = sizeof s };
  s.no_sandbox = !sandbox;
  s.browser_subprocess_path = text(exe, e);
  s.resources_dir_path = text((const char *)engine, engine_n);
  char locales[4200];
  int l = snprintf(locales, sizeof locales, "%.*s" SLASH "locales", (int)engine_n, (const char *)engine);
  s.locales_dir_path = text(locales, (size_t)l);
  s.root_cache_path = text((const char *)home, home_n);
  s.cache_path = text((const char *)home, home_n);
  s.persist_session_cookies = 1;
  s.log_severity = LOGSEVERITY_ERROR;
  cef_main_args_t args = {0};
#ifdef _WIN32
  args.instance = instance;
#endif
  if (!p_cef_initialize(&args, &s, &app, box)) return 0;
  cef_string_t name = text("blood", 5), none = {0};
  int ok = p_cef_register_scheme_handler_factory(&name, &none, &factory);
  p_cef_string_utf16_clear(&name);
  return ok;
}

void bb_work(int32_t wait_ms) {
  p_cef_do_message_loop_work();
  if (!first) nap(wait_ms);
}
void bb_stop(void) {
  p_cef_shutdown();
}

/* The folder this program is in. */
int64_t bb_folder(uint8_t *buf, size_t cap) {
  size_t n = self_path((char *)buf, cap);
  while (n > 1 && buf[n - 1] != SLASH[0]) n--;
  return n > 1 ? (int64_t)n - 1 : -1;
}

/* Tells the owner why the browser can't start. */
void bb_say(const uint8_t *s, size_t n) {
  fprintf(stderr, "%.*s\n", (int)n, (const char *)s);
#ifdef _WIN32
  wchar_t *w = wide((const char *)s, n);
  if (w) MessageBoxW(NULL, w, L"Blood Browser", MB_OK | MB_ICONERROR);
  free(w);
#endif
}

/* Starts this program again with the last tabs. */
void bb_again(void) {
#ifdef _WIN32
  static wchar_t path[32768];
  if (!GetModuleFileNameW(NULL, path, 32768)) return;
  SetEnvironmentVariableW(L"BLOOD_BROWSER_RESTORE", L"1");
  wchar_t line[] = L"blood-browser";
  STARTUPINFOW start = { .cb = sizeof start };
  PROCESS_INFORMATION made;
  if (!CreateProcessW(path, line, NULL, NULL, FALSE, 0, NULL, NULL, &start, &made)) return;
  CloseHandle(made.hThread);
  CloseHandle(made.hProcess);
#else
  setenv("BLOOD_BROWSER_RESTORE", "1", 1);
  char *argv[] = { "blood-browser", NULL };
  execv("/proc/self/exe", argv);
#endif
}
