#include <stdint.h>
#include <string.h>

// A direct development build can run CLI commands without Node. Release
// builds run scripts/embed-web.mjs before compiling and test the assets.
static const unsigned char archive[] =
#if __has_include("web.inc")
#include "web.inc"
#endif
"";

uint64_t fs_web_size(void) { return sizeof(archive) - 1; }

void fs_web_copy(unsigned char *out, size_t n) {
    if (n && n == fs_web_size()) memcpy(out, archive, n);
}
