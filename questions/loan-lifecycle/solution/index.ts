export type LoanStatus = "pending" | "funded" | "closed";

export interface Loan {
  id: string;
  borrowerId: string;
  principalCents: number;
  fundedCents: number;
  balanceCents: number;
  status: LoanStatus;
}

export interface LoanServiceOptions {
  generateId?: () => string;
}

let fallbackSeq = 0;

function assertAmount(amount: number, name = "amountCents"): void {
  if (typeof amount !== "number" || !Number.isSafeInteger(amount) || amount <= 0) {
    throw new RangeError(`${name} must be a positive safe integer`);
  }
}

function snapshot(loan: Loan): Loan {
  return { ...loan };
}

export class LoanService {
  private readonly loans = new Map<string, Loan>();
  private readonly generateId: () => string;

  constructor(options: LoanServiceOptions = {}) {
    this.generateId = options.generateId ?? (() => `loan-${++fallbackSeq}`);
  }

  createLoan(borrowerId: string, principalCents: number): Loan {
    if (typeof borrowerId !== "string" || borrowerId.trim().length === 0) {
      throw new TypeError("borrowerId must be a non-empty string");
    }
    assertAmount(principalCents, "principalCents");
    const loan: Loan = {
      id: this.generateId(),
      borrowerId,
      principalCents,
      fundedCents: 0,
      balanceCents: principalCents,
      status: "pending",
    };
    this.loans.set(loan.id, loan);
    return snapshot(loan);
  }

  async fundLoan(loanId: string, amountCents: number): Promise<Loan> {
    assertAmount(amountCents);
    const loan = this.requireLoan(loanId);
    // No await between the check and the mutation: the transition is atomic.
    if (loan.status !== "pending") {
      throw new Error(`cannot fund a ${loan.status} loan`);
    }
    if (loan.fundedCents + amountCents > loan.principalCents) {
      throw new RangeError("funding exceeds principal");
    }
    loan.fundedCents += amountCents;
    if (loan.fundedCents === loan.principalCents) loan.status = "funded";
    return snapshot(loan);
  }

  async repay(loanId: string, amountCents: number): Promise<Loan> {
    assertAmount(amountCents);
    const loan = this.requireLoan(loanId);
    if (loan.status !== "funded") {
      throw new Error(`cannot repay a ${loan.status} loan`);
    }
    if (amountCents > loan.balanceCents) {
      throw new RangeError("repayment exceeds balance");
    }
    loan.balanceCents -= amountCents;
    if (loan.balanceCents === 0) loan.status = "closed";
    return snapshot(loan);
  }

  getLoan(loanId: string): Loan {
    return snapshot(this.requireLoan(loanId));
  }

  private requireLoan(loanId: string): Loan {
    if (typeof loanId !== "string" || loanId.trim().length === 0) {
      throw new TypeError("loanId must be a non-empty string");
    }
    const loan = this.loans.get(loanId);
    if (!loan) throw new Error(`loan not found: ${loanId}`);
    return loan;
  }
}
