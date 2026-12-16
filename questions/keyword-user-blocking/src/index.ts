export interface AdmissionInput {
  authorId: string;
  content: string;
}

export type BlockReason = "ok" | "blocked_user" | "blocked_keyword" | "strike_limit";

export interface AdmissionResult {
  allowed: boolean;
  reason: BlockReason;
  matchedKeyword: string | null;
  strikes: number;
}

export interface ContentAdmissionOptions {
  strikeThreshold?: number;
}

export class ContentAdmissionService {
  constructor(_options: ContentAdmissionOptions = {}) {
    throw new Error("Not implemented: ContentAdmissionService");
  }

  addKeyword(_word: string): void {
    throw new Error("Not implemented: addKeyword");
  }

  removeKeyword(_word: string): boolean {
    throw new Error("Not implemented: removeKeyword");
  }

  blockUser(_authorId: string): void {
    throw new Error("Not implemented: blockUser");
  }

  unblockUser(_authorId: string): boolean {
    throw new Error("Not implemented: unblockUser");
  }

  isBlocked(_authorId: string): boolean {
    throw new Error("Not implemented: isBlocked");
  }

  getStrikes(_authorId: string): number {
    throw new Error("Not implemented: getStrikes");
  }

  check(_input: AdmissionInput): AdmissionResult {
    throw new Error("Not implemented: check");
  }
}
