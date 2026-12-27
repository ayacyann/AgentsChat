//! Atomic acquisition across all projects and the legacy chat window.
use super::types::*;
use crate::routes::Route;
use std::sync::{LazyLock, Mutex};
pub fn account(r: &Route) -> String {
    if r.magpie() {
        format!("magpie:{}", r.model.split('/').next().unwrap_or("")).to_lowercase()
    } else if r.native() {
        format!("client:{}", r.engine)
    } else {
        format!("api:{}", r.base.trim_end_matches("/v1").to_lowercase())
    }
}
struct Hold {
    id: uuid::Uuid,
    owner: String,
    cap: usize,
    root: String,
    reads: Vec<String>,
    writes: Vec<String>,
}
pub struct Lease(uuid::Uuid);
static LEASES: LazyLock<Mutex<Vec<Hold>>> = LazyLock::new(Default::default);
impl Drop for Lease {
    fn drop(&mut self) {
        LEASES.lock().unwrap().retain(|r| r.id != self.0);
    }
}
fn overlap(a: &[String], b: &[String]) -> bool {
    a.iter().any(|x| {
        b.iter()
            .any(|y| super::workspace::contains(x, y) || super::workspace::contains(y, x))
    })
}
fn take(new: Hold) -> Res<Lease> {
    let mut held = LEASES.lock().unwrap();
    if held.len() >= 16 {
        return Err("应用全局并发上限已达到 16，请稍后重试".into());
    }
    for r in held.iter() {
        if !r.root.is_empty()
            && r.root == new.root
            && (overlap(&r.writes, &new.writes)
                || overlap(&r.reads, &new.writes)
                || overlap(&r.writes, &new.reads))
        {
            return Err("同一文件正在被读写，等待文件锁".into());
        }
    }
    // A client name identifies a route, not a process-wide mutex. Separate
    // conversations may use the same client concurrently. Provider-side
    // limits are surfaced by the route call and remain retryable in the UI.
    let mut cap = new.cap;
    let mut used = 0;
    // Project tasks share the configured account limit across active project
    // roots. Interactive chats have an empty root and are intentionally
    // excluded from this project-account pool.
    for r in held
        .iter()
        .filter(|r| r.owner == new.owner && !r.root.is_empty() && !new.root.is_empty())
    {
        cap = cap.min(r.cap);
        used += 1;
    }
    if used >= cap {
        return Err("等待同一账号的并发空位".into());
    }
    let id = new.id;
    held.push(new);
    Ok(Lease(id))
}
pub fn chat(owner: &str, _model: &str) -> Res<Lease> {
    take(Hold {
        id: uuid::Uuid::new_v4(),
        owner: owner.to_lowercase(),
        // Interactive chats are independent contexts. Keep a generous local
        // ceiling while allowing the actual provider to report its own limit.
        cap: 16,
        root: String::new(),
        reads: vec![],
        writes: vec![],
    })
}
pub fn job(r: &Route, limit: usize, root: &str, t: &Task) -> Res<Lease> {
    take(Hold {
        id: uuid::Uuid::new_v4(),
        owner: account(r),
        cap: limit,
        root: root.to_lowercase(),
        reads: t.reads.iter().map(|p| p.to_lowercase()).collect(),
        writes: t.writes.iter().map(|p| p.to_lowercase()).collect(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn interactive_same_model_contexts_can_run_together() {
        let owner = format!("test-chat-{}", uuid::Uuid::new_v4());
        let first = chat(&owner, "gpt-6.3-astra").expect("first chat lease");
        let second = chat(&owner, "gpt-6.3-astra").expect("second chat lease");
        drop(first);
        drop(second);
    }

    #[test]
    fn project_account_limit_is_separate_from_interactive_chats() {
        let route = Route {
            id: "test-route".into(),
            via_magpie: false,
            engine: "test".into(),
            base: format!("http://localhost/{}", uuid::Uuid::new_v4()),
            model: "model".into(),
            auth: "none".into(),
            reasoning: None,
        };
        let task = Task::default();
        let first = job(&route, 1, "root-a", &task).expect("first project lease");
        assert!(job(&route, 1, "root-b", &task).is_err());
        assert!(chat("project-chat", "model").is_ok());
        drop(first);
    }
}
