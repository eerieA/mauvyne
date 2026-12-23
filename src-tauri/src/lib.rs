mod navigation;
mod vault;
mod vault_path;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  tauri::Builder::default()
    .plugin(tauri_plugin_fs::init())
    .plugin(tauri_plugin_dialog::init())
    // Its own click handler would open some links a second time
    .plugin(tauri_plugin_opener::Builder::new().open_js_links_on_click(false).build())
    .plugin(navigation::stay_on_app())
    .invoke_handler(tauri::generate_handler![
      vault::trash_vault_item,
      vault::count_files,
      vault_path::saved_vault_path,
      vault_path::pick_vault_path,
      vault_path::remember_vault_path,
    ])
    .setup(|app| {
      if cfg!(debug_assertions) {
        app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build(),
        )?;
      }
      Ok(())
    })
    .run(tauri::generate_context!())
    .expect("error while running tauri application");
}
