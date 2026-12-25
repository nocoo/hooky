const RULE_FIELDS = new Set(["url", "title"]);
const MAX_REGEX_PATTERN_LENGTH = 500;
const MAX_REGEX_INPUT_LENGTH = 4096;

/**
 * Match a single rule against page context.
 * @param {Object} rule - { field, operator, value }
 * @param {Object} page - { url, title }
 * @returns {boolean}
 */
export function matchRule(rule, page) {
  if (!rule?.value || !RULE_FIELDS.has(rule.field)) return false;
  if (!page || typeof page !== "object" || !Object.hasOwn(page, rule.field)) return false;

  const fieldValue = page[rule.field];
  if (typeof fieldValue !== "string" || !fieldValue) return false;

  const lower = fieldValue.toLowerCase();
  const target = rule.value.toLowerCase();

  switch (rule.operator) {
    case "contains":
      return lower.includes(target);
    case "equals":
      return lower === target;
    case "startsWith":
      return lower.startsWith(target);
    case "endsWith":
      return lower.endsWith(target);
    case "matches":
      if (rule.value.length > MAX_REGEX_PATTERN_LENGTH) return false;
      try {
        return new RegExp(rule.value, "i").test(fieldValue.slice(0, MAX_REGEX_INPUT_LENGTH));
      } catch {
        return false;
      }
    default:
      return false;
  }
}

/**
 * Find the first matching enabled rule for a page context.
 * @param {Array} rules - array of rule objects
 * @param {Object} page - { url, title }
 * @returns {Object|null} the matched rule or null
 */
export function findMatchingRule(rules, page) {
  if (!Array.isArray(rules)) return null;
  for (const rule of rules) {
    if (rule.enabled && matchRule(rule, page)) {
      return rule;
    }
  }
  return null;
}
