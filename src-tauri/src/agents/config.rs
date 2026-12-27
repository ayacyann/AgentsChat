use crate::routes::Route;
use serde_json::json;
use std::{fs, path::Path, process::Command};

fn config(root: &Path, rel: &str, contents: &str) -> Result<(), String> {
    let file = root.join(rel);
    fs::create_dir_all(file.parent().unwrap())
        .and_then(|_| fs::write(file, contents))
        .map_err(|_| "无法写入临时客户端配置".into())
}
fn toml_string(s: &str) -> String {
    toml::Value::String(s.to_owned()).to_string()
}
pub const AGY_PERMISSIONS: &str = r#"{"permissions":{"deny":["command(*)","read_file(*)","write_file(*)","read_url(*)","mcp(*)"]}}"#;
pub fn gemini_text_policy(cmd: &mut Command, root: &Path) -> Result<(), String> {
    // The working directory is always our empty ephemeral task directory.
    // Trust only this session, with a deny-all tool policy applied first.
    config(
        root,
        "text-only.toml",
        "[[rule]]\ntoolName = \"*\"\ndecision = \"deny\"\npriority = 999\n",
    )?;
    cmd.arg("--admin-policy")
        .arg(root.join("text-only.toml"))
        .arg("--skip-trust");
    Ok(())
}

/// Every custom connection gets its own private runtime home. Do not import the
/// user's native credentials into a provider-supplied endpoint.
pub fn prepare(route: &Route, cmd: &mut Command, root: &Path, key: &str) -> Result<String, String> {
    let model = &route.model;
    if route.native() {
        return Ok(model.clone());
    }
    super::process::isolated(cmd, root)?;
    let base = &route.base;
    if reqwest::Url::parse(base)
        .is_ok_and(|url| matches!(url.host_str(), Some("127.0.0.1" | "localhost" | "[::1]")))
    {
        cmd.env_remove("HTTP_PROXY")
            .env_remove("HTTPS_PROXY")
            .env("NO_PROXY", "127.0.0.1,localhost,::1");
    }
    let secret = if key.is_empty() { "local-magpie" } else { key };
    let selected = match route.engine.as_str() {
        "grok" => {
            cmd.env("GROK_HOME", root.join(".grok"));
            config(root,".grok/config.toml",&format!(
            "[features]\ncampaigns = false\n[models]\ndefault = \"agentschat\"\n[model.agentschat]\nmodel = {}\nname = \"AgentsChat\"\nbase_url = {}\napi_key = {}\napi_backend = \"chat_completions\"\n",
            toml_string(model),toml_string(base),toml_string(secret)))?;
            "agentschat".into()
        }
        "antigravity" | "gemini" => {
            cmd.env("GEMINI_API_KEY", secret)
                .env("GOOGLE_GEMINI_BASE_URL", base);
            if route.engine == "antigravity" {
                // Preserve the full provider/model in Google's custom model map. Passing
                // --model directly would only allow the CLI's built-in display names.
                let mut cfg: serde_json::Value =
                    serde_json::from_str(AGY_PERMISSIONS).map_err(|_| "权限配置格式错误")?;
                cfg["modelProvider"] = json!("gemini");
                cfg["customModelsConfig"] = json!({"customModels":{"agentschat":{
                    "modelName":format!("gemini-api://{model}"),"label":"AgentsChat",
                    "toolFormatterType":"TOOL_FORMATTER_TYPE_NONE"
                }}});
                config(
                    root,
                    ".gemini/antigravity-cli/settings.json",
                    &cfg.to_string(),
                )?;
                "agentschat".into()
            } else {
                config(
                    root,
                    ".gemini/settings.json",
                    &json!({
                        "security":{"auth":{"selectedType":"gemini-api-key"}},
                        "telemetry":{"enabled":false}
                    })
                    .to_string(),
                )?;
                model.clone()
            }
        }
        "codex" => {
            let home = root.join("codex");
            cmd.env("CODEX_HOME", &home).env("AGENTSCHAT_KEY", secret);
            let reasoning = route.reasoning.as_deref().map(|value| {
                format!("model_reasoning_effort = {}\n", toml_string(value))
            }).unwrap_or_default();
            config(root,"codex/config.toml",&format!(
                "model_provider = \"agentschat\"\nmodel = {}\n{}[model_providers.agentschat]\nname = \"AgentsChat\"\nbase_url = {}\nenv_key = \"AGENTSCHAT_KEY\"\nwire_api = \"responses\"\nrequires_openai_auth = false\nsupports_websockets = false\n",
                toml_string(model), reasoning, toml_string(base)))?;
            model.clone()
        }
        "claude" => {
            if route.magpie() {
                // The local Messages gateway rejects some native beta request fields.
                cmd.env("CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS", "1");
            }
            cmd.env("CLAUDE_CONFIG_DIR", root.join("claude"))
                .env("ANTHROPIC_BASE_URL", base)
                .env(
                    if route.auth == "key" {
                        "ANTHROPIC_API_KEY"
                    } else {
                        "ANTHROPIC_AUTH_TOKEN"
                    },
                    secret,
                );
            model.clone()
        }
        "dsh" => {
            cmd.env("DSH_HOME", root.join("dsh"))
                .env("AGENTSCHAT_KEY", secret);
            model.clone()
        }
        "workbuddy" => {
            cmd.env("AGENTSCHAT_KEY", secret)
                .env("CODEBUDDY_MODEL", model)
                .env("CODEBUDDY_CODE_ISOLATE_CUSTOM_MODEL_SUBAGENTS", "1");
            let data=json!({"models":[{"id":model,"name":model,"url":format!("{base}/chat/completions"),"apiKey":"${AGENTSCHAT_KEY}","supportsToolCall":true}]}).to_string();
            config(root, ".codebuddy/models.json", &data)?;
            config(root, "task/.codebuddy/models.json", &data)?;
            model.clone()
        }
        "zcode" => {
            cmd.env("ZCODE_DATA_BASE_DIR", root);
            let provider = json!({"schemaVersion":1,"config":{
                "providerConfigRules":{"providerRules":[{
                    "providerId":"agentschat","providerName":"AgentsChat",
                    "config":{"group":"standard-personal","access":{"type":"api-key","apiKey":secret},
                        "api":{"type":"openai-chat-completions","baseUrl":base},"personalModelIds":[model]}
                }]},
                "modelConfigRules":{"providerModelRules":[],"manualProviderModelRules":[]},
                "defaultModelSelection":{"providerId":"agentschat","modelId":model}}});
            config(
                root,
                ".zcode/v2/provider_config.json",
                &provider.to_string(),
            )?;
            config(root,".zcode/cli/config.json",&json!({
                "features":{"mcp":false,"subagent":false,"memory":false,"skill":false},
                "memory":{"use":false},"plugins":{"enabled":false},"skills":{"enabled":false},"hooks":{"enabled":false}
            }).to_string())?;
            model.clone()
        }
        "minimax" => {
            // mcode resolves the profile default before --model. A fresh profile
            // needs a default without performing a separate billable provider test.
            let data = json!({
                "logLevel":"warn","defaultModel":format!("custom_provider:agentschat/{model}"),
                "dataContribution":{"enabled":false},
                "memory":{"enabled":false,"v2_enabled":false,"v2":{"writeEnabled":false,"recallEnabled":false}},
                "custom_provider":{"agentschat":{
                    "name":"agentschat","kind":"custom","enabled":true,"api":"openai-completions",
                    "options":{"apiKey":secret,"baseURL":base,"authMode":"api-key"},
                    "models":{(model):{"reasoning":false}}
                }}
            });
            config(root, ".minimax/config.yaml", &data.to_string())?;
            "@default".into()
        }
        "kimi" => {
            cmd.env("KIMI_CODE_HOME", root.join(".kimi-code"));
            config(root,".kimi-code/config.toml",&format!(
                "default_model = \"ac\"\n[providers.ac]\ntype = \"openai\"\nbase_url = {}\napi_key = {}\n[models.ac]\nprovider = \"ac\"\nmodel = {}\nmax_context_size = 131072\n",
                toml_string(base),toml_string(secret),toml_string(model)))?;
            "ac".into()
        }
        "qwen" => {
            cmd.env("OPENAI_API_KEY", secret)
                .env("OPENAI_BASE_URL", base)
                .env("OPENAI_MODEL", model)
                .env("QWEN_CODE_DISABLE_UPDATE", "true");
            model.clone()
        }
        "pi" => {
            cmd.env("AGENTSCHAT_KEY", secret)
                .env("PI_CODING_AGENT_DIR", root.join(".pi/agent"));
            config(root,".pi/agent/models.json",&json!({"providers":{"agentschat":{
                "baseUrl":base,"api":"openai-completions","authHeader":true,"apiKey":"$AGENTSCHAT_KEY",
                "models":[{"id":model,"name":model}]
            }}}).to_string())?;
            format!("agentschat/{model}")
        }
        "vibe" => {
            cmd.env("AGENTSCHAT_KEY", secret)
                .env("VIBE_HOME", root.join(".vibe"));
            config(root,".vibe/config.toml",&format!(
                "active_model = \"ac\"\nenable_auto_update = false\nenable_telemetry = false\n[[providers]]\nname = \"agentschat\"\napi_base = {}\napi_key_env_var = \"AGENTSCHAT_KEY\"\napi_style = \"openai\"\nbackend = \"generic\"\n[[models]]\nname = {}\nprovider = \"agentschat\"\nalias = \"ac\"\ninput_price = 0.0\noutput_price = 0.0\n",toml_string(base),toml_string(model)))?;
            "ac".into()
        }
        "opencode" => {
            cmd.env("OPENCODE_DISABLE_MODELS_FETCH","1").env("OPENCODE_DISABLE_DEFAULT_PLUGINS","1")
            .env("OPENCODE_CONFIG_CONTENT",json!({"permission":{"*":"deny"},"enabled_providers":["agentschat"],
            "provider":{"agentschat":{"npm":"@ai-sdk/openai-compatible","name":"AgentsChat","options":{"baseURL":base,"apiKey":secret},
                "models":{(model):{"name":model}}}}}).to_string());
            format!("agentschat/{model}")
        }
        "copilot" => {
            cmd.env("COPILOT_PROVIDER_TYPE", "openai")
                .env("COPILOT_PROVIDER_BASE_URL", base)
                .env("COPILOT_PROVIDER_API_KEY", secret)
                .env("COPILOT_PROVIDER_WIRE_API", "completions")
                .env("COPILOT_OFFLINE", "true");
            model.clone()
        }
        _ => return Err("此客户端暂仅支持本机配置".into()),
    };
    Ok(selected)
}

pub fn dsh_patch(route: &Route, root: &Path) -> Result<(), String> {
    let mut overlay = vec![json!({"id":"session-log-deepseek","config":{"enabled":false}})];
    if !route.native() {
        overlay.push(json!({"id":"llm-pi-ai","config":{"providers":{"agentschat":{"api":"openai-completions","apiKeyEnv":"AGENTSCHAT_KEY","baseURL":route.base,"models":[{"id":route.model,"contextWindow":128000,"maxTokens":4096}]}}}}));
        overlay.push(json!({"id":"agent-default-model","config":{"provider":"agentschat","model":route.model}}));
    }
    for id in "tool-bash tool-pwsh tool-jobs tool-fs tool-fs-search tool-skill tool-agent-team tool-subagent-control tool-subagent tool-subagent-fork tool-workflow tool-goal tool-web upstream-skills agent-instructions session-title-llm".split_whitespace(){
        overlay.push(json!({"id":id,"disabled":true}));
    }
    config(root, "route.json", &json!(overlay).to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::routes::Route;
    use std::process::Command;

    #[test]
    fn codex_reasoning_is_written_to_the_isolated_request_config() {
        let root = tempfile::tempdir().unwrap();
        let route = Route {
            id: "reasoning-test".into(),
            via_magpie: false,
            engine: "codex".into(),
            base: "https://example.test/v1".into(),
            model: "gpt-test".into(),
            auth: "bearer".into(),
            reasoning: Some("high".into()),
        };
        let mut command = Command::new("codex");
        prepare(&route, &mut command, root.path(), "secret").unwrap();
        let text = std::fs::read_to_string(root.path().join("codex/config.toml")).unwrap();
        assert!(text.contains("model_reasoning_effort = \"high\""));
        assert!(text.contains("model = \"gpt-test\""));
    }
}
