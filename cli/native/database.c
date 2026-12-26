// Stable C client interfaces only. Load the requested driver on demand so
// analyzing local SQL never requires database headers, drivers or a daemon.
// No database connection, library symbol or query result escapes a call.
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#ifdef _WIN32
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
typedef HMODULE Library;
#define symbol GetProcAddress
#define unload FreeLibrary
static Library load(const char *win, const char *mac, const char *linux_name) {
    (void)mac;
    (void)linux_name;
    return LoadLibraryExA(win, NULL, LOAD_LIBRARY_SEARCH_DEFAULT_DIRS);
}
#else
#include <dlfcn.h>
typedef void *Library;
#define symbol dlsym
#define unload dlclose
static Library load(const char *win, const char *mac, const char *linux_name) {
    (void)win;
#ifdef __APPLE__
    (void)linux_name;
    return dlopen(mac, RTLD_NOW | RTLD_LOCAL);
#else
    (void)mac;
    return dlopen(linux_name, RTLD_NOW | RTLD_LOCAL);
#endif
}
#endif

enum { OK, DRIVER_MISSING, CONNECT_FAILED, QUERY_FAILED, CATALOG_TOO_LARGE };
#define IMPORT(ret, name, args)                                            \
    ret (*name) args = (ret (*) args)symbol(lib, #name);                   \
    if (!name) { unload(lib); return DRIVER_MISSING; }

// Each row has five NUL-terminated UTF-8 fields. The owning Blood scope
// always calls fs_rows_free, including on partial reads and decode errors.
typedef struct {
    unsigned char *data;
    uint64_t size, capacity;
} Rows;

static int field(Rows *r, const char *s) {
    size_t n = s ? strlen(s) : 0;
    const size_t limit = 512u * 1024u * 1024u;
    if (n >= limit - r->size) return 0;
    if (r->size + n + 1 > r->capacity) {
        size_t next = r->capacity ? r->capacity : 4096;
        while (next < r->size + n + 1) next *= 2;
        unsigned char *p = realloc(r->data, next);
        if (!p) return 0;
        r->capacity = next;
        r->data = p;
    }
    if (n) memcpy(r->data + r->size, s, n);
    r->size += n;
    r->data[r->size++] = 0;
    return 1;
}

void fs_rows_copy(const Rows *r, unsigned char *out, size_t n) {
    if (r->size && r->size == n) memcpy(out, r->data, n);
}

void fs_rows_free(Rows *r) {
    free(r->data);
    *r = (Rows){0};
}

int32_t fs_sqlite(const char *path, const char *query, Rows *rows) {
    Library lib = load("sqlite3.dll", "libsqlite3.dylib", "libsqlite3.so.0");
    if (!lib) return DRIVER_MISSING;
    typedef struct sqlite3 DB;
    typedef struct sqlite3_stmt Stmt;
    IMPORT(int, sqlite3_open_v2, (const char *, DB **, int, const char *))
    IMPORT(int, sqlite3_close, (DB *))
    IMPORT(int, sqlite3_prepare_v2, (DB *, const char *, int, Stmt **, const char **))
    IMPORT(int, sqlite3_step, (Stmt *))
    IMPORT(int, sqlite3_column_count, (Stmt *))
    IMPORT(const unsigned char *, sqlite3_column_text, (Stmt *, int))
    IMPORT(int, sqlite3_finalize, (Stmt *))

    DB *db = NULL;
    Stmt *stmt = NULL;
    int status = CONNECT_FAILED;
    if (sqlite3_open_v2(path, &db, 1 /* SQLITE_OPEN_READONLY */, NULL)) goto done;
    status = QUERY_FAILED;
    if (sqlite3_prepare_v2(db, query, -1, &stmt, NULL) || !stmt || sqlite3_column_count(stmt) != 5)
        goto done;
    int rc;
    while ((rc = sqlite3_step(stmt)) == 100 /* SQLITE_ROW */) {
        for (int i = 0; i < 5; i++) {
            if (!field(rows, (const char *)sqlite3_column_text(stmt, i))) {
                status = CATALOG_TOO_LARGE;
                goto done;
            }
        }
    }
    if (rc == 101 /* SQLITE_DONE */) status = OK;
done:
    if (stmt) sqlite3_finalize(stmt);
    if (db) sqlite3_close(db);
    unload(lib);
    return status;
}

int32_t fs_postgres(const char *url, const char *schema, const char *query, Rows *rows) {
    Library lib = load("libpq.dll", "libpq.5.dylib", "libpq.so.5");
    if (!lib) return DRIVER_MISSING;
    typedef struct pg_conn DB;
    typedef struct pg_result Result;
    IMPORT(DB *, PQconnectdbParams, (const char *const *, const char *const *, int))
    IMPORT(int, PQstatus, (const DB *))
    IMPORT(void, PQfinish, (DB *))
    IMPORT(Result *, PQexecParams, (DB *, const char *, int, const unsigned int *,
                                    const char *const *, const int *, const int *, int))
    IMPORT(int, PQresultStatus, (const Result *))
    IMPORT(int, PQnfields, (const Result *))
    IMPORT(int, PQntuples, (const Result *))
    IMPORT(char *, PQgetvalue, (const Result *, int, int))
    IMPORT(void, PQclear, (Result *))

    const char *keys[] = {"connect_timeout", "dbname", "client_encoding", NULL};
    const char *values[] = {"10", url, "UTF8", NULL};
    DB *db = PQconnectdbParams(keys, values, 1);
    Result *result = NULL;
    int status = CONNECT_FAILED;
    if (!db || PQstatus(db) != 0) goto done;
    status = QUERY_FAILED;
    result = PQexecParams(db, query, 1, NULL, &schema, NULL, NULL, 0);
    if (!result || PQresultStatus(result) != 2 /* PGRES_TUPLES_OK */ || PQnfields(result) != 5)
        goto done;
    for (int r = 0; r < PQntuples(result); r++) {
        for (int i = 0; i < 5; i++) {
            if (!field(rows, PQgetvalue(result, r, i))) {
                status = CATALOG_TOO_LARGE;
                goto done;
            }
        }
    }
    status = OK;
done:
    if (result) PQclear(result);
    if (db) PQfinish(db);
    unload(lib);
    return status;
}

int32_t fs_mysql(const char *host, uint32_t port, const char *user, const char *password,
                 const char *database, const char *socket, int32_t tls, const char *ca,
                 const char *query, Rows *rows) {
    // MariaDB Connector/C supports both MySQL and MariaDB. Their native
    // mysql_options enums differ, so don't substitute libmysqlclient here.
    Library lib = load("libmariadb.dll", "libmariadb.3.dylib", "libmariadb.so.3");
    if (!lib) return DRIVER_MISSING;
    typedef struct st_mysql DB;
    typedef struct st_mysql_res Result;
    IMPORT(DB *, mysql_init, (DB *))
    IMPORT(int, mysql_options, (DB *, int, const void *))
    IMPORT(DB *, mysql_real_connect, (DB *, const char *, const char *, const char *,
                                       const char *, unsigned int, const char *, unsigned long))
    IMPORT(const char *, mysql_get_ssl_cipher, (DB *))
    IMPORT(int, mysql_query, (DB *, const char *))
    IMPORT(Result *, mysql_store_result, (DB *))
    IMPORT(unsigned int, mysql_num_fields, (Result *))
    IMPORT(char **, mysql_fetch_row, (Result *))
    IMPORT(void, mysql_free_result, (Result *))
    IMPORT(void, mysql_close, (DB *))

    enum { CONNECT_TIMEOUT = 0, CHARSET = 7, VERIFY_SERVER = 21, SSL_CA = 27, SSL_ENFORCE = 38 };
    unsigned int timeout = 10;
    unsigned char require_tls = tls >= 2, verify = tls >= 3;
    DB *db = mysql_init(NULL);
    Result *result = NULL;
    int status = CONNECT_FAILED;
    if (!db || mysql_options(db, CONNECT_TIMEOUT, &timeout) ||
        mysql_options(db, CHARSET, "utf8mb4")) goto done;
    if (tls != 1 && (mysql_options(db, SSL_ENFORCE, &require_tls) ||
                     mysql_options(db, VERIFY_SERVER, &verify))) goto done;
    if (*ca && mysql_options(db, SSL_CA, ca)) goto done;
    if (!mysql_real_connect(db, host, *user ? user : NULL, password, *database ? database : NULL,
                            port, *socket ? socket : NULL, 0)) goto done;
    if (require_tls && !mysql_get_ssl_cipher(db)) goto done;
    status = QUERY_FAILED;
    if (mysql_query(db, query)) goto done;
    result = mysql_store_result(db);
    if (!result || mysql_num_fields(result) != 5) goto done;
    char **row;
    while ((row = mysql_fetch_row(result)) != NULL) {
        for (int i = 0; i < 5; i++) {
            if (!field(rows, row[i])) {
                status = CATALOG_TOO_LARGE;
                goto done;
            }
        }
    }
    status = OK;
done:
    if (result) mysql_free_result(result);
    if (db) mysql_close(db);
    unload(lib);
    return status;
}

int32_t fs_duckdb(const char *path, const char *sql) {
    Library lib = load("duckdb.dll", "libduckdb.dylib", "libduckdb.so");
    if (!lib) return DRIVER_MISSING;
    typedef struct _duckdb_database *DB;
    typedef struct _duckdb_connection *Connection;
    IMPORT(int, duckdb_open, (const char *, DB *))
    IMPORT(int, duckdb_connect, (DB, Connection *))
    IMPORT(int, duckdb_query, (Connection, const char *, void *))
    IMPORT(void, duckdb_disconnect, (Connection *))
    IMPORT(void, duckdb_close, (DB *))
    DB db = NULL;
    Connection connection = NULL;
    int status = CONNECT_FAILED;
    if (!duckdb_open(path, &db) && !duckdb_connect(db, &connection)) {
        status = duckdb_query(connection, sql, NULL) ? QUERY_FAILED : OK;
    }
    if (connection) duckdb_disconnect(&connection);
    if (db) duckdb_close(&db);
    unload(lib);
    return status;
}
