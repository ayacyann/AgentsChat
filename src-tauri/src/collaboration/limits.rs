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
    model: String,
    cap: usize,
    client: String,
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
    if held.len() >= 6 {
        return Err("等待全局并发空位".into());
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
    if !new.client.is_empty() && held.iter().any(|r| r.client == new.client) {
        return Err("等待同一客户端的独立会话".into());
    }
    let mut cap = new.cap;
    let mut used = 0;
    for r in held.iter().filter(|r| r.owner == new.owner) {
        if r.model == new.model {
            return Err("等待相同账号的模型空位".into());
        }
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
pub fn chat(owner: &str, model: &str) -> Res<Lease> {
    take(Hold {
        id: uuid::Uuid::new_v4(),
        owner: owner.to_lowercase(),
        model: model.to_lowercase(),
        cap: 1,
        client: String::new(),
        root: String::new(),
        reads: vec![],
        writes: vec![],
    })
}
pub fn job(r: &Route, limit: usize, root: &str, t: &Task) -> Res<Lease> {
    take(Hold {
        id: uuid::Uuid::new_v4(),
        owner: account(r),
        model: r.model.to_lowercase(),
        cap: limit,
        client: if r.engine == "direct" {
            String::new()
        } else {
            r.engine.clone()
        },
        root: root.to_lowercase(),
        reads: t.reads.iter().map(|p| p.to_lowercase()).collect(),
        writes: t.writes.iter().map(|p| p.to_lowercase()).collect(),
    })
}
