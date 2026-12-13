//! Sandboxed Rune embedding pilot (docs/RUNE-STRANGLER-PLAN.md, phase 0).
//!
//! Proves the properties the strangler plan depends on before any live backend
//! adopts Rune: compile+call of user scripts, a sandbox with no fs/net/process
//! modules, and a wall-clock guard against runaway scripts. Hot reload is just
//! recompiling fresh sources, which `eval` does per call by design.
//!
//! Rune 0.14 API notes: `prepare().build()` yields a `Unit`; the `Vm` is built
//! from `Arc<RuntimeContext>` + `Arc<Unit>` and is `!Send`, so the timeout guard
//! moves a `send_execute` execution handle (Send) to a worker thread and drives
//! its `async_complete` future with a minimal dependency-free block_on.
//! The sandbox is `Context::with_config(false)`: core only, no stdio, and none
//! of rune-modules' fs/http/process modules installed.

use std::future::Future;
use std::sync::mpsc;
use std::sync::Arc;
use std::task::{Context as TaskContext, Poll, Wake, Waker};
use std::time::Duration;

use rune::{Context, Source, Sources, Vm};

struct Parker(std::thread::Thread);

impl Wake for Parker {
    fn wake(self: Arc<Self>) {
        self.0.unpark();
    }
}

fn block_on<F: Future>(future: F) -> F::Output {
    let mut future = std::pin::pin!(future);
    let waker = Waker::from(Arc::new(Parker(std::thread::current())));
    let mut cx = TaskContext::from_waker(&waker);
    loop {
        match future.as_mut().poll(&mut cx) {
            Poll::Ready(value) => return value,
            Poll::Pending => std::thread::park(),
        }
    }
}

/// Compile `source` and call `fn_name(&str) -> String` inside the sandbox.
/// Runaway scripts are cut off by `timeout`; the execution runs on its own
/// thread so a hung script cannot wedge the host.
pub fn eval(source: &str, fn_name: &str, input: &str, timeout: Duration) -> Result<String, String> {
    let context = Context::with_config(false).map_err(|e| format!("context: {e}"))?;
    let runtime = Arc::new(context.runtime().map_err(|e| format!("runtime: {e}"))?);

    let mut sources = Sources::new();
    sources
        .insert(Source::memory(source).map_err(|e| format!("source: {e}"))?)
        .map_err(|e| format!("insert: {e}"))?;

    let unit = rune::prepare(&mut sources)
        .with_context(&context)
        .build()
        .map_err(|e| format!("compile: {e}"))?;

    let vm = Vm::new(runtime, Arc::new(unit));
    let execution = vm
        .send_execute([fn_name], (input.to_string(),))
        .map_err(|e| format!("call: {e}"))?;

    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let result = block_on(execution.async_complete())
            .into_result()
            .map_err(|e| format!("run: {e}"))
            .and_then(|v| rune::from_value::<String>(v).map_err(|e| format!("result: {e}")));
        let _ = tx.send(result);
    });

    match rx.recv_timeout(timeout) {
        Ok(result) => result,
        Err(_) => Err("script exceeded its time budget".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const TIMEOUT: Duration = Duration::from_secs(5);

    #[test]
    fn calls_a_pure_function() {
        let out = eval("pub fn handle(x) { x + \"!\" }", "handle", "hi", TIMEOUT).unwrap();
        assert_eq!(out, "hi!");
    }

    #[test]
    fn sandbox_has_no_filesystem_or_network() {
        // std::fs / std::http are not installed: the script must fail to compile.
        let err = eval(
            "pub fn handle(x) { std::fs::read_to_string(\"/etc/passwd\") }",
            "handle",
            "",
            TIMEOUT,
        )
        .unwrap_err();
        assert!(err.contains("compile"), "expected compile error, got: {err}");
    }

    #[test]
    fn runaway_script_is_cut_off() {
        let err = eval("pub fn handle(x) { loop {} }", "handle", "", Duration::from_millis(300))
            .unwrap_err();
        assert!(
            err.contains("time budget") || err.to_lowercase().contains("budget"),
            "got: {err}"
        );
    }

    #[test]
    fn hot_reload_recompiles_fresh_sources() {
        let a = eval("pub fn handle(x) { \"1\" }", "handle", "", TIMEOUT).unwrap();
        let b = eval("pub fn handle(x) { \"2\" }", "handle", "", TIMEOUT).unwrap();
        assert_eq!((a.as_str(), b.as_str()), ("1", "2"));
    }

    #[test]
    fn syntax_errors_report_diagnostics() {
        let err = eval("pub fn handle(x) { let = }", "handle", "", TIMEOUT).unwrap_err();
        assert!(err.contains("compile"), "got: {err}");
    }
}
