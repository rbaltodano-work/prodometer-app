import { useThemes } from '../../app/theme';
import { THEME_LINK_ICON } from '../../ui/icons';
import { ThemeSwitch } from '../../ui/ThemeSwitch';

/**
 * The page content's theme and the side bar's, one switch above the other. A line runs from
 * the right of the first round and down to the right of the second, with a link button in
 * its middle. Linked (the default), choosing either theme chooses both; the button unlinks
 * them so each is chosen on its own, and links them again, the side bar taking the page
 * content's theme.
 */
export function ThemeSettings() {
  const [themes, { setPage, setSidebar, setLinked }] = useThemes();
  const Icon = themes.linked ? THEME_LINK_ICON.linked : THEME_LINK_ICON.unlinked;
  return (
    <div className="theme-settings" data-linked={themes.linked}>
      <span className="theme-settings-label" aria-hidden="true">
        Page content
      </span>
      <ThemeSwitch label="Page content theme" value={themes.page} onChange={setPage} />
      <span className="theme-settings-label" aria-hidden="true">
        Side bar
      </span>
      <ThemeSwitch label="Side bar theme" value={themes.sidebar} onChange={setSidebar} />
      <div className="theme-link">
        <span className="theme-link-line" aria-hidden="true" />
        <button
          type="button"
          className="theme-link-button"
          aria-pressed={themes.linked}
          aria-label="Link the page content and side bar themes"
          title={
            themes.linked
              ? 'Linked: choosing one theme chooses both. Click to choose each on its own.'
              : 'Not linked: each theme is chosen on its own. Click to link them; the side bar takes the page content’s theme.'
          }
          onClick={() => setLinked(!themes.linked)}
        >
          <Icon className="theme-link-icon" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
