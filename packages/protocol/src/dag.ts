import { LidError } from './errors.js';
import { assertMinorUnits } from './money.js';
import type { OrgSpec, RoleSpec } from './schemas.js';

export interface CompiledRoleDag {
  topologicalOrder: string[];
  depthByRole: Record<string, number>;
  rolesBySlug: Map<string, RoleSpec>;
  downstreamByRole: Record<string, string[]>;
  totalRoleBudgetMinor: number;
  contingencyMinor: number;
}

/**
 * Deterministically compiles and validates an OrgSpec's Role-DAG:
 * 1. Enforces unique role slugs
 * 2. Enforces all dependency references exist and forbids self-dependencies
 * 3. Rejects cycles using Kahn's topological sort
 * 4. Enforces integer minor-unit budget conservation: sum(role.budgetMinor) <= org.budgetCapMinor
 */
export function compileRoleDag(orgSpec: OrgSpec): CompiledRoleDag {
  assertMinorUnits(orgSpec.budgetCapMinor, 'orgSpec.budgetCapMinor');

  const rolesBySlug = new Map<string, RoleSpec>();
  for (const role of orgSpec.roles) {
    if (rolesBySlug.has(role.slug)) {
      throw new LidError(
        'VALIDATION_ERROR',
        `Duplicate role slug "${role.slug}" in OrgSpec`,
        400,
        { slug: role.slug },
      );
    }
    assertMinorUnits(role.budgetMinor, `roles.${role.slug}.budgetMinor`);
    rolesBySlug.set(role.slug, role);
  }

  const inDegree = new Map<string, number>();
  const downstreamByRole: Record<string, string[]> = {};

  for (const role of orgSpec.roles) {
    inDegree.set(role.slug, 0);
    downstreamByRole[role.slug] = [];
  }

  for (const role of orgSpec.roles) {
    const seenDeps = new Set<string>();
    for (const dep of role.dependsOn) {
      if (dep === role.slug) {
        throw new LidError(
          'DAG_CYCLE_DETECTED',
          `Role "${role.slug}" cannot depend on itself`,
          400,
          { cycleNodes: [role.slug] },
        );
      }
      if (!rolesBySlug.has(dep)) {
        throw new LidError(
          'DAG_MISSING_DEPENDENCY',
          `Role "${role.slug}" depends on unknown role "${dep}"`,
          400,
          { role: role.slug, missingDependency: dep },
        );
      }
      if (seenDeps.has(dep)) continue;
      seenDeps.add(dep);
      downstreamByRole[dep]!.push(role.slug);
      inDegree.set(role.slug, (inDegree.get(role.slug) ?? 0) + 1);
    }
  }

  // Deterministic Kahn's topological sort (preserve declaration order for ties)
  const queue: string[] = [];
  const depthByRole: Record<string, number> = {};
  for (const role of orgSpec.roles) {
    if ((inDegree.get(role.slug) ?? 0) === 0) {
      queue.push(role.slug);
      depthByRole[role.slug] = 0;
    }
  }

  const topologicalOrder: string[] = [];
  while (queue.length > 0) {
    const current = queue.shift()!;
    topologicalOrder.push(current);
    const currentDepth = depthByRole[current] ?? 0;

    for (const next of downstreamByRole[current] ?? []) {
      const nextDepth = Math.max(depthByRole[next] ?? 0, currentDepth + 1);
      depthByRole[next] = nextDepth;
      const remaining = (inDegree.get(next) ?? 0) - 1;
      inDegree.set(next, remaining);
      if (remaining === 0) {
        queue.push(next);
      }
    }
  }

  if (topologicalOrder.length !== orgSpec.roles.length) {
    const cycleNodes = orgSpec.roles
      .map((r) => r.slug)
      .filter((slug) => !topologicalOrder.includes(slug));
    throw new LidError(
      'DAG_CYCLE_DETECTED',
      `Role-DAG contains a cycle involving: ${cycleNodes.join(', ')}`,
      400,
      { cycleNodes },
    );
  }

  let totalRoleBudgetMinor = 0;
  for (const role of orgSpec.roles) {
    totalRoleBudgetMinor += role.budgetMinor;
  }

  if (totalRoleBudgetMinor > orgSpec.budgetCapMinor) {
    throw new LidError(
      'BUDGET_EXCEEDED',
      `Sum of role budgets (${totalRoleBudgetMinor}) exceeds org budgetCapMinor (${orgSpec.budgetCapMinor})`,
      400,
      { totalRoleBudgetMinor, budgetCapMinor: orgSpec.budgetCapMinor },
    );
  }

  return {
    topologicalOrder,
    depthByRole,
    rolesBySlug,
    downstreamByRole,
    totalRoleBudgetMinor,
    contingencyMinor: orgSpec.budgetCapMinor - totalRoleBudgetMinor,
  };
}
