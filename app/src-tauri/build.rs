fn main() {
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            "desktop_pick_file", "desktop_read_file", "desktop_file_status", "desktop_write_file",
            "ai_key_status", "ai_set_key", "ai_forget_key", "ai_prepare", "ai_generate", "ai_cancel",
        ]),
    )).expect("InkSoul capability build failed");
}
