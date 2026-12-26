//! Copied into the temporary test crate only. Nothing from a Rust result is recorded.

use serde_json::{json, Value};
use std::cell::Cell;
use std::fs::OpenOptions;
use std::io::Write;
use std::sync::Mutex;

thread_local! {
    static ACTIVE: Cell<bool> = const { Cell::new(false) };
}

pub struct Call(bool);

impl Drop for Call {
    fn drop(&mut self) {
        if self.0 {
            ACTIVE.set(false);
        }
    }
}

// Ignore recursive work (e.g. a public analysis scheduling 72 rules, each
// parsing fragments). The guard lives until the instrumented function returns.
pub fn enter(origin: &str, input: impl FnOnce() -> Value) -> Call {
    if ACTIVE.replace(true) {
        return Call(false);
    }
    let thread = std::thread::current();
    let test = thread.name().expect("expected a named libtest thread");
    let event = json!({ "test": test, "origin": origin, "input": input() });

    static WRITER: Mutex<()> = Mutex::new(());
    let _lock = WRITER.lock().unwrap();
    let mut file = OpenOptions::new()
        .append(true)
        .open(std::env::var_os("FLOWSCOPE_UNIT_EVENTS").unwrap())
        .unwrap();
    writeln!(file, "{event}").unwrap();
    Call(true)
}

// Three private setup helpers parse SQL directly with GenericDialect, bypassing
// the core parser. Observe their fully formatted SQL at that same boundary.
pub struct Parser;

impl Parser {
    pub fn parse_sql(
        dialect: &sqlparser::dialect::GenericDialect,
        sql: &str,
    ) -> Result<Vec<sqlparser::ast::Statement>, sqlparser::parser::ParserError> {
        let _call = enter("ast", || json!({ "sql": sql }));
        sqlparser::parser::Parser::parse_sql(dialect, sql)
    }
}
