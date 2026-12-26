// Replay portable.mjs --native on any C host. Write one JSON response per line
// so results can be compared byte for byte across hosts of the same word size.
#include "flowscope.h"
#include <inttypes.h>
#include <stdio.h>
#include <stdlib.h>
#ifdef _WIN32
#include <fcntl.h>
#include <io.h>
#endif

static uint32_t read_u32(const uint8_t *p) {
    return (uint32_t)p[0] | (uint32_t)p[1] << 8 |
           (uint32_t)p[2] << 16 | (uint32_t)p[3] << 24;
}

static int replay(uint8_t op, int64_t now, uint32_t size) {
    const size_t limit = 128u << 20;
    if (size > limit) return 1;
    uint8_t *input = malloc(size ? size : 1);
    int failed = 1;
    if (!input || fread(input, 1, size, stdin) != size) goto done;
    size_t capacity = 4096;
    for (int attempt = 0; attempt < 2; ++attempt) {
        uint8_t *out = malloc(capacity);
        if (!out) break;
        uint64_t n = flowscope_request(op, now, input, size, out, capacity);
        if (blood_last_trap_code()) {
            fprintf(stderr, "FlowScope trap: %s\n", blood_last_trap_msg());
            free(out);
            break;
        }
        if (n && n <= capacity && (!attempt || n == capacity)) {
            failed = fwrite(out, 1, (size_t)n, stdout) != n || putchar('\n') == EOF;
        }
        free(out);
        if (n <= capacity || n > limit) break;
        capacity = (size_t)n;
    }
done:
    free(input);
    return failed;
}

static int run(void) {
    uint8_t clock[8], header[5];
    if (fread(clock, 1, sizeof clock, stdin) != sizeof clock) return 1;
    uint64_t now = read_u32(clock) | (uint64_t)read_u32(clock + 4) << 32;
    if (now > INT64_MAX) return 1;
    uint32_t count = 0, seen = 0;
    while (fread(header, 1, sizeof header, stdin) == sizeof header) {
        uint8_t op = header[0];
        uint32_t size = read_u32(header + 1);
        if (op == 255) {
            // A short input pipe must fail even if it ends on a frame boundary.
            if (size != count || seen != 31 || getchar() != EOF || ferror(stdin)) return 1;
            if (fflush(stdout)) return 1;
            fprintf(stderr, "Native C host replayed %" PRIu32 " requests\n", count);
            return 0;
        }
        if (op > 4 || replay(op, (int64_t)now, size)) {
            fprintf(stderr, "Failed on request %" PRIu32 "\n", count + 1);
            return 1;
        }
        seen |= 1u << op;
        ++count;
    }
    return 1;
}

int main(void) {
#ifdef _WIN32
    if (_setmode(_fileno(stdin), _O_BINARY) == -1 ||
        _setmode(_fileno(stdout), _O_BINARY) == -1) return 1;
#endif
    if (blood_thread_enter()) return 1;
    int result = run();
    blood_thread_leave();
    return result;
}
