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
    const loan = this.requireLoan(loanId);
    if (loan.fundedCents + amountCents > loan.principalCents) {
      throw new RangeError("funding exceeds principal");
    }
    await Promise.resolve();
    loan.fundedCents += amountCents;
    if (loan.fundedCents >= loan.principalCents) loan.status = "funded";
    return snapshot(loan);
  }

  async repay(loanId: string, amountCents: number): Promise<Loan> {
    const loan = this.requireLoan(loanId);
    await Promise.resolve();
    loan.balanceCents -= amountCents;
    if (loan.balanceCents <= 0) {
      loan.balanceCents = 0;
      loan.status = "closed";
    }
    return snapshot(loan);
  }

  getLoan(loanId: string): Loan {
    return snapshot(this.requireLoan(loanId));
  }

  private requireLoan(loanId: string): Loan {
    const loan = this.loans.get(loanId);
    if (!loan) throw new Error(`loan not found: ${loanId}`);
    return loan;
  }
}
