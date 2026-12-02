use base64::{engine::general_purpose::STANDARD, Engine};
use reqwest::{Client, StatusCode};
use serde::{Deserialize, Serialize};
use std::time::Duration;
use super::credentials;

const ENDPOINT: &str = "https://api.openai.com/v1/images/generations";
const MODEL: &str = "gpt-image-2.5-flare";
const MAX_PNG: usize = 12 * 1024 * 1024;

#[derive(Deserialize, Serialize)]
pub struct GenerateOptions {
    prompt: String,
    size: String,
    quality: String,
    moderation: String,
}

impl GenerateOptions {
    fn dimensions(&self) -> Result<(u32, u32), &'static str> {
        if self.prompt.trim().is_empty() || self.prompt.chars().count() > 32000
            || !matches!(self.quality.as_str(), "low" | "medium" | "high")
            || !matches!(self.moderation.as_str(), "auto" | "low") {
            return Err("invalid-request");
        }
        match self.size.as_str() {
            "1024x1024" => Ok((1024, 1024)),
            "1536x1024" => Ok((1536, 1024)),
            "1024x1536" => Ok((1024, 1536)),
            _ => Err("invalid-request"),
        }
    }
}

#[derive(Serialize)]
struct ImageRequest<'a> {
    model: &'static str,
    output_format: &'static str,
    n: u8,
    #[serde(flatten)]
    options: &'a GenerateOptions,
}

#[derive(Deserialize)]
struct ImageResponse { data: Vec<ImageItem> }
#[derive(Deserialize)]
struct ImageItem { b64_json: String }

fn image_bytes(body: &[u8], dimensions: (u32, u32)) -> Result<Vec<u8>, &'static str> {
    let result: ImageResponse = serde_json::from_slice(body).map_err(|_| "invalid-image")?;
    let [image] = result.data.as_slice() else { return Err("invalid-image") };
    if image.b64_json.len() > MAX_PNG.div_ceil(3) * 4 { return Err("invalid-image"); }
    let png = STANDARD.decode(&image.b64_json).map_err(|_| "invalid-image")?;
    // Bound the decoder's pixel allocation before the WebView sees the file.
    // The WebView fully decodes it before caching or touching the layer tree.
    if png.len() < 33 || png.len() > MAX_PNG || !png.starts_with(b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR")
        || png[16..20] != dimensions.0.to_be_bytes() || png[20..24] != dimensions.1.to_be_bytes() {
        return Err("invalid-image");
    }
    Ok(png)
}

fn api_error(status: StatusCode, body: &[u8]) -> &'static str {
    let json: serde_json::Value = serde_json::from_slice(body).unwrap_or_default();
    match json.pointer("/error/code").and_then(|v| v.as_str()) {
        Some("moderation_blocked" | "content_policy_violation" | "image_generation_user_error_content_policy_violation") => "moderated",
        Some("insufficient_quota" | "billing_hard_limit_reached") => "quota",
        _ => match status.as_u16() {
            401 => "authentication",
            403 | 404 => "access",
            429 => "rate-limit",
            400 | 422 => "invalid-request",
            _ => "provider-error",
        }
    }
}

fn network_error(err: reqwest::Error) -> &'static str {
    if err.is_timeout() { "timeout" } else { "network" }
}

async fn request(client: &Client, endpoint: &str, key: &str, opts: &GenerateOptions) -> Result<Vec<u8>, &'static str> {
    let dimensions = opts.dimensions()?;
    let request = ImageRequest { model: MODEL, output_format: "png", n: 1, options: opts };
    let mut response = client.post(endpoint).bearer_auth(key).json(&request).send().await.map_err(network_error)?;
    let status = response.status();
    let limit = if status.is_success() { MAX_PNG.div_ceil(3) * 4 + 65536 } else { 65536 };
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(network_error)? {
        if chunk.len() > limit - body.len() {
            return Err(if status.is_success() { "invalid-image" } else { api_error(status, &[]) });
        }
        body.extend_from_slice(&chunk);
    }
    if !status.is_success() { return Err(api_error(status, &body)); }
    image_bytes(&body, dimensions)
}

fn client_builder() -> reqwest::ClientBuilder {
    Client::builder()
        .redirect(reqwest::redirect::Policy::none()).retry(reqwest::retry::never())
        .connect_timeout(Duration::from_secs(15)).timeout(Duration::from_secs(240))
}

pub async fn generate(opts: GenerateOptions) -> Result<Vec<u8>, &'static str> {
    let key = credentials::read(credentials::TARGET)?.ok_or("missing-key")?;
    let client = client_builder().https_only(true).build().map_err(network_error)?;
    request(&client, ENDPOINT, &key, &opts).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{BufRead, BufReader, Read, Write};
    use std::net::TcpListener;

    fn options() -> GenerateOptions {
        GenerateOptions { prompt: "Ink on paper".into(), size: "1024x1024".into(), quality: "low".into(), moderation: "auto".into() }
    }

    fn fixture_png() -> Vec<u8> {
        let mut data = Vec::new();
        let mut encoder = png::Encoder::new(&mut data, 1024, 1024);
        encoder.set_color(png::ColorType::Grayscale);
        encoder.write_header().unwrap().write_image_data(&vec![81; 1024 * 1024]).unwrap();
        data
    }

    #[tokio::test]
    async fn images_http_contract_sends_one_prompt_and_returns_the_png() {
        let png = fixture_png();
        let response = serde_json::json!({"data":[{"b64_json":STANDARD.encode(&png)}]}).to_string();
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let url = format!("http://{}/v1/images/generations", listener.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            socket.set_read_timeout(Some(Duration::from_secs(10))).unwrap();
            let mut reader = BufReader::new(&socket);
            let mut header = String::new();
            loop {
                let mut line = String::new();
                assert!(reader.read_line(&mut line).unwrap() > 0);
                if line == "\r\n" { break; }
                header.push_str(&line.to_ascii_lowercase());
            }
            assert!(header.starts_with("post /v1/images/generations http/1.1"));
            assert!(header.contains("authorization: bearer fixture-key\r\n"));
            let length = header.lines().find_map(|l| l.strip_prefix("content-length: ")).unwrap().parse().unwrap();
            let mut bytes = vec![0; length];
            reader.read_exact(&mut bytes).unwrap();
            let payload: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
            assert_eq!(payload, serde_json::json!({
                "model":"gpt-image-2.5-flare", "n":1, "output_format":"png", "prompt":"Ink on paper",
                "size":"1024x1024", "quality":"low", "moderation":"auto"
            }));
            write!(socket, "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nContent-Type: application/json\r\nConnection: close\r\n\r\n{}", response.len(), response).unwrap();
        });
        let client = client_builder().no_proxy().build().unwrap();
        let result = request(&client, &url, "fixture-key", &options()).await;
        server.join().unwrap();
        assert_eq!(result.unwrap(), png);
    }

    #[test]
    fn rejects_unsupported_requests_and_invalid_provider_images() {
        for (field, value) in [("prompt", " "), ("size", "8192x8192"), ("moderation", "off"), ("quality", "invalid")] {
            let mut opts = serde_json::to_value(options()).unwrap();
            opts[field] = value.into();
            assert_eq!(serde_json::from_value::<GenerateOptions>(opts).unwrap().dimensions(), Err("invalid-request"));
        }
        let valid = STANDARD.encode(fixture_png());
        for response in [
            serde_json::json!({"data":[]}), serde_json::json!({"data":[{"url":"https://example.invalid/"}]}),
            serde_json::json!({"data":[{"b64_json":"%%"}]}), serde_json::json!({"data":[{"b64_json":STANDARD.encode(b"text")}]}),
            serde_json::json!({"data":[{"b64_json":valid},{"b64_json":valid}]}),
        ] {
            assert_eq!(image_bytes(&serde_json::to_vec(&response).unwrap(), (1024,1024)), Err("invalid-image"));
        }
        let response = serde_json::to_vec(&serde_json::json!({"data":[{"b64_json":valid}]})).unwrap();
        assert_eq!(image_bytes(&response, (1536,1024)), Err("invalid-image"));
    }

    #[test]
    fn errors_only_expose_known_codes() {
        for (status, code, expected) in [
            (400,"moderation_blocked","moderated"), (429,"insufficient_quota","quota"), (429,"anything","rate-limit"),
            (401,"invalid_api_key","authentication"), (403,"","access"), (500,"","provider-error"), (302,"","provider-error")
        ] {
            let body = serde_json::to_vec(&serde_json::json!({"error":{"code":code,"message":"private request content"}})).unwrap();
            assert_eq!(api_error(StatusCode::from_u16(status).unwrap(), &body), expected);
        }
    }
}
