import { describe, expect, it } from "vitest";
import {
  PaymentForm,
  type PaymentField,
  type PaymentValues,
} from "../src/index.js";

const DECEMBER_2026 = Date.UTC(2026, 11, 15, 12, 0, 0);

const VALID_VALUES: PaymentValues = {
  cardNumber: "4242 4242 4242 4242",
  expiry: "12/26",
  cvv: "123",
  amountCents: "1999",
  cardholderName: "Ada Lovelace",
};

function createForm(now = DECEMBER_2026): PaymentForm {
  return new PaymentForm({ now: () => now });
}

function fillValid(form: PaymentForm): void {
  for (const [field, value] of Object.entries(VALID_VALUES)) {
    form.setField(field as PaymentField, value);
  }
}

describe("PaymentForm — valid input", () => {
  it("accepts a fully valid form", () => {
    const form = createForm();
    fillValid(form);

    expect(form.getErrors()).toEqual({});
    expect(form.getValues()).toEqual(VALID_VALUES);
    expect(form.canSubmit()).toBe(true);
    expect(form.validate()).toBe(true);
  });

  it("reports every empty field as required", () => {
    const form = createForm();

    expect(form.getErrors()).toEqual({
      cardNumber: "required",
      expiry: "required",
      cvv: "required",
      amountCents: "required",
      cardholderName: "required",
    });
    expect(form.canSubmit()).toBe(false);
    expect(form.getVisibleErrors()).toEqual({});
  });

  it("accepts card numbers with spaces or hyphens", () => {
    const form = createForm();

    for (const cardNumber of [
      "4242 4242 4242 4242",
      "4111-1111-1111-1111",
      "4242424242424242",
      "400000000002",
      "4000000000000000006",
    ]) {
      form.setField("cardNumber", cardNumber);
      expect(form.getErrors().cardNumber, cardNumber).toBeUndefined();
    }
  });

  it("accepts valid CVV, amount, and name boundaries", () => {
    const form = createForm();

    for (const cvv of ["123", "1234"]) {
      form.setField("cvv", cvv);
      expect(form.getErrors().cvv, cvv).toBeUndefined();
    }

    for (const amountCents of ["1", "9007199254740991"]) {
      form.setField("amountCents", amountCents);
      expect(form.getErrors().amountCents, amountCents).toBeUndefined();
    }

    form.setField("cardholderName", " Ada Lovelace ");
    expect(form.getErrors().cardholderName).toBeUndefined();
  });
});

describe("PaymentForm — card number and expiry rules", () => {
  it("rejects card numbers that fail the Luhn checksum or length", () => {
    const form = createForm();

    form.setField("cardNumber", "4242 4242 4242 4241");
    expect(form.getErrors().cardNumber).toBe("invalid-card-number");

    form.setField("cardNumber", "42424242424");
    expect(form.getErrors().cardNumber).toBe("invalid-card-number");

    form.setField("cardNumber", "40000000000000000006");
    expect(form.getErrors().cardNumber).toBe("invalid-card-number");

    form.setField("cardNumber", "4242 abcd 4242 4242");
    expect(form.getErrors().cardNumber).toBe("invalid-card-number");
  });

  it("treats the current expiry month as valid through its final UTC day", () => {
    const form = createForm();
    form.setField("expiry", "12/26");
    expect(form.getErrors().expiry).toBeUndefined();

    form.setField("expiry", "01/27");
    expect(form.getErrors().expiry).toBeUndefined();

    const endOfMonth = createForm(Date.UTC(2026, 11, 31, 23, 59, 59, 999));
    endOfMonth.setField("expiry", "12/26");
    expect(endOfMonth.getErrors().expiry).toBeUndefined();

    endOfMonth.setField("expiry", "11/26");
    expect(endOfMonth.getErrors().expiry).toBe("expired-card");
  });

  it("rejects an expiry month in the past", () => {
    const form = createForm();

    form.setField("expiry", "11/26");
    expect(form.getErrors().expiry).toBe("expired-card");

    form.setField("expiry", "12/25");
    expect(form.getErrors().expiry).toBe("expired-card");
  });

  it("rejects malformed expiry values", () => {
    const form = createForm();

    for (const expiry of [
      "1/26",
      "13/26",
      "00/26",
      "12/2026",
      "12-26",
      "12/6",
      "ab/cd",
    ]) {
      form.setField("expiry", expiry);
      expect(form.getErrors().expiry, expiry).toBe("invalid-expiry");
    }
  });
});

describe("PaymentForm — remaining field rules", () => {
  it("rejects CVVs that are not 3 or 4 digits", () => {
    const form = createForm();

    for (const cvv of ["12", "12345", "12a", " 123", "1 23"]) {
      form.setField("cvv", cvv);
      expect(form.getErrors().cvv, cvv).toBe("invalid-cvv");
    }
  });

  it("rejects amounts that are not positive canonical integers", () => {
    const form = createForm();

    for (const amount of [
      "0",
      "00",
      "0100",
      "1.5",
      "-5",
      "1 00",
      " 100",
      "9007199254740992",
      "999999999999999999999999",
    ]) {
      form.setField("amountCents", amount);
      expect(form.getErrors().amountCents, amount).toBe("invalid-amount");
    }

    form.setField("amountCents", "   ");
    expect(form.getErrors().amountCents).toBe("required");
  });

  it("requires a non-blank cardholder name", () => {
    const form = createForm();

    form.setField("cardholderName", "   ");
    expect(form.getErrors().cardholderName).toBe("required");
  });
});

describe("PaymentForm — touched state and submission", () => {
  it("shows errors only for touched fields", () => {
    const form = createForm();

    expect(form.getVisibleErrors()).toEqual({});

    form.touch("cvv");
    expect(form.getVisibleErrors()).toEqual({ cvv: "required" });

    form.setField("cardNumber", "4242 4242 4242 4241");
    expect(form.getVisibleErrors()).toEqual({ cvv: "required" });
    expect(form.getErrors()).toMatchObject({
      cardNumber: "invalid-card-number",
      cvv: "required",
    });

    form.touch("cardNumber");
    form.touch("cvv");
    expect(form.getVisibleErrors()).toEqual({
      cardNumber: "invalid-card-number",
      cvv: "required",
    });
  });

  it("touches every field when validate is called", () => {
    const form = createForm();

    expect(form.validate()).toBe(false);
    expect(form.getVisibleErrors()).toEqual(form.getErrors());
    expect(Object.keys(form.getVisibleErrors()).sort()).toEqual([
      "amountCents",
      "cardNumber",
      "cardholderName",
      "cvv",
      "expiry",
    ]);

    fillValid(form);
    expect(form.validate()).toBe(true);
    expect(form.getVisibleErrors()).toEqual({});
  });

  it("does not touch fields from canSubmit", () => {
    const form = createForm();

    expect(form.canSubmit()).toBe(false);
    expect(form.getVisibleErrors()).toEqual({});

    fillValid(form);
    expect(form.canSubmit()).toBe(true);
    expect(form.getVisibleErrors()).toEqual({});
  });

  it("clears values and touched state on reset", () => {
    const form = createForm();
    fillValid(form);
    form.validate();

    form.reset();

    expect(form.getValues()).toEqual({
      cardNumber: "",
      expiry: "",
      cvv: "",
      amountCents: "",
      cardholderName: "",
    });
    expect(form.getVisibleErrors()).toEqual({});
    expect(form.getErrors()).toEqual({
      cardNumber: "required",
      expiry: "required",
      cvv: "required",
      amountCents: "required",
      cardholderName: "required",
    });
    expect(form.canSubmit()).toBe(false);
  });

  it("rejects unknown fields and non-string values", () => {
    const form = createForm();

    expect(() =>
      form.setField("email" as PaymentField, "ada@example.com"),
    ).toThrow(TypeError);
    expect(() => form.touch("email" as PaymentField)).toThrow(TypeError);
    expect(() => form.setField("cvv", 123 as unknown as string)).toThrow(
      TypeError,
    );
    expect(form.getValues().cvv).toBe("");
  });
});

describe("PaymentForm — isolation", () => {
  it("returns values and error maps that cannot mutate the form", () => {
    const form = createForm();
    fillValid(form);

    const values = form.getValues();
    values.cardNumber = "0000 0000 0000 0000";
    values.cvv = "999";
    values.cardholderName = "Mallory";

    expect(form.getValues()).toEqual(VALID_VALUES);
    expect(form.canSubmit()).toBe(true);

    form.setField("cvv", "12");
    form.touch("cvv");

    const errors = form.getErrors();
    delete errors.cvv;
    const visible = form.getVisibleErrors();
    delete visible.cvv;

    expect(form.getErrors()).toEqual({
      cvv: "invalid-cvv",
    });
    expect(form.getVisibleErrors()).toEqual({ cvv: "invalid-cvv" });
  });
});
