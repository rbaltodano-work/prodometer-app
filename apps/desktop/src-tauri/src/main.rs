//! The Prodometer desktop application.
//!
//! A window around the interface (apps/desktop/src), the Rust core through
//! `prodometer-app`, and the local MCP endpoint agents connect to. The page reaches the
//! core through one command, `rpc`, which acts as the person at this computer: only this
//! window can call it. Agents reach the same core only through MCP, with a token.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::sync::Arc;

use prodometer_app::rpc::{self, ApiError, Args};
use prodometer_app::{default_data_dir, http, App, DEFAULT_MCP_PORT};
use serde_json::Value;
use tauri::{AppHandle, State};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

/// One interface call, made as the person. Runs off the main thread: Git and the disk can be slow.
#[tauri::command]
async fn rpc(
    app: State<'_, Arc<App>>,
    handle: AppHandle,
    method: String,
    args: Vec<Value>,
) -> Result<Value, ApiError> {
    let app = app.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        if method == "pickFolder" {
            return pick_folder(&handle, args.first().and_then(Value::as_str));
        }
        rpc::call(&app, &method, Args::new(args))
    })
    .await
    .map_err(|e| ApiError { code: "unavailable", message: e.to_string(), field: None })?
}

/// The computer's own folder window. It reads nothing from the folder.
fn pick_folder(handle: &AppHandle, start: Option<&str>) -> Result<Value, ApiError> {
    let mut dialog = handle.dialog().file().set_title("Choose the folder to link");
    if let Some(start) = start.filter(|s| std::path::Path::new(s).is_absolute()) {
        dialog = dialog.set_directory(start);
    }
    Ok(match dialog.blocking_pick_folder() {
        Some(path) => {
            path.into_path().map(|p| Value::String(p.to_string_lossy().into_owned())).unwrap_or(Value::Null)
        }
        None => Value::Null,
    })
}

/// Opens a web address from a link in the system browser. Only http and https.
#[tauri::command]
fn open_external(handle: AppHandle, url: String) -> Result<(), ApiError> {
    let lower = url.to_ascii_lowercase();
    if !(lower.starts_with("https://") || lower.starts_with("http://")) {
        return Err(ApiError::invalid("Only web addresses (http or https) are opened."));
    }
    handle.opener().open_url(url, None::<&str>).map_err(|e| ApiError {
        code: "unavailable",
        message: e.to_string(),
        field: None,
    })
}

fn main() {
    let data_dir = default_data_dir();
    let app = App::open(&data_dir, true).unwrap_or_else(|e| {
        eprintln!("Prodometer could not open its data in {}: {e}", data_dir.display());
        std::process::exit(1);
    });
    let port =
        std::env::var("PRODOMETER_MCP_PORT").ok().and_then(|p| p.parse().ok()).unwrap_or(DEFAULT_MCP_PORT);
    // The endpoint runs in its own threads for as long as the application does.
    let _mcp = http::start_mcp(app.clone(), port);

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(app)
        .invoke_handler(tauri::generate_handler![rpc, open_external])
        .run(tauri::generate_context!())
        .expect("the Prodometer window could not start");
}
