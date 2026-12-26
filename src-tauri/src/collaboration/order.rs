//! Scheduling order is a preference over the approved DAG, never a rewrite
//! of task numbers, routes, permissions or files shared with each worker.
use super::types::*;
use std::collections::HashMap;

// Matching is explicit when users supply a group. Otherwise compare complete
// specialty lists, ignoring order, common separators, case and whitespace.
// Send only anonymous identifiers to the planner, not user-defined group names.
pub fn groups(spec: &Spec) -> Vec<Option<usize>> {
    let mut ids = HashMap::new();
    spec.members
        .iter()
        .enumerate()
        .map(|(i, m)| {
            match spec.order_mode {
                OrderMode::Serial => return Some(1),
                OrderMode::Parallel => return None,
                OrderMode::Specialty => {}
            }
            let key = if m.group.trim().is_empty() {
                let mut terms: Vec<String> = m
                    .skill
                    .split([',', '，', '、', ';', '；', '/', '\n'])
                    .map(|p| {
                        p.split_whitespace()
                            .collect::<Vec<_>>()
                            .join(" ")
                            .to_lowercase()
                    })
                    .filter(|s| !s.is_empty())
                    .collect();
                if terms.is_empty() {
                    return None;
                }
                terms.sort();
                terms.dedup();
                (false, terms)
            } else {
                (true, vec![m.group.trim().to_lowercase()])
            };
            Some(*ids.entry(key).or_insert(i + 1))
        })
        .collect()
}

#[derive(Debug, PartialEq)]
pub struct Dispatch {
    pub index: usize,
    pub wait: Option<usize>,
}

// Visit prerequisites of earlier members first. Linking a group's tasks in
// that topological order cannot deadlock even when a later member must write
// a file before the first member reads it. A wait is scheduling-only, never
// an implicit grant to read another task's output.
pub fn queue(spec: &Spec, cells: &[Cell], stage: usize) -> Vec<Dispatch> {
    let keys = groups(spec);
    let mut indices: Vec<_> = (0..cells.len())
        .filter(|i| cells[*i].task.stage == stage && cells[*i].task.enabled)
        .collect();
    indices.sort_by_key(|i| (cells[*i].task.model, *i));
    let mut visited = vec![false; cells.len()];
    let mut topo = Vec::new();
    fn visit(
        cells: &[Cell],
        id: usize,
        stage: usize,
        visited: &mut [bool],
        result: &mut Vec<usize>,
    ) {
        let t = &cells[id].task;
        if t.stage != stage || visited[id] {
            return;
        }
        visited[id] = true;
        let mut parents: Vec<_> = t.dependencies().map(|n| n - 1).collect();
        parents.sort_by_key(|i| (cells[*i].task.model, *i));
        for prev in parents {
            visit(cells, prev, stage, visited, result);
        }
        result.push(id);
    }
    for i in &indices {
        visit(cells, *i, stage, &mut visited, &mut topo);
    }
    let mut tail = HashMap::new();
    let mut waits = vec![None; cells.len()];
    for i in topo {
        if let Some(key) = keys[cells[i].task.model - 1] {
            waits[i] = tail.insert(key, i);
        }
    }
    indices
        .into_iter()
        .map(|index| Dispatch {
            index,
            wait: waits[index],
        })
        .collect()
}
