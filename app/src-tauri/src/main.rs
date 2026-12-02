#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use tauri::{webview::NewWindowResponse, WebviewWindowBuilder};
use tauri_plugin_opener::OpenerExt;
mod files;
mod ai;

fn is_app_url(url: &tauri::Url, development: bool) -> bool {
    matches!((url.scheme(), url.host_str(), url.port()),
        ("https", Some("tauri.localhost"), None) |
        ("tauri", Some("localhost"), None))
        || (development && url.origin().ascii_serialization() == "http://127.0.0.1:4323")
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(files::FileGrants::default())
        .manage(ai::ImageJobs::default())
        .invoke_handler(tauri::generate_handler![
            files::desktop_pick_file, files::desktop_read_file,
            files::desktop_file_status, files::desktop_write_file,
            ai::ai_key_status, ai::ai_set_key, ai::ai_forget_key,
            ai::ai_prepare, ai::ai_generate, ai::ai_cancel,
        ])
        .setup(|app| {
            let handle = app.handle().clone();
            WebviewWindowBuilder::from_config(app, &app.config().app.windows[0])?
                .on_navigation(|url| is_app_url(url, cfg!(debug_assertions)))
                .on_new_window(move |url, _| {
                    // User-clicked help/license links open in the system browser. They
                    // never replace the painting window or inherit its native powers.
                    if matches!(url.scheme(), "https" | "http") && !is_app_url(&url, true) {
                        if let Err(error) = handle.opener().open_url(url.as_str(), None::<&str>) {
                            eprintln!("[inksoul] Could not open help link: {error}");
                        }
                    }
                    NewWindowResponse::Deny
                })
                .build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("InkSoul desktop could not start");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn navigation_stays_in_the_app() {
        for url in ["https://tauri.localhost/", "https://tauri.localhost/index.html#help/inksoul", "tauri://localhost/index.html"] {
            assert!(is_app_url(&url.parse().unwrap(), false), "{url}");
        }
        for url in ["https://example.com/", "https://tauri.localhost.example.com/", "https://tauri.localhost:4323/", "file:///C:/test.html", "http://127.0.0.1:4323/"] {
            assert!(!is_app_url(&url.parse().unwrap(), false), "{url}");
        }
        assert!(is_app_url(&"http://127.0.0.1:4323/".parse().unwrap(), true));
        assert!(!is_app_url(&"http://127.0.0.1:4324/".parse().unwrap(), true));
    }
}
