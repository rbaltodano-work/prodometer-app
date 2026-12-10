// Icons for menu options, in one place so one meaning has one icon across the app
// (design system: "Icons in menus"). Lucide outline icons, except projects, which use the
// coloured folder from the design file; the sidebar uses the same ones for Projects
// (FolderIcon) and Tasks (ListChecks).

import {
  Archive,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  BadgeCheck,
  BookText,
  Bot,
  Briefcase,
  Calendar1,
  CalendarRange,
  CalendarSync,
  ChevronsDown,
  ChevronsUp,
  Circle,
  CircleAlert,
  CircleCheck,
  CircleDashed,
  CircleDollarSign,
  CircleDot,
  CircleEllipsis,
  CircleOff,
  Clock,
  Ellipsis,
  Equal,
  Eye,
  Figma,
  FileText,
  Flag,
  FolderGit2,
  FolderOpen,
  Gauge,
  GitBranch,
  GitCommitHorizontal,
  GitPullRequest,
  Github,
  Globe,
  Hammer,
  Hand,
  Handshake,
  History,
  Layers,
  ListChecks,
  Mail,
  MessageSquare,
  MessagesSquare,
  Monitor,
  Moon,
  NotebookPen,
  Pause,
  PencilRuler,
  Phone,
  PiggyBank,
  Pin,
  Play,
  Plug,
  Presentation,
  Receipt,
  RefreshCw,
  Repeat,
  Rocket,
  Sheet,
  ShieldCheck,
  SquarePen,
  Sun,
  Telescope,
  Trash2,
  TrendingUp,
  User,
  Users,
  UserX,
  Video,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import type { LinkKind } from './linkKind';
import type { ActorKind, Cadence, Certainty, Channel, ContextCategory, Priority, ProgressMethod, ProjectStatus, TaskStatus, ValueCategory } from '../domain/types';
import { FolderIcon } from './FolderIcon';
import type { SelectOption } from './Select';

/** "All …", "Any …", "Anyone": every option at once. */
export const ALL_ICON = Layers;
/** "None", "Not decided": no value. */
export const NONE_ICON = CircleOff;

// Kinds of thing
export const WORKSPACE_ICON = Briefcase;
export const PROJECT_ICON = FolderIcon;
export const TASK_ICON = ListChecks;
export const MILESTONE_ICON = Flag;
export const REPOSITORY_ICON = FolderGit2;
export const CONTEXT_ICON = BookText;
export const VALUE_ICON = CircleDollarSign;
export const REQUEST_ICON = MessagesSquare;
export const MOVE_UP_ICON = ArrowUp;
export const MOVE_DOWN_ICON = ArrowDown;
/** Deleting something for good. */
export const DELETE_ICON = Trash2;
/** Back up one level, such as from a project to the Projects page. */
export const BACK_ICON = ArrowLeft;

export const TASK_STATUS_ICON: Record<TaskStatus, LucideIcon> = {
  backlog: CircleDashed,
  todo: Circle,
  in_progress: CircleDot,
  in_review: CircleEllipsis,
  done: CircleCheck,
};

export const PRIORITY_ICON: Record<Priority, LucideIcon> = { low: ChevronsDown, medium: Equal, high: ChevronsUp, urgent: CircleAlert };

export const PROJECT_STATUS_ICON: Record<ProjectStatus, LucideIcon> = {
  planning: PencilRuler,
  active: Play,
  on_hold: Pause,
  maintenance: Wrench,
  completed: CircleCheck,
  archived: Archive,
};

export const PROGRESS_METHOD_ICON: Record<ProgressMethod, LucideIcon> = { manual: Hand, milestones: MILESTONE_ICON, tasks: TASK_ICON };

export const CONTEXT_CATEGORY_ICON: Record<ContextCategory, LucideIcon> = { persistent: Pin, working: NotebookPen, historical: History };

export const VALUE_CATEGORY_ICON: Record<ValueCategory, LucideIcon> = {
  vendor_quote: FileText,
  recurring_vendor_cost: Repeat,
  implementation_cost: Hammer,
  internal_maintenance_cost: Wrench,
  actual_internal_expense: Receipt,
  cost_avoidance: ShieldCheck,
  savings: PiggyBank,
  revenue: TrendingUp,
  hours_saved: Clock,
  operational_improvement: Gauge,
};

export const CERTAINTY_ICON: Record<Certainty, LucideIcon> = { projected: Telescope, verified: BadgeCheck };

export const CADENCE_ICON: Record<Cadence, LucideIcon> = { one_time: Calendar1, monthly: CalendarRange, annual: CalendarSync };
/** How many years the Overview's cost comparison covers. */
export const COMPARISON_YEARS_ICON = { 1: Calendar1, 3: CalendarRange, 5: CalendarRange } as const;

export const CHANNEL_ICON: Record<Channel, LucideIcon> = {
  in_person: Handshake,
  email: Mail,
  chat: MessageSquare,
  phone: Phone,
  meeting: Users,
  other: Ellipsis,
};

export const ACTOR_ICON: Record<ActorKind, LucideIcon> = { human: User, agent: Bot, integration: Plug, system: Rocket };

export const UNASSIGNED_ICON = UserX;
export const THEME_ICON = { system: Monitor, light: Sun, dark: Moon } as const;
export const ACCESS_ICON = { standard: SquarePen, read_only: Eye } as const;
export const COMMIT_ICON = GitCommitHorizontal;
export const PULL_REQUEST_ICON = GitPullRequest;
export const GITHUB_ICON = Github;
export const BRANCH_ICON = GitBranch;
export const REFRESH_ICON = RefreshCw;
/** "Browse…": choose a folder in the computer's own window. */
export const BROWSE_ICON = FolderOpen;

/** A web address in written text, by what it points at (see linkKind.ts). */
export const LINK_KIND_ICON: Record<LinkKind, LucideIcon> = {
  meeting: Video,
  chat: MessageSquare,
  pull_request: PULL_REQUEST_ICON,
  issue: CircleDot,
  commit: COMMIT_ICON,
  repository: GITHUB_ICON,
  document: FileText,
  spreadsheet: Sheet,
  slides: Presentation,
  design: Figma,
  web: Globe,
};

/** Options for every value of an enumeration, each with its label and icon. */
export function enumOptions<T extends string>(values: readonly T[], labels: Record<T, string>, icons: Record<T, LucideIcon>): SelectOption<T>[] {
  return values.map((value) => ({ value, label: labels[value], icon: icons[value] }));
}
