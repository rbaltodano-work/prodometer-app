//! Workspace rules.

/// The icons a workspace can have, by name, in the order the picker shows them. The
/// interface draws each name (`WORKSPACE_ICON` in `ui/icons.ts`); the registry's `icon`
/// column holds the same list as a CHECK.
pub const WORKSPACE_ICONS: [&str; 20] = [
    "briefcase",
    "building",
    "home",
    "user",
    "users",
    "laptop",
    "code",
    "wrench",
    "rocket",
    "flask",
    "book",
    "school",
    "palette",
    "camera",
    "heart",
    "star",
    "leaf",
    "globe",
    "cart",
    "plane",
];

/// The icon for a workspace whose name suggests nothing in particular.
pub const DEFAULT_WORKSPACE_ICON: &str = "briefcase";

/// The icon named `text`, if it is one of [`WORKSPACE_ICONS`].
pub fn parse_workspace_icon(text: &str) -> Option<&'static str> {
    WORKSPACE_ICONS.into_iter().find(|icon| *icon == text)
}

/// Words in a workspace's name, and the icon each suggests. Earlier lines win when a name
/// has words from several.
const NAME_HINTS: [(&str, &[&str]); 18] = [
    (
        "briefcase",
        &[
            "work",
            "office",
            "job",
            "business",
            "company",
            "career",
            "professional",
            "employer",
            "client",
            "clients",
        ],
    ),
    ("user", &["personal", "me", "myself", "private"]),
    ("home", &["home", "house", "household", "family", "life"]),
    (
        "school",
        &[
            "school",
            "university",
            "college",
            "class",
            "classes",
            "course",
            "courses",
            "study",
            "studies",
            "education",
            "learning",
        ],
    ),
    ("code", &["code", "coding", "dev", "development", "engineering", "software", "programming", "hacking"]),
    ("rocket", &["startup", "launch", "side", "venture"]),
    ("users", &["team", "teams", "group", "community", "club"]),
    ("flask", &["lab", "research", "science", "experiments", "experiment"]),
    ("book", &["reading", "books", "book", "writing", "library", "notes"]),
    ("plane", &["travel", "trip", "trips", "vacation", "holiday", "holidays"]),
    ("heart", &["health", "fitness", "wellness", "volunteer", "charity"]),
    ("leaf", &["garden", "gardening", "nature", "outdoors", "farm"]),
    ("camera", &["photo", "photos", "photography", "video", "film"]),
    ("cart", &["shop", "shopping", "store", "shops", "ecommerce"]),
    ("palette", &["design", "art", "creative", "hobby", "hobbies", "craft", "crafts", "music"]),
    ("wrench", &["maintenance", "repairs", "repair", "diy", "workshop", "ops", "operations"]),
    ("building", &["corporate", "enterprise", "agency", "firm", "organization", "organisation"]),
    ("globe", &["web", "website", "international", "global", "public"]),
];

/// The icon that suits a workspace's name: the briefcase for "Work", a person for
/// "Personal", a house for "Home", and so on, going by the words in the name. A name
/// that suggests nothing gets the briefcase.
pub fn default_workspace_icon(name: &str) -> &'static str {
    let lowered = name.to_lowercase();
    let words: Vec<&str> = lowered.split(|c: char| !c.is_alphanumeric()).filter(|w| !w.is_empty()).collect();
    NAME_HINTS
        .iter()
        .find(|(_, hints)| words.iter().any(|word| hints.contains(word)))
        .map_or(DEFAULT_WORKSPACE_ICON, |(icon, _)| *icon)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_listed_name_is_an_icon() {
        for icon in WORKSPACE_ICONS {
            assert_eq!(parse_workspace_icon(icon), Some(icon));
        }
        assert_eq!(parse_workspace_icon("Briefcase"), None);
        assert_eq!(parse_workspace_icon("<svg>"), None);
        assert_eq!(parse_workspace_icon(""), None);
    }

    #[test]
    fn every_hint_points_at_a_listed_icon() {
        for (icon, hints) in NAME_HINTS {
            assert!(parse_workspace_icon(icon).is_some(), "{icon}");
            assert!(!hints.is_empty());
            assert!(hints.iter().all(|h| *h == h.to_lowercase()), "{icon}: hints are lower case");
        }
    }

    #[test]
    fn a_common_name_gets_a_fitting_icon_and_others_the_briefcase() {
        for (name, icon) in [
            ("Work", "briefcase"),
            ("  work  ", "briefcase"),
            ("Day job", "briefcase"),
            ("Client work", "briefcase"),
            ("Personal", "user"),
            ("personal projects", "user"),
            ("Home", "home"),
            ("Family", "home"),
            ("School", "school"),
            ("Side projects", "rocket"),
            ("Home lab", "home"),
            ("R&D lab", "flask"),
            ("Travel", "plane"),
            ("Photography", "camera"),
            ("Acme", "briefcase"),
            ("", "briefcase"),
            ("Workshop", "wrench"),
        ] {
            assert_eq!(default_workspace_icon(name), icon, "{name}");
        }
    }
}
