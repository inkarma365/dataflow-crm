import type { Workspace } from "./catalog";

export type Urgency = "standard" | "priorita" | "emergenza";

/** Shape of an `assignment_rule` row. */
export type Rule = {
  id: string;
  workspace: Workspace;
  deviceType: string | null;
  category: string | null;
  urgency: Urgency | null;
  userIds: string[];
  position: number;
  enabled: boolean;
};

export type RuleJob = {
  workspace: Workspace;
  deviceTypes: string[];
  category?: string | null;
  urgency: Urgency;
};

/**
 * Union of the userIds of enabled, matching rules (null field = any), restricted
 * to active users. Empty when no rule matches (or only inactive users).
 */
export function matchRuleAssignees(rules: Rule[], job: RuleJob, activeUserIds: string[]): string[] {
  const active = new Set(activeUserIds);
  const out = new Set<string>();
  for (const r of rules) {
    if (!r.enabled || r.workspace !== job.workspace) continue;
    if (r.deviceType != null && !job.deviceTypes.includes(r.deviceType)) continue;
    if (r.category != null && r.category !== (job.category ?? null)) continue;
    if (r.urgency != null && r.urgency !== job.urgency) continue;
    for (const id of r.userIds) if (active.has(id)) out.add(id);
  }
  return [...out];
}

/** `matchRuleAssignees`, falling back to all active users when no rule matches (used at creation). */
export function matchAssignees(rules: Rule[], job: RuleJob, activeUserIds: string[]): string[] {
  const matched = matchRuleAssignees(rules, job, activeUserIds);
  return matched.length > 0 ? matched : [...activeUserIds];
}
