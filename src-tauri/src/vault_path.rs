//! Which folder is the vault: picking it, remembering it, and letting the webview reach it.
//!
//! The fs capability allows no paths, so the webview can reach only what is allowed here. No
//! command allows a path the webview names: that would let a script in it reach any file.

use std::{
  fs, io,
  path::{Component, Path, PathBuf},
};
use serde_json::{json, Map, Value};
use tauri::Manager;
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_fs::FsExt;

const PREFS_FILE: &str = "mauvyne-prefs.json";
const VAULT_KEY: &str = "vaultPath";
// Must match CACHE_FOLDER in `src/lib/storage-tauri.ts`
const CACHE_FOLDER: &str = ".mauvyne";

/// The vault from an earlier launch, now allowed, or None if there is none yet.
#[tauri::command(async)]
pub fn saved_vault_path(app: tauri::AppHandle) -> Result<Option<PathBuf>, String> {
  let saved = read_vault_path(&prefs_path(&app)?)?;
  if let Some(vault) = &saved {
    allow_vault(&app, vault)?;
  }
  Ok(saved)
}

/// Asks the user for a vault folder and allows it. None when the user cancels.
#[tauri::command(async)]
pub fn pick_vault_path(window: tauri::Window) -> Result<Option<PathBuf>, String> {
  let dialog = window.dialog().file().set_title("Choose your Mauvyne vault folder");
  #[cfg(any(windows, target_os = "macos"))]
  let dialog = dialog.set_parent(&window);
  let Some(picked) = dialog.blocking_pick_folder() else {
    return Ok(None);
  };
  let vault = picked.simplified().into_path().map_err(|e| e.to_string())?;
  allow_vault(window.app_handle(), &vault)?;
  Ok(Some(vault))
}

/// Saves the vault for the next launch. Refuses a folder the webview can't already reach,
/// because the next launch allows whatever is saved.
#[tauri::command(async)]
pub fn remember_vault_path(app: tauri::AppHandle, path: PathBuf) -> Result<(), String> {
  let scope = app.fs_scope();
  check_reachable(&path, |p| scope.is_allowed(p))?;
  write_vault_path(&prefs_path(&app)?, &path).map_err(|e| e.to_string())
}

fn prefs_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
  let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
  Ok(dir.join(PREFS_FILE))
}

/// The cache folder is allowed by name because on macOS and Linux allowing a folder leaves out
/// what is in it under a name that starts with a dot. The fs plugin's `requireLiteralLeadingDot`
/// setting doesn't change that for folders allowed at runtime.
fn allow_vault(app: &tauri::AppHandle, vault: &Path) -> Result<(), String> {
  let scope = app.fs_scope();
  scope.allow_directory(vault, true).map_err(|e| e.to_string())?;
  scope.allow_directory(vault.join(CACHE_FOLDER), true).map_err(|e| e.to_string())
}

fn check_reachable(path: &Path, is_allowed: impl Fn(&Path) -> bool) -> Result<(), String> {
  // The scope compares a path that doesn't exist as it is written, `..` included
  let climbs = path.components().any(|c| c == Component::ParentDir);
  if !climbs && is_allowed(path) {
    Ok(())
  } else {
    Err(format!("{} was not chosen as a vault", path.display()))
  }
}

/// None only if no vault was ever saved. Anything unreadable is an error, so it isn't taken for
/// a first launch.
fn read_vault_path(file: &Path) -> Result<Option<PathBuf>, String> {
  let unreadable = |why: String| format!("the saved vault path in {} can't be read: {why}", file.display());
  let text = match fs::read_to_string(file) {
    Ok(text) => text,
    Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
    Err(e) => return Err(unreadable(e.to_string())),
  };
  let prefs: Map<String, Value> = serde_json::from_str(&text).map_err(|e| unreadable(e.to_string()))?;
  match prefs.get(VAULT_KEY) {
    None => Ok(None),
    Some(Value::String(path)) => Ok(Some(PathBuf::from(path))),
    Some(_) => Err(unreadable(format!("{VAULT_KEY} is not text"))),
  }
}

fn write_vault_path(file: &Path, vault: &Path) -> io::Result<()> {
  if let Some(dir) = file.parent() {
    fs::create_dir_all(dir)?;
  }
  fs::write(file, json!({ VAULT_KEY: vault }).to_string())
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn remembers_only_folders_the_webview_can_reach() {
    let vault = Path::new("/home/me/vault");
    let check = |p: &str| check_reachable(Path::new(p), |p| p.starts_with(vault));

    assert!(check("/home/me/vault").is_ok());
    assert!(check("/home/me").is_err());
    assert!(check("/etc").is_err());
    assert!(check("/home/me/vault/missing/../../..").is_err());
  }

  #[test]
  fn tells_a_missing_vault_path_from_an_unreadable_one() {
    let dir = std::env::temp_dir().join(format!("mauvyne-prefs-{}", std::process::id()));
    let file = dir.join("nested").join(PREFS_FILE);
    let vault = Path::new("/home/me/vault");

    let missing = read_vault_path(&file);
    write_vault_path(&file, vault).unwrap();
    let written = read_vault_path(&file);
    let mut read = |text: &str| {
      fs::write(&file, text).unwrap();
      read_vault_path(&file)
    };
    let without_key = read("{}");
    let bad = ["", "{\"vaultPath\": \"/ho", "[]", "{\"vaultPath\": 1}"].map(&mut read);
    fs::remove_dir_all(&dir).unwrap();

    assert_eq!(missing, Ok(None));
    assert_eq!(written, Ok(Some(vault.to_path_buf())));
    assert_eq!(without_key, Ok(None));
    assert!(bad.iter().all(Result::is_err), "{bad:?}");
  }
}
