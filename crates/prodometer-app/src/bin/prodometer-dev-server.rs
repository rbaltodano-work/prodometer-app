//! Runs Prodometer's real core without the desktop window, for development:
//!
//! * the MCP endpoint at http://127.0.0.1:7319/mcp (PRODOMETER_MCP_PORT), and
//! * the development bridge at http://127.0.0.1:7320/__prodometer/rpc
//!   (PRODOMETER_BRIDGE_PORT), which `npm run dev:rust` points the browser preview at.
//!
//! Data lives in the desktop app's folder unless PRODOMETER_APP_DATA_DIR says otherwise.

use prodometer_app::{default_data_dir, http, App, McpState, DEFAULT_MCP_PORT};

fn port(var: &str, default: u16) -> u16 {
    std::env::var(var).ok().and_then(|v| v.parse().ok()).unwrap_or(default)
}

fn main() {
    let data_dir = default_data_dir();
    let app = match App::open(&data_dir, false) {
        Ok(app) => app,
        Err(e) => {
            eprintln!("Prodometer could not open its data in {}: {e}", data_dir.display());
            std::process::exit(1);
        }
    };
    let mcp_port = port("PRODOMETER_MCP_PORT", DEFAULT_MCP_PORT);
    let bridge_port = port("PRODOMETER_BRIDGE_PORT", DEFAULT_MCP_PORT + 1);

    let mcp = http::start_mcp(app.clone(), mcp_port);
    match app.mcp_state() {
        McpState::Listening { url } => println!("MCP endpoint:  {url}"),
        McpState::Failed { reason } => eprintln!("MCP endpoint not started: {reason}"),
        McpState::NotStarted => {}
    }
    let bridge = match http::start_bridge(app.clone(), bridge_port) {
        Ok(handle) => handle,
        Err(e) => {
            eprintln!("The development bridge could not open port {bridge_port}: {e}");
            std::process::exit(1);
        }
    };
    println!("Interface bridge: http://127.0.0.1:{bridge_port}{}", http::RPC_PATH);
    println!("Data folder:   {}", data_dir.display());
    let _ = bridge.join();
    if let Some(mcp) = mcp {
        let _ = mcp.join();
    }
}
