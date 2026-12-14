import manifestJson from '../../ontology/manifest.json';
import studentMapJson from '../../ontology/student.map.json';
import parentMapJson from '../../ontology/parent.map.json';
import croMapJson from '../../ontology/cro.map.json';
import adminMapJson from '../../ontology/admin.map.json';
import type { UserRole } from './security';

export type OntologyAudience = UserRole | 'PARENT';

export interface OntologyManifest {
  mapVersion: string;
  updatedAt: string;
  projectionRule: string;
  partitions: Record<
    OntologyAudience,
    {
      file: string;
      version: string;
      strictZeroLeak: boolean;
    }
  >;
  isolationAssertions: {
    forbiddenSubstringsInStudentAndParent: string[];
    forbiddenSubstringsInCro: string[];
  };
}

const PARTITION_MAP = new Map<OntologyAudience, Record<string, unknown>>([
  ['STUDENT', studentMapJson as Record<string, unknown>],
  ['PARENT', parentMapJson as Record<string, unknown>],
  ['CRO', croMapJson as Record<string, unknown>],
  ['ADMIN', adminMapJson as Record<string, unknown>],
]);

export function loadOntologyManifest(): OntologyManifest {
  return structuredClone(manifestJson) as OntologyManifest;
}

/**
 * Server-side capability projection using Map lookup (prototype-pollution safe)
 * and deep clone so callers cannot mutate shared module state.
 */
export function projectOntologyForRole(role: OntologyAudience): Record<string, unknown> {
  const partition = PARTITION_MAP.get(role);
  if (!partition) {
    throw new Error(`Unknown ontology audience: ${String(role)}`);
  }
  return structuredClone(partition);
}

/**
 * Static isolation audit ensuring:
 * 1. Zero admin/CRO routes, tools, or keywords leak into STUDENT or PARENT maps.
 * 2. Zero admin-only routes/config/trial/clock tools leak into CRO map.
 */
export function assertOntologyIsolation(): {
  ok: boolean;
  violations: string[];
} {
  const manifest = loadOntologyManifest();
  const violations: string[] = [];

  for (const audience of ['STUDENT', 'PARENT'] as const) {
    const contentLower = JSON.stringify(PARTITION_MAP.get(audience)).toLowerCase();
    for (const term of manifest.isolationAssertions.forbiddenSubstringsInStudentAndParent) {
      if (contentLower.includes(term.toLowerCase())) {
        violations.push(`${audience} map contains forbidden term: ${term}`);
      }
    }
  }

  const croLower = JSON.stringify(PARTITION_MAP.get('CRO')).toLowerCase();
  for (const term of manifest.isolationAssertions.forbiddenSubstringsInCro) {
    if (croLower.includes(term.toLowerCase())) {
      violations.push(`CRO map contains forbidden admin term: ${term}`);
    }
  }

  return { ok: violations.length === 0, violations };
}
