mod drafts;
mod trackpad;

use std::path::PathBuf;
use tauri::{AppHandle, Manager, RunEvent, WindowEvent};

/// 前端收到这个事件后把未保存的改动写盘，然后调用 `quit_app`。
/// 只有 macOS 的 Cmd+Q 菜单项走这条路；其他平台关窗由前端的 onCloseRequested 保存。
#[cfg(target_os = "macos")]
const FLUSH_BEFORE_QUIT: &str = "flush-before-quit";
/// 前端没在这个时间内响应（比如页面卡死）就直接退出，免得应用关不掉。
#[cfg(target_os = "macos")]
const QUIT_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(3);

fn drafts_dir(app: &AppHandle) -> PathBuf {
    if let Some(dir) = std::env::var_os("RESEARCH_DRAFT_DIR") {
        return PathBuf::from(dir);
    }
    app.path()
        .document_dir()
        .or_else(|_| app.path().home_dir())
        .expect("找不到文稿目录")
        .join("ResearchDrafts")
}

#[cfg(target_os = "macos")]
fn request_quit(app: &AppHandle) {
    use tauri::Emitter;

    if app.emit(FLUSH_BEFORE_QUIT, ()).is_err() {
        app.exit(0);
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(QUIT_TIMEOUT);
        app.exit(0);
    });
}

#[tauri::command]
fn quit_app(app: AppHandle) {
    app.exit(0);
}

/// macOS 自带菜单里的「退出」(Cmd+Q) 会直接调用 `terminate:` 结束进程，
/// 前端来不及保存。这里把它换成自定义菜单项，先通知前端写盘再退出。
#[cfg(target_os = "macos")]
fn install_menu(app: &AppHandle) -> tauri::Result<()> {
    use tauri::menu::{Menu, MenuItem, MenuItemKind};

    const QUIT_ID: &str = "quit";
    let menu = Menu::default(app)?;
    if let Some(MenuItemKind::Submenu(app_menu)) = menu.items()?.into_iter().next() {
        if let Some(quit) = app_menu.items()?.last() {
            app_menu.remove(quit)?;
        }
        let label = format!("Quit {}", app.package_info().name);
        app_menu.append(&MenuItem::with_id(app, QUIT_ID, label, true, Some("CmdOrCtrl+Q"))?)?;
    }
    app.set_menu(menu)?;
    app.on_menu_event(|app, event| {
        if event.id() == QUIT_ID {
            request_quit(app);
        }
    });
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let handle = app.handle();
            app.manage(drafts::DraftStore::new(drafts_dir(handle)));
            #[cfg(target_os = "macos")]
            install_menu(handle)?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            drafts::drafts_dir,
            drafts::list_drafts,
            drafts::read_draft,
            drafts::write_draft,
            drafts::draft_path,
            trackpad::trackpad_start,
            trackpad::trackpad_stop,
            trackpad::lock_cursor,
            quit_app,
        ])
        // 手写模式会冻结系统光标；窗口失焦时无论前端状态如何都先解冻，避免光标卡死
        .on_window_event(|_window, event| {
            if let WindowEvent::Focused(false) = event {
                trackpad::release();
            }
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|_app, event| {
            if let RunEvent::Exit = event {
                trackpad::release();
            }
        });
}
