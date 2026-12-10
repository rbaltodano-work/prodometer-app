//! Text matching for search. The same rules as the browser stand-in
//! (`apps/desktop/src/services/memory/search.ts`), so both find the same things in the
//! same order.
//!
//! A thing matches when every word of the query appears somewhere in its text, case
//! ignored. An exact identifier comes first, then titles that start with the query,
//! titles that contain it, titles that hold all its words, and last, things where the
//! words appear only elsewhere.

pub const EXACT_ID: u32 = 100;
pub const TITLE_STARTS: u32 = 80;
pub const TITLE_CONTAINS: u32 = 60;
pub const TITLE_HAS_WORDS: u32 = 40;
pub const ELSEWHERE: u32 = 20;

/// Characters kept before the found word in an excerpt, and the excerpt's length.
const BEFORE: usize = 40;
const LENGTH: usize = 120;

/// One searchable thing.
#[derive(Debug, Clone, Copy)]
pub struct Searchable<'a> {
    pub title: &'a str,
    /// A task's `ATLAS-12` or a project's `ATLAS`.
    pub display_id: Option<&'a str>,
    /// Other text, in the order an excerpt should prefer it.
    pub other: &'a [&'a str],
}

pub fn query_words(text: &str) -> Vec<String> {
    text.to_lowercase().split_whitespace().map(str::to_owned).collect()
}

/// The score of a match, or `None` when some word appears nowhere.
pub fn match_score(query: &str, item: &Searchable<'_>) -> Option<u32> {
    let words = query_words(query);
    if words.is_empty() {
        return None;
    }
    let phrase = words.join(" ");
    let title = item.title.to_lowercase();
    let id = item.display_id.unwrap_or("").to_lowercase();
    let mut everything = vec![title.clone(), id.clone()];
    everything.extend(item.other.iter().map(|text| text.to_lowercase()));
    let everything = everything.join("\n");
    if !words.iter().all(|word| everything.contains(word.as_str())) {
        return None;
    }
    Some(if !id.is_empty() && id == phrase {
        EXACT_ID
    } else if title.starts_with(&phrase) {
        TITLE_STARTS
    } else if title.contains(&phrase) {
        TITLE_CONTAINS
    } else if words.iter().all(|word| title.contains(word.as_str()) || id.contains(word.as_str())) {
        TITLE_HAS_WORDS
    } else {
        ELSEWHERE
    })
}

fn one_line(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// One line to show under the title: where a word missing from the title was found,
/// trimmed around it, or else the start of the first text there is.
pub fn excerpt(query: &str, item: &Searchable<'_>) -> String {
    let title = item.title.to_lowercase();
    let id = item.display_id.unwrap_or("").to_lowercase();
    let missing = query_words(query)
        .into_iter()
        .find(|word| !title.contains(word.as_str()) && !id.contains(word.as_str()));
    let texts: Vec<String> =
        item.other.iter().map(|text| one_line(text)).filter(|text| !text.is_empty()).collect();
    if let Some(word) = missing {
        for text in &texts {
            let chars: Vec<char> = text.chars().collect();
            let Some(at) = find_ignoring_case(&chars, &word) else { continue };
            let start = at.saturating_sub(BEFORE);
            let end = chars.len().min(start + LENGTH);
            let middle: String = chars[start..end].iter().collect();
            let before = if start > 0 { "…" } else { "" };
            let after = if end < chars.len() { "…" } else { "" };
            return format!("{before}{}{after}", middle.trim());
        }
    }
    let first = texts.first().map_or("", String::as_str);
    let chars: Vec<char> = first.chars().collect();
    if chars.len() > LENGTH {
        format!("{}…", chars[..LENGTH].iter().collect::<String>().trim())
    } else {
        first.to_owned()
    }
}

/// The character position where `word` (already lower case) starts in `text`, case
/// ignored character by character.
fn find_ignoring_case(text: &[char], word: &str) -> Option<usize> {
    let word: Vec<char> = word.chars().collect();
    if word.is_empty() || word.len() > text.len() {
        return None;
    }
    let lower = |c: char| c.to_lowercase().next().unwrap_or(c);
    (0..=text.len() - word.len())
        .find(|&at| text[at..at + word.len()].iter().zip(&word).all(|(&c, &w)| lower(c) == w))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scores_identifier_title_start_title_title_words_and_elsewhere_in_that_order() {
        let item =
            Searchable { title: "Add county filter", display_id: Some("ATLAS-1"), other: &["By owner"] };
        let scores: Vec<_> = ["atlas-1", "add county", "county filter", "filter add", "owner"]
            .iter()
            .map(|q| match_score(q, &item))
            .collect();
        assert_eq!(
            scores,
            [
                Some(EXACT_ID),
                Some(TITLE_STARTS),
                Some(TITLE_CONTAINS),
                Some(TITLE_HAS_WORDS),
                Some(ELSEWHERE)
            ]
        );
        assert_eq!(match_score("missing", &item), None);
        assert_eq!(match_score("   ", &item), None);
        assert_eq!(match_score("OWNER add", &item), Some(ELSEWHERE), "every word, any order, case ignored");
    }

    #[test]
    fn shows_the_text_around_a_word_found_outside_the_title_on_one_line() {
        let body = format!("{} the county\ncolumn {}", "x".repeat(100), "y".repeat(200));
        let text = excerpt(
            "export county",
            &Searchable { title: "Export parcels", display_id: None, other: &[&body] },
        );
        assert!(text.starts_with('…'));
        assert!(text.ends_with('…'));
        assert!(text.contains("the county column"));
        assert!(!text.contains('\n'));
    }

    #[test]
    fn shows_the_start_of_the_text_when_the_title_holds_every_word() {
        let item = Searchable { title: "Export parcels", display_id: None, other: &["", "Write a CSV."] };
        assert_eq!(excerpt("export", &item), "Write a CSV.");
    }
}
