//! The app server as a child process.
//!
//! Debug builds run the server from source with the system `node`
//! (`node --import tsx apps/server/src/main.ts`, from the repo root).
//! Release builds run the single executable bundled through `bundle.externalBin`,
//! which Tauri places next to the shell's own executable.
//!
//! Contract (docs/contracts.md): env `APP_TOKEN` and `APP_PORT=0`, ready line
//! `APP_SERVER_READY port=<n>` on stdout.

use std::io::{BufRead, BufReader};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::mpsc;
use std::thread;
use std::time::Duration;

const READY_PREFIX: &str = "APP_SERVER_READY port=";
const READY_TIMEOUT: Duration = Duration::from_secs(60);

pub const SIDECAR_NAME: &str = "polly-kit-server";

/// A fresh per-launch token: 32 random bytes as hex.
pub fn new_token() -> String {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).expect("the OS random source is available");
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// Parses the ready line; `None` for any other line.
pub fn parse_ready(line: &str) -> Option<u16> {
    line.trim().strip_prefix(READY_PREFIX)?.trim().parse().ok()
}

fn server_command() -> Result<Command, String> {
    if cfg!(debug_assertions) {
        dev_command()
    } else {
        release_command()
    }
}

/// Repo root, three levels above `shells/desktop/src-tauri`.
fn repo_root() -> PathBuf {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let root = dir.join("../../..");
    root.canonicalize().unwrap_or(root)
}

fn dev_command() -> Result<Command, String> {
    let root = repo_root();
    // `APP_SERVER_ENTRY` picks another entry file (absolute, or relative to the repo root).
    let entry = match std::env::var("APP_SERVER_ENTRY") {
        Ok(path) if !path.is_empty() => root.join(path),
        _ => {
            let real = root.join("apps/server/src/main.ts");
            if real.exists() {
                real
            } else {
                // Until apps/server exists, run the stand-in with the same contract.
                eprintln!("[shell] apps/server/src/main.ts not found, using the stand-in server");
                root.join("shells/desktop/scripts/standin-server.mjs")
            }
        }
    };
    if !entry.exists() {
        return Err(format!("Server entry not found: {}", entry.display()));
    }
    let node = std::env::var("APP_NODE").unwrap_or_else(|_| "node".into());
    let mut cmd = Command::new(node);
    if entry.extension().is_some_and(|ext| ext == "ts") {
        cmd.args(["--import", "tsx"]);
    }
    cmd.arg(entry).current_dir(root);
    Ok(cmd)
}

fn release_command() -> Result<Command, String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let dir = exe.parent().ok_or("The shell executable has no folder")?;
    let name = if cfg!(windows) { format!("{SIDECAR_NAME}.exe") } else { SIDECAR_NAME.to_string() };
    let path = dir.join(name);
    if !path.exists() {
        return Err(format!("Server executable not found: {}", path.display()));
    }
    Ok(Command::new(path))
}

/// Starts the server and waits for its ready line. Returns the child and the port.
pub fn start(token: &str) -> Result<(Child, u16), String> {
    let mut cmd = server_command()?;
    cmd.env("APP_TOKEN", token)
        .env("APP_PORT", "0")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::inherit());
    let mut child = cmd.spawn().map_err(|e| format!("Could not start the server: {e}"))?;
    let stdout = child.stdout.take().ok_or("The server has no stdout")?;

    let (tx, rx) = mpsc::channel::<u16>();
    thread::spawn(move || {
        let mut sent = false;
        // Keep reading after the ready line so the pipe never fills up.
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            println!("[server] {line}");
            if !sent {
                if let Some(port) = parse_ready(&line) {
                    sent = tx.send(port).is_ok();
                }
            }
        }
    });

    match rx.recv_timeout(READY_TIMEOUT) {
        Ok(port) => Ok((child, port)),
        Err(mpsc::RecvTimeoutError::Disconnected) => {
            let status = child.wait().map(|s| s.to_string()).unwrap_or_default();
            Err(format!("The server exited before it was ready ({status})."))
        }
        Err(mpsc::RecvTimeoutError::Timeout) => {
            let _ = child.kill();
            let _ = child.wait();
            Err(format!("The server printed no ready line within {} s.", READY_TIMEOUT.as_secs()))
        }
    }
}

/// Stops the child and reaps it.
pub fn stop(child: &mut Child) {
    let _ = child.kill();
    let _ = child.wait();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_ready_line() {
        assert_eq!(parse_ready("APP_SERVER_READY port=51234"), Some(51234));
        assert_eq!(parse_ready("APP_SERVER_READY port=51234\r\n"), Some(51234));
        assert_eq!(parse_ready("listening on 3000"), None);
        assert_eq!(parse_ready("APP_SERVER_READY port=abc"), None);
    }

    #[test]
    fn tokens_are_fresh_hex() {
        let a = new_token();
        assert_eq!(a.len(), 64);
        assert!(a.chars().all(|c| c.is_ascii_hexdigit()));
        assert_ne!(a, new_token());
    }
}
