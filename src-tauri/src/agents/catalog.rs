//! Convert read-only CLI output to model ids. Nothing else from the account
//! response (paths, email, usage, auth fields or diagnostics) crosses IPC.
use super::{
    discovery::{valid_id, Choice, Report},
    needs_login,
    process::Output,
};
use serde_json::Value;
use std::{fs, path::Path};

pub(super) type Probe<'a> = dyn Fn(&[&str], u64) -> Result<Output, String> + 'a;

fn clean(text: &str) -> String {
    // Some clients write colors even when stdout is redirected.
    let mut chars = text.trim_start_matches('\u{feff}').chars().peekable();
    let mut result = String::new();
    while let Some(ch) = chars.next() {
        if ch == '\x1b' && chars.peek() == Some(&'[') {
            chars.next();
            if !chars.by_ref().any(|c| ('@'..='~').contains(&c)) {
                break;
            }
        } else if !ch.is_control() || matches!(ch, '\n' | '\t' | '\r') {
            result.push(ch);
        }
    }
    result
}

pub(super) fn add(list: &mut Vec<Choice>, id: &str, name: &str) {
    let id = id.trim();
    if id == "@default"
        || !valid_id(id, true)
        || id.contains(":/")
        || !id.chars().any(char::is_alphanumeric)
        || list.len() >= 2048
        || list.iter().any(|c| c.id == id)
    {
        return;
    }
    let name = name.trim();
    let display = if name.is_empty()
        || name.len() > 240
        || name.chars().any(char::is_control)
        || name.contains(":/")
        || name.contains('\\')
        || name.contains('@')
        || name.starts_with('/')
    {
        id
    } else {
        name
    };
    list.push(Choice {
        id: id.into(),
        name: display.into(),
    });
}

fn unmark(line: &str) -> &str {
    let line = line
        .trim()
        .trim_start_matches(['*', '•', '✓', '>', '●', ' ']);
    line.strip_prefix("- ")
        .unwrap_or(line)
        .trim_end_matches(" (current)")
        .trim_end_matches(" (default)")
        .trim_end_matches(" [default]")
        .trim()
}

fn columns(line: &str) -> Option<(&str, &str)> {
    line.split_once('\t')
        .or_else(|| line.split_once("  "))
        .or_else(|| {
            let (id, name) = line.split_once(' ')?;
            let id = id.trim();
            // A single-space fallback is intentionally conservative because
            // status lines such as "Available models" are also plain text.
            // Real agy selectors contain a provider/model separator or a
            // hyphenated model slug.
            (valid_id(id, false) && id.bytes().any(|byte| b"-_/".contains(&byte)))
                .then_some((id, name))
        })
        .map(|(id, label)| (id.trim(), label.trim()))
}

pub(super) fn parse_agy(text: &str) -> Vec<Choice> {
    let mut choices = Vec::new();
    for raw in clean(text).lines() {
        let line = unmark(raw);
        // agy 1.6.4 returns ID<TAB>label. Helium and Orchestrator IDs
        // need not contain a digit. Keep original IDs until both streams merge.
        if let Some((id, name)) = columns(line) {
            if valid_id(id, false)
                && !id.eq_ignore_ascii_case("id")
                && !id.ends_with(':')
                && !name.is_empty()
                && !id.eq_ignore_ascii_case("model")
            {
                add(&mut choices, id, name);
            }
        } else if line.contains('-') && valid_id(line, false) && !line.ends_with(':') {
            add(&mut choices, line, line);
        } else if ["gemini ", "claude ", "gpt ", "orchestrator ", "gemma "]
            .iter()
            .any(|prefix| line.to_ascii_lowercase().starts_with(prefix))
        {
            // Old versions accepted the display string as the selector.
            add(&mut choices, line, line);
        }
    }
    choices
}

fn account_prompt(r: &mut Report, hint: &str) {
    r.models.clear();
    r.status = "login".into();
    r.hint = hint.into();
}

fn requires_login(out: &Output) -> bool {
    needs_login(&out.out) || needs_login(&out.err)
}

pub(super) fn antigravity(r: &mut Report, probe: &Probe<'_>) {
    const LOGIN: &str = "请在终端运行 agy login 登录 Google 账号，再点「检查登录与代理」。";
    // Never enter an interactive login flow on an older CLI.
    if probe(&["help", "login"], 5)
        .is_ok_and(|h| h.success && (h.out.contains("--status") || h.err.contains("--status")))
    {
        if let Ok(auth) = probe(&["login", "--status"], 10) {
            if requires_login(&auth) {
                return account_prompt(r, LOGIN);
            }
            if auth.success {
                r.status = "authorized".into();
            }
        }
    }
    match probe(&["models"], 25) {
        Ok(out) if requires_login(&out) => return account_prompt(r, LOGIN),
        Ok(out) if out.success => {
            r.models = parse_agy(&out.out);
            // Some agy builds write the table header and part of the catalog
            // to stdout, then stream additional rows or warnings to stderr.
            // Parse both streams and merge by the raw model ID so a non-empty
            // stdout result cannot hide valid stderr rows.
            for choice in parse_agy(&out.err) {
                if !r.models.iter().any(|item| item.id == choice.id) {
                    r.models.push(choice);
                }
            }
            super::orchestrator::merge_catalog(&mut r.models);
            if !r.models.is_empty() {
                r.status = "authorized".into();
                r.catalog = Some("account");
            } else {
                r.hint = "agy models 没有返回可识别的模型。可重新检测或手填模型 ID。".into();
            }
        }
        _ => {
            r.hint =
                "暂时无法获取模型目录。可运行 agy models 检查网络和账号权限，再重新检测。".into()
        }
    }
}

fn field<'a>(value: &'a Value, names: &[&str]) -> Option<&'a str> {
    names
        .iter()
        .find_map(|&key| value[key].as_str().filter(|s| !s.trim().is_empty()))
}

fn json_models(value: &Value) -> Vec<Choice> {
    let mut choices = vec![];
    let sources = [
        value,
        &value["models"],
        &value["availableModels"],
        &value["items"],
        &value["data"],
        &value["data"]["models"],
        &value["modes"],
    ];
    for row in sources.into_iter().filter_map(Value::as_array).flatten() {
        if row["hidden"] == true
            || row["disabled"] == true
            || row["available"] == false
            || row["enabled"] == false
        {
            continue;
        }
        let id = row.as_str().or_else(|| {
            field(
                row,
                &[
                    "modelId", "model_id", "modelID", "id", "slug", "model", "value", "name",
                ],
            )
        });
        if let Some(id) = id {
            let label = field(
                row,
                &[
                    "displayName",
                    "display_name",
                    "label",
                    "name",
                    "title",
                    "modelName",
                ],
            )
            .unwrap_or(id);
            add(&mut choices, id, label)
        }
    }
    choices
}

fn delimited(engine: &str, text: &str) -> Vec<Choice> {
    let mut list = vec![];
    let mut pi_table = false;
    let mut group = "";
    for raw in text.lines() {
        let line = unmark(raw);
        if line.is_empty() || line.starts_with("Error") || line.contains("://") {
            continue;
        }
        if engine == "opencode" {
            if valid_id(line, false)
                && line
                    .split_once('/')
                    .is_some_and(|(a, b)| !a.is_empty() && !b.is_empty())
            {
                add(&mut list, line, line)
            }
            continue;
        }
        if engine == "pi" {
            let mut it = line.split_whitespace();
            if let (Some(provider), Some(id)) = (it.next(), it.next()) {
                if provider.eq_ignore_ascii_case("provider") && id.eq_ignore_ascii_case("model") {
                    pi_table = true;
                } else if pi_table
                    && valid_id(provider, false)
                    && valid_id(id, false)
                    && it.next().is_some()
                {
                    add(&mut list, &format!("{provider}/{id}"), id);
                }
            }
            continue;
        }
        if engine == "qoder"
            && ["Default", "New Models", "Custom"]
                .iter()
                .any(|header| line.trim_end_matches(':').eq_ignore_ascii_case(header))
        {
            group = line.trim_end_matches(':');
            continue;
        }
        if line.ends_with(':')
            || line.ends_with("...")
            || line.contains("Available models")
            || line.contains("Default model:")
        {
            continue;
        }
        if engine == "zulu" || (engine == "qoder" && group.eq_ignore_ascii_case("custom")) {
            let suffix = line.trim_end_matches([')', '）', ']']);
            if let Some((name, id)) = suffix.rsplit_once(['(', '（', '[']) {
                let id = id
                    .trim_start_matches("modelId:")
                    .trim_start_matches("modelID:")
                    .trim();
                if valid_id(id, false) && !name.trim().is_empty() {
                    add(&mut list, id, name.trim_end());
                    continue;
                }
            }
        }
        if let Some((id, name)) = line.split_once(" - ").or_else(|| columns(line)) {
            if valid_id(id, false)
                && !id.ends_with(':')
                && !["id", "model", "models", "name"].contains(&id.to_ascii_lowercase().as_str())
            {
                add(&mut list, id, name);
            }
        } else if valid_id(line, false)
            && (line.contains('-') || line == "auto" || line.contains('/'))
        {
            add(&mut list, line, line);
        } else if engine == "qoder"
            && !group.is_empty()
            && !group.eq_ignore_ascii_case("custom")
            && valid_id(line, true)
        {
            add(&mut list, line, line);
        }
    }
    list
}

fn cli_models(engine: &str, text: &str) -> Vec<Choice> {
    let text = clean(text);
    if let Ok(value) = serde_json::from_str::<Value>(&text) {
        return json_models(&value);
    }
    if matches!(engine, "trae" | "perplexity" | "kiro" | "gemini") {
        // A wrapper may prefix a machine-readable response with a warning.
        for (pos, _) in text.match_indices(['[', '{']).take(8) {
            if let Ok(value) = serde_json::from_str::<Value>(&text[pos..]) {
                return json_models(&value);
            }
        }
        return vec![];
    }
    delimited(engine, &text)
}

pub(super) fn read_list(engine: &str, r: &mut Report, probe: &Probe<'_>) {
    let (cmd, kind): (&[&str], &str) = match engine {
        "gemini" => (&["models", "--output-format", "json"], "client"),
        "opencode" => (&["models"], "client"),
        "pi" => (
            &[
                "--no-extensions",
                "--no-skills",
                "--no-mcp",
                "--no-context-files",
                "--list-models",
            ],
            "config",
        ),
        "trae" => (&["models", "--json"], "account"),
        "perplexity" => (&["--json", "computer", "models"], "account"),
        "kiro" => (&["chat", "--list-models", "--format", "json"], "account"),
        "cursor" | "grok" => (&["models"], "account"),
        "qoder" => (&["--list-models"], "account"),
        "zulu" => (&["model", "list", "--ids"], "account"),
        _ => return,
    };
    match probe(cmd, 18) {
        Ok(out) if requires_login(&out) => {
            account_prompt(r, "请先使用该 CLI 登录，再点「检查登录与代理」。")
        }
        Ok(out) if out.success => {
            r.models = cli_models(engine, &out.out);
            if r.models.is_empty() && out.out.trim().is_empty() && !out.err.is_empty() {
                r.models = cli_models(engine, &out.err);
            }
            if !r.models.is_empty() {
                r.catalog = Some(kind);
                // A public model list alone does not prove a valid login.
            } else if r.hint.is_empty() {
                r.hint = "未获取到可选型号。可使用默认配置、手填模型 ID 或重新检测。".into();
            }
        }
        _ => {
            if r.hint.is_empty() {
                r.hint = "模型目录暂时不可用。请重新检测，或手填客户端支持的模型 ID。".into()
            }
        }
    }
}

// This CLI describes supported ids on the --model help line. These are
// capabilities of the local binary and not a statement about the account.
pub(super) fn buddy_help(text: &str) -> Vec<Choice> {
    let mut choices = vec![];
    for line in text
        .lines()
        .filter(|s| s.trim_start().starts_with("--model "))
    {
        if let Some((_, ids)) = line.split_once("Currently supported: (") {
            if let Some((ids, _)) = ids.split_once(')') {
                for id in ids
                    .split(',')
                    .map(str::trim)
                    .filter(|id| valid_id(id, false))
                {
                    add(&mut choices, id, id);
                }
            }
        }
    }
    choices
}

pub(super) fn minimax(r: &mut Report, text: &str) {
    let Ok(doc) = serde_json::from_str::<Value>(text) else {
        return;
    };
    for provider in doc["providers"].as_array().into_iter().flatten() {
        if provider["enabled"] == false {
            continue;
        }
        let Some(prefix) = field(provider, &["providerId", "id"]).filter(|id| valid_id(id, false))
        else {
            continue;
        };
        if provider["hasApiKey"] == true {
            r.setup = Some(true)
        }
        for model in json_models(provider) {
            let id = if model.id.starts_with(&format!("{prefix}/")) {
                model.id
            } else {
                format!("{prefix}/{}", model.id)
            };
            add(&mut r.models, &id, &model.name);
        }
    }
    if !r.models.is_empty() {
        r.catalog = Some("config")
    }
}

// Parse just model selectors from clients without a read-only model-list
// command. Deserialization ignores all other fields, including credentials.
pub(super) fn configured(engine: &str, home: &Path) -> Vec<Choice> {
    #[derive(serde::Deserialize, Default)]
    #[serde(default)]
    struct Kimi {
        models: std::collections::BTreeMap<String, serde::de::IgnoredAny>,
        default_model: Option<String>,
    }
    #[derive(serde::Deserialize, Default)]
    #[serde(default)]
    struct Vibe {
        models: Vec<Alias>,
        active_model: Option<String>,
    }
    #[derive(serde::Deserialize)]
    struct Alias {
        alias: Option<String>,
    }
    #[derive(serde::Deserialize, Default)]
    #[serde(default, rename_all = "camelCase")]
    struct Claude {
        model: Option<String>,
        available_models: Vec<String>,
    }
    #[derive(serde::Deserialize, Default)]
    #[serde(default, rename_all = "camelCase")]
    struct Qwen {
        model_providers: std::collections::BTreeMap<String, Vec<Id>>,
        model: Option<Id>,
    }
    #[derive(serde::Deserialize)]
    struct Id {
        id: Option<String>,
        name: Option<String>,
    }
    let mut choices = vec![];
    let mut take = |s: &str| {
        if valid_id(s, false) && !s.starts_with("sk-") && !s.contains('@') {
            add(&mut choices, s, s);
        }
    };
    let read = |relative: &str| -> Option<String> {
        let file = home.join(relative);
        let meta = fs::symlink_metadata(&file).ok()?;
        if !meta.is_file() || meta.len() > 1_048_576 {
            return None;
        }
        fs::read_to_string(file).ok()
    };
    match engine {
        "kimi" => {
            if let Some(data) = read(".kimi-code/config.toml")
                .or_else(|| read(".kimi/config.toml"))
                .and_then(|s| toml::from_str::<Kimi>(&s).ok())
            {
                if let Some(id) = data.default_model {
                    take(&id)
                }
                for alias in data.models.keys() {
                    take(alias)
                }
            }
        }
        "vibe" => {
            if let Some(data) =
                read(".vibe/config.toml").and_then(|s| toml::from_str::<Vibe>(&s).ok())
            {
                if let Some(id) = data.active_model {
                    take(&id)
                }
                for alias in data.models.iter().filter_map(|m| m.alias.as_ref()) {
                    take(alias)
                }
            }
        }
        "claude" => {
            if let Some(data) =
                read(".claude/settings.json").and_then(|s| serde_json::from_str::<Claude>(&s).ok())
            {
                if let Some(id) = data.model {
                    take(&id)
                }
                for id in data.available_models {
                    take(&id)
                }
            }
        }
        "qwen" => {
            if let Some(data) =
                read(".qwen/settings.json").and_then(|s| serde_json::from_str::<Qwen>(&s).ok())
            {
                if let Some(id) = data.model.and_then(|m| m.name) {
                    take(&id)
                }
                for id in data
                    .model_providers
                    .values()
                    .flatten()
                    .filter_map(|m| m.id.as_ref())
                {
                    take(id)
                }
            }
        }
        _ => (),
    }
    choices
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agents::discovery;
    fn output(success: bool, out: &str, err: &str) -> Result<Output, String> {
        Ok(Output {
            success,
            out: out.into(),
            err: err.into(),
        })
    }
    fn report() -> Report {
        Report {
            status: "detected".into(),
            ..Default::default()
        }
    }
    #[test]
    fn catalog_names_never_expose_local_paths_or_login_details() {
        let mut list = vec![];
        for (id, name) in [
            ("one", r"C:\Users\someone\model"),
            ("two", "account@example.invalid"),
            ("three", "/Users/someone/model"),
            ("four", "C:/Tools/test.bin"),
            ("one", "Duplicate"),
            ("C:/Users/someone/local", "Local"),
        ] {
            add(&mut list, id, name);
        }
        assert_eq!(list.len(), 4);
        assert!(list.iter().all(|m| m.name == m.id));
    }

    #[test]
    fn agy_tsv_uses_the_real_id_and_keeps_distinct_efforts_and_no_digits() {
        let list = parse_agy(concat!(
            "Fetching available models...\r\nID\tName\r\n",
            "\x1b[1mgemini-4-neon-high\x1b[0m\tGemini Neon (High)\r\n",
            "* gemini-helium-high\tGemini Helium (High) (current)\n",
            "gemini-helium-xhigh\tGemini Helium (XHigh)\n",
            "gemini-pro-orchestrator  Orchestrator (Carbon)\n",
            "claude-opus-5-5-low\tClaude Opus 5.5 (Low)\n",
            "gemini-helium-high\tDuplicate\n",
            "--flag\tbad\n../bad\tbad\nWarning: 123 timeout\n"
        ));
        assert_eq!(list.len(), 5);
        assert_eq!(list[1].id, "gemini-helium-high");
        assert_eq!(list[1].name, "Gemini Helium (High)");
        assert_eq!(list[3].id, "gemini-pro-orchestrator");
    }

    #[test]
    fn agy_single_space_columns_keep_valid_models_and_ignore_status_text() {
        let list = parse_agy(concat!(
            "Available models:\n",
            "gemini-4-neon-high Gemini Neon (High)\n",
            "gemini-helium-high Gemini Helium (High) (current)\n",
            "Signed in as account@example.invalid\n",
        ));
        assert_eq!(list.len(), 2);
        assert_eq!(list[0].id, "gemini-4-neon-high");
        assert_eq!(list[1].name, "Gemini Helium (High)");
    }

    #[test]
    fn agy_auth_and_directory_are_independent_and_private() {
        let mut r = report();
        antigravity(&mut r, &|a, _| match a {
            ["help", "login"] => output(true, "", "--status"),
            ["login", "--status"] => output(true, "Signed in as test@example.invalid", ""),
            ["models"] => Err("timeout".into()),
            _ => panic!(),
        });
        assert_eq!(r.status, "authorized");
        assert!(r.models.is_empty() && r.hint.contains("agy models"));
        let result = serde_json::to_string(&r).unwrap();
        assert!(
            !result.contains("example") && !result.contains("path") && !result.contains("host")
        );
        let mut r = report();
        antigravity(&mut r, &|a, _| match a {
            ["help", "login"] => output(true, "--status", ""),
            ["login", "--status"] => output(false, "", "Not signed in"),
            _ => panic!("no interactive command or model query on missing login"),
        });
        assert_eq!(r.status, "login");
        let mut r = report();
        antigravity(&mut r, &|a, _| match a {
            ["help", "login"] => output(false, "", "Unknown command"),
            ["models"] => output(true, "", "Available models:\nGemini 4 Neon (High)"),
            _ => panic!("must not run login on old clients"),
        });
        assert_eq!(r.status, "authorized");
        assert_eq!(r.models.len(), 1);
    }
    #[test]
    fn agy_catalog_merges_rows_from_stdout_and_stderr_without_duplicates() {
        let mut r = report();
        antigravity(&mut r, &|a, _| match a {
            ["help", "login"] => output(false, "", "Unknown command"),
            ["models"] => output(
                true,
                "ID\tName\ngemini-4-neon-high\tGemini Neon (High)\n",
                "gemini-4-neon-low\tGemini Neon (Low)\n gemini-4-neon-high\tDuplicate\n",
            ),
            _ => panic!(),
        });
        assert_eq!(r.status, "authorized");
        assert_eq!(
            r.models.iter().map(|item| item.id.as_str()).collect::<Vec<_>>(),
            vec!["gemini-4-neon-high", "gemini-4-neon-low"]
        );
    }
    #[test]
    fn commands_select_ids_keep_names_and_ignore_non_models() {
        for (engine,text,id) in [
            ("gemini",r#"[{"modelId":"auto","displayName":"Auto"},{"modelId":"auto"},{"id":"hidden","hidden":true}]"#,"auto"),
            ("trae","Notice: models updated\n{\"models\":[{\"model_id\":\"some-id\",\"display_name\":\"Alias\"}]}","some-id"),
            ("kiro",r#"{"data":[{"id":"auto","name":"Auto"}]}"#,"auto"),
            ("perplexity",r#"{"modes":["research"],"other":"unexpected"}"#,"research"),
            ("cursor","Available models:\n  sample-id - Display (default)\n","sample-id"),
            ("grok","Default model: grok-4.6\nAvailable models:\n  * grok-4.6 (default)","grok-4.6"),
            ("zulu","示例 (modelId: zulu-one)","zulu-one"),
            ("qoder","Custom:\n   Name (modelID: model-one)","model-one"),
            ("pi","provider  model  context  max-out  thinking  images\nfoo  foo-lite  128K  16K  yes  no","foo/foo-lite"),
            ("opencode","opencode/example\nopencode/example\nhttps://ignored.invalid\n","opencode/example")
        ]{
            let choices=cli_models(engine,text);
            assert_eq!(choices.len(),1,"{engine}");
            assert_eq!(choices[0].id,id,"{engine}");
        }
        let mut models_only = report();
        read_list("grok", &mut models_only, &|_, _| {
            output(true, "Available models:\n * grok-4.6", "")
        });
        assert!(!models_only.models.is_empty());
        assert_eq!(models_only.status, "detected");
        let mut grok = report();
        read_list("grok", &mut grok, &|_, _| {
            output(
                true,
                "You are not authenticated.\nAvailable models:\n * grok-4.6",
                "",
            )
        });
        assert_eq!(grok.status, "login");
        assert!(grok.models.is_empty());
        let mut gemini = report();
        read_list("gemini", &mut gemini, &|_, _| {
            output(true, r#"[{"id":"auto"}]"#, "")
        });
        assert_eq!(gemini.status, "detected");
        assert_eq!(gemini.catalog, Some("client"));
        let mut mini = report();
        minimax(
            &mut mini,
            r#"{"providers":[{"providerId":"company","models":[{"id":"some","name":"Some"}]},{"enabled":false,"providerId":"unused","models":["never"]}]}"#,
        );
        assert_eq!(mini.models.len(), 1);
        assert_eq!(mini.models[0].id, "company/some");
        let wb=buddy_help(" --model <model> Model ID. Currently supported: (auto, abc, abc, -invalid)\n --other a, b");
        assert_eq!(wb.len(), 2);
    }

    #[test]
    fn settings_expose_only_configured_aliases() {
        let tmp = tempfile::tempdir().unwrap();
        for (engine,file,settings,id) in [
            ("kimi",".kimi-code/config.toml","[providers.test]\napi_key='hidden_value'\n[models.k-example]\nprovider='test'\nmodel='private_upstream'","k-example"),
            ("vibe",".vibe/config.toml","[[models]]\nname='private_upstream'\nalias='local'","local"),
            ("claude",".claude/settings.json",r#"{"env":{"ANTHROPIC_API_KEY":"hidden_value"},"model":"sonnet","availableModels":["sonnet"]}"#,"sonnet"),
            ("qwen",".qwen/settings.json",r#"{"modelProviders":{"openai":[{"id":"qwen-1","baseUrl":"https://address.invalid","apiKey":"hidden_value"}]}}"#,"qwen-1")
        ]{
            let file=tmp.path().join(file);
            fs::create_dir_all(file.parent().unwrap()).unwrap();
            fs::write(file,settings).unwrap();
            let list=configured(engine,tmp.path());
            assert_eq!(list.len(),1,"{engine}");
            assert_eq!(list[0].id,id);
            assert_eq!(list[0].name,id);
        }
    }

    #[test]
    #[ignore = "checks installed local CLIs and account catalogs; no inference"]
    fn inspect_local_catalogs() {
        for id in discovery::ENGINES {
            let r = discovery::inspect(id).unwrap();
            eprintln!("{id}: {} {} {:?}", r.status, r.models.len(), r.catalog);
            assert!(r.models.iter().all(|m| discovery::valid_id(&m.id, true)));
        }
    }
}
