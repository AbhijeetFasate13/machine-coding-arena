export interface FlagUser {
  id: string;
  country?: string;
  tier?: string;
}

export interface FlagRule {
  allowUserIds?: string[];
  denyUserIds?: string[];
  countries?: string[];
  tiers?: string[];
  rolloutPercent?: number;
}

export interface FeatureFlag {
  key: string;
  enabled: boolean;
  defaultValue: boolean;
  rules: FlagRule[];
}

/** FNV-1a 32-bit hash of `${flagKey}:${userId}`, bucketed to 0..99. */
export function bucketFor(flagKey: string, userId: string): number {
  const input = `${flagKey}:${userId}`;
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0) % 100;
}

function assertStringArray(value: unknown, name: string): asserts value is string[] | undefined {
  if (value === undefined) return;
  if (!Array.isArray(value) || value.some((entry) => typeof entry !== "string")) {
    throw new TypeError(`${name} must be an array of strings`);
  }
}

function validateFlag(flag: FeatureFlag): FeatureFlag {
  if (!flag || typeof flag !== "object") throw new TypeError("flag must be an object");
  if (typeof flag.key !== "string" || flag.key.trim().length === 0) {
    throw new TypeError("key must be a non-empty string");
  }
  if (typeof flag.enabled !== "boolean") throw new TypeError("enabled must be a boolean");
  if (typeof flag.defaultValue !== "boolean") throw new TypeError("defaultValue must be a boolean");
  if (!Array.isArray(flag.rules)) throw new TypeError("rules must be an array");
  for (const rule of flag.rules) {
    if (!rule || typeof rule !== "object") throw new TypeError("rule must be an object");
    assertStringArray(rule.allowUserIds, "allowUserIds");
    assertStringArray(rule.denyUserIds, "denyUserIds");
    assertStringArray(rule.countries, "countries");
    assertStringArray(rule.tiers, "tiers");
    if (
      rule.rolloutPercent !== undefined &&
      (!Number.isInteger(rule.rolloutPercent) || rule.rolloutPercent < 0 || rule.rolloutPercent > 100)
    ) {
      throw new RangeError("rolloutPercent must be an integer between 0 and 100");
    }
  }
  return {
    key: flag.key,
    enabled: flag.enabled,
    defaultValue: flag.defaultValue,
    rules: flag.rules.map((rule) => ({
      ...rule,
      ...(rule.allowUserIds ? { allowUserIds: [...rule.allowUserIds] } : {}),
      ...(rule.denyUserIds ? { denyUserIds: [...rule.denyUserIds] } : {}),
      ...(rule.countries ? { countries: [...rule.countries] } : {}),
      ...(rule.tiers ? { tiers: [...rule.tiers] } : {}),
    })),
  };
}

function ruleMatches(flag: FeatureFlag, rule: FlagRule, user: FlagUser): boolean {
  if (rule.denyUserIds?.includes(user.id)) return false;
  if (rule.allowUserIds && rule.allowUserIds.length > 0 && !rule.allowUserIds.includes(user.id)) {
    return false;
  }
  if (rule.countries && rule.countries.length > 0) {
    if (!user.country) return false;
    const allowed = rule.countries.map((c) => c.toLowerCase());
    if (!allowed.includes(user.country.toLowerCase())) return false;
  }
  if (rule.tiers && rule.tiers.length > 0) {
    if (!user.tier) return false;
    if (!rule.tiers.includes(user.tier)) return false;
  }
  if (rule.rolloutPercent !== undefined) {
    if (bucketFor(flag.key, user.id) >= rule.rolloutPercent) return false;
  }
  return true;
}

export class FeatureFlagService {
  private readonly flags = new Map<string, FeatureFlag>();

  defineFlag(flag: FeatureFlag): void {
    const validated = validateFlag(flag);
    this.flags.set(validated.key, validated);
  }

  removeFlag(key: string): boolean {
    return this.flags.delete(key);
  }

  evaluate(key: string, user: FlagUser): boolean {
    if (typeof key !== "string" || key.trim().length === 0) {
      throw new TypeError("key must be a non-empty string");
    }
    if (!user || typeof user !== "object" || typeof user.id !== "string" || user.id.trim().length === 0) {
      throw new TypeError("user.id must be a non-empty string");
    }
    const flag = this.flags.get(key);
    if (!flag) throw new Error(`unknown flag: ${key}`);
    if (!flag.enabled) return flag.defaultValue;
    for (const rule of flag.rules) {
      if (ruleMatches(flag, rule, user)) return true;
    }
    return flag.defaultValue;
  }
}
