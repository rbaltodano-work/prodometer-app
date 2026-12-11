//! Runs an outside program with an argument array, a time limit and a cap on its output.
//! Used for `git` and `gh`; never a shell.

use std::io::Read;
use std::path::Path;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

#[derive(Debug)]
pub enum RunError {
    /// The program is not installed, or not on the PATH.
    Missing,
    /// More output than allowed.
    TooLarge,
    /// The program ran and failed, or timed out; the text is what it said.
    Failed(String),
}

/// Runs `program` in `cwd` with `args` and the extra environment `env`, with stdin closed.
/// Resolves to its standard output, read as UTF-8 (invalid bytes replaced).
pub fn run(
    program: &str,
    args: &[&str],
    cwd: &Path,
    env: &[(&str, &str)],
    timeout: Duration,
    max_output: usize,
) -> Result<String, RunError> {
    let mut command = Command::new(program);
    command.args(args).current_dir(cwd).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    for (key, value) in env {
        command.env(key, value);
    }
    let mut child = command.spawn().map_err(|e| {
        if e.kind() == std::io::ErrorKind::NotFound {
            RunError::Missing
        } else {
            RunError::Failed(e.to_string())
        }
    })?;

    let mut stdout = child.stdout.take().expect("stdout is piped");
    let mut stderr = child.stderr.take().expect("stderr is piped");
    let out = std::thread::spawn(move || {
        let mut buffer = Vec::new();
        let read = (&mut stdout).take(max_output as u64 + 1).read_to_end(&mut buffer);
        // Drain the rest so the program is not blocked writing; it is discarded.
        let _ = std::io::copy(&mut stdout, &mut std::io::sink());
        read.map(|_| buffer)
    });
    let err = std::thread::spawn(move || {
        let mut buffer = Vec::new();
        let _ = (&mut stderr).take(64 * 1024).read_to_end(&mut buffer);
        let _ = std::io::copy(&mut stderr, &mut std::io::sink());
        buffer
    });

    let deadline = Instant::now() + timeout;
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if Instant::now() >= deadline => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(RunError::Failed(format!("{program} took too long to answer.")));
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(5)),
            Err(e) => return Err(RunError::Failed(e.to_string())),
        }
    };
    let output = out.join().map_err(|_| RunError::Failed(format!("Reading {program}'s output failed.")))?;
    let output = output.map_err(|e| RunError::Failed(e.to_string()))?;
    let error_text = String::from_utf8_lossy(&err.join().unwrap_or_default()).trim().to_owned();
    if !status.success() {
        return Err(RunError::Failed(if error_text.is_empty() {
            format!("{program} exited with {status}.")
        } else {
            error_text
        }));
    }
    if output.len() > max_output {
        return Err(RunError::TooLarge);
    }
    Ok(String::from_utf8_lossy(&output).into_owned())
}
