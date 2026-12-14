export type RuleOperator = 'eq' | 'neq' | 'in' | 'contains' | 'gt' | 'lt';

const VALID_OPERATORS = new Set<RuleOperator>(['eq', 'neq', 'in', 'contains', 'gt', 'lt']);
const FORBIDDEN_NODE_IDS = new Set(['__proto__', 'constructor', 'prototype']);

export interface RuleCondition {
  field: string;
  op: RuleOperator;
  value: unknown;
}

export type VisibilityRule =
  | { all: VisibilityRule[] }
  | { any: VisibilityRule[] }
  | { not: VisibilityRule }
  | RuleCondition;

export interface QuestionOption {
  value: string | boolean | number;
  label: string;
  nextNodeId?: string | null;
}

export const SKIP_ANSWER_SENTINEL = '__SKIP__';
export const OTHER_ANSWER_PREFIX = '__OTHER__:';

export interface QuestionNode {
  id: string;
  prompt: string;
  type: 'single_select' | 'boolean' | 'short_text';
  options?: QuestionOption[];
  minLength?: number;
  maxLength?: number;
  allowSkip?: boolean;
  allowOther?: boolean;
  visibilityRule: VisibilityRule | null;
  nextNodeId: string | null;
}

export interface QuestionTree {
  startNodeId: string;
  nodes: QuestionNode[];
}

function getOwnAnswer(answers: Record<string, unknown>, key: string): unknown {
  if (!Object.prototype.hasOwnProperty.call(answers, key)) {
    return undefined;
  }
  return answers[key];
}

export function isValidAnswerValue(node: QuestionNode, val: unknown): boolean {
  if (val === undefined || val === null) return false;
  if (val === SKIP_ANSWER_SENTINEL) {
    return node.allowSkip === true;
  }
  if (node.type === 'short_text') {
    if (typeof val !== 'string') return false;
    const trimmed = val.trim();
    const minLen = node.minLength ?? 1;
    if (trimmed.length < minLen) return false;
    if (node.maxLength !== undefined && trimmed.length > node.maxLength) return false;
    return true;
  }
  if (node.type === 'boolean') {
    return typeof val === 'boolean';
  }
  if (node.type === 'single_select') {
    if (
      node.allowOther === true &&
      typeof val === 'string' &&
      val.startsWith(OTHER_ANSWER_PREFIX)
    ) {
      const custom = val.slice(OTHER_ANSWER_PREFIX.length).trim();
      return custom.length >= 2 && custom.length <= 160;
    }
    return Boolean(node.options?.some((opt) => opt.value === val));
  }
  return false;
}

/**
 * Evaluates visibility predicate safely.
 * Comparison operators require the referenced field to be answered (so neq/not(eq) never
 * prematurely reveal conditional nodes before the controlling question is answered).
 */
export function evaluateRule(
  rule: VisibilityRule | null | undefined,
  answers: Record<string, unknown>
): boolean {
  if (!rule) return true;
  if ('all' in rule) {
    return Array.isArray(rule.all) && rule.all.length > 0 && rule.all.every((sub) => evaluateRule(sub, answers));
  }
  if ('any' in rule) {
    return Array.isArray(rule.any) && rule.any.length > 0 && rule.any.some((sub) => evaluateRule(sub, answers));
  }
  if ('not' in rule) {
    // If inner rule fails solely because its referenced field isn't answered yet, do not invert into true
    if (hasUnansweredField(rule.not, answers)) {
      return false;
    }
    return !evaluateRule(rule.not, answers);
  }

  const actual = getOwnAnswer(answers, rule.field);
  if (actual === undefined) {
    return false;
  }

  switch (rule.op) {
    case 'eq':
      return actual === rule.value;
    case 'neq':
      return actual !== rule.value;
    case 'in':
      return Array.isArray(rule.value) && rule.value.includes(actual);
    case 'contains':
      return typeof actual === 'string' && typeof rule.value === 'string' && actual.includes(rule.value);
    case 'gt':
      return typeof actual === 'number' && typeof rule.value === 'number' && actual > rule.value;
    case 'lt':
      return typeof actual === 'number' && typeof rule.value === 'number' && actual < rule.value;
    default:
      return false;
  }
}

function hasUnansweredField(rule: VisibilityRule, answers: Record<string, unknown>): boolean {
  if ('all' in rule) return rule.all.some((sub) => hasUnansweredField(sub, answers));
  if ('any' in rule) return rule.any.some((sub) => hasUnansweredField(sub, answers));
  if ('not' in rule) return hasUnansweredField(rule.not, answers);
  return getOwnAnswer(answers, rule.field) === undefined;
}

function validateRuleAst(
  rule: unknown,
  nodeId: string,
  allowedPriorFields: ReadonlySet<string>,
  errors: string[]
): void {
  if (rule === null || rule === undefined) return;
  if (typeof rule !== 'object' || Array.isArray(rule)) {
    errors.push(`Invalid visibilityRule object on node '${nodeId}'`);
    return;
  }
  const obj = rule as Record<string, unknown>;
  if ('all' in obj) {
    if (!Array.isArray(obj.all) || obj.all.length === 0) {
      errors.push(`Empty or invalid 'all' rule on node '${nodeId}'`);
      return;
    }
    for (const sub of obj.all) validateRuleAst(sub, nodeId, allowedPriorFields, errors);
    return;
  }
  if ('any' in obj) {
    if (!Array.isArray(obj.any) || obj.any.length === 0) {
      errors.push(`Empty or invalid 'any' rule on node '${nodeId}'`);
      return;
    }
    for (const sub of obj.any) validateRuleAst(sub, nodeId, allowedPriorFields, errors);
    return;
  }
  if ('not' in obj) {
    validateRuleAst(obj.not, nodeId, allowedPriorFields, errors);
    return;
  }

  const field = obj.field;
  const op = obj.op;
  if (typeof field !== 'string' || !field.trim()) {
    errors.push(`Missing rule.field on node '${nodeId}'`);
    return;
  }
  if (typeof op !== 'string' || !VALID_OPERATORS.has(op as RuleOperator)) {
    errors.push(`Invalid rule operator '${String(op)}' on node '${nodeId}'`);
    return;
  }
  if (!allowedPriorFields.has(field)) {
    errors.push(`Node '${nodeId}' references non-prior or unknown field '${field}'`);
  }
}

function getOutgoingEdges(node: QuestionNode): string[] {
  const targets = new Set<string>();
  if (node.nextNodeId) targets.add(node.nextNodeId);
  if (node.options) {
    for (const opt of node.options) {
      if (opt.nextNodeId) targets.add(opt.nextNodeId);
    }
  }
  return Array.from(targets);
}

export function validateQuestionTree(tree: QuestionTree): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!tree || typeof tree !== 'object' || !Array.isArray(tree.nodes) || typeof tree.startNodeId !== 'string') {
    return { valid: false, errors: ['Question tree must have startNodeId and a nodes array'] };
  }
  if (tree.nodes.length === 0 || tree.nodes.length > 50) {
    errors.push('Question tree must contain between 1 and 50 nodes');
  }
  const nodeMap = new Map<string, QuestionNode>();
  const VALID_TYPES = new Set(['single_select', 'boolean', 'short_text']);

  for (const node of tree.nodes) {
    const id = typeof node.id === 'string' ? node.id.trim() : '';
    const prompt = typeof node.prompt === 'string' ? node.prompt.trim() : '';
    if (!id || id.length > 64 || !prompt || prompt.length > 300 || /[\r\n\x00-\x1f\x7f]/.test(id + prompt)) {
      errors.push('Every node must have a valid non-empty id (<=64) and safe prompt (<=300)');
      continue;
    }
    if (!VALID_TYPES.has(node.type)) {
      errors.push(`Unsupported node type '${String(node.type)}' on node '${id}'`);
      continue;
    }
    if (FORBIDDEN_NODE_IDS.has(id)) {
      errors.push(`Forbidden node id: '${id}'`);
      continue;
    }
    if (nodeMap.has(id)) {
      errors.push(`Duplicate node id: ${id}`);
      continue;
    }
    if (node.type === 'single_select' || node.type === 'boolean') {
      if (!Array.isArray(node.options) || node.options.length === 0 || node.options.length > 15) {
        errors.push(`Node '${id}' (${node.type}) must define between 1 and 15 options`);
      } else {
        const seenValues = new Set<string>();
        for (const opt of node.options) {
          if (typeof opt.label !== 'string' || !opt.label.trim() || opt.label.length > 140) {
            errors.push(`Option label invalid on node '${id}'`);
          }
          const key = `${typeof opt.value}:${String(opt.value)}`;
          if (seenValues.has(key)) {
            errors.push(`Duplicate option value '${String(opt.value)}' on node '${id}'`);
          }
          seenValues.add(key);
        }
      }
    }
    if (node.type === 'short_text' && node.maxLength !== undefined && (!Number.isInteger(node.maxLength) || node.maxLength <= 0 || node.maxLength > 500)) {
      errors.push(`Invalid maxLength on short_text node '${id}'`);
    }
    if (node.type === 'short_text' && node.minLength !== undefined && (!Number.isInteger(node.minLength) || node.minLength < 1 || node.minLength > (node.maxLength ?? 500))) {
      errors.push(`Invalid minLength on short_text node '${id}'`);
    }
    nodeMap.set(id, node);
  }

  if (!nodeMap.has(tree.startNodeId)) {
    errors.push(`Missing startNodeId: ${tree.startNodeId}`);
    return { valid: false, errors };
  }

  for (const node of tree.nodes) {
    if (node.nextNodeId !== null && !nodeMap.has(node.nextNodeId)) {
      errors.push(`Dangling nextNodeId '${node.nextNodeId}' on node '${node.id}'`);
    }
    for (const opt of node.options ?? []) {
      if (opt.nextNodeId && !nodeMap.has(opt.nextNodeId)) {
        errors.push(`Dangling option nextNodeId '${opt.nextNodeId}' on node '${node.id}'`);
      }
    }
  }

  // DFS cycle detection (with visiting.delete on backtrack so diamond DAGs are valid)
  const visited = new Set<string>();
  const visiting = new Set<string>();
  const ancestorIds = new Set<string>();

  function dfs(id: string): void {
    if (visiting.has(id)) {
      errors.push(`Cycle detected involving node '${id}'`);
      return;
    }
    const node = nodeMap.get(id);
    if (!node) return;

    validateRuleAst(node.visibilityRule, id, ancestorIds, errors);

    visited.add(id);
    visiting.add(id);
    ancestorIds.add(id);

    for (const nextId of getOutgoingEdges(node)) {
      if (visiting.has(nextId)) {
        errors.push(`Cycle detected involving node '${nextId}'`);
      } else {
        dfs(nextId);
      }
    }

    ancestorIds.delete(id);
    visiting.delete(id);
  }

  dfs(tree.startNodeId);

  for (const node of tree.nodes) {
    if (!visited.has(node.id)) {
      errors.push(`Unreachable node '${node.id}' from startNodeId '${tree.startNodeId}'`);
    }
  }

  return { valid: errors.length === 0, errors };
}

function resolveNextNodeId(node: QuestionNode, answer: unknown): string | null {
  if (answer !== undefined && node.options) {
    const matched = node.options.find((o) => o.value === answer);
    if (matched && matched.nextNodeId !== undefined) {
      return matched.nextNodeId;
    }
  }
  return node.nextNodeId;
}

export interface DagEvaluationResult {
  visiblePath: QuestionNode[];
  nextNode: QuestionNode | null;
  invalidatedNodeIds: string[];
  isComplete: boolean;
  progressPercent: number;
}

/**
 * Deterministically walks the DAG from startNodeId using valid confirmed answers.
 * Uses prototype-free map storage, supports both linear-skip and option-branched DAGs,
 * and returns any stored answer keys that are invalidated or out-of-path.
 */
export function computeNextQuestionAndPrune(
  tree: QuestionTree,
  existingAnswers: Record<string, unknown>
): DagEvaluationResult {
  const nodeMap = new Map(tree.nodes.map((n) => [n.id, n]));
  const visiblePath: QuestionNode[] = [];
  const visibleIds = new Set<string>();
  const scopedAnswers: Record<string, unknown> = Object.create(null);

  let cursor: string | null = tree.startNodeId;
  const seen = new Set<string>();

  while (cursor && !seen.has(cursor)) {
    seen.add(cursor);
    const node = nodeMap.get(cursor);
    if (!node) break;

    const visible = evaluateRule(node.visibilityRule, scopedAnswers);
    if (visible) {
      visiblePath.push(node);
      visibleIds.add(node.id);
      const rawAns = getOwnAnswer(existingAnswers, node.id);
      if (isValidAnswerValue(node, rawAns)) {
        scopedAnswers[node.id] = rawAns;
        cursor = resolveNextNodeId(node, rawAns);
        continue;
      } else {
        cursor = node.nextNodeId;
        continue;
      }
    }
    cursor = node.nextNodeId;
  }

  const nextNode =
    visiblePath.find((n) => !Object.prototype.hasOwnProperty.call(scopedAnswers, n.id)) ?? null;

  const invalidatedNodeIds = Object.keys(existingAnswers).filter(
    (k) => !visibleIds.has(k) || !Object.prototype.hasOwnProperty.call(scopedAnswers, k)
  );
  const answeredVisibleCount = visiblePath.filter((n) =>
    Object.prototype.hasOwnProperty.call(scopedAnswers, n.id)
  ).length;
  const progressPercent =
    visiblePath.length === 0 ? 100 : Math.round((answeredVisibleCount / visiblePath.length) * 100);

  return {
    visiblePath,
    nextNode,
    invalidatedNodeIds,
    isComplete: nextNode === null,
    progressPercent,
  };
}
