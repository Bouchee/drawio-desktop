use objc2::MainThreadMarker;
use objc2_app_kit::NSFontManager;
use tauri::WebviewWindow;

#[tauri::command]
pub fn local_fonts() -> Result<Vec<String>, String> {
    let main = MainThreadMarker::new().ok_or("AppKit requires the main thread")?;
    let families = NSFontManager::sharedFontManager(main).availableFontFamilies();
    Ok((0..families.count())
        .map(|i| families.objectAtIndex(i).to_string())
        .collect())
}

#[tauri::command]
pub fn print_preview(window: WebviewWindow) -> Result<(), String> {
    window.print().map_err(|error| error.to_string())
}
