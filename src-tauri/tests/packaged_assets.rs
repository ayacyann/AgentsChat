//! Run with production protocol enabled, even when using Cargo's test profile.
//! This catches release binaries that still depend on the Vite dev server.
#[test]
#[ignore = "production packaging check: npm run test:desktop-assets"]
fn packaged_desktop_embeds_entry_and_referenced_assets() {
    assert!(!tauri::is_dev(), "发布程序仍使用开发服务器；构建时必须启用 custom-protocol");
    let context: tauri::Context<tauri::Wry> = tauri::generate_context!();
    let html = context.assets().get(&"index.html".into()).expect("发布程序未内嵌 index.html");
    let html = std::str::from_utf8(&html).expect("入口页面不是 UTF-8");
    assert!(!html.contains("localhost:1420") && !html.contains("/@vite/client"), "发布入口引用了开发服务器");
    let mut count = 0;
    for token in html.split('"') {
        if token.starts_with("/assets/") && (token.ends_with(".js") || token.ends_with(".css")) {
            assert!(context.assets().get(&token[1..].into()).is_some(), "发布程序缺少入口资源：{token}");
            count += 1;
        }
    }
    assert!(count >= 2, "入口未包含预期的 JS/CSS 发布资源");

    // A dynamic import (e.g. the large-file editor) isn't listed in index.html.
    // Verify all production JS and CSS chunks against the actual embedded assets.
    let assets = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../dist/assets");
    for entry in std::fs::read_dir(assets).expect("找不到前端构建资源目录") {
        let path = entry.unwrap().path();
        if !matches!(path.extension().and_then(|ext| ext.to_str()), Some("js" | "css")) {
            continue;
        }
        let key = format!("assets/{}", path.file_name().unwrap().to_string_lossy());
        let asset = context.assets().get(&key.as_str().into())
            .unwrap_or_else(|| panic!("发布程序缺少运行时资源：{key}"));
        assert!(!asset.is_empty(), "内嵌资源为空：{key}");
    }
}
