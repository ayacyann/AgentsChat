//! Only the masked snapshot is available to workers, diffs, test copies and
//! history. Literal values are retained privately for byte-exact disk writes.
use super::{access, finding, Access, ActionError, Res, Spec, Task, MAX_FILE};
use crate::collaboration::evidence::digest;
use serde::Serialize;
use std::collections::HashSet;

#[derive(Debug, Serialize)]
pub struct ReadRequest {
    pub path: String,
    line: usize,
    reason: &'static str,
    items: Vec<ReadItem>,
}

#[derive(Debug, Serialize)]
struct ReadItem {
    task: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    grant: Option<String>,
}

pub(super) struct Approval<'a> {
    pub spec: &'a Spec,
    pub version: u32,
    pub grants: &'a [String],
    pub nonce: &'a uuid::Uuid,
}

impl Approval<'_> {
    /// Collect every user of a shared path, independently of cache order.
    /// Receipts are not task fields and cannot come from model output or a
    /// saved plan. A changed file, recipient or access requires a new choice.
    pub fn request(
        &self,
        tasks: &[Task],
        path: &str,
        line: usize,
        reason: &'static str,
        mut protected: Option<&mut ProtectedFile>,
    ) -> Result<Option<ReadRequest>, ActionError> {
        let mut items = Vec::new();
        let mut writable = false;
        for (i, t) in tasks.iter().enumerate().filter(|(_, t)| t.enabled) {
            let uses = |paths: &[String]| paths.iter().any(|p| p == path);
            let (reads, writes) = (uses(&t.reads), uses(&t.writes));
            if !reads && !writes {
                continue;
            }
            writable |= writes;
            let level = self.spec.permitted(t)?.min(access(&self.spec.rules, path));
            if level == Access::Deny || (writes && level < Access::Write) {
                return Err(format!("模块权限不允许此操作 · {path}").into());
            }
            let grant = if let Some(file) = protected.as_deref_mut() {
                if level == Access::Full {
                    continue;
                }
                let key = serde_json::to_vec(&(
                    self.nonce.as_bytes(),
                    self.version,
                    i,
                    &t.task_id,
                    t.model,
                    t.stage,
                    level,
                    reads,
                    writes,
                    path,
                    &file.fingerprint,
                ))
                .map_err(|_| "无法核对读取范围")?;
                let receipt = digest(key);
                if self.grants.contains(&receipt) {
                    file.recipients.insert((t.task_id.clone(), t.model));
                }
                Some(receipt)
            } else {
                None
            };
            items.push(ReadItem { task: i + 1, grant });
        }
        if let Some(file) = protected.filter(|_| !writable) {
            // A digest is enough for conflict detection on read-only files.
            file.lines.clear();
        }
        Ok((!items.is_empty()).then(|| ReadRequest {
            path: path.to_owned(),
            line,
            reason,
            items,
        }))
    }
}

impl ReadRequest {
    pub(super) fn pending(&self, grants: &[String]) -> bool {
        self.items
            .iter()
            .any(|item| item.grant.as_ref().is_none_or(|id| !grants.contains(id)))
    }
}

const PREFIX: &str = "AC_MASK@";

pub(super) fn read(
    file: std::path::PathBuf,
    path: &str,
    size: &mut usize,
) -> Result<(Option<Vec<u8>>, Option<ProtectedFile>), ActionError> {
    let Some(mut bytes) = super::read_source(file, path)? else {
        return Ok((None, None));
    };
    let original_size = bytes.len();
    let protected = ProtectedFile::mask(path, &mut bytes)?;
    *size += original_size.max(bytes.len());
    Ok((Some(bytes), protected))
}

pub(super) struct ProtectedFile {
    pub line: usize,
    pub reason: &'static str,
    pub(super) fingerprint: String,
    marker: String,
    recipients: HashSet<(String, usize)>,
    // Masked line and original line, in source order. Never serialize these.
    lines: Vec<(String, String)>,
}

impl ProtectedFile {
    pub fn unchanged(&self, bytes: &[u8]) -> bool {
        digest(bytes) == self.fingerprint
    }
    pub fn contains_marker(&self, text: &str) -> bool {
        text.contains(&self.marker)
    }
    pub fn allows(&self, task: &Task) -> bool {
        self.recipients
            .contains(&(task.task_id.clone(), task.model))
    }

    fn mask(path: &str, bytes: &mut Vec<u8>) -> Result<Option<Self>, ActionError> {
        let text = std::str::from_utf8(bytes).map_err(|_| "文件编码已变化")?;
        let mut out = String::new();
        let mut lines = Vec::new();
        let mut first = None;
        let mut copied = 0;
        let mut offset = 0;
        // The visible token depends only on the public path. A random token
        // would spuriously invalidate an unchanged read on every continuation.
        // Receipt nonces remain private and unique to each workspace.
        let marker = format!("{PREFIX}{}-", &digest(path)[..12]);
        for (index, segment) in text.split_inclusive('\n').enumerate() {
            let start = offset;
            offset += segment.len();
            let line = segment.trim_end_matches(['\r', '\n']);
            let Some((reason, pos)) = finding(line) else {
                continue;
            };
            let Some(pos) = pos else {
                return Err(ActionError::Blocked {
                    path: path.to_owned(),
                    line: index + 1,
                    reason,
                });
            };
            first.get_or_insert((index + 1, reason));
            let masked = mask_line(line, pos, &format!("{marker}{}", index + 1));
            out.push_str(&text[copied..start]);
            out.push_str(&masked);
            copied = start + line.len();
            lines.push((masked, line.to_owned()));
        }
        let Some((line, reason)) = first else {
            return Ok(None);
        };
        out.push_str(&text[copied..]);
        if text.contains(&marker) || out.len() > MAX_FILE || super::sensitive(&out) {
            return Err(ActionError::Blocked {
                path: path.to_owned(),
                line,
                reason: "无法安全生成脱敏副本",
            });
        }
        let fingerprint = digest(&*bytes);
        *bytes = out.into_bytes();
        Ok(Some(Self {
            line,
            reason,
            fingerprint,
            marker,
            recipients: HashSet::new(),
            lines,
        }))
    }

    /// A protected line may not be edited, dropped, duplicated or substituted.
    /// Restore it only for this file. Keep the overlay itself masked.
    pub fn restore(&self, path: &str, bytes: &[u8]) -> Res<Vec<u8>> {
        let invalid = || format!("请保留包含脱敏标记的原行，仅修改其他行 · {path}");
        let text = std::str::from_utf8(bytes).map_err(|_| invalid())?;
        if self.lines.is_empty() {
            return Err(invalid());
        }
        let mut lines = self.lines.iter();
        let mut out = Vec::with_capacity(bytes.len());
        for segment in text.split_inclusive('\n') {
            if self.contains_marker(segment) {
                let (masked, original) = lines.next().ok_or_else(invalid)?;
                let line = segment.trim_end_matches(['\r', '\n']);
                if line != masked {
                    return Err(invalid());
                }
                out.extend_from_slice(original.as_bytes());
                out.extend_from_slice(&segment.as_bytes()[line.len()..]);
            } else {
                out.extend_from_slice(segment.as_bytes());
            }
        }
        if lines.next().is_some() {
            return Err(invalid());
        }
        if out.len() > MAX_FILE {
            return Err(format!("还原后文件超过 512 KiB · {path}"));
        }
        Ok(out)
    }
}

// Preserve surrounding code for complete, quoted literals, including several
// fields on one line. For ambiguous syntax hide the remaining value(s) as a
// unit. Keep only structural endings, e.g. the escaped newline of a fixture.
fn mask_line(mut line: &str, mut pos: usize, marker: &str) -> String {
    let mut out = String::new();
    for field in 0.. {
        let (prefix, value) = line.split_at(pos);
        out.push_str(prefix);
        out.push_str(marker);
        // Bound rescanning for extremely long, minified lines.
        if field < 16 {
            if let Some(quote @ ('"' | '\'')) = prefix.chars().next_back() {
                if let Some(end) = value
                    .find(quote)
                    .filter(|&end| !value[..end].contains('\\'))
                {
                    let rest = &value[end + 1..];
                    if rest.trim_start().is_empty()
                        || rest.trim_start().starts_with([',', '}', ']', ';', ')'])
                    {
                        out.push(quote);
                        if let Some((_, Some(next))) = finding(rest) {
                            line = rest;
                            pos = next;
                            continue;
                        }
                        out.push_str(rest);
                        break;
                    }
                }
            }
        }
        let tail = value.trim_end_matches([' ', '\t', '\'', '"', ';', ',', '}', ']', ')']);
        let end = tail.strip_suffix("\\n").unwrap_or(tail);
        let end = end.strip_suffix("\\r").unwrap_or(end);
        out.push_str(&value[end.len()..]);
        break;
    }
    out
}
