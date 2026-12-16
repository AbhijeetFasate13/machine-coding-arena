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

export function bucketFor(_flagKey: string, _userId: string): number {
  throw new Error("Not implemented: bucketFor");
}

export class FeatureFlagService {
  defineFlag(_flag: FeatureFlag): void {
    throw new Error("Not implemented: defineFlag");
  }

  removeFlag(_key: string): boolean {
    throw new Error("Not implemented: removeFlag");
  }

  evaluate(_key: string, _user: FlagUser): boolean {
    throw new Error("Not implemented: evaluate");
  }
}
