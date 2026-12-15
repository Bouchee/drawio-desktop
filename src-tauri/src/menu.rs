use tauri::{
    menu::{Menu, MenuEvent, MenuItem, SubmenuBuilder, WINDOW_SUBMENU_ID},
    AppHandle, Manager, Wry,
};

pub fn build(app: &AppHandle) -> tauri::Result<Menu<Wry>> {
    let action =
        |id: &str, label: &str, key: &str| MenuItem::with_id(app, id, label, true, Some(key));
    let app_menu = SubmenuBuilder::new(app, "draw.io Tauri")
        .about(None)
        .separator()
        .services()
        .separator()
        .hide()
        .hide_others()
        .show_all()
        .separator()
        .quit()
        .build()?;
    let file = SubmenuBuilder::new(app, "文件")
        .item(&action("new", "新建窗口", "Cmd+N")?)
        .item(&action("open", "打开…", "Cmd+O")?)
        .text("recentFiles", "最近打开…")
        .text("synchronize", "同步磁盘文件…")
        .text("recoverBackup", "恢复上一版…")
        .text("pdfAutosave", "PDF 自动保存设置…")
        .close_window_with_text("关闭窗口")
        .separator()
        .item(&action("save", "保存", "Cmd+S")?)
        .item(&action("saveAs", "另存为…", "Cmd+Shift+S")?)
        .separator()
        .text("exportPng", "导出 PNG…")
        .text("exportSvg", "导出 SVG…")
        .text("exportPdf", "导出 PDF…")
        .item(&action("print", "打印…", "Cmd+P")?)
        .build()?;
    let edit = SubmenuBuilder::new(app, "编辑")
        .item(&action("undo", "撤销", "Cmd+Z")?)
        .item(&action("redo", "重做", "Cmd+Shift+Z")?)
        .separator()
        .cut_with_text("剪切")
        .copy_with_text("复制")
        .paste_with_text("粘贴")
        .item(&action("selectAll", "全选", "Cmd+A")?)
        .build()?;
    let view = SubmenuBuilder::new(app, "显示")
        .item(&action("zoomIn", "放大", "Cmd+Equal")?)
        .item(&action("zoomOut", "缩小", "Cmd+Minus")?)
        .item(&action("resetView", "实际大小", "Cmd+0")?)
        .text("fitWindow", "适应窗口")
        .separator()
        .fullscreen_with_text("切换全屏")
        .build()?;
    let window = SubmenuBuilder::with_id(app, WINDOW_SUBMENU_ID, "窗口")
        .minimize_with_text("最小化")
        .maximize_with_text("缩放")
        .build()?;
    Menu::with_items(app, &[&app_menu, &file, &edit, &view, &window])
}

#[cfg(debug_assertions)]
static TEST_FOCUS: std::sync::Mutex<Option<String>> = std::sync::Mutex::new(None);

pub fn dispatch(app: &AppHandle, event: MenuEvent) {
    let focused = app
        .webview_windows()
        .into_values()
        .find(|w| w.is_focused().unwrap_or(false));
    #[cfg(debug_assertions)]
    let focused = focused.or_else(|| {
        TEST_FOCUS
            .lock()
            .unwrap()
            .take()
            .and_then(|id| app.get_webview_window(&id))
    });
    if let Some(window) = focused {
        let command = serde_json::json!(event.id().as_ref());
        if let Err(error) = window.eval(format!("window.desktopMenu?.({command})")) {
            eprintln!("Menu dispatch failed: {error}");
        }
    }
}

#[cfg(debug_assertions)]
#[tauri::command]
pub fn test_select_all(window: tauri::WebviewWindow) -> Result<(), String> {
    use objc2_app_kit::{NSApplication, NSEvent, NSEventModifierFlags, NSEventType};
    use objc2_foundation::{NSPoint, NSString};
    if std::env::var("DRAWIO_SMOKE_TEST").as_deref() != Ok("1") {
        return Err("Smoke tests only".into());
    }
    let app =
        NSApplication::sharedApplication(objc2::MainThreadMarker::new().ok_or("Not main thread")?);
    let menu = app.mainMenu().ok_or("Missing menu")?;
    let number = if let Some(key) = app.keyWindow() {
        if !window.is_focused().map_err(|e| e.to_string())? {
            return Err("Wrong focused window".into());
        }
        key.windowNumber()
    } else {
        // A locked session cannot grant key status. Supply only the missing focus, not the menu action.
        eprintln!("TEST simulated focus {}", window.label());
        *TEST_FOCUS.lock().unwrap() = Some(window.label().into());
        0
    };
    let key = NSString::from_str("a");
    let event=NSEvent::keyEventWithType_location_modifierFlags_timestamp_windowNumber_context_characters_charactersIgnoringModifiers_isARepeat_keyCode(
        NSEventType::KeyDown,NSPoint::default(),NSEventModifierFlags::Command,0.0,number,None,&key,&key,false,0).ok_or("No key event")?;
    if !menu.performKeyEquivalent(&event) {
        return Err("Missing Cmd+A".into());
    }
    Ok(())
}

// Smoke tests exchange data through a private AppKit pasteboard; never touch the user's clipboard.
#[cfg(debug_assertions)]
#[tauri::command]
pub fn test_clipboard(
    window: tauri::WebviewWindow,
    text: Option<String>,
) -> Result<String, String> {
    if std::env::var("DRAWIO_SMOKE_TEST").as_deref() != Ok("1") {
        return Err("Smoke tests only".into());
    }
    use objc2_app_kit::{NSPasteboard, NSPasteboardTypeString};
    use objc2_foundation::NSString;
    use std::sync::Mutex;
    static NAME: Mutex<Option<String>> = Mutex::new(None);
    let mut name = NAME.lock().unwrap();
    // SAFETY: AppKit exports a non-null, immutable NSString constant.
    let kind = unsafe { NSPasteboardTypeString };
    if let Some(text) = text {
        if name.is_some() || window.label() != "main" {
            return Err("Expected one source window".into());
        }
        let board = NSPasteboard::pasteboardWithUniqueName();
        board.clearContents();
        if !board.setString_forType(&NSString::from_str(&text), kind) {
            return Err("AppKit copy failed".into());
        }
        *name = Some(board.name().to_string());
        Ok(String::new())
    } else {
        if window.label() == "main" {
            return Err("Expected another window".into());
        }
        let id = name.take().ok_or("Copy before paste")?;
        let board = NSPasteboard::pasteboardWithName(&NSString::from_str(&id));
        let result = board.stringForType(kind).map(|value| value.to_string());
        // SAFETY: This private NSPasteboard is no longer needed by either test window.
        unsafe {
            let _: () = objc2::msg_send![&*board, releaseGlobally];
        }
        result.ok_or_else(|| "AppKit paste failed".into())
    }
}
