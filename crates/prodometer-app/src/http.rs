//! Local HTTP: the MCP endpoint, and the development bridge for the interface.
//!
//! Both bind to 127.0.0.1 only and refuse a request whose `Host` is not this computer
//! (DNS rebinding) or whose `Origin`, when present, is not a page on this computer.
//!
//! * MCP (`/mcp`): POST only, with a bearer token. Answers are JSON, never a stream.
//! * The development bridge (`/__prodometer/rpc`): lets the browser preview's interface run
//!   against the real core while developing, as the desktop shell's IPC does. It acts as
//!   the person, so it is started only by the development server binary, and it also
//!   requires the custom header the preview's own file store uses (`x-prodometer-store: 1`),
//!   which a page from another site cannot send without the browser asking first.

use std::io::Read;
use std::sync::Arc;
use std::thread::JoinHandle;

use serde_json::{json, Value};
use tiny_http::{Header, Method, Request, Response, Server};

use crate::rpc::{self, Args};
use crate::{mcp, App, McpState};

const MAX_BODY: u64 = 8 * 1024 * 1024;
pub const MCP_PATH: &str = "/mcp";
pub const RPC_PATH: &str = "/__prodometer/rpc";

fn header<'a>(request: &'a Request, name: &'static str) -> Option<&'a str> {
    request.headers().iter().find(|h| h.field.equiv(name)).map(|h| h.value.as_str())
}

fn is_loopback_host(host: &str) -> bool {
    let name = host.rsplit_once(':').map_or(host, |(name, port)| {
        if port.chars().all(|c| c.is_ascii_digit()) {
            name
        } else {
            host
        }
    });
    matches!(name, "127.0.0.1" | "localhost" | "[::1]")
}

fn is_loopback_origin(origin: &str) -> bool {
    origin
        .strip_prefix("http://")
        .or_else(|| origin.strip_prefix("https://"))
        .is_some_and(|rest| is_loopback_host(rest.trim_end_matches('/')))
        || origin.starts_with("tauri://")
}

/// Why a request is refused before it is read, if it is.
fn refusal(request: &Request) -> Option<&'static str> {
    if !header(request, "Host").is_some_and(is_loopback_host) {
        return Some("Requests must be addressed to this computer.");
    }
    if header(request, "Origin").is_some_and(|o| !is_loopback_origin(o)) {
        return Some("Requests from other sites are refused.");
    }
    None
}

fn json_header() -> Header {
    Header::from_bytes("Content-Type", "application/json; charset=utf-8").expect("a valid header")
}

fn respond(request: Request, status: u16, body: Option<String>, extra: Vec<Header>) {
    let mut response = match body {
        Some(text) => Response::from_string(text).with_header(json_header()),
        None => Response::from_string(String::new()),
    }
    .with_status_code(status)
    .with_header(Header::from_bytes("Cache-Control", "no-store").expect("a valid header"));
    for h in extra {
        response.add_header(h);
    }
    let _ = request.respond(response);
}

fn read_body(request: &mut Request) -> Option<String> {
    if request.body_length().is_some_and(|n| n as u64 > MAX_BODY) {
        return None;
    }
    let mut text = String::new();
    request.as_reader().take(MAX_BODY + 1).read_to_string(&mut text).ok()?;
    (text.len() as u64 <= MAX_BODY).then_some(text)
}

fn error_body(message: &str) -> Option<String> {
    Some(json!({ "error": message }).to_string())
}

/// Starts the MCP endpoint on 127.0.0.1:`port` in its own threads, and records in `app`
/// where it listens or why it could not start.
pub fn start_mcp(app: Arc<App>, port: u16) -> Option<JoinHandle<()>> {
    let server = match Server::http(("127.0.0.1", port)) {
        Ok(server) => server,
        Err(e) => {
            app.set_mcp_state(McpState::Failed {
                reason: format!(
                    "Port {port} on this computer could not be opened ({e}). Is Prodometer already running?"
                ),
            });
            return None;
        }
    };
    app.set_mcp_state(McpState::Listening { url: format!("http://127.0.0.1:{port}{MCP_PATH}") });
    Some(serve(server, app, handle_mcp))
}

/// Starts the development bridge on 127.0.0.1:`port`.
pub fn start_bridge(app: Arc<App>, port: u16) -> std::io::Result<JoinHandle<()>> {
    let server = Server::http(("127.0.0.1", port)).map_err(|e| std::io::Error::other(e.to_string()))?;
    Ok(serve(server, app, handle_rpc))
}

fn serve(server: Server, app: Arc<App>, handler: fn(&App, Request)) -> JoinHandle<()> {
    let server = Arc::new(server);
    std::thread::spawn(move || {
        // A few workers, so one slow Git read does not hold every agent up.
        let workers: Vec<_> = (0..4)
            .map(|_| {
                let (server, app) = (server.clone(), app.clone());
                std::thread::spawn(move || {
                    for request in server.incoming_requests() {
                        handler(&app, request);
                    }
                })
            })
            .collect();
        for worker in workers {
            let _ = worker.join();
        }
    })
}

fn handle_mcp(app: &App, mut request: Request) {
    if let Some(why) = refusal(&request) {
        return respond(request, 403, error_body(why), vec![]);
    }
    let path = request.url().split('?').next().unwrap_or("").to_owned();
    if path != MCP_PATH {
        return respond(request, 404, error_body("Not found. The MCP endpoint is /mcp."), vec![]);
    }
    match request.method() {
        Method::Post => {}
        // No server-initiated stream and no protocol sessions: GET and DELETE are not offered.
        _ => {
            let allow = Header::from_bytes("Allow", "POST").expect("a valid header");
            return respond(request, 405, None, vec![allow]);
        }
    }
    let token = header(&request, "Authorization")
        .and_then(|v| v.strip_prefix("Bearer ").or_else(|| v.strip_prefix("bearer ")))
        .map(str::trim)
        .map(str::to_owned);
    let Some(body) = read_body(&mut request) else {
        return respond(request, 413, error_body("The request is too large."), vec![]);
    };
    let reply = mcp::handle(app, token.as_deref(), &body);
    let extra = if reply.unauthorized {
        vec![Header::from_bytes("WWW-Authenticate", "Bearer realm=\"prodometer\"").expect("a valid header")]
    } else {
        vec![]
    };
    respond(request, reply.status, reply.body, extra)
}

fn handle_rpc(app: &App, mut request: Request) {
    if let Some(why) = refusal(&request) {
        return respond(request, 403, error_body(why), vec![]);
    }
    if header(&request, "x-prodometer-store") != Some("1") {
        return respond(request, 403, error_body("Missing the Prodometer request header."), vec![]);
    }
    let path = request.url().split('?').next().unwrap_or("").to_owned();
    if path != RPC_PATH {
        return respond(request, 404, error_body("Not found."), vec![]);
    }
    if *request.method() == Method::Get {
        return respond(request, 200, Some(json!({ "available": true }).to_string()), vec![]);
    }
    if *request.method() != Method::Post {
        return respond(request, 405, None, vec![]);
    }
    let Some(body) = read_body(&mut request) else {
        return respond(request, 413, error_body("The request is too large."), vec![]);
    };
    let parsed: Value = match serde_json::from_str(&body) {
        Ok(v) => v,
        Err(_) => return respond(request, 400, error_body("The body is not JSON."), vec![]),
    };
    let method = parsed.get("method").and_then(Value::as_str).unwrap_or("").to_owned();
    let args = match parsed.get("args") {
        Some(Value::Array(values)) => values.clone(),
        _ => Vec::new(),
    };
    let answer = match rpc::call(app, &method, Args::new(args)) {
        Ok(value) => json!({ "ok": value }),
        Err(error) => json!({ "error": error }),
    };
    respond(request, 200, Some(answer.to_string()), vec![])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_this_computer_is_answered() {
        assert!(is_loopback_host("127.0.0.1:7319"));
        assert!(is_loopback_host("localhost"));
        assert!(!is_loopback_host("evil.example:7319"));
        assert!(!is_loopback_host("127.0.0.1.evil.example"));
        assert!(is_loopback_origin("http://localhost:5174"));
        assert!(is_loopback_origin("tauri://localhost"));
        assert!(!is_loopback_origin("https://evil.example"));
        assert!(!is_loopback_origin("http://localhost.evil.example"));
    }

    #[test]
    fn the_mcp_endpoint_answers_over_http() {
        let dir = tempfile::tempdir().unwrap();
        let app = App::open(dir.path(), false).unwrap();
        let issued = rpc::call(
            &app,
            "createCredential",
            Args::new(vec![json!({ "label": "Agent", "access": "standard", "projectIds": null })]),
        )
        .unwrap();
        let token = issued["token"].as_str().unwrap().to_owned();
        // Port 0: the system picks a free one.
        let server = Server::http(("127.0.0.1", 0)).unwrap();
        let port = server.server_addr().to_ip().unwrap().port();
        serve(server, app.clone(), handle_mcp);

        let post = |auth: Option<&str>, host: &str, origin: Option<&str>| -> (u16, String) {
            use std::io::Write;
            let mut stream = std::net::TcpStream::connect(("127.0.0.1", port)).unwrap();
            let body = r#"{"jsonrpc":"2.0","id":1,"method":"tools/list"}"#;
            let mut head = format!("POST /mcp HTTP/1.1\r\nHost: {host}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n", body.len());
            if let Some(a) = auth {
                head.push_str(&format!("Authorization: Bearer {a}\r\n"));
            }
            if let Some(o) = origin {
                head.push_str(&format!("Origin: {o}\r\n"));
            }
            write!(stream, "{head}\r\n{body}").unwrap();
            let mut answer = String::new();
            stream.read_to_string(&mut answer).unwrap();
            let status = answer.split(' ').nth(1).unwrap().parse().unwrap();
            (status, answer)
        };
        let host = format!("127.0.0.1:{port}");
        let (status, body) = post(Some(&token), &host, None);
        assert_eq!(status, 200);
        assert!(body.contains("claim_task"));
        assert_eq!(post(None, &host, None).0, 401);
        assert_eq!(post(Some(&token), "evil.example", None).0, 403);
        assert_eq!(post(Some(&token), &host, Some("https://evil.example")).0, 403);
    }
}
