mod sidecar;

use std::process::Child;
use std::sync::Mutex;
use std::thread;

use tauri::menu::{Menu, MenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Emitter, Manager, RunEvent, Url, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_global_shortcut::ShortcutState;

const MAIN: &str = "main";
/// One global hotkey: shows the window and drives push-to-talk in the web UI.
const HOTKEY: &str = "CommandOrControl+Shift+Space";
/// Event the web UI listens to: payload `{ "state": "pressed" | "released" }`.
const HOTKEY_EVENT: &str = "app:push-to-talk";

/// The server child, killed when the app exits.
struct Server(Mutex<Option<Child>>);

fn show_main(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(MAIN) {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

fn stop_server(app: &AppHandle) {
    if let Some(state) = app.try_state::<Server>() {
        if let Some(mut child) = state.0.lock().unwrap().take() {
            sidecar::stop(&mut child);
        }
    }
}

fn start_server(app: AppHandle) {
    thread::spawn(move || {
        // shortcut: the child is stored only once it is ready, so quitting during
        // the wait can leave it running; split spawn and wait if that matters.
        let token = sidecar::new_token();
        let result = sidecar::start(&token);
        let Some(window) = app.get_webview_window(MAIN) else { return };
        match result {
            Ok((child, port)) => {
                *app.state::<Server>().0.lock().unwrap() = Some(child);
                let url = format!("http://127.0.0.1:{port}/?token={token}");
                match Url::parse(&url) {
                    Ok(url) => {
                        let _ = window.navigate(url);
                    }
                    Err(e) => eprintln!("[shell] bad server URL: {e}"),
                }
            }
            Err(message) => {
                eprintln!("[shell] {message}");
                let quoted = format!("{message:?}"); // a JS-safe string literal for plain text
                let _ = window.eval(format!("window.__showError && window.__showError({quoted})"));
            }
        }
    });
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let shortcuts = tauri_plugin_global_shortcut::Builder::new()
        .with_shortcuts([HOTKEY])
        .expect("the hotkey string parses")
        .with_handler(|app, _shortcut, event| {
            let state = match event.state() {
                ShortcutState::Pressed => {
                    show_main(app);
                    "pressed"
                }
                ShortcutState::Released => "released",
            };
            let _ = app.emit_to(MAIN, HOTKEY_EVENT, serde_json::json!({ "state": state }));
        })
        .build();

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(shortcuts)
        .manage(Server(Mutex::new(None)))
        .setup(|app| {
            // The splash page shows until the server prints its ready line.
            WebviewWindowBuilder::new(app, MAIN, WebviewUrl::App("index.html".into()))
                .title("polly-kit")
                .inner_size(1200.0, 800.0)
                .min_inner_size(640.0, 480.0)
                .build()?;

            let show = MenuItem::with_id(app, "show", "Show", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&show, &quit])?;
            let mut tray = TrayIconBuilder::with_id("tray")
                .tooltip("polly-kit")
                .menu(&menu)
                .show_menu_on_left_click(true)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "show" => show_main(app),
                    "quit" => app.exit(0),
                    _ => {}
                });
            if let Some(icon) = app.default_window_icon() {
                tray = tray.icon(icon.clone());
            }
            tray.build(app)?;

            start_server(app.handle().clone());
            Ok(())
        })
        .on_window_event(|window, event| {
            // Closing the window keeps the app in the tray; Quit in the tray ends it.
            if let WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == MAIN {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("the Tauri app builds");

    app.run(|app, event| match event {
        RunEvent::Exit => stop_server(app),
        #[cfg(target_os = "macos")]
        RunEvent::Reopen { .. } => show_main(app),
        _ => {}
    });
}
