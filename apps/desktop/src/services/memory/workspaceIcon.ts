// The icon that suits a workspace's name, for the stand-in. A port of
// `default_workspace_icon` in prodometer-core (`domain/workspace.rs`): the words and their
// icons are the same, in the same order, and `workspaceIcon.test.ts` holds both to the same
// cases.

import { DEFAULT_WORKSPACE_ICON, type WorkspaceIconName } from '../../domain/types';

/** Words in a workspace's name, and the icon each suggests. Earlier lines win. */
const NAME_HINTS: ReadonlyArray<readonly [WorkspaceIconName, readonly string[]]> = [
  ['briefcase', ['work', 'office', 'job', 'business', 'company', 'career', 'professional', 'employer', 'client', 'clients']],
  ['user', ['personal', 'me', 'myself', 'private']],
  ['home', ['home', 'house', 'household', 'family', 'life']],
  ['school', ['school', 'university', 'college', 'class', 'classes', 'course', 'courses', 'study', 'studies', 'education', 'learning']],
  ['code', ['code', 'coding', 'dev', 'development', 'engineering', 'software', 'programming', 'hacking']],
  ['rocket', ['startup', 'launch', 'side', 'venture']],
  ['users', ['team', 'teams', 'group', 'community', 'club']],
  ['flask', ['lab', 'research', 'science', 'experiments', 'experiment']],
  ['book', ['reading', 'books', 'book', 'writing', 'library', 'notes']],
  ['plane', ['travel', 'trip', 'trips', 'vacation', 'holiday', 'holidays']],
  ['heart', ['health', 'fitness', 'wellness', 'volunteer', 'charity']],
  ['leaf', ['garden', 'gardening', 'nature', 'outdoors', 'farm']],
  ['camera', ['photo', 'photos', 'photography', 'video', 'film']],
  ['cart', ['shop', 'shopping', 'store', 'shops', 'ecommerce']],
  ['palette', ['design', 'art', 'creative', 'hobby', 'hobbies', 'craft', 'crafts', 'music']],
  ['wrench', ['maintenance', 'repairs', 'repair', 'diy', 'workshop', 'ops', 'operations']],
  ['building', ['corporate', 'enterprise', 'agency', 'firm', 'organization', 'organisation']],
  ['globe', ['web', 'website', 'international', 'global', 'public']],
];

/** The icon for "Work" (a briefcase), "Personal" (a person), "Home" (a house) and so on; the briefcase when the name suggests nothing. */
export function defaultWorkspaceIcon(name: string): WorkspaceIconName {
  const words = new Set(name.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean));
  return NAME_HINTS.find(([, hints]) => hints.some((hint) => words.has(hint)))?.[0] ?? DEFAULT_WORKSPACE_ICON;
}
