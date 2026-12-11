//! The shape of a Markdown file, for showing it as a page: its title, its opening
//! paragraph, its section headings, and the other Markdown files in the same repository it
//! points to. A port of `apps/desktop/markdown-outline.mjs`; it only reads text.

use std::collections::{BTreeSet, HashMap};
use std::sync::LazyLock;

use regex::Regex;
use serde::Serialize;

const MAX_SUMMARY: usize = 240;
const MAX_HEADINGS: usize = 8;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DocumentOutline {
    pub title: Option<String>,
    pub summary: Option<String>,
    pub headings: Vec<String>,
    pub links: Vec<String>,
}

fn re(pattern: &str) -> Regex {
    Regex::new(pattern).expect("a valid pattern")
}

static PLAIN: LazyLock<Vec<(Regex, &'static str)>> = LazyLock::new(|| {
    vec![
        (re(r"(?s)<!--.*?-->"), ""),
        (re(r"!\[[^\]]*\]\([^)]*\)"), ""),
        (re(r"!\[[^\]]*\]\[[^\]]*\]"), ""),
        (re(r"\[([^\]]*)\]\([^)]*\)"), "$1"),
        (re(r"\[([^\]]*)\]\[[^\]]*\]"), "$1"),
        (re(r"<[^>]+>"), ""),
        (re(r"`([^`]*)`"), "$1"),
        (re(r"\*\*(.+?)\*\*"), "$1"),
        (re(r"__(.+?)__"), "$1"),
        (re(r"(^|[\s(])\*([^\s*][^*]*?)\*([\s).,;:!?]|$)"), "$1$2$3"),
        (re(r"\s+"), " "),
    ]
});
static NOT_PROSE: LazyLock<Regex> =
    LazyLock::new(|| re(r"^(<|\||[-*+] |\d+[.)] |!\[|\[!\[|---|===|\[[^\]]+\]:)"));
static FENCE: LazyLock<Regex> = LazyLock::new(|| re(r"^\s{0,3}(`{3,}|~{3,})"));
static LINK: LazyLock<Regex> = LazyLock::new(|| re(r"\]\(\s*(<[^>]*>|[^)\s]+)"));
static DEFINITION: LazyLock<Regex> = LazyLock::new(|| re(r"^\s{0,3}\[[^\]]+\]:\s*(\S+)"));
static NAMED: LazyLock<Regex> = LazyLock::new(|| re(r"(?i)((?:\.{1,2}/)*[\w.-]+(?:/[\w.-]+)*\.md)"));
static HEADING: LazyLock<Regex> = LazyLock::new(|| re(r"^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$"));
static SCHEME: LazyLock<Regex> = LazyLock::new(|| re(r"(?i)^[a-z][a-z0-9+.-]*:"));

/// Inline Markdown reduced to the words a reader sees.
pub fn plain_text(markdown: &str) -> String {
    let mut text = markdown.to_owned();
    for (pattern, replacement) in PLAIN.iter() {
        text = pattern.replace_all(&text, *replacement).into_owned();
    }
    text.trim().to_owned()
}

fn shorten(text: &str) -> String {
    if text.chars().count() <= MAX_SUMMARY {
        return text.to_owned();
    }
    let cut: String = text.chars().take(MAX_SUMMARY).collect();
    let kept = match cut.rfind(' ') {
        Some(space) if cut[..space].chars().count() > MAX_SUMMARY / 2 => &cut[..space],
        _ => cut.as_str(),
    };
    format!("{}…", kept.trim_end_matches([' ', ',', ';', ':', '.']))
}

fn is_prose(line: &str) -> bool {
    let trimmed = line.trim();
    if NOT_PROSE.is_match(trimmed) {
        return false;
    }
    !plain_text(trimmed.strip_prefix("> ").or_else(|| trimmed.strip_prefix('>')).unwrap_or(trimmed))
        .is_empty()
}

/// `target` resolved against the folder of `from` (or the repository root when it starts
/// with "/"), as a repository-relative path; `None` when it leaves the repository.
pub fn resolve_link(from: &str, target: &str) -> Option<String> {
    let mut parts: Vec<&str> = if target.starts_with('/') {
        Vec::new()
    } else {
        let mut p: Vec<&str> = from.split('/').collect();
        p.pop();
        p
    };
    for segment in target.split('/') {
        match segment {
            "" | "." => {}
            ".." => {
                parts.pop()?;
            }
            s => parts.push(s),
        }
    }
    (!parts.is_empty()).then(|| parts.join("/"))
}

fn percent_decode(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(b) = u8::from_str_radix(&text[i + 1..i + 3], 16) {
                out.push(b);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8(out).unwrap_or_else(|_| text.to_owned())
}

fn clean_target(raw: &str) -> Option<String> {
    let trimmed = raw.trim().trim_start_matches('<').trim_end_matches('>');
    let target = trimmed.split(['#', '?']).next().unwrap_or("");
    if target.is_empty() || SCHEME.is_match(target) || target.starts_with("//") {
        return None;
    }
    let target = percent_decode(target);
    target.to_lowercase().ends_with(".md").then(|| target.replace('\\', "/"))
}

/// The outline of `text`, the file at `path` among the repository's Markdown files `known`.
pub fn outline(text: &str, path: &str, known: &[String]) -> DocumentOutline {
    let by_lower: HashMap<String, &String> = known.iter().map(|k| (k.to_lowercase(), k)).collect();
    let find = |candidate: Option<String>| {
        candidate.and_then(|c| by_lower.get(&c.to_lowercase()).map(|k| (*k).clone()))
    };

    let text = text.strip_prefix('\u{feff}').unwrap_or(text).replace("\r\n", "\n");
    let lines: Vec<&str> = text.split('\n').collect();
    let mut start = 0;
    if lines.first().is_some_and(|l| l.trim() == "---") {
        if let Some(end) = lines.iter().enumerate().skip(1).find(|(_, l)| l.trim() == "---").map(|(i, _)| i) {
            start = end + 1;
        }
    }

    let mut title: Option<String> = None;
    let mut summary: Option<String> = None;
    let mut headings = Vec::new();
    let mut links = BTreeSet::new();
    let mut paragraph: Vec<String> = Vec::new();
    let mut fence: Option<String> = None;
    let mut comment = false;

    let flush = |paragraph: &mut Vec<String>, summary: &mut Option<String>| {
        if summary.is_none() && !paragraph.is_empty() {
            let joined = paragraph
                .iter()
                .map(|l| l.strip_prefix("> ").or_else(|| l.strip_prefix('>')).unwrap_or(l))
                .collect::<Vec<_>>()
                .join(" ");
            let words = plain_text(&joined);
            if words.chars().count() >= 12 {
                *summary = Some(shorten(&words));
            }
        }
        paragraph.clear();
    };
    let link = |raw: &str, relative_only: bool, links: &mut BTreeSet<String>| {
        let Some(target) = clean_target(raw) else { return };
        let found = find(resolve_link(path, &target)).or_else(|| {
            if relative_only {
                None
            } else {
                find(resolve_link("", &target))
            }
        });
        if let Some(found) = found {
            if found != path {
                links.insert(found);
            }
        }
    };

    for line in lines.iter().skip(start) {
        let fence_mark = FENCE.captures(line).map(|c| c[1].to_owned());
        if let Some(open) = &fence {
            if let Some(mark) = &fence_mark {
                if mark.chars().next() == open.chars().next() && mark.len() >= open.len() {
                    fence = None;
                }
            }
            continue;
        }
        if let Some(mark) = fence_mark {
            flush(&mut paragraph, &mut summary);
            fence = Some(mark);
            continue;
        }
        if comment {
            if line.contains("-->") {
                comment = false;
            }
            continue;
        }
        if line.trim_start().starts_with("<!--") && !line.contains("-->") {
            flush(&mut paragraph, &mut summary);
            comment = true;
            continue;
        }

        // Links written as links resolve from this file's folder, as GitHub resolves them.
        for c in LINK.captures_iter(line) {
            link(&c[1], true, &mut links);
        }
        if let Some(c) = DEFINITION.captures(line) {
            link(&c[1], true, &mut links);
        }
        // A file named in the text, such as `docs/plan.md`: from this folder, else the root.
        for m in NAMED.find_iter(line) {
            let before = line[..m.start()].chars().next_back();
            let after = line[m.end()..].chars().next();
            let blocked_before = before.is_some_and(|c| c.is_alphanumeric() || "_/.-]".contains(c));
            let blocked_after = after.is_some_and(|c| c.is_alphanumeric() || "_/-".contains(c));
            if !blocked_before && !blocked_after {
                link(m.as_str(), false, &mut links);
            }
        }

        if let Some(c) = HEADING.captures(line) {
            flush(&mut paragraph, &mut summary);
            let words = plain_text(&c[2]);
            if words.is_empty() {
                continue;
            }
            let level = c[1].len();
            if level == 1 && title.is_none() {
                title = Some(words);
            } else if level == 2 && headings.len() < MAX_HEADINGS {
                headings.push(words);
            }
            continue;
        }
        if line.trim().is_empty() {
            flush(&mut paragraph, &mut summary);
        } else if summary.is_none() && is_prose(line) {
            paragraph.push(line.trim().to_owned());
        } else {
            flush(&mut paragraph, &mut summary);
        }
    }
    flush(&mut paragraph, &mut summary);

    DocumentOutline { title, summary, headings, links: links.into_iter().collect() }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn known() -> Vec<String> {
        ["README.md", "docs/plan.md", "docs/adr/one.md", "AGENTS.md"].map(String::from).to_vec()
    }

    #[test]
    fn title_summary_and_headings_are_read() {
        let text = "---\ntitle: x\n---\n# The **Plan**\n\n[![badge](b.svg)](x)\n\nThis paragraph explains what the plan is for and who reads it.\n\n## Goals\n\n```\n# not a heading\n```\n## Risks\n";
        let o = outline(text, "docs/plan.md", &known());
        assert_eq!(o.title.as_deref(), Some("The Plan"));
        assert_eq!(
            o.summary.as_deref(),
            Some("This paragraph explains what the plan is for and who reads it.")
        );
        assert_eq!(o.headings, ["Goals", "Risks"]);
    }

    #[test]
    fn links_resolve_from_the_file_and_names_from_the_root() {
        let text = "See [one](adr/one.md#top), [readme](../README.md) and https://x.com/docs/plan.md.\nAlso AGENTS.md and `docs/plan.md`.";
        let o = outline(text, "docs/plan.md", &known());
        assert_eq!(o.links, ["AGENTS.md", "README.md", "docs/adr/one.md"]);
        assert_eq!(resolve_link("docs/plan.md", "../../x.md"), None);
        assert_eq!(resolve_link("docs/plan.md", "/README.md").as_deref(), Some("README.md"));
    }

    #[test]
    fn long_summaries_are_shortened_at_a_word() {
        let long = "word ".repeat(80);
        let o = outline(&long, "README.md", &known());
        let summary = o.summary.unwrap();
        assert!(summary.ends_with('…'));
        assert!(summary.chars().count() <= MAX_SUMMARY + 1);
    }
}
