//! Minimal blocking HTTP/1.1 POST client and request encoders.
//!
//! std-only: the hook binary runs on every agent event, so it links no TLS or HTTP stack.
//! Connect and total timeouts bound both a dead server and a stalled response.

use std::io::{self, Read, Write};
use std::net::{Ipv4Addr, SocketAddr, TcpStream};
use std::time::{Duration, Instant};

pub const REQUEST_BYTE_LIMIT: usize = 1_000_000;
pub const HEADER_LINE_LIMIT: usize = 64 * 1024;

#[derive(Debug)]
pub struct Response {
    pub status: u16,
    pub body: Vec<u8>,
}

/// `true` when the server answered with a normal success status.
pub fn is_success(response: &Response) -> bool {
    (200..=299).contains(&response.status)
}

/// POST `body` to `path` on loopback `port`, adding the hook token header.
/// Returns `None` on any transport, timeout or protocol failure; any HTTP status is `Some`.
pub fn post(
    port: &str,
    path: &str,
    token: &str,
    headers: &[(String, String)],
    body: &[u8],
    connect_timeout: Duration,
    total_timeout: Duration,
) -> Option<Response> {
    let port: u16 = port.parse().ok()?;
    if port == 0 || token.is_empty() || token.bytes().any(|b| b < 0x20 || b == 0x7f) {
        return None;
    }
    if body.len() > REQUEST_BYTE_LIMIT || path.bytes().any(|b| b < 0x21 || b == 0x7f) {
        return None;
    }
    for (name, value) in headers {
        if !is_valid_header_name(name) || !is_valid_header_value(value) {
            return None;
        }
    }
    let mut request = Vec::with_capacity(body.len() + 512);
    write!(
        request,
        "POST {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n\
         X-Orca-Agent-Hook-Token: {token}\r\nContent-Length: {}\r\nConnection: close\r\n",
        body.len()
    )
    .ok()?;
    for (name, value) in headers {
        request.extend_from_slice(name.as_bytes());
        request.extend_from_slice(b": ");
        request.extend_from_slice(value.as_bytes());
        request.extend_from_slice(b"\r\n");
    }
    request.extend_from_slice(b"\r\n");
    request.extend_from_slice(body);

    let deadline = Instant::now() + total_timeout;
    let connect_budget = connect_timeout.min(deadline.saturating_duration_since(Instant::now()));
    if connect_budget.is_zero() {
        return None;
    }
    let address = SocketAddr::from((Ipv4Addr::LOCALHOST, port));
    let stream = TcpStream::connect_timeout(&address, connect_budget).ok()?;
    let _ = stream.set_nodelay(true);
    let write_remaining = deadline.saturating_duration_since(Instant::now());
    if write_remaining.is_zero() || stream.set_write_timeout(Some(write_remaining)).is_err() {
        return None;
    }
    let mut stream = stream;
    stream.write_all(&request).ok()?;
    let mut conn = Connection::new(stream);
    read_response(&mut conn, deadline).ok()
}

fn is_valid_header_name(name: &str) -> bool {
    !name.is_empty()
        && name.bytes().all(|b| {
            b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.')
        })
}

fn is_valid_header_value(value: &str) -> bool {
    !value.bytes().any(|b| b == b'\r' || b == b'\n' || b == 0)
}

struct Connection {
    stream: TcpStream,
    buffer: Vec<u8>,
    start: usize,
}

impl Connection {
    fn new(stream: TcpStream) -> Self {
        Self {
            stream,
            buffer: Vec::new(),
            start: 0,
        }
    }

    fn available(&self) -> &[u8] {
        &self.buffer[self.start..]
    }

    fn consume(&mut self, count: usize) {
        self.start += count;
        if self.start >= self.buffer.len() {
            self.buffer.clear();
            self.start = 0;
        }
    }

    fn fill(&mut self, deadline: Instant) -> io::Result<usize> {
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            return Err(io::Error::new(io::ErrorKind::TimedOut, "hook timeout"));
        }
        self.stream.set_read_timeout(Some(remaining))?;
        let mut chunk = [0u8; 8192];
        let count = self.stream.read(&mut chunk)?;
        if count > 0 {
            self.buffer.extend_from_slice(&chunk[..count]);
        }
        Ok(count)
    }

    fn read_line(&mut self, deadline: Instant, max_line: usize) -> io::Result<Vec<u8>> {
        loop {
            if let Some(index) = self.available().iter().position(|&byte| byte == b'\n') {
                if index > max_line {
                    return Err(io::Error::new(io::ErrorKind::InvalidData, "line too long"));
                }
                let mut line = self.available()[..index].to_vec();
                self.consume(index + 1);
                if line.last() == Some(&b'\r') {
                    line.pop();
                }
                return Ok(line);
            }
            if self.available().len() > max_line {
                return Err(io::Error::new(io::ErrorKind::InvalidData, "line too long"));
            }
            if self.fill(deadline)? == 0 {
                return Err(io::Error::new(io::ErrorKind::UnexpectedEof, "eof in header"));
            }
        }
    }

    fn read_exact_bytes(&mut self, length: usize, deadline: Instant) -> io::Result<Vec<u8>> {
        let mut out = Vec::with_capacity(length.min(64 * 1024));
        while out.len() < length {
            if self.available().is_empty() && self.fill(deadline)? == 0 {
                return Err(io::Error::new(io::ErrorKind::UnexpectedEof, "short body"));
            }
            let take = (length - out.len()).min(self.available().len());
            out.extend_from_slice(&self.available()[..take]);
            self.consume(take);
        }
        Ok(out)
    }

    fn read_to_eof(&mut self, deadline: Instant) -> io::Result<Vec<u8>> {
        let mut out = Vec::new();
        loop {
            if !self.available().is_empty() {
                out.extend_from_slice(self.available());
                let len = self.available().len();
                self.consume(len);
            }
            if self.fill(deadline)? == 0 {
                return Ok(out);
            }
        }
    }
}

fn read_response(conn: &mut Connection, deadline: Instant) -> io::Result<Response> {
    let status_line = conn.read_line(deadline, 4096)?;
    let status = parse_status_line(&status_line)?;
    let mut content_length: Option<usize> = None;
    let mut chunked = false;
    let mut header_bytes = status_line.len() + 2;
    loop {
        let line = conn.read_line(deadline, HEADER_LINE_LIMIT)?;
        header_bytes += line.len() + 2;
        if header_bytes > HEADER_LINE_LIMIT + 4096 {
            return Err(io::Error::new(io::ErrorKind::InvalidData, "headers too large"));
        }
        if line.is_empty() {
            break;
        }
        let Some(colon) = line.iter().position(|&byte| byte == b':') else {
            return Err(io::Error::new(io::ErrorKind::InvalidData, "bad header"));
        };
        let name = String::from_utf8_lossy(&line[..colon]).trim().to_ascii_lowercase();
        let value = String::from_utf8_lossy(&line[colon + 1..]).trim().to_string();
        if name == "content-length" {
            if value.is_empty() || !value.bytes().all(|byte| byte.is_ascii_digit()) {
                return Err(io::Error::new(io::ErrorKind::InvalidData, "bad content-length"));
            }
            let parsed: usize = value
                .parse()
                .map_err(|_| io::Error::new(io::ErrorKind::InvalidData, "content-length overflow"))?;
            content_length = Some(parsed);
        } else if name == "transfer-encoding"
            && value.to_ascii_lowercase().split(',').any(|part| part.trim() == "chunked")
        {
            chunked = true;
        }
    }
    // 1xx, 204 and 304 have no body regardless of framing headers.
    if (100..200).contains(&status) || status == 204 || status == 304 {
        return Ok(Response {
            status,
            body: Vec::new(),
        });
    }
    let body = if chunked {
        read_chunked(conn, deadline)?
    } else if let Some(length) = content_length {
        conn.read_exact_bytes(length, deadline)?
    } else {
        conn.read_to_eof(deadline)?
    };
    Ok(Response { status, body })
}

fn parse_status_line(line: &[u8]) -> io::Result<u16> {
    let text = std::str::from_utf8(line)
        .map_err(|_| io::Error::new(io::ErrorKind::InvalidData, "status line utf8"))?;
    let mut parts = text.split_ascii_whitespace();
    let version = parts
        .next()
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidData, "missing version"))?;
    if !version.starts_with("HTTP/1.") {
        return Err(io::Error::new(io::ErrorKind::InvalidData, "bad http version"));
    }
    let code = parts
        .next()
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidData, "missing status"))?;
    if code.len() != 3 || !code.bytes().all(|byte| byte.is_ascii_digit()) {
        return Err(io::Error::new(io::ErrorKind::InvalidData, "bad status code"));
    }
    let code: u16 = code
        .parse()
        .map_err(|_| io::Error::new(io::ErrorKind::InvalidData, "bad status code"))?;
    if !(100..1000).contains(&code) {
        return Err(io::Error::new(io::ErrorKind::InvalidData, "bad status code"));
    }
    Ok(code)
}

fn read_chunked(conn: &mut Connection, deadline: Instant) -> io::Result<Vec<u8>> {
    let mut body = Vec::new();
    loop {
        let size_line = conn.read_line(deadline, 4096)?;
        let text = std::str::from_utf8(&size_line)
            .map_err(|_| io::Error::new(io::ErrorKind::InvalidData, "bad chunk size"))?;
        let size_text = text.split(';').next().unwrap_or("").trim();
        if size_text.is_empty() || !size_text.bytes().all(|byte| byte.is_ascii_hexdigit()) {
            return Err(io::Error::new(io::ErrorKind::InvalidData, "bad chunk size"));
        }
        let size = usize::from_str_radix(size_text, 16)
            .map_err(|_| io::Error::new(io::ErrorKind::InvalidData, "chunk size overflow"))?;
        if size == 0 {
            // Trailer headers end at the first empty line.
            loop {
                let trailer = conn.read_line(deadline, HEADER_LINE_LIMIT)?;
                if trailer.is_empty() {
                    return Ok(body);
                }
            }
        }
        let chunk = conn.read_exact_bytes(size, deadline)?;
        body.extend_from_slice(&chunk);
        let terminator = conn.read_line(deadline, 2)?;
        if !terminator.is_empty() {
            return Err(io::Error::new(io::ErrorKind::InvalidData, "missing chunk terminator"));
        }
    }
}

/// `name=value` using `application/x-www-form-urlencoded` (`+` for space, matching `URLSearchParams`).
pub fn append_form_field(body: &mut Vec<u8>, name: &str, value: &[u8]) {
    const HEX: &[u8; 16] = b"0123456789ABCDEF";
    body.extend_from_slice(name.as_bytes());
    body.push(b'=');
    for &byte in value {
        if byte == b' ' {
            body.push(b'+');
        } else if byte.is_ascii_alphanumeric()
            || matches!(byte, b'*' | b'-' | b'.' | b'_' | b'~')
        {
            body.push(byte);
        } else {
            body.extend_from_slice(&[
                b'%',
                HEX[usize::from(byte >> 4)],
                HEX[usize::from(byte & 15)],
            ]);
        }
    }
}

/// Standard base64 with padding, matching `base64` and Node's `Buffer.toString('base64')`.
pub fn base64_encode(input: &[u8]) -> String {
    const ALPHABET: &[u8; 64] =
        b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    let mut chunks = input.chunks_exact(3);
    for chunk in &mut chunks {
        let value = (u32::from(chunk[0]) << 16) | (u32::from(chunk[1]) << 8) | u32::from(chunk[2]);
        out.push(ALPHABET[((value >> 18) & 0x3f) as usize] as char);
        out.push(ALPHABET[((value >> 12) & 0x3f) as usize] as char);
        out.push(ALPHABET[((value >> 6) & 0x3f) as usize] as char);
        out.push(ALPHABET[(value & 0x3f) as usize] as char);
    }
    match chunks.remainder() {
        [first] => {
            let value = u32::from(*first) << 16;
            out.push(ALPHABET[((value >> 18) & 0x3f) as usize] as char);
            out.push(ALPHABET[((value >> 12) & 0x3f) as usize] as char);
            out.push('=');
            out.push('=');
        }
        [first, second] => {
            let value = (u32::from(*first) << 16) | (u32::from(*second) << 8);
            out.push(ALPHABET[((value >> 18) & 0x3f) as usize] as char);
            out.push(ALPHABET[((value >> 12) & 0x3f) as usize] as char);
            out.push(ALPHABET[((value >> 6) & 0x3f) as usize] as char);
            out.push('=');
        }
        _ => {}
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;
    use std::thread;

    #[test]
    fn encodes_spaces_as_plus_and_percent_encodes_plus() {
        let mut body = Vec::new();
        append_form_field(&mut body, "payload", b"{\"a\": \"hello world + *\"}");
        assert_eq!(
            String::from_utf8(body).unwrap(),
            "payload=%7B%22a%22%3A+%22hello+world+%2B+*%22%7D"
        );
    }

    #[test]
    fn spaced_large_payload_stays_within_request_limit() {
        let payload = "a ".repeat(400_000);
        let mut body = Vec::new();
        append_form_field(&mut body, "payload", payload.as_bytes());
        assert!(body.len() <= REQUEST_BYTE_LIMIT);
    }

    #[test]
    fn base64_matches_standard_vectors() {
        assert_eq!(base64_encode(b""), "");
        assert_eq!(base64_encode(b"f"), "Zg==");
        assert_eq!(base64_encode(b"fo"), "Zm8=");
        assert_eq!(base64_encode(b"foo"), "Zm9v");
        assert_eq!(base64_encode(b"hello world"), "aGVsbG8gd29ybGQ=");
    }

    fn serve_once(response: &'static [u8], _status_hint: &'static str) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port().to_string();
        thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut buffer = [0u8; 4096];
            let _ = stream.read(&mut buffer);
            let _ = stream.write_all(response);
            let _ = stream.flush();
        });
        port
    }

    #[test]
    fn reads_content_length_body_and_ignores_extra_connection_bytes() {
        let port = serve_once(
            b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\nX-A: b\r\n\r\n{}trailing",
            "ok",
        );
        let response = post(
            &port,
            "/hook/claude",
            "token",
            &[("Content-Type".into(), "application/json".into())],
            b"{}",
            Duration::from_millis(500),
            Duration::from_millis(1500),
        )
        .unwrap();
        assert_eq!(response.status, 200);
        assert_eq!(response.body, b"{}");
    }

    #[test]
    fn reads_chunked_body_with_trailers() {
        let port = serve_once(
            b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n\
              4\r\n{\"a\"\r\n3;ext=1\r\n:1}\r\n0\r\nX-Trailer: 1\r\n\r\n",
            "chunked",
        );
        let response = post(
            &port,
            "/hook/claude",
            "token",
            &[],
            b"",
            Duration::from_millis(500),
            Duration::from_millis(1500),
        )
        .unwrap();
        assert_eq!(response.status, 200);
        assert_eq!(response.body, b"{\"a\":1}");
    }

    #[test]
    fn reads_eof_delimited_body_and_empty_statuses() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port().to_string();
        thread::spawn(move || {
            for response in [
                &b"HTTP/1.1 200 OK\r\n\r\nhello"[..],
                &b"HTTP/1.1 204 No Content\r\nContent-Length: 99\r\n\r\n"[..],
                &b"HTTP/1.1 100 Continue\r\n\r\n"[..],
            ] {
                let (mut stream, _) = listener.accept().unwrap();
                let mut buffer = [0u8; 4096];
                let _ = stream.read(&mut buffer);
                let _ = stream.write_all(response);
            }
        });
        let first = post(
            &port,
            "/hook/x",
            "t",
            &[],
            b"",
            Duration::from_millis(500),
            Duration::from_millis(1500),
        )
        .unwrap();
        assert_eq!(first.body, b"hello");
        let second = post(
            &port,
            "/hook/x",
            "t",
            &[],
            b"",
            Duration::from_millis(500),
            Duration::from_millis(1500),
        )
        .unwrap();
        assert_eq!(second.status, 204);
        assert!(second.body.is_empty());
        let third = post(
            &port,
            "/hook/x",
            "t",
            &[],
            b"",
            Duration::from_millis(500),
            Duration::from_millis(1500),
        )
        .unwrap();
        assert_eq!(third.status, 100);
        assert!(third.body.is_empty());
    }

    #[test]
    fn rejects_bad_token_and_oversized_body() {
        assert!(post("1", "/", "bad\ntoken", &[], b"", Duration::from_millis(10), Duration::from_millis(10)).is_none());
        assert!(post(
            "1",
            "/",
            "token",
            &[],
            &vec![b'a'; REQUEST_BYTE_LIMIT + 1],
            Duration::from_millis(10),
            Duration::from_millis(10)
        )
        .is_none());
    }
}
