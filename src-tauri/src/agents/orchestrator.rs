//! The native agy CLI owns the two roles and both effort choices. The catalog
//! represents that mode with one stable ID, never a model to pass to agy.
use super::discovery::Choice;
use crate::routes::Route;
use std::{fs, path::Path};

pub(super) const ID: &str = "@orchestrator";
const TITLE: &str = "编排模式（Orchestrator）";

pub(super) fn canonical_model(model: &str) -> Option<&'static str> {
    match model.to_ascii_lowercase().as_str() {
        "gemini-pro-orchestrator-neon" | "orchestrator (neon)" => {
            Some("gemini-pro-orchestrator-neon")
        }
        "gemini-pro-orchestrator" | "orchestrator (carbon)" => Some("gemini-pro-orchestrator"),
        _ => None,
    }
}

pub(super) fn selector(model: &str) -> bool {
    ID.eq_ignore_ascii_case(model) || canonical_model(model).is_some()
}

pub(super) fn native(route: &Route) -> bool {
    route.engine == "antigravity" && route.native() && selector(&route.model)
}

pub(super) fn merge_catalog(rows: &mut Vec<Choice>) {
    let mut seen = false;
    rows.retain_mut(|row| {
        if !selector(&row.id) {
            return true;
        }
        if seen {
            return false;
        }
        seen = true;
        row.id = ID.into();
        row.name = TITLE.into();
        true
    });
}

// agy --no-server loads its own per-user settings for every new process.
// Check the mode on each dispatch so switching back to an ordinary model
// cannot silently turn a saved orchestration seat into a default-model call.
// Keep the role labels private. Only an explicitly authorized image request
// may resolve the planner, using the ACP session's own model catalog.
#[derive(PartialEq, Eq)]
pub(super) struct Selection {
    pub model: &'static str,
    pub planner: Option<String>,
    executor: Option<String>,
}

pub(super) fn check_client(home: Option<&Path>) -> Result<Selection, String> {
    #[derive(serde::Deserialize)]
    struct Settings {
        #[serde(default)]
        model: Option<String>,
        #[serde(default)]
        orchestrator: serde_json::Value,
    }
    let path = home
        .ok_or("无法定位 Antigravity 客户端配置目录，未发送请求")?
        .join(".gemini/antigravity-cli/settings.json");
    let text = fs::read_to_string(path).map_err(|_| {
        "无法读取 Antigravity 客户端配置，请在 agy 的 /model 中选择编排模式并保存。未发送请求"
    })?;
    let selected: Settings = serde_json::from_str(text.trim_start_matches('\u{feff}'))
        .map_err(|_| "Antigravity 客户端配置格式异常，请检查 settings.json。未发送请求")?;
    let model = selected.model.as_deref().and_then(canonical_model)
        .ok_or("Antigravity 当前未启用编排模式，请在 agy 的 /model 中选择 Orchestrator 并设置主模型、子模型和思考等级。未发送请求")?;
    let role = |key: &str| {
        selected.orchestrator[key]
            .as_str()
            .filter(|name| !name.trim().is_empty())
            .map(str::to_owned)
    };
    Ok(Selection {
        model,
        planner: role("planner"),
        executor: role("executor"),
    })
}

pub(super) fn client_home() -> Option<std::path::PathBuf> {
    // Match the user profile passed to the native process (Go os.UserHomeDir).
    let key = if cfg!(windows) { "USERPROFILE" } else { "HOME" };
    std::env::var_os(key)
        .filter(|s| !s.is_empty())
        .map(std::path::PathBuf::from)
        .or_else(dirs::home_dir)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agents::{config, configure_antigravity, configure_project_reasoning};
    use std::process::Command;

    fn route(model: &str) -> Route {
        Route {
            id: "saved-legacy-seat".into(),
            engine: "antigravity".into(),
            auth: "client".into(),
            base: String::new(),
            via_magpie: false,
            model: model.into(),
            reasoning: Some("high".into()),
        }
    }

    fn arguments(
        route: &Route,
        home: Option<&Path>,
        selected: &str,
    ) -> Result<Vec<String>, String> {
        route.verify()?;
        let mut cmd = Command::new("agy");
        configure_project_reasoning(&mut cmd, route)?;
        configure_antigravity(&mut cmd, route, selected, home)?;
        Ok(cmd
            .get_args()
            .map(|a| a.to_string_lossy().into_owned())
            .collect())
    }

    #[test]
    fn merged_catalog_keeps_order_and_only_native_known_variants() {
        let mut rows = super::super::catalog::parse_agy(concat!(
            "gemini-4-neon-high\tGemini Neon (High)\n",
            "gemini-pro-orchestrator-neon\tOrchestrator (Neon)\n",
            "gemini-pro-orchestrator-preview\tOther\n",
            "gemini-pro-orchestrator\tOrchestrator (Carbon)\n",
            "claude-opus-5-5-high\tClaude Opus 5.5 (High)\n",
        ));
        merge_catalog(&mut rows);
        merge_catalog(&mut rows);
        assert_eq!(
            rows.iter().map(|m| m.id.as_str()).collect::<Vec<_>>(),
            [
                "gemini-4-neon-high",
                ID,
                "gemini-pro-orchestrator-preview",
                "claude-opus-5-5-high"
            ]
        );
        assert_eq!(rows[1].name, TITLE);
    }

    #[test]
    fn saved_and_new_seats_inherit_without_pinning_or_leaking_settings() {
        let home = tempfile::tempdir().unwrap();
        let file = home.path().join(".gemini/antigravity-cli/settings.json");
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        for active in [
            "Orchestrator (Neon)",
            "gemini-pro-orchestrator",
            "Orchestrator (Carbon)",
        ] {
            let settings = serde_json::json!({
                "model": active,
                "orchestrator": {"planner":"Gemini 4 Neon (XHigh)", "executor":"Gemini 4 Hydrogen (Medium)"},
                "private":"not-for-argv"
            });
            let text = format!("\u{feff}{settings}");
            fs::write(&file, &text).unwrap();
            for id in [
                ID,
                "gemini-pro-orchestrator",
                "gemini-pro-orchestrator-neon",
                "Orchestrator (Carbon)",
                "Orchestrator (Neon)",
            ] {
                for effort in [Some("high".to_string()), None] {
                    let mut old = route(id);
                    old.reasoning = effort;
                    let args = arguments(&old, Some(home.path()), id).unwrap();
                    assert_eq!(
                        args,
                        [
                            "--no-server",
                            "--input-format",
                            "stream-json",
                            "--output-format",
                            "stream-json",
                            "--disable-slash-commands",
                            "--print-timeout",
                            "0s",
                            "--settings",
                            config::AGY_PERMISSIONS,
                        ]
                    );
                }
            }
            assert_eq!(fs::read_to_string(&file).unwrap(), text);
        }
    }

    #[test]
    fn rechecks_client_on_every_launch_and_rejects_ordinary_or_unreadable_settings() {
        let home = tempfile::tempdir().unwrap();
        let file = home.path().join(".gemini/antigravity-cli/settings.json");
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        let check = || arguments(&route(ID), Some(home.path()), ID);
        assert!(check().is_err());
        fs::write(&file, r#"{"model":"Orchestrator (Neon)"}"#).unwrap();
        assert!(check().is_ok());
        for bad in [
            r#"{"model":"Gemini Neon (High)","orchestrator":{"planner":"stale"}}"#,
            "{}",
            "bad",
            r#"{"model":"@orchestrator"}"#,
        ] {
            fs::write(&file, bad).unwrap();
            assert!(check().unwrap_err().contains("未发送请求"));
        }
        fs::write(&file, r#"{"model":"Orchestrator (Carbon)"}"#).unwrap();
        assert!(check().is_ok());
    }

    #[test]
    fn ordinary_and_non_native_routes_still_choose_their_own_model() {
        for id in ["gemini-helium-medium", "claude-opus-5-5-high", "@default"] {
            let mut ordinary = route(id);
            ordinary.reasoning = None;
            let args = arguments(&ordinary, None, id).unwrap();
            assert_eq!(args.iter().any(|a| a == "--model"), id != "@default");
            if id != "@default" {
                assert_eq!(args.last().unwrap(), id);
            }
        }
        let mut external = route("gemini-pro-orchestrator-neon");
        external.auth = "gemini".into();
        external.base = "https://example.invalid".into();
        let args = arguments(&external, None, "agentschat").unwrap();
        assert!(args.starts_with(&["--effort".into(), "high".into()]));
        assert!(args.ends_with(&["--model".into(), "agentschat".into()]));
        assert!(!args.iter().any(|value| value == "--settings"));
    }
}
