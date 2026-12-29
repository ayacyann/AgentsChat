//! An attachment belongs to one explicit user request. Only its digest may
//! enter a receipt or a view. Never load a path/URL supplied by a conversation.
use crate::{routes::Route, workbuddy::Message};
use base64::{engine::general_purpose::STANDARD, Engine};
use image::{ImageFormat, ImageReader};
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{io::Cursor, path::Path, sync::Arc};

const MIB: usize = 1024 * 1024;
const TOO_LARGE: &str = "一次最多 4 张图片，单张不超过 5 MB，合计不超过 12 MB";
const INVALID: &str = "图片损坏、格式不符或已变更，请重新添加 PNG、JPEG 或 WebP 图片";
const DIMENSIONS: &str = "图片尺寸过大，单边不能超过 8192 像素，最多 1600 万像素";

#[derive(Deserialize)]
pub struct Upload {
    id: String,
    mime: String,
    data: String,
    #[serde(default, rename = "allowPlanner")]
    allow_planner: bool,
}

#[derive(Clone, Default)]
pub(crate) struct Pictures(Arc<[Upload]>);

impl std::fmt::Debug for Pictures {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_tuple("Pictures").field(&self.0.len()).finish()
    }
}

impl Pictures {
    // Decoding can be CPU-intensive. Keep it off the runtime threads used for
    // heartbeat checks and cancellation, and do no extra work for text.
    pub async fn prepare(route: &Route, files: Option<Vec<Upload>>) -> Result<Self, String> {
        if files.as_ref().is_none_or(Vec::is_empty) {
            return Ok(Self::default());
        }
        let route = route.clone();
        tauri::async_runtime::spawn_blocking(move || Self::check(&route, files))
            .await
            .map_err(|_| "图片解码失败，未发送请求")?
    }

    pub fn check(route: &Route, files: Option<Vec<Upload>>) -> Result<Self, String> {
        let files = files.unwrap_or_default();
        if files.is_empty() {
            return Ok(Self::default());
        }
        if !matches!(route.engine.as_str(), "direct" | "codex" | "claude")
            && !(route.engine == "antigravity" && route.native())
        {
            return Err(
                "当前主控通道还不能传图，请更换支持图片的通道或移除图片。未发送请求".into(),
            );
        }
        if files.len() > 4 {
            return Err(TOO_LARGE.into());
        }
        let mut total = 0;
        for file in &files {
            if file.data.len() > (5 * MIB).div_ceil(3) * 4 {
                return Err(TOO_LARGE.into());
            }
            let bytes = STANDARD.decode(&file.data).map_err(|_| INVALID)?;
            total += bytes.len();
            if bytes.len() > 5 * MIB || total > 12 * MIB {
                return Err(TOO_LARGE.into());
            }
            let format = match file.mime.as_str() {
                "image/png" => ImageFormat::Png,
                "image/jpeg" => ImageFormat::Jpeg,
                "image/webp" => ImageFormat::WebP,
                _ => return Err(INVALID.into()),
            };
            if image::guess_format(&bytes).ok() != Some(format)
                || file.id != format!("{:x}", Sha256::digest(&bytes))
            {
                return Err(INVALID.into());
            }
            let (w, h) = ImageReader::with_format(Cursor::new(&bytes), format)
                .into_dimensions()
                .map_err(|_| INVALID)?;
            if w == 0 || h == 0 || w > 8192 || h > 8192 || w * h > 16_000_000 {
                return Err(DIMENSIONS.into());
            }
            let mut reader = ImageReader::with_format(Cursor::new(bytes), format);
            let mut limits = image::Limits::default();
            limits.max_alloc = Some(160 * MIB as u64);
            limits.max_image_width = Some(w);
            limits.max_image_height = Some(h);
            reader.limits(limits);
            reader.decode().map_err(|_| INVALID)?;
        }
        Ok(Self(files.into()))
    }

    pub fn ids(&self) -> Vec<String> {
        self.0.iter().map(|v| v.id.clone()).collect()
    }

    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    // Consent is scoped to these attachments, not the route or the room.
    pub fn allow_planner(&self) -> bool {
        !self.is_empty() && self.0.iter().all(|file| file.allow_planner)
    }

    pub fn chat(&self, messages: &[Message]) -> Result<Value, String> {
        let mut body = json!(messages);
        if !self.is_empty() {
            let index = messages
                .iter()
                .rposition(|m| m.role == "user")
                .ok_or("图片缺少对应的用户消息")?;
            let mut parts = vec![json!({"type":"text","text":messages[index].content})];
            parts.extend(self.0.iter().map(|p| {
                json!({
                    "type":"image_url","image_url":{"url":p.url()}
                })
            }));
            body[index]["content"] = Value::Array(parts);
        }
        Ok(body)
    }

    pub fn codex(&self, prompt: &str) -> Value {
        let mut parts = vec![json!({"type":"text","text":prompt,"text_elements":[]})];
        parts.extend(self.0.iter().map(|p| json!({"type":"image","url":p.url()})));
        Value::Array(parts)
    }

    // Only the compatibility CLI needs files. The caller owns a fresh TempDir,
    // and the app supplies both basename and extension, outside the project.
    pub fn codex_exec(&self, cmd: &mut std::process::Command, root: &Path) -> Result<(), String> {
        for (n, p) in self.0.iter().enumerate() {
            let ext = p.mime.trim_start_matches("image/");
            let path = root.join(format!("attachment-{n}.{ext}"));
            std::fs::write(&path, STANDARD.decode(&p.data).map_err(|_| INVALID)?)
                .map_err(|_| "无法准备临时图片，未发送请求")?;
            cmd.arg("--image").arg(path);
        }
        Ok(())
    }

    pub fn claude(&self, prompt: &str) -> String {
        let mut parts = vec![json!({"type":"text","text":prompt})];
        parts.extend(self.0.iter().map(|p| {
            json!({
                "type":"image","source":{"type":"base64","media_type":p.mime,"data":p.data}
            })
        }));
        json!({"type":"user","message":{"role":"user","content":parts}}).to_string() + "\n"
    }

    pub fn acp(&self, prompt: &str) -> Value {
        let mut parts = vec![json!({"type":"text","text":prompt})];
        parts.extend(
            self.0
                .iter()
                .map(|p| json!({"type":"image","mimeType":p.mime,"data":p.data})),
        );
        Value::Array(parts)
    }
}

impl Upload {
    fn url(&self) -> String {
        format!("data:{};base64,{}", self.mime, self.data)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn route(engine: &str) -> Route {
        Route {
            id: "unit".into(),
            via_magpie: false,
            engine: engine.into(),
            base: String::new(),
            model: "synthetic".into(),
            auth: "client".into(),
            reasoning: None,
        }
    }

    fn picture(format: ImageFormat) -> Upload {
        let mut file = Cursor::new(Vec::new());
        image::DynamicImage::new_rgb8(10, 6)
            .write_to(&mut file, format)
            .unwrap();
        let bytes = file.into_inner();
        Upload {
            id: format!("{:x}", Sha256::digest(&bytes)),
            mime: format.to_mime_type().into(),
            data: STANDARD.encode(bytes),
            allow_planner: false,
        }
    }

    #[test]
    fn planner_permission_requires_each_image_to_opt_in() {
        let pic = || picture(ImageFormat::Png);
        let allowed = || Upload { allow_planner: true, ..pic() };
        let route = route("antigravity");
        let permitted = |items| Pictures::check(&route, Some(items)).unwrap().allow_planner();
        assert!(!permitted(vec![]));
        assert!(!permitted(vec![pic()]));
        assert!(!permitted(vec![allowed(), pic()]));
        assert!(permitted(vec![allowed(), allowed()]));
        let json = json!({"id":"x", "mime":"image/png", "data":"b"});
        assert!(!serde_json::from_value::<Upload>(json).unwrap().allow_planner);
    }

    #[test]
    fn attaches_original_bytes_only_to_current_user_and_protocol_parts() {
        let files = vec![
            picture(ImageFormat::Png),
            picture(ImageFormat::Jpeg),
            picture(ImageFormat::WebP),
        ];
        let pics = Pictures::check(&route("codex"), Some(files)).unwrap();
        let history = vec![
            Message {
                role: "user".into(),
                content: "old".into(),
            },
            Message {
                role: "assistant".into(),
                content: "prior".into(),
            },
            Message {
                role: "user".into(),
                content: "now".into(),
            },
        ];
        let api = pics.chat(&history).unwrap();
        let codex = pics.codex("lead");
        let acp = pics.acp("lead");
        let claude: Value = serde_json::from_str(&pics.claude("lead")).unwrap();
        assert_eq!(api[0]["content"], "old");
        assert_eq!(api[1]["content"], "prior");
        assert_eq!(api[2]["content"][0], json!({"type":"text","text":"now"}));
        assert_eq!(api[2]["content"].as_array().unwrap().len(), 4);
        for (i, p) in pics.0.iter().enumerate() {
            let j = i + 1;
            assert_eq!(
                api[2]["content"][j],
                json!({"type":"image_url","image_url":{"url":p.url()}})
            );
            assert_eq!(codex[j], json!({"type":"image","url":p.url()}));
            assert_eq!(
                acp[j],
                json!({"type":"image","mimeType":p.mime,"data":p.data})
            );
            assert_eq!(claude["message"]["content"][j]["source"]["data"], p.data);
            assert_eq!(
                claude["message"]["content"][j]["source"]["media_type"],
                p.mime
            );
            assert!(!format!("{pics:?}").contains(&p.data));
        }
        assert!(pics.chat(&history[1..2]).is_err());
        let empty = Pictures::check(&route("dsh"), None).unwrap();
        assert_eq!(empty.chat(&history).unwrap(), json!(history));
        assert_eq!(
            empty.codex("hi"),
            json!([{"type":"text","text":"hi","text_elements":[]}])
        );
    }

    #[test]
    fn refuses_tampering_mismatches_truncation_size_and_unsupported_routes() {
        let png = || picture(ImageFormat::Png);
        let fail = |upload| Pictures::check(&route("codex"), Some(vec![upload])).is_err();
        assert!(fail(Upload {
            id: "unrelated".into(),
            ..png()
        }));
        assert!(fail(Upload {
            mime: "image/jpeg".into(),
            ..png()
        }));
        assert!(fail(Upload {
            data: "file:///c:/secret".into(),
            ..png()
        }));
        assert!(fail(Upload {
            data: "A".repeat(7 * MIB),
            ..png()
        }));
        let bytes = &STANDARD.decode(png().data).unwrap()[..33];
        assert!(fail(Upload {
            data: STANDARD.encode(bytes),
            id: format!("{:x}", Sha256::digest(bytes)),
            ..png()
        }));
        assert!(Pictures::check(&route("dsh"), Some(vec![png()])).is_err());
        let mut custom = route("antigravity");
        custom.auth = "gemini".into();
        assert!(Pictures::check(&custom, Some(vec![png()])).is_err());
        assert!(Pictures::check(&route("claude"), Some((0..5).map(|_| png()).collect())).is_err());
    }

    #[test]
    fn codex_compatibility_files_are_scoped_to_the_temp_workspace() {
        let root = crate::agents::process::workspace().unwrap();
        let pics = Pictures::check(&route("codex"), Some(vec![picture(ImageFormat::Png)])).unwrap();
        let mut cmd = std::process::Command::new("never-start");
        pics.codex_exec(&mut cmd, root.path()).unwrap();
        let mut args = cmd.get_args();
        assert_eq!(args.next().unwrap(), "--image");
        let path = std::path::PathBuf::from(args.next().unwrap());
        assert_eq!(path.parent(), Some(root.path()));
        assert_eq!(
            STANDARD.encode(std::fs::read(&path).unwrap()),
            pics.0[0].data
        );
        drop(root);
        assert!(!path.exists());
    }
}
