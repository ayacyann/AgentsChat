#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(all(windows, not(test)))]
mod acp_job;
mod agents;
mod collaboration;
mod generation;
mod live;
mod pictures;
mod rooms_store;
mod routes;
mod inference_usage;
mod workbuddy;

// Keep both desktop stores inside the selected WebView profile during
// isolated runs. A relative override must never write into the open project.
fn profile_dir() -> Result<std::path::PathBuf, String> {
    std::env::var_os("WEBVIEW2_USER_DATA_FOLDER")
        .map(std::path::PathBuf::from)
        .filter(|path| path.is_absolute())
        .or_else(dirs::data_local_dir)
        .map(|dir| dir.join("AgentsChat"))
        .ok_or_else(|| "无法定位应用数据目录".into())
}

fn main() {
    workbuddy::run();
}
