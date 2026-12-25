//! Inspect local routing metadata. Never expose a raw configuration file, a
//! credential or the raw stdout of an account command to the webview.
use super::discovery::valid_id;
use crate::routes::{named_models, MAGPIE};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::BTreeMap,
    fs,
    io::Read,
    path::{Path, PathBuf},
};

#[derive(Default, Deserialize)]
struct Cache {
    #[serde(default)]
    state: State,
}
#[derive(Default, Deserialize)]
struct State {
    gateway: Option<String>,
    #[serde(default)]
    agents: Vec<Agent>,
}
#[derive(Deserialize)]
struct Agent {
    id: String,
    wired: Option<bool>,
    #[serde(default)]
    fields: Vec<ActiveField>,
}
#[derive(Deserialize)]
struct ActiveField {
    key: String,
    value: Option<Value>,
}
#[derive(Default, Deserialize)]
struct Applied {
    #[serde(default)]
    fields: BindingFields,
}
#[derive(Default, Deserialize)]
struct BindingFields {
    model: Option<String>,
}
#[derive(Serialize, Debug, PartialEq)]
pub struct Binding {
    pub state: &'static str,
    pub selected: String,
    pub resolved: Option<String>,
    pub automatic: bool,
}
type Bindings = BTreeMap<String, Binding>;
const CLIENTS: &[(&str, &str)] = &[
    ("agy", "antigravity"),
    ("codex", "codex"),
    ("claude", "claude"),
    ("dsh", "dsh"),
    ("opencode", "opencode"),
    ("minimax-code", "minimax"),
    ("workbuddy", "workbuddy"),
    ("codebuddy", "workbuddy"),
    ("grok", "grok"),
    ("gemini", "gemini"),
    ("gemini-cli", "gemini"),
    ("qwen", "qwen"),
    ("kimi", "kimi"),
    ("zcode", "zcode"),
    ("vibe", "vibe"),
    ("pi", "pi"),
    ("copilot", "copilot"),
    ("qoder", "qoder"),
    ("cursor", "cursor"),
    ("kiro", "kiro"),
    ("trae", "trae"),
];
fn small_file(path: &Path) -> Option<Vec<u8>> {
    let f = fs::File::open(path).ok()?;
    const LIMIT: u64 = 2 * 1024 * 1024;
    let meta = f.metadata().ok()?;
    if !meta.is_file() || meta.len() > LIMIT {
        return None;
    }
    let mut buf = Vec::new();
    f.take(LIMIT + 1).read_to_end(&mut buf).ok()?;
    (buf.len() <= LIMIT as usize).then_some(buf)
}
fn read_json<T: serde::de::DeserializeOwned + Default>(path: PathBuf) -> T {
    small_file(&path)
        .and_then(|v| serde_json::from_slice(&v).ok())
        .unwrap_or_default()
}
fn home() -> Option<PathBuf> {
    dirs::home_dir()
}
fn cache() -> State {
    home()
        .map(|root| read_json::<Cache>(root.join(".cache/magpie/agents-state.json")).state)
        .unwrap_or_default()
}
fn local_gateway(raw: &str) -> Option<String> {
    let raw = raw.trim().trim_end_matches('/');
    let addr = raw.strip_prefix("http://").unwrap_or(raw);
    let (host, port) = addr.split_once(':')?;
    if !matches!(host, "127.0.0.1" | "localhost") || !port.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let port = port.parse::<u16>().ok().filter(|v| *v > 0)?;
    Some(format!("http://127.0.0.1:{port}/v1"))
}
fn base(s: &State) -> String {
    std::env::var("MAGPIE_ADDR")
        .ok()
        .as_deref()
        .and_then(local_gateway)
        .or_else(|| s.gateway.as_deref().and_then(local_gateway))
        .unwrap_or_else(|| MAGPIE.to_string())
}
pub fn endpoint() -> String {
    base(&cache())
}
fn normalize(raw: &str) -> Option<String> {
    let name = raw.trim().trim_start_matches("magpie/");
    let name = name
        .strip_suffix("[1m]")
        .or_else(|| name.strip_suffix("[1M]"))
        .unwrap_or(name);
    (valid_id(name, false) && name.contains('/') && !name.ends_with('/')).then(|| name.to_owned())
}

fn resolve_binding(
    selection: &str,
    catalog: &Value,
    named: &[String],
    changed: bool,
) -> Option<Binding> {
    let selected = normalize(selection)?;
    let automatic = selected.starts_with("auto/");
    // A Magpie auto pick becomes a concrete owner/name pair. Future calls never
    // submit "auto" and cannot be redirected as ownership changes mid-chat.
    let candidate = if let Some(name) = selected.strip_prefix("auto/") {
        let mut targets = catalog["data"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|item| item["id"] == selected)
            .filter_map(|item| item["owned_by"].as_str())
            .map(|owner| format!("{owner}/{name}"));
        let first = targets.next();
        if targets.next().is_some() {
            None
        } else {
            first
        }
    } else {
        Some(selected.clone())
    };
    let resolved = candidate.filter(|c| named.contains(c) && !changed);
    let state = if changed {
        "changed"
    } else if resolved.is_some() {
        "active"
    } else {
        "unavailable"
    };
    Some(Binding {
        selected,
        resolved,
        state,
        automatic,
    })
}

#[derive(Deserialize, Default)]
struct AgSettings {
    model: Option<String>,
    #[serde(rename = "modelProvider")]
    provider: Option<String>,
}
#[derive(Deserialize, Default)]
struct ClaudeSettings {
    model: Option<String>,
    env: Option<ClaudeEnv>,
}
#[derive(Deserialize)]
struct ClaudeEnv {
    #[serde(rename = "ANTHROPIC_BASE_URL")]
    base: Option<String>,
    #[serde(rename = "ANTHROPIC_MODEL")]
    model: Option<String>,
}

#[derive(Deserialize, Default)]
struct Provider {
    base_url: Option<String>,
    model: Option<String>,
}
#[derive(Deserialize, Default)]
struct CodexConfig {
    model: Option<String>,
    openai_base_url: Option<String>,
    model_provider: Option<String>,
    #[serde(default)]
    model_providers: BTreeMap<String, Provider>,
}
#[derive(Deserialize, Default)]
struct GrokModels {
    default: Option<String>,
}
#[derive(Deserialize, Default)]
struct GrokConfig {
    #[serde(default)]
    models: GrokModels,
    #[serde(default)]
    model: BTreeMap<String, Provider>,
}
fn read_toml<T: serde::de::DeserializeOwned + Default>(p: PathBuf) -> T {
    small_file(&p)
        .and_then(|bytes| String::from_utf8(bytes).ok())
        .and_then(|s| toml::from_str(&s).ok())
        .unwrap_or_default()
}
fn same_api(raw: &str, gateway: &str) -> bool {
    let addr = raw
        .trim()
        .trim_end_matches('/')
        .replace("http://localhost:", "http://127.0.0.1:");
    addr == gateway || addr == gateway.trim_end_matches("/v1")
}
fn same_model(raw: &str, expected: &str) -> bool {
    let name = raw
        .trim()
        .trim_start_matches("magpie/")
        .trim_end_matches("[1m]")
        .trim_end_matches("[1M]");
    let Some(choice) = normalize(expected) else {
        return false;
    };
    name == choice
        || (!name.contains('/') && choice.split_once('/').is_some_and(|(_, id)| id == name))
}
fn codex_matches(root: &Path, choice: &str, gateway: &str) -> bool {
    let cfg: CodexConfig = read_toml(root.join(".codex/config.toml"));
    let endpoint = match cfg.model_provider.as_deref() {
        None | Some("openai") => cfg.openai_base_url.as_deref(),
        Some(which) => cfg
            .model_providers
            .get(which)
            .and_then(|p| p.base_url.as_deref()),
    };
    endpoint.is_some_and(|url| {
        same_api(
            url.trim_end_matches('/')
                .trim_end_matches("/backend-api/codex"),
            gateway,
        )
    }) && cfg.model.is_some_and(|m| same_model(&m, choice))
}
fn grok_matches(root: &Path, choice: &str, gateway: &str) -> bool {
    let cfg: GrokConfig = read_toml(root.join(".grok/config.toml"));
    let Some(name) = cfg.models.default else {
        return false;
    };
    let Some(entry) = cfg.model.get(&name) else {
        return false;
    };
    entry
        .base_url
        .as_deref()
        .is_some_and(|url| same_api(url, gateway))
        && same_model(entry.model.as_deref().unwrap_or(&name), choice)
}
// Read only simple scalar values from the CLI's generated YAML patch rows.
// A nonstandard section cannot certify a binding. Never interpret YAML tags.
fn scalar(line: &str) -> &str {
    line.trim().trim_matches(['\'', '"'])
}
fn dsh_profile(body: &str, choice: &str, gateway: &str) -> Option<bool> {
    let mut in_default = false;
    let (mut found, mut provider, mut model, mut points_here) = (false, false, false, false);
    for l in body.lines().map(str::trim) {
        if let Some(value) = l.strip_prefix("- id:") {
            in_default = scalar(value).ends_with("agent-default-model");
            found |= in_default;
        }
        if let Some(addr) = l.strip_prefix("baseURL:") {
            let url = scalar(addr);
            points_here |=
                same_api(url, gateway) || same_api(url.trim_end_matches("/v1beta"), gateway);
        }
        if in_default {
            if let Some(v) = l.strip_prefix("provider:") {
                provider = matches!(scalar(v), "magpie" | "magpie-anthropic" | "magpie-gemini")
            }
            if let Some(v) = l.strip_prefix("model:") {
                model = same_model(scalar(v), choice)
            }
        }
    }
    found.then_some(provider && model && points_here)
}
fn dsh_matches(root: &Path, choice: &str, gateway: &str) -> bool {
    let profiles = root.join(".dsh/profiles");
    let mut has_default = false;
    if let Ok(entries) = fs::read_dir(profiles) {
        for p in entries
            .flatten()
            .take(32)
            .filter(|d| d.file_type().is_ok_and(|t| t.is_dir()))
        {
            let Some(data) = small_file(&p.path().join("cordis.patch.yml")) else {
                continue;
            };
            match dsh_profile(&String::from_utf8_lossy(&data), choice, gateway) {
                Some(false) => return false,
                Some(true) => has_default = true,
                None => (),
            }
        }
    }
    if has_default {
        return true;
    }
    small_file(&root.join(".dsh/settings.yaml")).is_some_and(|data| {
        String::from_utf8_lossy(&data).lines().any(|l| {
            l.trim()
                .strip_prefix("baseURL:")
                .is_some_and(|v| same_api(scalar(v), gateway))
        })
    })
}
#[derive(Deserialize, Default)]
struct BuddyEntry {
    id: Option<String>,
    url: Option<String>,
}
#[derive(Deserialize)]
#[serde(untagged)]
enum BuddyFile {
    Array(Vec<BuddyEntry>),
    Map { models: Vec<BuddyEntry> },
}
fn buddy_models(root: &Path, dir: &str, gateway: &str) -> Vec<String> {
    let Some(bytes) = small_file(&root.join(dir).join("models.json")) else {
        return vec![];
    };
    let models = match serde_json::from_slice::<BuddyFile>(&bytes) {
        Ok(BuddyFile::Array(models) | BuddyFile::Map { models }) => models,
        Err(_) => return vec![],
    };
    models
        .into_iter()
        .filter_map(|entry| {
            let base = entry.url.as_deref()?.strip_suffix("/chat/completions")?;
            if !same_api(base, gateway) {
                return None;
            }
            normalize(entry.id?.trim_start_matches("custom-local:"))
        })
        .collect()
}

// Confirm the active destination for Magpie's common launch profiles. These
// checks only inspect the provider and model fields, never read account stores.
fn differs(root: &Path, agent: &str, choice: &str, gateway: &str) -> bool {
    let api = gateway.trim_end_matches("/v1");
    match agent {
        "agy" => {
            let cfg: AgSettings =
                read_json(root.join(".gemini/antigravity-cli/magpie-settings.json"));
            cfg.provider.as_deref() != Some("gemini")
                || cfg.model.as_deref().and_then(normalize) != normalize(choice)
        }
        "claude" => {
            let cfg: ClaudeSettings = read_json(root.join(".claude/settings.json"));
            let Some(env) = cfg.env else { return true };
            let address = env.base.as_deref().unwrap_or("").trim_end_matches('/');
            let points_here = same_api(address, gateway) || address.starts_with(&format!("{api}/"));
            let selected = env.model.or(cfg.model);
            !points_here || !selected.is_some_and(|s| same_model(&s, choice))
        }
        "codex" => !codex_matches(root, choice, gateway),
        "grok" => !grok_matches(root, choice, gateway),
        "dsh" => !dsh_matches(root, choice, gateway),
        "codebuddy" | "workbuddy" => {
            let dir = if agent == "codebuddy" {
                ".codebuddy"
            } else {
                ".workbuddy"
            };
            !buddy_models(root, dir, gateway)
                .iter()
                .any(|m| same_model(m, choice))
        }
        _ => false,
    }
}
fn bindings(s: &State, root: &Path, gateway: &str, catalog: &Value, named: &[String]) -> Bindings {
    let applied: BTreeMap<String, Applied> = read_json(root.join(".config/magpie/applied.json"));
    let mut map = Bindings::new();
    for &(id, engine) in CLIENTS {
        if !super::custom_engine(engine) || map.contains_key(engine) {
            continue;
        }
        let record = applied
            .get(id)
            .and_then(|entry| entry.fields.model.as_deref());
        let agent = s.agents.iter().find(|a| a.id == id);
        let wired = agent.is_some_and(|a| a.wired == Some(true));
        let live = agent
            .and_then(|a| a.fields.iter().find(|f| f.key == "model"))
            .and_then(|f| f.value.as_ref()?.as_str());
        let Some(selected) = record.or(live.filter(|_| wired)) else {
            continue;
        };
        let changed = differs(root, id, selected, gateway)
            || (wired
                && live
                    .and_then(normalize)
                    .is_some_and(|v| !same_model(&v, selected)))
            || (agent.is_some()
                && !wired
                && record.is_some()
                && !matches!(id, "agy" | "claude" | "dsh"));
        if let Some(binding) = resolve_binding(selected, catalog, named, changed) {
            map.insert(engine.to_owned(), binding);
        }
    }
    // WorkBuddy's desktop menu can be populated without a global selection.
    // Do not infer a default model from the first entry.
    if !map.contains_key("workbuddy")
        && s.agents
            .iter()
            .any(|a| a.id == "workbuddy" && a.wired == Some(true))
    {
        let models = buddy_models(root, ".workbuddy", gateway);
        if models.iter().any(|m| named.contains(m)) {
            map.insert(
                "workbuddy".into(),
                Binding {
                    state: "catalog",
                    selected: String::new(),
                    resolved: None,
                    automatic: false,
                },
            );
        }
    }
    map
}
#[derive(Serialize)]
pub struct Snapshot {
    pub base: String,
    pub status: &'static str,
    pub models: Vec<String>,
    pub bindings: Bindings,
}
#[tauri::command]
pub async fn inspect_magpie() -> Result<Snapshot, String> {
    let state = cache();
    let base = base(&state);
    let reply =
        crate::workbuddy::magpie_auth(crate::workbuddy::client(5)?.get(format!("{base}/models")))
            .send()
            .await;
    let (status, catalog) = match reply {
        Ok(r) if r.status().is_success() && r.content_length().unwrap_or(0) < 8 * 1024 * 1024 => {
            match r.json::<Value>().await {
                Ok(v) if v["data"].is_array() => ("online", v),
                _ => ("error", Value::Null),
            }
        }
        Ok(r) if matches!(r.status().as_u16(), 401 | 403) => ("auth", Value::Null),
        Ok(_) => ("error", Value::Null),
        Err(_) => ("offline", Value::Null),
    };
    let models = named_models(&catalog).unwrap_or_default();
    let bindings = home()
        .map(|dir| bindings(&state, &dir, &base, &catalog, &models))
        .unwrap_or_default();
    Ok(Snapshot {
        base,
        status,
        models,
        bindings,
    })
}
#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn client_settings_must_still_match() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        let files=[
          (".codex/config.toml","model_provider='magpie'\nmodel='vendor/model'\n[model_providers.magpie]\nbase_url='http://localhost:3425/v1'"),
          (".grok/config.toml","[models]\ndefault='local'\n[model.local]\nmodel='vendor/model'\nbase_url='http://127.0.0.1:3425/v1'"),
          (".gemini/antigravity-cli/magpie-settings.json",r#"{"model":"magpie/vendor/model","modelProvider":"gemini"}"#),
          (".claude/settings.json",r#"{"model":"vendor/model[1m]","env":{"ANTHROPIC_BASE_URL":"http://127.0.0.1:3425"}}"#),
          (".workbuddy/models.json",r#"{"models":[{"id":"vendor/model","url":"http://127.0.0.1:3425/v1/chat/completions","apiKey":"ignore"}]}"#),
          (".dsh/profiles/test/cordis.patch.yml","- id: llm-pi-ai\n    baseURL: http://127.0.0.1:3425/v1\n- id: agent-default-model\n  config:\n    provider: magpie\n    model: \"vendor/model\""),
        ];
        for (p, data) in files {
            let path = root.join(p);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, data).unwrap();
        }
        for agent in ["codex", "grok", "agy", "claude", "workbuddy", "dsh"] {
            assert!(!differs(root, agent, "vendor/model", MAGPIE), "{agent}");
            assert!(differs(root, agent, "other/model", MAGPIE), "{agent}");
            if agent != "agy" {
                assert!(
                    differs(root, agent, "vendor/model", "http://127.0.0.1:4444/v1"),
                    "{agent}"
                )
            }
        }
        fs::write(
            root.join(".codex/config.toml"),
            "model='vendor/model'\nopenai_base_url='http://127.0.0.1:3425/v1'",
        )
        .unwrap();
        assert!(!differs(root, "codex", "vendor/model", MAGPIE));
        fs::write(
            root.join(".claude/settings.json"),
            r#"{"model":"native","env":{"ANTHROPIC_BASE_URL":"http://127.0.0.1:3425"}}"#,
        )
        .unwrap();
        assert!(differs(root, "claude", "vendor/model", MAGPIE));
    }
    #[test]
    fn workbuddy_menu_is_not_a_default() {
        let temp = tempfile::tempdir().unwrap();
        fs::create_dir(temp.path().join(".workbuddy")).unwrap();
        fs::write(
            temp.path().join(".workbuddy/models.json"),
            r#"[{"id":"vendor/a","url":"http://127.0.0.1:3425/v1/chat/completions"}]"#,
        )
        .unwrap();
        let state: State =
            serde_json::from_value(json!({"agents":[{"id":"workbuddy","wired":true}]})).unwrap();
        let b = bindings(
            &state,
            temp.path(),
            MAGPIE,
            &Value::Null,
            &["vendor/a".to_string()],
        );
        assert_eq!(b["workbuddy"].state, "catalog");
        assert_eq!(b["workbuddy"].resolved, None);
    }
    #[test]
    fn aliases_and_exact_owners() {
        let catalog = json!({"data":[{"id":"auto/a","owned_by":"first"},{"id":"first/a","owned_by":"first"},{"id":"other/a","owned_by":"other"}]});
        let models = named_models(&catalog).unwrap();
        let a = resolve_binding("magpie/auto/a", &catalog, &models, false).unwrap();
        assert_eq!(a.resolved.as_deref(), Some("first/a"));
        assert!(a.automatic);
        assert_eq!(
            resolve_binding("magpie/first/a[1m]", &catalog, &models, true)
                .unwrap()
                .state,
            "changed"
        );
        assert_eq!(
            resolve_binding("other/a[1m]", &catalog, &models, false)
                .unwrap()
                .state,
            "active"
        );
        assert_eq!(
            resolve_binding("magpie/auto/b", &catalog, &models, false)
                .unwrap()
                .resolved,
            None
        );
        assert!(resolve_binding("https://not.local", &catalog, &models, false).is_none());
    }
    #[test]
    fn only_loopback_gateways() {
        assert_eq!(
            local_gateway("localhost:3456").as_deref(),
            Some("http://127.0.0.1:3456/v1")
        );
        for s in [
            "https://server:3425",
            "http://127.0.0.1:3425/x",
            "127.0.0.1:0",
            "127.0.0.1:80@external",
            "10.0.0.1:3425",
            "127.0.0.1:65789",
        ] {
            assert!(local_gateway(s).is_none())
        }
    }
}
