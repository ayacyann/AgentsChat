//! Host evidence for a single authorized text candidate. No disk access, path
//! resolution or model inference. Compare the exact UTF-8 buffers including
//! BOM, whitespace and line endings. The display is bounded, not the comparison.

use std::fmt::Write;

/// A single differing line can contain multiple edits. Report the enclosing
/// byte interval, without implying that every byte within it was modified.
fn interval(before: &str, after: &str) -> (usize, usize) {
    let left: usize = before
        .chars()
        .zip(after.chars())
        .take_while(|(a, b)| a == b)
        .map(|(a, _)| a.len_utf8())
        .sum();
    let right: usize = before[left..]
        .chars()
        .rev()
        .zip(after[left..].chars().rev())
        .take_while(|(a, b)| a == b)
        .map(|(a, _)| a.len_utf8())
        .sum();
    (left, right)
}

pub(super) fn compare(before: &str, after: &str) -> String {
    const MAX_ROWS: usize = 12;
    let mut details = String::new();
    let mut changed = 0;
    let (mut covered_before, mut covered_after) = (0, 0);
    let mut row = |line: usize, a: &str, b: &str| {
        if a == b {
            return;
        }
        changed += 1;
        let (left, right) = interval(a, b);
        let (old_end, new_end) = (a.len() - right, b.len() - right);
        covered_before += old_end - left;
        covered_after += new_end - left;
        if changed <= MAX_ROWS {
            let region = if line == 0 {
                "全文".to_owned()
            } else {
                format!("第{line}行")
            };
            let _ = write!(details, "{region}[{left},{old_end})→[{left},{new_end})");
            let (old, new) = (&a[left..old_end], &b[left..new_end]);
            // Never repeat a whole document or a large replacement.
            if old.len() + new.len() <= 64 && old != before && new != after {
                let _ = write!(
                    details,
                    " {}→{}",
                    serde_json::to_string(old).unwrap(),
                    serde_json::to_string(new).unwrap()
                );
            }
            details.push('\n');
        }
    };
    // Pair lines only if all lines correspond. Otherwise use the enclosing
    // range in the entire file, preserving insertions, removals and final LF.
    if before.split_inclusive('\n').count() == after.split_inclusive('\n').count() {
        for (i, (a, b)) in before
            .split_inclusive('\n')
            .zip(after.split_inclusive('\n'))
            .enumerate()
        {
            row(i + 1, a, b);
        }
    } else {
        row(0, before, after);
    }
    let equal = before.len() - covered_before;
    debug_assert_eq!(equal, after.len() - covered_after);
    let scope = if changed > MAX_ROWS {
        format!("共{changed}个差异区间，仅列前{MAX_ROWS}个，不能按下列片段推断全部改动")
    } else {
        format!("共{changed}个差异区间，已全部列出，区间外{equal}字节逐字节相同（含空白及换行）")
    };
    format!(
        "改前 {} 字节 / {} 字符，改后候选 {} 字节 / {} 字符。{scope}。\n{details}",
        before.len(),
        before.chars().count(),
        after.len(),
        after.chars().count()
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compare_uses_the_actual_byte_boundaries_in_both_snapshots() {
        let source = format!(
            "{}/* 样例 */\r\n  gap: 3px;\r\n  color: 朱;\r\n",
            "z".repeat(40_000)
        );
        let updated = source.replace("3px", "19px").replace('朱', "🟠");
        let proof = compare(&source, &updated);
        assert!(proof.contains(&format!(
            "改前 {} 字节 / {} 字符，改后候选 {} 字节 / {} 字符",
            source.len(),
            source.chars().count(),
            updated.len(),
            updated.chars().count()
        )));
        assert!(proof.contains("第2行[7,8)→[7,9) \"3\"→\"19\""));
        assert!(proof.contains("第3行[9,12)→[9,13) \"朱\"→\"🟠\""));
        assert!(proof.contains(&format!("区间外{}字节逐字节相同", source.len() - 4)));
        assert!(!proof.contains("zzzz"));
        assert!(compare("a\r\nb\n", "a\nb").contains("共2个差异区间"));
        assert!(compare("a\nb", "a\n新增\nb").contains("全文[2,2)→[2,9)"));
        assert!(compare("", "\n").contains("全文[0,0)→[0,1)"));
        assert!(compare("\u{feff}x", "x").contains("第1行[0,3)→[0,0)"));
        let many = compare(&"a\n".repeat(13), &"b\n".repeat(13));
        assert!(many.contains("仅列前12个") && !many.contains("已全部列出"));
    }
}
