//! Commands for what the fs plugin can't do with a vault: move an item to the OS trash, and
//! look into folders whose name starts with a dot, which it refuses to open on macOS and Linux.

use std::{
  collections::HashSet,
  io,
  path::{Component, Path, PathBuf},
};
use tauri_plugin_fs::FsExt;

/// Moves a note or folder to the OS trash. Fails, leaving it in place, when it can't go there.
#[tauri::command(async)]
pub fn trash_vault_item(app: tauri::AppHandle, path: PathBuf) -> Result<(), String> {
  let scope = app.fs_scope();
  check_inside_vault(&path, |p| scope.is_allowed(p))?;
  // On Windows this refuses an item the Recycle Bin can't take. The shell's usual delete call,
  // which other libraries use, removes such an item permanently.
  trash::delete(&path).map_err(|e| match e {
    trash::Error::Os { description, .. } | trash::Error::Unknown { description } => description,
    other => other.to_string(),
  })
}

/// How many files are in the folder at `path`, at any depth, apart from those in `except`.
#[tauri::command(async)]
pub fn count_files(
  app: tauri::AppHandle,
  path: PathBuf,
  except: HashSet<PathBuf>,
) -> Result<u32, String> {
  let scope = app.fs_scope();
  check_inside_vault(&path, |p| scope.is_allowed(p))?;
  count_files_in(&path, &except).map_err(|e| e.to_string())
}

/// The scope allows a vault and everything in it. The vault itself is refused, because its parent
/// is outside the scope, unless it is inside another vault opened since launch: those stay allowed.
fn check_inside_vault(path: &Path, is_allowed: impl Fn(&Path) -> bool) -> Result<(), String> {
  let climbs = path.components().any(|c| c == Component::ParentDir);
  let inside = !climbs && is_allowed(path) && path.parent().is_some_and(is_allowed);
  if inside {
    Ok(())
  } else {
    Err(format!("{} is not inside the vault", path.display()))
  }
}

/// A link counts as one file and is not followed.
fn count_files_in(dir: &Path, except: &HashSet<PathBuf>) -> io::Result<u32> {
  let mut count = 0;
  for entry in std::fs::read_dir(dir)? {
    let entry = entry?;
    if entry.file_type()?.is_dir() {
      count += count_files_in(&entry.path(), except)?;
    } else if !except.contains(&entry.path()) {
      count += 1;
    }
  }
  Ok(count)
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn accepts_only_items_inside_the_vault() {
    let vault = Path::new("/home/me/vault");
    let check = |p: &str| check_inside_vault(Path::new(p), |p| p.starts_with(vault));

    assert!(check("/home/me/vault/note.md").is_ok());
    assert!(check("/home/me/vault/a/b").is_ok());
    assert!(check("/home/me/vault").is_err());
    assert!(check("/home/me/vault/").is_err());
    assert!(check("/home/me/other.md").is_err());
    assert!(check("/home/me/vault/../other.md").is_err());
    assert!(check("/home/me/vault/a/..").is_err());
  }

  #[test]
  fn counts_nested_and_hidden_files_but_not_the_excepted_ones() {
    let dir = std::env::temp_dir().join(format!("mauvyne-count-{}", std::process::id()));
    std::fs::create_dir_all(dir.join("sub/.git")).unwrap();
    std::fs::create_dir_all(dir.join("empty")).unwrap();
    for file in ["note.md", "photo.png", "sub/deep.md", "sub/.git/config"] {
      std::fs::write(dir.join(file), "").unwrap();
    }
    // The webview joins paths with '/', whatever the OS
    let shown = ["note.md", "sub/deep.md"].map(|f| PathBuf::from(format!("{}/{f}", dir.display())));

    let counts = (
      count_files_in(&dir, &HashSet::new()).unwrap(),
      count_files_in(&dir, &HashSet::from(shown)).unwrap(),
    );
    std::fs::remove_dir_all(&dir).unwrap();

    assert_eq!(counts, (4, 2));
  }
}
