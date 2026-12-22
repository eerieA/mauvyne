mod vault;

use tauri_plugin_fs::FsExt;
use tauri_plugin_store::StoreExt;

// Must match STORE_FILE and VAULT_KEY in `src/lib/storage-tauri.ts`.
const PREFS_FILE: &str = "lichra-prefs.json";
const VAULT_KEY: &str = "vaultPath";

// The fs capability allows no paths, so the webview can reach only the vault. A folder
// picked in the dialog is allowed by the dialog itself; this allows the vault saved by
// an earlier launch. Done here rather than in a command, because a command the webview
// can call would let a script in the webview allow any path it likes.
fn allow_saved_vault(app: &tauri::App) -> Result<(), Box<dyn std::error::Error>> {
  let prefs = app.store(PREFS_FILE)?;
  if let Some(vault) = prefs.get(VAULT_KEY).and_then(|v| v.as_str().map(String::from)) {
    app.fs_scope().allow_directory(vault, true)?;
  }
  Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  tauri::Builder::default()
    .plugin(tauri_plugin_fs::init())
    .plugin(tauri_plugin_dialog::init())
    .plugin(tauri_plugin_store::Builder::default().build())
    .invoke_handler(tauri::generate_handler![vault::trash_vault_item, vault::count_files])
    .setup(|app| {
      if cfg!(debug_assertions) {
        app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build(),
        )?;
      }
      allow_saved_vault(app)?;
      Ok(())
    })
    .run(tauri::generate_context!())
    .expect("error while running tauri application");
}
