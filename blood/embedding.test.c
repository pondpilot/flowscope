// Exercise the generated public C header from two independent host threads.
#include "flowscope.h"
#ifdef _WIN32
#include <windows.h>
#else
#include <pthread.h>
#endif
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

// Optimized host builds may define NDEBUG. Always execute the calls under test.
#define CHECK(expr) do { \
    if (!(expr)) { \
        fprintf(stderr, "%s:%d: %s\n", __FILE__, __LINE__, #expr); \
        abort(); \
    } \
} while (0)

static uint64_t request(uint32_t operation, const char *json, uint8_t *out, size_t capacity) {
    uint64_t n = flowscope_request(operation, 0, (const uint8_t *)json, strlen(json), out, capacity);
    if (blood_last_trap_code() != 0) {
        fprintf(stderr, "FlowScope trap: %s\n", blood_last_trap_msg());
        abort();
    }
    CHECK(n > 0 && n < SIZE_MAX);
    return n;
}

static void check_response(uint32_t operation, const char *json, const char *expected) {
    uint8_t small[] = { 1, 2, 3 };
    uint64_t n = request(operation, json, small, sizeof small);
    CHECK(n > sizeof small && small[0] == 1 && small[1] == 2 && small[2] == 3);
    uint8_t *out = malloc(n + 1);
    CHECK(out);
    CHECK(request(operation, json, out, n) == n);
    out[n] = 0;
    CHECK(strstr((const char *)out, expected));
    free(out);
}

static void check_export(uint32_t operation, const char *json, int error, const char *expected) {
    uint8_t small[] = { 1, 2, 3 };
    int64_t n = flowscope_export(operation, 0, (const uint8_t *)json, strlen(json), small, sizeof small);
    CHECK(blood_last_trap_code() == 0 && n != 0 && n != INT64_MIN);
    CHECK((n < 0) == error);
    size_t size = (size_t)(error ? -n : n);
    CHECK(size > sizeof small && small[0] == 1 && small[1] == 2 && small[2] == 3);
    uint8_t *out = malloc(size + 1);
    CHECK(out);
    CHECK(flowscope_export(operation, 0, (const uint8_t *)json, strlen(json), out, size) == n);
    CHECK(blood_last_trap_code() == 0);
    out[size] = 0;
    CHECK(strstr((const char *)out, expected));
    free(out);
}

#ifdef _WIN32
static DWORD WINAPI worker(void *arg) {
#else
static void *worker(void *arg) {
#endif
    const char *json = arg;
    CHECK(blood_thread_enter() == 0);
    check_response(0, "\xff", "expected UTF-8");
    for (int i = 0; i < 10; ++i) {
        check_response(0, json, "\"statementCount\":1");
        check_response(0, json, "\"hasErrors\":false");
    }
    const char *query = "{\"sql\":\"SELECT id FROM users\",\"dialect\":\"postgres\",\"cursorOffset\":8}";
    check_response(1, query, "\"tablesInScope\":[{\"name\":\"users\"");
    check_response(2, query, "\"items\":[{");
    check_response(3, query, "\"statements\":[{\"start\":0,\"end\":20}]");
    check_response(4, query, "\"tables\":[\"users\"]");
    check_export(7, query, 0, "INSERT INTO nodes");
    check_export(7, "{", 1, "Invalid request JSON");
    check_export(99, "{}", 1, "Unknown export operation");
    blood_thread_leave();
    return 0;
}

int main(void) {
    char select[] = "{\"sql\":\"SELECT id FROM users\",\"dialect\":\"postgres\"}";
    char create[] = "{\"sql\":\"CREATE TABLE users (id INT)\",\"dialect\":\"mysql\"}";
#ifdef _WIN32
    HANDLE threads[] = {
        CreateThread(NULL, 0, worker, select, 0, NULL),
        CreateThread(NULL, 0, worker, create, 0, NULL)
    };
    CHECK(threads[0] && threads[1]);
    CHECK(WaitForMultipleObjects(2, threads, TRUE, INFINITE) == WAIT_OBJECT_0);
    CHECK(CloseHandle(threads[0]) && CloseHandle(threads[1]));
#else
    pthread_t a, b;
    CHECK(pthread_create(&a, NULL, worker, select) == 0);
    CHECK(pthread_create(&b, NULL, worker, create) == 0);
    CHECK(pthread_join(a, NULL) == 0);
    CHECK(pthread_join(b, NULL) == 0);
#endif
    return 0;
}
