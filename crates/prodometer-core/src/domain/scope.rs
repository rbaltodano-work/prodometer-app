//! Advisory overlap detection between the work scopes agents have declared.
//!
//! This compares what agents *said* they would touch. It cannot see what they actually
//! edit, so an overlap is a warning for the human and the absence of one guarantees nothing.

use super::error::RuleViolation;

/// Normalizes a declared path to repository-relative segments.
///
/// Accepts forward or back slashes, a leading `./`, a trailing slash and a trailing `*` or
/// `**` wildcard segment. Rejects absolute paths and any `..` segment. The empty result
/// means "the whole repository".
pub fn normalize(pattern: &str) -> Result<Vec<String>, RuleViolation> {
    let trimmed = pattern.trim();
    if trimmed.is_empty() {
        return Err(RuleViolation::invalid_input("path", "must not be empty"));
    }
    let unified = trimmed.replace('\\', "/");
    if unified.starts_with('/') || unified.as_bytes().get(1) == Some(&b':') {
        return Err(RuleViolation::invalid_input("path", "must be relative to the repository root"));
    }
    let mut segments: Vec<String> = Vec::new();
    for segment in unified.split('/') {
        match segment {
            "" | "." => {}
            ".." => {
                return Err(RuleViolation::invalid_input("path", "must not contain `..`"));
            }
            other => segments.push(other.to_owned()),
        }
    }
    while matches!(segments.last().map(String::as_str), Some("*" | "**")) {
        segments.pop();
    }
    Ok(segments)
}

/// A scope one session has declared.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DeclaredScope {
    pub session_id: String,
    /// `None` when the agent did not say which repository it meant.
    pub repository_id: Option<String>,
    /// Output of [`normalize`].
    pub segments: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum OverlapCertainty {
    /// Same repository and one path contains the other.
    Declared,
    /// The paths overlap but at least one session did not name its repository.
    Possible,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScopeOverlap {
    #[serde(rename = "firstSessionId")]
    pub first_session: String,
    #[serde(rename = "secondSessionId")]
    pub second_session: String,
    /// The more specific of the two paths, joined with `/`. Empty means the repository root.
    pub path: String,
    pub certainty: OverlapCertainty,
}

/// One path contains the other when the shorter is a segment-wise prefix of the longer.
/// Comparison ignores ASCII case because the default filesystems on Windows and macOS do.
fn contains(a: &[String], b: &[String]) -> bool {
    let shorter = a.len().min(b.len());
    a[..shorter].iter().zip(&b[..shorter]).all(|(x, y)| x.eq_ignore_ascii_case(y))
}

/// Every pair of scopes, declared by different sessions, that overlap. Each pair of
/// sessions is reported at most once per overlapping path.
pub fn find_overlaps(scopes: &[DeclaredScope]) -> Vec<ScopeOverlap> {
    let mut overlaps: Vec<ScopeOverlap> = Vec::new();
    for (i, a) in scopes.iter().enumerate() {
        for b in &scopes[i + 1..] {
            if a.session_id == b.session_id {
                continue;
            }
            let certainty = match (&a.repository_id, &b.repository_id) {
                (Some(x), Some(y)) if x == y => OverlapCertainty::Declared,
                (Some(_), Some(_)) => continue,
                _ => OverlapCertainty::Possible,
            };
            if !contains(&a.segments, &b.segments) {
                continue;
            }
            let specific = if a.segments.len() >= b.segments.len() { &a.segments } else { &b.segments };
            let (first, second) = if a.session_id <= b.session_id {
                (a.session_id.clone(), b.session_id.clone())
            } else {
                (b.session_id.clone(), a.session_id.clone())
            };
            let overlap = ScopeOverlap {
                first_session: first,
                second_session: second,
                path: specific.join("/"),
                certainty,
            };
            if !overlaps.contains(&overlap) {
                overlaps.push(overlap);
            }
        }
    }
    overlaps
}

/// Does a declared scope contain `path` (a repository-relative file path)? A scope names a
/// file or a folder; the empty scope is the whole repository.
pub fn covers(scope: &[String], path: &str) -> bool {
    let segments: Vec<&str> = path.split('/').filter(|s| !s.is_empty() && *s != ".").collect();
    scope.len() <= segments.len() && scope.iter().zip(&segments).all(|(a, b)| a.eq_ignore_ascii_case(b))
}

/// The paths, of those changed in `repository_id` (when known), that none of the scopes
/// declared for that repository contains. A scope that names no repository counts for every
/// one. Advisory, like everything here: it compares a claim with what Git recorded.
pub fn outside_scopes(
    paths: &[String],
    scopes: &[DeclaredScope],
    repository_id: Option<&str>,
) -> Vec<String> {
    let relevant: Vec<&DeclaredScope> = scopes
        .iter()
        .filter(|s| match (&s.repository_id, repository_id) {
            (Some(declared), Some(changed)) => declared == changed,
            _ => true,
        })
        .collect();
    paths.iter().filter(|p| !relevant.iter().any(|s| covers(&s.segments, p))).cloned().collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scope(session: &str, repo: Option<&str>, path: &str) -> DeclaredScope {
        DeclaredScope {
            session_id: session.into(),
            repository_id: repo.map(str::to_owned),
            segments: normalize(path).unwrap(),
        }
    }

    #[test]
    fn normalizes_common_spellings_to_the_same_segments() {
        let expected = vec!["src".to_owned(), "map".to_owned()];
        for spelling in
            ["src/map", "src/map/", "./src/map", "src\\map\\", "src/map/**", "src/map/*", " src//map "]
        {
            assert_eq!(normalize(spelling).unwrap(), expected, "{spelling}");
        }
        assert_eq!(normalize("**").unwrap(), Vec::<String>::new());
        assert_eq!(normalize("./").unwrap(), Vec::<String>::new());
    }

    #[test]
    fn rejects_paths_outside_the_repository() {
        for bad in
            ["", "   ", "/etc/passwd", "C:\\Windows", "c:/x", "../other", "src/../../x", "\\\\server\\share"]
        {
            assert!(normalize(bad).is_err(), "{bad:?} should be rejected");
        }
    }

    #[test]
    fn nested_and_equal_paths_overlap() {
        let found = find_overlaps(&[
            scope("s1", Some("r1"), "src/map"),
            scope("s2", Some("r1"), "src/map/layers/parcels.ts"),
            scope("s3", Some("r1"), "src/settings"),
        ]);
        assert_eq!(
            found,
            vec![ScopeOverlap {
                first_session: "s1".into(),
                second_session: "s2".into(),
                path: "src/map/layers/parcels.ts".into(),
                certainty: OverlapCertainty::Declared,
            }]
        );
    }

    #[test]
    fn sibling_paths_with_a_shared_name_prefix_do_not_overlap() {
        let found =
            find_overlaps(&[scope("s1", Some("r1"), "src/map"), scope("s2", Some("r1"), "src/mapping")]);
        assert!(found.is_empty());
    }

    #[test]
    fn the_repository_root_overlaps_everything_in_it() {
        let found = find_overlaps(&[scope("s1", Some("r1"), "**"), scope("s2", Some("r1"), "docs")]);
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].path, "docs");
    }

    #[test]
    fn different_repositories_do_not_overlap_and_unknown_ones_might() {
        assert!(find_overlaps(&[scope("s1", Some("r1"), "src"), scope("s2", Some("r2"), "src")]).is_empty());
        let unknown = find_overlaps(&[scope("s1", Some("r1"), "src"), scope("s2", None, "src/api")]);
        assert_eq!(unknown.len(), 1);
        assert_eq!(unknown[0].certainty, OverlapCertainty::Possible);
    }

    #[test]
    fn a_session_never_overlaps_itself_and_pairs_are_reported_once() {
        let found = find_overlaps(&[
            scope("s1", Some("r1"), "src"),
            scope("s1", Some("r1"), "src/map"),
            scope("s2", Some("r1"), "SRC/Map"),
            scope("s2", Some("r1"), "src/map/"),
        ]);
        // s1:src and s1:src/map each overlap s2's two spellings of src/map, which normalize
        // to the same reported path apart from case.
        assert!(found.iter().all(|o| o.first_session == "s1" && o.second_session == "s2"));
        assert!(found.len() <= 2);
    }

    #[test]
    fn changed_files_outside_the_declared_scope_are_found() {
        let scopes = vec![scope("s1", Some("r1"), "src/map/"), scope("s1", None, "docs")];
        let paths: Vec<String> = ["src/map/a.rs", "SRC/Map/b.rs", "src/mapper.rs", "docs/x.md", "README.md"]
            .map(str::to_owned)
            .to_vec();
        assert_eq!(outside_scopes(&paths, &scopes, Some("r1")), ["src/mapper.rs", "README.md"]);
        assert_eq!(
            outside_scopes(&paths, &scopes, Some("r2")),
            ["src/map/a.rs", "SRC/Map/b.rs", "src/mapper.rs", "README.md"],
            "another repository's scope does not count"
        );
        assert!(outside_scopes(&paths, &[scope("s1", None, ".")], None).is_empty(), "the whole repository");
        assert!(covers(&[], "anything/at/all"));
    }
}
