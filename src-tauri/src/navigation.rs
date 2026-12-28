//! Keeps the window on Mauvyne. A page that replaced it would drop unsaved text.

use tauri::{
  plugin::{Builder, TauriPlugin},
  Manager, Url, Wry,
};

#[cfg(windows)]
const APP_URL: &str = "http://tauri.localhost";
#[cfg(not(windows))]
const APP_URL: &str = "tauri://localhost";

/// Refuses to load anything but Mauvyne in its window. The preview opens web links in the browser,
/// so this only stops what gets past it. New windows need no rule: Tauri opens none by default.
pub fn stay_on_app() -> TauriPlugin<Wry> {
  Builder::new("stay-on-app")
    .on_navigation(|webview, url| {
      let dev_url = webview.config().build.dev_url.clone().filter(|_| tauri::is_dev());
      let app_url = dev_url.unwrap_or_else(|| Url::parse(APP_URL).expect("APP_URL is valid"));
      is_same_site(url, &app_url)
    })
    .build()
}

// Not `Url::origin`, which never matches for a scheme of Tauri's own
fn is_same_site(a: &Url, b: &Url) -> bool {
  let site = |url: &Url| (url.scheme().to_owned(), url.host_str().map(str::to_owned), url.port_or_known_default());
  site(a) == site(b)
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn tells_mauvyne_from_other_sites() {
    let same = |a: &str, b: &str| is_same_site(&Url::parse(a).unwrap(), &Url::parse(b).unwrap());

    assert!(same("http://tauri.localhost/index.html#a", "http://tauri.localhost"));
    assert!(same("tauri://localhost/", "tauri://localhost"));
    assert!(same("http://localhost:3001/", "http://localhost:3001"));
    assert!(!same("https://example.com/", "http://tauri.localhost"));
    assert!(!same("http://tauri.localhost.example.com/", "http://tauri.localhost"));
    assert!(!same("http://localhost:8080/", "http://localhost:3001"));
    assert!(!same("file:///C:/notes/a.html", "http://tauri.localhost"));
    assert!(!same("about:blank", "tauri://localhost"));
  }
}
