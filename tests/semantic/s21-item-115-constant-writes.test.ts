// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S21 item 115: constant writes item 96 does not see. A library FB's
 * `VAR CONSTANT` in a derived FB, a PROPERTY returning the own instance,
 * a multi-level pointer to a constant member, and a method call on a
 * constant array element (`THIS^.gs[1].kc(i := 3)`).
 */
import { describe, it, expect } from "vitest";
import { compile, compileStlib } from "../../src/index.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";

const LIBRARY = (): StlibArchive =>
  compileStlib(
    [
      {
        source: `FUNCTION_BLOCK LB
VAR CONSTANT lk : INT := 5; END_VAR
END_FUNCTION_BLOCK`,
        fileName: "lb.st",
      },
    ],
    { name: "L", version: "1.0.0", namespace: "L" },
  ).archive;

const errors = (
  source: string,
  libraries: StlibArchive[] = [],
  options: { strict?: boolean; dialect?: string; features?: string[] } = {},
): string[] =>
  compile(source, {
    headerFileName: "generated.hpp",
    libraries,
    ...options,
  }).errors.map((e) => e.message);

const MAIN = `PROGRAM Main VAR f : FB; END_VAR
f();
END_PROGRAM`;

describe("S21 item 115: a library FB's VAR CONSTANT in a derived FB", () => {
  it("refuses a write, a SUPER^ write and an address; reads work", () => {
    const messages = errors(
      `FUNCTION_BLOCK FB EXTENDS LB
VAR x : INT; p : ULINT; END_VAR
x := lk;
x := SUPER^.lk;
lk := 1;
SUPER^.lk := 2;
p := ADR(SUPER^.lk);
END_FUNCTION_BLOCK
${MAIN}`,
      [LIBRARY()],
    );
    expect(messages).toContain("Cannot assign to CONSTANT variable 'LK'");
    expect(messages).toContain(
      "Cannot assign to CONSTANT variable 'SUPER^.LK'",
    );
    expect(messages).toContain(
      "ADR() cannot take the constant 'SUPER^.LK': a write through the address would change it",
    );
    expect(messages).toHaveLength(3);
  });
});

describe("S21 item 115: a PROPERTY returning a pointer", () => {
  const PROPERTY_SOURCE = (
    getter: string,
    body: string,
  ): string => `FUNCTION_BLOCK FB
VAR CONSTANT kf : INT := 5; END_VAR
VAR v : INT; p : POINTER TO FB; b : BOOL; END_VAR
PROPERTY PK : POINTER TO FB
${getter}
END_PROPERTY
PROPERTY Q : POINTER TO FB
GET Q := ADR(THIS^); END_GET
END_PROPERTY
METHOD m
${body}
END_METHOD
END_FUNCTION_BLOCK
${MAIN}`;

  it("is followed to the own instance's constant", () => {
    expect(
      errors(
        PROPERTY_SOURCE("GET PK := ADR(THIS^); END_GET", "THIS^.PK^.kf := 3;"),
        [],
        { features: ["fb_property", "self_caret"] },
      ),
    ).toEqual(["Cannot assign to CONSTANT variable 'THIS^.KF'"]);
    expect(
      errors(
        PROPERTY_SOURCE("GET PK := ADR(THIS^); END_GET", "THIS^.PK^.v := 3;"),
        [],
        { features: ["fb_property", "self_caret"] },
      ),
    ).toEqual([]);
  });

  it("follows the GET's pointer to what it reaches", () => {
    // A pointer to the class: whatever it holds, `.kf` is a VAR CONSTANT
    expect(
      errors(
        PROPERTY_SOURCE("GET PK := p; END_GET", "THIS^.PK^.kf := 3;"),
        [],
        { features: ["fb_property", "self_caret"] },
      ),
    ).toEqual(["Cannot assign to CONSTANT variable 'P^.KF'"]);
    expect(
      errors(
        `TYPE ST : STRUCT kf : INT; END_STRUCT END_TYPE
FUNCTION_BLOCK FB
VAR CONSTANT kf : INT := 5; END_VAR
VAR s : ST; END_VAR
PROPERTY PK : POINTER TO ST
GET PK := ADR(THIS^.s); END_GET
END_PROPERTY
METHOD m
THIS^.PK^.kf := 3;
END_METHOD
END_FUNCTION_BLOCK
${MAIN}`,
        [],
        { features: ["fb_property", "self_caret"] },
      ),
    ).toEqual([]);
  });

  it("is followed through a base, a dereference before it and a local temp", () => {
    expect(
      errors(
        `FUNCTION_BLOCK B
VAR CONSTANT kf : INT := 5; END_VAR
PROPERTY PK : POINTER TO B
GET PK := ADR(THIS^); END_GET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS B
METHOD m
THIS^.PK^.kf := 3;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR f : FB; END_VAR f.m(); END_PROGRAM`,
        [],
        { features: ["fb_property", "self_caret"] },
      ),
    ).toEqual(["Cannot assign to CONSTANT variable 'THIS^.KF'"]);
    expect(
      errors(
        PROPERTY_SOURCE(
          "GET PK := ADR(THIS^); END_GET",
          "THIS^.p^.PK^.kf := 3;",
        ),
        [],
        { features: ["fb_property", "self_caret"] },
      ),
    ).toEqual(["Cannot assign to CONSTANT variable 'THIS^.KF'"]);
    expect(
      errors(
        PROPERTY_SOURCE(
          `GET
VAR t : POINTER TO FB; END_VAR
t := ADR(THIS^);
PK := t;
END_GET`,
          "THIS^.PK^.kf := 3;",
        ),
        [],
        { features: ["fb_property", "self_caret"] },
      ),
    ).toEqual(["Cannot assign to CONSTANT variable 'THIS^.KF'"]);
  });

  it("follows the GET's locals by their values", () => {
    // A member of the name hides a base property
    expect(
      errors(
        `TYPE ST : STRUCT kf : INT; END_STRUCT END_TYPE
FUNCTION_BLOCK B
VAR CONSTANT kf : INT := 5; END_VAR
PROPERTY PK : POINTER TO B
GET PK := ADR(THIS^); END_GET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS B
VAR PK : POINTER TO ST; s : ST; END_VAR
METHOD m
PK := ADR(s);
THIS^.PK^.kf := 3;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR f : FB; END_VAR f(); END_PROGRAM`,
        [],
        { features: ["fb_property", "self_caret"] },
      ),
    ).toEqual([]);
    // A copied local keeps the value it had at the copy: the pointer `p`
    expect(
      errors(
        PROPERTY_SOURCE(
          `GET
VAR a : POINTER TO FB; b : POINTER TO FB; END_VAR
a := p;
b := a;
a := ADR(THIS^);
PK := b;
END_GET`,
          "THIS^.PK^.kf := 3;",
        ),
        [],
        { features: ["fb_property", "self_caret"] },
      ),
    ).toEqual(["Cannot assign to CONSTANT variable 'P^.KF'"]);
    // An assignment of another pointer replaces the earlier one; a write
    // through `p` still reaches the class's constant
    expect(
      errors(
        PROPERTY_SOURCE(
          `GET
VAR u : POINTER TO FB; END_VAR
u := ADR(THIS^);
u := p;
PK := u;
END_GET`,
          "THIS^.PK^.kf := 3;",
        ),
        [],
        { features: ["fb_property", "self_caret"] },
      ),
    ).toEqual(["Cannot assign to CONSTANT variable 'P^.KF'"]);
    // A local assigned a property that returns the instance keeps it
    expect(
      errors(
        PROPERTY_SOURCE(
          `GET
VAR u : POINTER TO FB; END_VAR
u := ADR(THIS^);
u := Q;
PK := u;
END_GET`,
          "THIS^.PK^.kf := 3;",
        ),
        [],
        { features: ["fb_property", "self_caret"] },
      ),
    ).toEqual(["Cannot assign to CONSTANT variable 'THIS^.KF'"]);
    // An unassigned local replaces the earlier value with nothing: the
    // declared type answers, not the replaced THIS the getter first held
    expect(
      errors(
        PROPERTY_SOURCE(
          `GET
VAR u : POINTER TO FB; t : POINTER TO FB; END_VAR
u := ADR(THIS^);
u := t;
PK := u;
END_GET`,
          "THIS^.PK^.kf := 3;",
        ),
        [],
        { features: ["fb_property", "self_caret"] },
      ),
    ).toEqual(["Cannot assign to CONSTANT variable 'THIS^.PK^.KF'"]);
  });

  it("follows a same-block property over a member of the name", () => {
    expect(
      errors(
        `TYPE ST : STRUCT kf : INT; END_STRUCT END_TYPE
FUNCTION_BLOCK FB
VAR CONSTANT kf : INT := 5; END_VAR
VAR PK : POINTER TO ST; s : ST; END_VAR
PROPERTY PK : POINTER TO FB
GET PK := ADR(THIS^); END_GET
END_PROPERTY
METHOD m
THIS^.PK^.kf := 3;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR f : FB; END_VAR f(); END_PROGRAM`,
        [],
        { features: ["fb_property", "self_caret"] },
      ),
    ).toEqual(["Cannot assign to CONSTANT variable 'THIS^.KF'"]);
    // A VAR_TEMP of the name is a member here: its pointer is written, not the constant
    expect(
      errors(
        `TYPE ST : STRUCT kf : INT; END_STRUCT END_TYPE
FUNCTION_BLOCK B
VAR CONSTANT kf : INT := 5; END_VAR
PROPERTY PK : POINTER TO B
GET PK := ADR(THIS^); END_GET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS B
VAR_TEMP PK : POINTER TO ST; END_VAR
VAR s : ST; END_VAR
METHOD m
PK := ADR(s);
THIS^.PK^.kf := 3;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR f : FB; END_VAR f(); END_PROGRAM`,
        [],
        { features: ["fb_property", "self_caret"] },
      ),
    ).toEqual([]);
  });

  it("stays followed when a RETURN can leave the GET holding THIS", () => {
    expect(
      errors(
        PROPERTY_SOURCE(
          `GET
PK := ADR(THIS^);
RETURN;
PK := p;
END_GET`,
          "THIS^.PK^.kf := 3;",
        ),
        [],
        { features: ["fb_property", "self_caret"] },
      ),
    ).toEqual(["Cannot assign to CONSTANT variable 'THIS^.KF'"]);
    expect(
      errors(
        PROPERTY_SOURCE(
          `GET
PK := ADR(THIS^);
IF b THEN RETURN; END_IF
PK := p;
END_GET`,
          "THIS^.PK^.kf := 3;",
        ),
        [],
        { features: ["fb_property", "self_caret"] },
      ),
    ).toEqual(["Cannot assign to CONSTANT variable 'THIS^.KF'"]);
    // A RETURN before the assignment leaves it reachable on the other path
    expect(
      errors(
        PROPERTY_SOURCE(
          `GET
IF b THEN RETURN; END_IF
PK := ADR(THIS^);
END_GET`,
          "THIS^.PK^.kf := 3;",
        ),
        [],
        { features: ["fb_property", "self_caret"] },
      ),
    ).toEqual(["Cannot assign to CONSTANT variable 'THIS^.KF'"]);
    // An assignment after a GET that always returns is not reached: the
    // declared type answers instead
    expect(
      errors(
        PROPERTY_SOURCE(
          `GET
IF TRUE THEN RETURN; END_IF
PK := ADR(THIS^);
END_GET`,
          "THIS^.PK^.kf := 3;",
        ),
        [],
        { features: ["fb_property", "self_caret"] },
      ),
    ).toEqual(["Cannot assign to CONSTANT variable 'THIS^.PK^.KF'"]);
  });

  it("resolves a named property on the instance, an override included", () => {
    // An override returning another pointer means the base GET no longer
    // returns THIS
    expect(
      errors(
        `FUNCTION_BLOCK B
VAR CONSTANT kf : INT := 5; END_VAR
PROPERTY PK : POINTER TO B
GET PK := Q; END_GET
END_PROPERTY
PROPERTY Q : POINTER TO B
GET Q := ADR(THIS^); END_GET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS B
VAR other : B; END_VAR
PROPERTY Q : POINTER TO B
GET Q := ADR(THIS^.other); END_GET
END_PROPERTY
METHOD m
THIS^.PK^.kf := 3;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR f : FB; END_VAR f(); f.m(); END_PROGRAM`,
        [],
        { features: ["fb_property", "self_caret"] },
      ),
    ).toEqual(["Cannot assign to CONSTANT variable 'THIS^.OTHER.KF'"]);
    // An override returning THIS makes it one again
    expect(
      errors(
        `FUNCTION_BLOCK B
VAR CONSTANT kf : INT := 5; END_VAR
VAR p : POINTER TO B; END_VAR
PROPERTY PK : POINTER TO B
GET PK := Q; END_GET
END_PROPERTY
PROPERTY Q : POINTER TO B
GET Q := p; END_GET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS B
PROPERTY Q : POINTER TO B
GET Q := ADR(THIS^); END_GET
END_PROPERTY
METHOD m
THIS^.PK^.kf := 3;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR f : FB; END_VAR f(); f.m(); END_PROGRAM`,
        [],
        { features: ["fb_property", "self_caret"] },
      ),
    ).toEqual(["Cannot assign to CONSTANT variable 'THIS^.KF'"]);
  });

  it("resolves a repeated property reference every time", () => {
    expect(
      errors(
        PROPERTY_SOURCE("GET PK := Q; PK := Q; END_GET", "THIS^.PK^.kf := 3;"),
        [],
        { features: ["fb_property", "self_caret"] },
      ),
    ).toEqual(["Cannot assign to CONSTANT variable 'THIS^.KF'"]);
    // A getter local of the name is the local, not the property: the local
    // is untraced, where the property Q would answer THIS^.KF
    expect(
      errors(
        PROPERTY_SOURCE(
          `GET
VAR Q : POINTER TO FB; END_VAR
PK := Q;
END_GET`,
          "THIS^.PK^.kf := 3;",
        ),
        [],
        { features: ["fb_property", "self_caret"] },
      ),
    ).toEqual(["Cannot assign to CONSTANT variable 'THIS^.PK^.KF'"]);
  });

  it("dispatching stays on the instance the path reached", () => {
    // `other` is a B: its PK getter runs B::get_Q, not the derived override
    expect(
      errors(
        `FUNCTION_BLOCK B
VAR CONSTANT kf : INT := 5; END_VAR
PROPERTY PK : POINTER TO B
GET PK := Q; END_GET
END_PROPERTY
PROPERTY Q : POINTER TO B
GET Q := ADR(THIS^); END_GET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK D EXTENDS B
VAR other : B; arr : ARRAY[0..1] OF B; p : POINTER TO B; r : REFERENCE TO B; END_VAR
PROPERTY Q : POINTER TO B
GET Q := ADR(THIS^); END_GET
END_PROPERTY
METHOD m
THIS^.other.PK^.kf := 3;
THIS^.arr[1].PK^.kf := 4;
p := ADR(THIS^);
THIS^.p^.PK^.kf := 5;
THIS^.r.PK^.kf := 6;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR d : D; END_VAR d(); d.m(); END_PROGRAM`,
        [],
        { features: ["fb_property", "self_caret"] },
      ),
    ).toEqual([
      "Cannot assign to CONSTANT variable 'THIS^.KF'",
      "Cannot assign to CONSTANT variable 'THIS^.KF'",
      "Cannot assign to CONSTANT variable 'THIS^.KF'",
      "Cannot assign to CONSTANT variable 'THIS^.KF'",
    ]);
    // A member of the derived block does not hide the base property the
    // getter lexically names
    expect(
      errors(
        `FUNCTION_BLOCK B
VAR CONSTANT kf : INT := 5; END_VAR
PROPERTY PK : POINTER TO B
GET PK := Q; END_GET
END_PROPERTY
PROPERTY Q : POINTER TO B
GET Q := ADR(THIS^); END_GET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK D EXTENDS B
VAR Q : INT; END_VAR
METHOD m
THIS^.PK^.kf := 3;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR d : D; END_VAR d(); d.m(); END_PROGRAM`,
        [],
        { features: ["fb_property", "self_caret"] },
      ),
    ).toEqual(["Cannot assign to CONSTANT variable 'THIS^.KF'"]);
  });

  it("ends a getter that returns itself", () => {
    const SELF = `FUNCTION_BLOCK B
VAR CONSTANT kf : INT := 5; END_VAR
PROPERTY PK : POINTER TO B
GET PK := THIS^.PK; END_GET
END_PROPERTY
METHOD m
THIS^.PK^.kf := 3;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR f : B; END_VAR f(); f.m(); END_PROGRAM`;
    expect(
      errors(SELF, [], { features: ["fb_property", "self_caret"] }),
    ).toEqual(["Cannot assign to CONSTANT variable 'THIS^.PK^.KF'"]);
    // A pair of getters that return each other ends too
    expect(
      errors(
        `FUNCTION_BLOCK B
VAR CONSTANT kf : INT := 5; END_VAR
PROPERTY PK : POINTER TO B
GET PK := THIS^.Q; END_GET
END_PROPERTY
PROPERTY Q : POINTER TO B
GET Q := THIS^.PK; END_GET
END_PROPERTY
METHOD m
THIS^.PK^.kf := 3;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR f : B; END_VAR f(); f.m(); END_PROGRAM`,
        [],
        { features: ["fb_property", "self_caret"] },
      ),
    ).toEqual(["Cannot assign to CONSTANT variable 'THIS^.PK^.KF'"]);
  });

  it("does not rewrite the parsed getter's access path", () => {
    // A getter value with more than one step keeps its own steps: an extra
    // dereference in the AST would make the generated getter fail g++
    const source = `TYPE SC : STRUCT q : POINTER TO B; END_STRUCT END_TYPE
FUNCTION_BLOCK B
VAR v : INT; other : SC; END_VAR
PROPERTY PK : POINTER TO B
GET PK := THIS^.other.q; END_GET
END_PROPERTY
METHOD m
THIS^.PK^.v := 3;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR b : B; END_VAR b(); b.m(); END_PROGRAM`;
    const result = compile(source, {
      headerFileName: "generated.hpp",
      features: ["fb_property", "self_caret"],
    });
    expect(result.errors.map((e) => e.message)).toEqual([]);
    expect(result.cppCode).toContain("PK_result = this->OTHER.Q;");
    expect(result.cppCode).not.toContain("iec_deref(this->OTHER.Q)");
  });

  it("ends a getter value whose path grows", () => {
    // The getter returns a pointer member of the instance the property
    // returns; the expansion must end, not grow without bound
    const growing = errors(
      `FUNCTION_BLOCK B
VAR CONSTANT kf : INT := 5; END_VAR
VAR other : POINTER TO B; END_VAR
PROPERTY PK : POINTER TO B
GET PK := THIS^.PK^.other; END_GET
END_PROPERTY
METHOD m
THIS^.PK^.kf := 3;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR b : B; END_VAR b(); b.m(); END_PROGRAM`,
      [],
      { features: ["fb_property", "self_caret"] },
    );
    expect(growing).toHaveLength(1);
    expect(growing[0]).toMatch(
      /^Cannot assign to CONSTANT variable 'THIS\^\.PK(\^\.OTHER)?\^\.KF'$/,
    );
    // A REFERENCE TO property read through another reference grows the same way
    const reference = errors(
      `FUNCTION_BLOCK B
VAR CONSTANT kf : INT := 5; END_VAR
VAR b2 : B; END_VAR
PROPERTY A : REFERENCE TO B
GET A REF= THIS^.A.B2; END_GET
END_PROPERTY
PROPERTY PK : REFERENCE TO B
GET PK REF= THIS^.A.B2; END_GET
END_PROPERTY
METHOD m
THIS^.PK.kf := 3;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR b : B; END_VAR b(); b.m(); END_PROGRAM`,
      [],
      { features: ["fb_property", "self_caret"] },
    );
    expect(reference).toHaveLength(1);
    expect(reference[0]).toMatch(
      /^Cannot assign to CONSTANT variable 'THIS\^\.A(\.B2){1,2}\.KF'$/,
    );
  });

  it("follows a REFERENCE TO property", () => {
    const REF = (body: string): string => `FUNCTION_BLOCK FB
VAR CONSTANT kf : INT := 5; END_VAR
VAR v : INT; w : ULINT; END_VAR
PROPERTY P : REFERENCE TO FB
GET P REF= THIS^; END_GET
END_PROPERTY
METHOD m
${body}
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR f : FB; END_VAR f(); f.m(); END_PROGRAM`;
    expect(
      errors(REF("THIS^.P.kf := 3;"), [], {
        features: ["fb_property", "self_caret"],
      }),
    ).toEqual(["Cannot assign to CONSTANT variable 'THIS^.KF'"]);
    expect(
      errors(REF("w := ADR(THIS^.P.kf);"), [], {
        features: ["fb_property", "self_caret"],
      }),
    ).toEqual([
      "ADR() cannot take the constant 'THIS^.KF': a write through the address would change it",
    ]);
    // A write through a reference to a plain member is not a constant write
    expect(
      errors(REF("THIS^.P.v := 3;"), [], {
        features: ["fb_property", "self_caret"],
      }),
    ).toEqual([]);
  });

  it("answers with the declared type when the getter's value is untraced", () => {
    // The GET assigns only inside a branch: both values are traced
    const BRANCH = `FUNCTION_BLOCK B
VAR CONSTANT kf : INT := 5; END_VAR
VAR v : INT; other : B; b : BOOL; END_VAR
PROPERTY PK : POINTER TO B
GET
IF b THEN PK := ADR(THIS^); ELSE PK := ADR(THIS^.other); END_IF
END_GET
END_PROPERTY
METHOD m
THIS^.PK^.kf := 3;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR f : B; END_VAR f(); f.m(); END_PROGRAM`;
    expect(
      errors(BRANCH, [], { features: ["fb_property", "self_caret"] }),
    ).toEqual(["Cannot assign to CONSTANT variable 'THIS^.KF'"]);
    expect(
      errors(BRANCH.replace("THIS^.PK^.kf := 3;", "THIS^.PK^.v := 3;"), [], {
        features: ["fb_property", "self_caret"],
      }),
    ).toEqual([]);
    // A call of a function that returns a pointer
    expect(
      errors(
        `FUNCTION_BLOCK B
VAR CONSTANT kf : INT := 5; END_VAR
PROPERTY PK : POINTER TO B
GET PK := mk(); END_GET
END_PROPERTY
METHOD m
THIS^.PK^.kf := 3;
END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL g : B; END_VAR
FUNCTION mk : POINTER TO B
mk := ADR(g);
END_FUNCTION
PROGRAM Main VAR f : B; END_VAR f(); f.m(); END_PROGRAM`,
        [],
        { features: ["fb_property", "self_caret"] },
      ),
    ).toEqual(["Cannot assign to CONSTANT variable 'THIS^.PK^.KF'"]);
  });

  it("follows an alias, a further pointer level and a container", () => {
    const features = { features: ["fb_property", "self_caret"] };
    const MAIN_C = "PROGRAM Main VAR c : C; END_VAR c(); c.m(); END_PROGRAM";
    // A TYPE alias of POINTER TO
    expect(
      errors(
        `TYPE PB : POINTER TO B; END_TYPE
FUNCTION_BLOCK B
VAR CONSTANT kf : INT := 5; END_VAR
PROPERTY PK : PB
GET PK := ADR(THIS^); END_GET
END_PROPERTY
METHOD m
THIS^.PK^.kf := 3;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR b : B; END_VAR b(); b.m(); END_PROGRAM`,
        [],
        features,
      ),
    ).toEqual(["Cannot assign to CONSTANT variable 'THIS^.KF'"]);
    // A second pointer level, its value the address of a pointer
    expect(
      errors(
        `FUNCTION_BLOCK B
VAR CONSTANT kf : INT := 5; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK C EXTENDS B
VAR pptr : POINTER TO POINTER TO B; END_VAR
PROPERTY PP : POINTER TO POINTER TO B
GET PP := ADR(THIS^.pptr); END_GET
END_PROPERTY
METHOD m
THIS^.PP^^.kf := 3;
END_METHOD
END_FUNCTION_BLOCK
${MAIN_C}`,
        [],
        features,
      ),
    ).toEqual(["Cannot assign to CONSTANT variable 'THIS^.PPTR^^.KF'"]);
    // An ARRAY pointee
    expect(
      errors(
        `TYPE AB : ARRAY[0..1] OF B; END_TYPE
FUNCTION_BLOCK B
VAR CONSTANT kf : INT := 5; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK C EXTENDS B
VAR a : AB; END_VAR
PROPERTY PK : POINTER TO AB
GET PK := ADR(THIS^.a); END_GET
END_PROPERTY
METHOD m
THIS^.PK^[0].kf := 3;
END_METHOD
END_FUNCTION_BLOCK
${MAIN_C}`,
        [],
        features,
      ),
    ).toEqual(["Cannot assign to CONSTANT variable 'THIS^.A[..].KF'"]);
    // A STRUCT pointee, by pointer and by reference
    const STRUCT = (
      kind: "POINTER" | "REFERENCE",
    ): string => `TYPE S : STRUCT b : B; END_STRUCT END_TYPE
FUNCTION_BLOCK B
VAR CONSTANT kf : INT := 5; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK C EXTENDS B
VAR s : S; END_VAR
PROPERTY PK : ${kind} TO S
GET ${kind === "POINTER" ? "PK := ADR(THIS^.s);" : "PK REF= THIS^.s;"} END_GET
END_PROPERTY
METHOD m
THIS^.PK${kind === "POINTER" ? "^" : ""}.b.kf := 3;
END_METHOD
END_FUNCTION_BLOCK
${MAIN_C}`;
    expect(errors(STRUCT("POINTER"), [], features)).toEqual([
      "Cannot assign to CONSTANT variable 'THIS^.S.B.KF'",
    ]);
    expect(errors(STRUCT("REFERENCE"), [], features)).toEqual([
      "Cannot assign to CONSTANT variable 'THIS^.S.B.KF'",
    ]);
  });

  it("follows a field of the property's name, a call and a rebind", () => {
    const features = { features: ["fb_property", "self_caret"] };
    // A STRUCT field named like the property is a field, not a re-read
    expect(
      errors(
        `TYPE S : STRUCT pk : B; z : B; END_STRUCT END_TYPE
FUNCTION_BLOCK B
VAR CONSTANT kf : INT := 5; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK C EXTENDS B
VAR other : S; END_VAR
PROPERTY PK : POINTER TO S
GET PK := ADR(THIS^.other); END_GET
END_PROPERTY
METHOD m
THIS^.PK^.pk.kf := 3;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR c : C; END_VAR c(); c.m(); END_PROGRAM`,
        [],
        features,
      ),
    ).toEqual(["Cannot assign to CONSTANT variable 'THIS^.OTHER.PK.KF'"]);
    // A call of a CONSTANT instance reached through a property
    const CALLED = (flag: string): string => `FUNCTION_BLOCK B
VAR x : INT; END_VAR
METHOD m
x := x + 1;
END_METHOD
PROPERTY PK : POINTER TO B
GET PK := ADR(THIS^); END_GET
END_PROPERTY
END_FUNCTION_BLOCK
VAR_GLOBAL ${flag}ic : B; END_VAR
PROGRAM Main
ic.PK^.m();
END_PROGRAM`;
    expect(errors(CALLED("CONSTANT "), [], features)).toEqual([
      "Cannot call the CONSTANT function block instance 'ic': a call changes its inputs, outputs and state",
    ]);
    expect(errors(CALLED(""), [], features)).toEqual([]);
    // A REF= that rebinds a constant reference behind a property
    expect(
      errors(
        `FUNCTION_BLOCK B
VAR CONSTANT kr : REFERENCE TO INT; END_VAR
VAR x : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK C EXTENDS B
VAR yi : INT; END_VAR
PROPERTY PK : POINTER TO B
GET PK := ADR(THIS^); END_GET
END_PROPERTY
METHOD m
THIS^.PK^.kr REF= yi;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR c : C; END_VAR c(); c.m(); END_PROGRAM`,
        [],
        features,
      ),
    ).toContain(
      "REF= cannot rebind 'THIS^.KR': the reference is part of a constant",
    );
    // An unassigned accessor local is not the caller's member of its name
    expect(
      errors(
        `TYPE S : STRUCT z : B; END_STRUCT END_TYPE
FUNCTION_BLOCK B
VAR CONSTANT kf : INT := 5; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK C EXTENDS B
VAR u : POINTER TO POINTER TO S; END_VAR
PROPERTY PP : POINTER TO POINTER TO S
GET
VAR u : POINTER TO POINTER TO S; END_VAR
PP := u;
END_GET
END_PROPERTY
METHOD m
THIS^.PP^^.z.kf := 3;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR c : C; END_VAR c(); c.m(); END_PROGRAM`,
        [],
        features,
      ),
    ).toEqual([]);
  });

  it("reaches a constant of an unrelated block and inside an outer one", () => {
    const features = { features: ["fb_property", "self_caret"] };
    // The pointee block is unrelated to the enclosing one: type, not scope
    expect(
      errors(
        `FUNCTION_BLOCK B
VAR CONSTANT kf : INT := 5; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK C
VAR other : B; END_VAR
PROPERTY PK : POINTER TO B
GET PK := ADR(THIS^.other); END_GET
END_PROPERTY
METHOD m
THIS^.PK^.kf := 3;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR c : C; END_VAR c(); c.m(); END_PROGRAM`,
        [],
        features,
      ),
    ).toEqual(["Cannot assign to CONSTANT variable 'THIS^.OTHER.KF'"]);
    // A getter local declared with its value is not unassigned
    expect(
      errors(
        `TYPE S : STRUCT b : B; END_STRUCT END_TYPE
FUNCTION_BLOCK B VAR CONSTANT kf : INT := 5; END_VAR END_FUNCTION_BLOCK
FUNCTION_BLOCK C EXTENDS B
VAR s : S; END_VAR
PROPERTY PK : POINTER TO S
GET
VAR t : POINTER TO S := ADR(THIS^.s); END_VAR
PK := t;
END_GET
END_PROPERTY
METHOD m
THIS^.PK^.b.kf := 3;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR c : C; END_VAR c(); c.m(); END_PROGRAM`,
        [],
        features,
      ),
    ).toEqual(["Cannot assign to CONSTANT variable 'THIS^.S.B.KF'"]);
    // A call of a constant instance through a STRUCT pointee
    expect(
      errors(
        `TYPE S : STRUCT sub : B; END_STRUCT END_TYPE
FUNCTION_BLOCK B VAR x : INT; END_VAR METHOD m x := x + 1; END_METHOD END_FUNCTION_BLOCK
FUNCTION_BLOCK D
VAR_OUTPUT s : S; END_VAR
PROPERTY PK : POINTER TO S
GET PK := ADR(THIS^.s); END_GET
END_PROPERTY
END_FUNCTION_BLOCK
VAR_GLOBAL CONSTANT ic : D; END_VAR
PROGRAM Main
ic.PK^.sub.m();
END_PROGRAM`,
        [],
        features,
      ),
    ).toEqual([
      "Cannot call the CONSTANT function block instance 'ic.S.sub': a call changes its inputs, outputs and state",
    ]);
    // A REF= into a reference that lies inside an outer CONSTANT
    expect(
      errors(
        `FUNCTION_BLOCK B
VAR rc : REFERENCE TO INT; END_VAR
PROPERTY PK : POINTER TO B
GET PK := ADR(THIS^); END_GET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK C EXTENDS B
VAR CONSTANT kh : B := (rc := REF(y)); END_VAR
VAR y : INT; END_VAR
METHOD m
THIS^.kh.PK^.rc REF= y;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR c : C; END_VAR c(); c.m(); END_PROGRAM`,
        [],
        features,
      ),
    ).toContain(
      "REF= cannot rebind 'THIS^.KH.RC': the reference is part of a constant",
    );
  });

  it("treats a getter value as possibly inside the constant", () => {
    const features = { features: ["fb_property", "self_caret"] };
    // The getter's own plain member is reached in the getter's scope
    expect(
      errors(
        `TYPE S : STRUCT sub : B; END_STRUCT END_TYPE
FUNCTION_BLOCK B VAR x : INT; END_VAR METHOD m x := x + 1; END_METHOD END_FUNCTION_BLOCK
FUNCTION_BLOCK D
VAR s : S; END_VAR
PROPERTY PK : POINTER TO S
GET PK := ADR(THIS^.s); END_GET
END_PROPERTY
END_FUNCTION_BLOCK
VAR_GLOBAL CONSTANT ic : D; END_VAR
PROGRAM Main
ic.PK^.sub.m();
END_PROGRAM`,
        [],
        features,
      ),
    ).toEqual([
      "Cannot call the CONSTANT function block instance 'ic.S.sub': a call changes its inputs, outputs and state",
    ]);
    // ADR through a property on a CONSTANT instance root is refused too
    expect(
      errors(
        `FUNCTION_BLOCK B
VAR PUBLIC v : INT := 7; END_VAR
PROPERTY PK : POINTER TO B GET PK := ADR(THIS^); END_GET END_PROPERTY
END_FUNCTION_BLOCK
VAR_GLOBAL CONSTANT gb : B := (v := 11); END_VAR
PROGRAM Main
VAR p : POINTER TO B; END_VAR
p := ADR(gb.PK^);
END_PROGRAM`,
        [],
        features,
      ),
    ).toEqual([
      "ADR() cannot take the constant 'gb': a write through the address would change it",
    ]);
    // A pointer member's storage is inside the constant, its target is not
    const POINTER = (operand: string): string => `FUNCTION_BLOCK B
VAR PUBLIC v : INT := 7; pb : POINTER TO B; m : REF_TO INT; r : REFERENCE TO INT; END_VAR
PROPERTY PK : POINTER TO B GET PK := ADR(THIS^); END_GET END_PROPERTY
PROPERTY Q2 : POINTER TO B GET Q2 := ADR(THIS^); END_GET END_PROPERTY
END_FUNCTION_BLOCK
VAR_GLOBAL og : B; END_VAR
VAR_GLOBAL CONSTANT gb : B := (pb := ADR(og), v := 11); END_VAR
PROGRAM Main
VAR p : POINTER TO B; q : ULINT; END_VAR
q := ADR(${operand});
END_PROGRAM`;
    const ADR_MESSAGE =
      "ADR() cannot take the constant 'gb': a write through the address would change it";
    expect(errors(POINTER("gb.PK^.pb"), [], features)).toEqual([ADR_MESSAGE]);
    expect(errors(POINTER("gb.PK^.pb^"), [], features)).toEqual([]);
    // A REF_TO slot's storage is inside; a getter's pointer may be inside;
    // a reference member's ADR behind a property is the wrapper itself
    expect(errors(POINTER("gb.PK^.m"), [], features)).toEqual([ADR_MESSAGE]);
    expect(errors(POINTER("gb.PK^.Q2^"), [], features)).toEqual([ADR_MESSAGE]);
    expect(errors(POINTER("gb.PK^.r"), [], features)).toEqual([ADR_MESSAGE]);
    // After a getter's pointer, the steps resolve on its pointee again
    expect(errors(POINTER("gb.PK^.Q2^.pb^"), [], features)).toEqual([]);
    expect(errors(POINTER("gb.PK^.Q2^.r"), [], features)).toEqual([
      ADR_MESSAGE,
    ]);
    // Steps after a reference member continue through the referent
    expect(
      errors(
        `TYPE SG : STRUCT r : REFERENCE TO B; END_STRUCT END_TYPE
FUNCTION_BLOCK B VAR PUBLIC v : INT; END_VAR END_FUNCTION_BLOCK
FUNCTION_BLOCK D VAR PUBLIC s : SG; END_VAR
PROPERTY PK : POINTER TO SG GET PK := ADR(THIS^.s); END_GET END_PROPERTY END_FUNCTION_BLOCK
VAR_GLOBAL oc : B; END_VAR
VAR_GLOBAL CONSTANT kd : D := (s := (r := REF(oc))); END_VAR
PROGRAM Main VAR q : ULINT; END_VAR
q := ADR(kd.PK^.r.v);
END_PROGRAM`,
        [],
        features,
      ),
    ).toEqual([]);
    // Without a points-to analysis a pointer a getter returns may point into
    // the constant, so the call and the REF= are refused conservatively
    expect(
      errors(
        `TYPE S : STRUCT sub : B; END_STRUCT END_TYPE
FUNCTION_BLOCK B VAR x : INT; END_VAR METHOD m x := x + 1; END_METHOD END_FUNCTION_BLOCK
FUNCTION_BLOCK C
VAR_OUTPUT s : S; END_VAR
PROPERTY PK : POINTER TO S
GET PK := gp; END_GET
END_PROPERTY
END_FUNCTION_BLOCK
VAR_GLOBAL gs : S; END_VAR
VAR_GLOBAL gp : POINTER TO S := ADR(gs); END_VAR
VAR_GLOBAL CONSTANT kc : C; END_VAR
PROGRAM Main
kc.PK^.sub.m();
END_PROGRAM`,
        [],
        features,
      ),
    ).toEqual([
      "Cannot call the CONSTANT function block instance 'GP^.SUB': a call changes its inputs, outputs and state",
    ]);
    expect(
      errors(
        `FUNCTION_BLOCK B
VAR rc : REFERENCE TO INT; END_VAR
PROPERTY PK : POINTER TO B
GET PK := gp; END_GET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK C EXTENDS B
VAR CONSTANT kh : B := (rc := REF(y)); END_VAR
VAR y : INT; END_VAR
METHOD m
THIS^.kh.PK^.rc REF= y;
END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL gb : B; END_VAR
VAR_GLOBAL gp : POINTER TO B := ADR(gb); END_VAR
PROGRAM Main VAR c : C; END_VAR c(); c.m(); END_PROGRAM`,
        [],
        features,
      ),
    ).toEqual([
      "REF= cannot rebind 'THIS^.KH.RC': the reference is part of a constant",
    ]);
    // Another instance's VAR_INPUT CONSTANT is how its input is set
    expect(
      errors(
        `FUNCTION_BLOCK B
VAR_INPUT CONSTANT ki : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := ki;
END_FUNCTION_BLOCK
FUNCTION_BLOCK C
VAR other : B; END_VAR
PROPERTY PK : POINTER TO B
GET PK := ADR(THIS^.other); END_GET
END_PROPERTY
METHOD m
THIS^.PK^.ki := 3;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR c : C; END_VAR c(); c.m(); END_PROGRAM`,
        [],
        features,
      ),
    ).toEqual([]);
  });

  it("follows each branch's value and only the paths that return", () => {
    const features = { features: ["fb_property", "self_caret"] };
    // A branch that returns THIS^ makes the call a constant call
    expect(
      errors(
        `FUNCTION_BLOCK B
VAR x : INT; END_VAR
METHOD m
x := x + 1;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK C EXTENDS B
VAR gp : POINTER TO B; END_VAR
PROPERTY PK : POINTER TO B
GET PK := gp; IF TRUE THEN PK := ADR(THIS^); END_IF END_GET
END_PROPERTY
END_FUNCTION_BLOCK
VAR_GLOBAL CONSTANT ic : C; END_VAR
PROGRAM Main
ic.PK^.m();
END_PROGRAM`,
        [],
        features,
      ),
    ).toEqual([
      "Cannot call the CONSTANT function block instance 'ic': a call changes its inputs, outputs and state",
    ]);
    // Without a points-to analysis the call is refused conservatively
    expect(
      errors(
        `FUNCTION_BLOCK B
VAR x : INT; END_VAR
METHOD m
x := x + 1;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK C EXTENDS B
VAR gp : POINTER TO B; gpB : BOOL; END_VAR
PROPERTY PK : POINTER TO B
GET PK := ADR(THIS^); IF gpB THEN PK := gp; RETURN; END_IF PK := gp; END_GET
END_PROPERTY
END_FUNCTION_BLOCK
VAR_GLOBAL CONSTANT ic : C; END_VAR
PROGRAM Main
ic.PK^.m();
END_PROGRAM`,
        [],
        features,
      ),
    ).toEqual([
      "Cannot call the CONSTANT function block instance 'ic': a call changes its inputs, outputs and state",
    ]);
    // An unrelated block's constant behind an ARRAY pointee
    expect(
      errors(
        `TYPE AB : ARRAY[0..1] OF B; END_TYPE
FUNCTION_BLOCK B VAR CONSTANT kf : INT := 5; END_VAR METHOD g : INT g := kf; END_METHOD END_FUNCTION_BLOCK
FUNCTION_BLOCK C
VAR a : AB; END_VAR
PROPERTY PK : POINTER TO AB
GET PK := ADR(THIS^.a); END_GET
END_PROPERTY
METHOD m
THIS^.PK^[0].kf := 3;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR c : C; END_VAR c(); c.m(); END_PROGRAM`,
        [],
        features,
      ),
    ).toEqual(["Cannot assign to CONSTANT variable 'THIS^.A[..].KF'"]);
    // A reference member may point into the constant: refused conservatively
    expect(
      errors(
        `FUNCTION_BLOCK B
VAR PUBLIC x : INT; r : REFERENCE TO B; END_VAR
METHOD m
x := x + 1;
END_METHOD
PROPERTY PK : REFERENCE TO B
GET PK := THIS^.r; END_GET
END_PROPERTY
END_FUNCTION_BLOCK
VAR_GLOBAL gb : B; END_VAR
FUNCTION_BLOCK D EXTENDS B
VAR CONSTANT kh : B := (r := REF(gb)); END_VAR
METHOD n
THIS^.kh.PK.m();
THIS^.kh.PK.x := 3;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR d : D; END_VAR d(); d.n(); END_PROGRAM`,
        [],
        features,
      ),
    ).toEqual([
      "Cannot assign to CONSTANT variable 'THIS^.KH'",
      "Cannot call the CONSTANT function block instance 'THIS^.KH': a call changes its inputs, outputs and state",
    ]);
  });

  it("follows a nested RETURN, a multi-valued property and a PUBLIC constant", () => {
    const features = { features: ["fb_property", "self_caret"] };
    // A RETURN inside a branch inside a branch keeps its own value
    expect(
      errors(
        `FUNCTION_BLOCK FB
VAR PUBLIC b, x : BOOL; z : INT; END_VAR
PROPERTY PK : POINTER TO FB
GET
PK := ADR(THIS^);
IF b THEN
  IF x THEN RETURN; END_IF
END_IF
PK := gp;
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
VAR_GLOBAL gp : POINTER TO FB; END_VAR
FUNCTION_BLOCK C EXTENDS FB
VAR CONSTANT kh : FB := (b := TRUE, x := TRUE, z := 7); END_VAR
METHOD m
THIS^.kh.PK^.z := 3;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR c : C; END_VAR c(); c.m(); END_PROGRAM`,
        [],
        features,
      ),
    ).toEqual(["Cannot assign to CONSTANT variable 'THIS^.KH'"]);
    // A PUBLIC CONSTANT member is writable from outside, but still a constant
    expect(
      errors(
        `FUNCTION_BLOCK D
VAR PUBLIC CONSTANT kf : INT := 5; END_VAR
END_FUNCTION_BLOCK
VAR_GLOBAL gd : D; END_VAR
PROGRAM Main
gd.kf := 3;
END_PROGRAM`,
        [],
        features,
      ),
    ).toEqual(["Cannot assign to CONSTANT variable 'gd.kf'"]);
    // A property assigned another property's several values is followed too
    expect(
      errors(
        `TYPE S : STRUCT sub : B; END_STRUCT END_TYPE
FUNCTION_BLOCK B VAR CONSTANT kf : INT := 5; END_VAR END_FUNCTION_BLOCK
FUNCTION_BLOCK C
VAR a : S; b : BOOL; END_VAR
PROPERTY Q : POINTER TO S
GET IF b THEN Q := ADR(THIS^.a); ELSE Q := ADR(THIS^.a); END_IF END_GET
END_PROPERTY
PROPERTY PK : POINTER TO S
GET PK := Q; END_GET
END_PROPERTY
METHOD m THIS^.PK^.sub.kf := 3; END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR c : C; END_VAR c(); c.m(); END_PROGRAM`,
        [],
        features,
      ),
    ).toEqual(["Cannot assign to CONSTANT variable 'THIS^.A.SUB.KF'"]);
    // A pointer member may point into the constant: refused conservatively
    expect(
      errors(
        `TYPE S : STRUCT z : INT; END_STRUCT END_TYPE
FUNCTION_BLOCK D
VAR PUBLIC p : POINTER TO S; END_VAR
PROPERTY PK : POINTER TO S
GET PK := THIS^.p; END_GET
END_PROPERTY
END_FUNCTION_BLOCK
VAR_GLOBAL gs : S; END_VAR
VAR_GLOBAL gsp : POINTER TO S := ADR(gs); END_VAR
FUNCTION_BLOCK C EXTENDS D
VAR CONSTANT kh : D := (p := gsp); END_VAR
METHOD m THIS^.kh.PK^.z := 3; END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR c : C; END_VAR c(); c.m(); END_PROGRAM`,
        [],
        features,
      ),
    ).toEqual(["Cannot assign to CONSTANT variable 'THIS^.KH'"]);
    // A REFERENCE TO property bound to THIS^ returns the own instance
    expect(
      errors(
        `FUNCTION_BLOCK FB
VAR_INPUT CONSTANT ki : INT; END_VAR
PROPERTY P : REFERENCE TO FB
GET P REF= THIS^; END_GET
END_PROPERTY
METHOD m THIS^.P.ki := 3; END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR f : FB; END_VAR f(); f.m(); END_PROGRAM`,
        [],
        features,
      ),
    ).toEqual(["Cannot assign to CONSTANT variable 'THIS^.KI'"]);
  });

  it("follows a bare member value and a PUBLIC property from outside", () => {
    const features = { features: ["fb_property", "self_caret"] };
    // REF= THIS^.member and a property read through the instance stay inside
    expect(
      errors(
        `FUNCTION_BLOCK B VAR PUBLIC v : INT; END_VAR
METHOD mm v := v + 1; END_METHOD
PROPERTY PK : POINTER TO B GET PK := ADR(THIS^); END_GET END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB
VAR CONSTANT kf : INT := 5; END_VAR
VAR PUBLIC v : INT; other : B; r : REFERENCE TO B; END_VAR
PROPERTY PR : REFERENCE TO B GET PR REF= THIS^.other; END_GET END_PROPERTY
PROPERTY PB : POINTER TO B GET PB := THIS^.other.PK; END_GET END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK C EXTENDS FB
VAR CONSTANT kh : FB := (v := 0); END_VAR
METHOD m
THIS^.kh.PR.v := 3;
THIS^.kh.PR.mm();
THIS^.kh.PB^.v := 3;
THIS^.kh.PB^.mm();
END_METHOD END_FUNCTION_BLOCK
PROGRAM Main VAR c : C; END_VAR c(); c.m(); END_PROGRAM`,
        [],
        features,
      ),
    ).toEqual([
      "Cannot assign to CONSTANT variable 'THIS^.KH'",
      "Cannot assign to CONSTANT variable 'THIS^.KH'",
      "Cannot call the CONSTANT function block instance 'THIS^.KH': a call changes its inputs, outputs and state",
      "Cannot call the CONSTANT function block instance 'THIS^.KH': a call changes its inputs, outputs and state",
    ]);
    // A REF= behind a PUBLIC property of an unrelated block is a constant rebind
    expect(
      errors(
        `FUNCTION_BLOCK FB VAR PUBLIC rc : REFERENCE TO INT; END_VAR
PROPERTY PK : POINTER TO FB GET PK := ADR(THIS^); END_GET END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK C
VAR CONSTANT kh : FB := (rc := REF(y)); END_VAR
VAR y, y2 : INT; END_VAR
METHOD m
THIS^.kh.PK^.rc REF= y2;
END_METHOD END_FUNCTION_BLOCK
PROGRAM Main VAR c : C; END_VAR c(); c.m(); END_PROGRAM`,
        [],
        features,
      ),
    ).toEqual([
      "REF= cannot rebind 'THIS^.KH.RC': the reference is part of a constant",
    ]);
    // The same property from outside a constant instance
    expect(
      errors(
        `FUNCTION_BLOCK FB
VAR CONSTANT kf : INT := 5; END_VAR
PROPERTY PK : POINTER TO FB GET PK := ADR(THIS^); END_GET END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main VAR f : FB; END_VAR f.PK^.kf := 3; END_PROGRAM`,
        [],
        features,
      ),
    ).toEqual(["Cannot assign to CONSTANT variable 'THIS^.KF'"]);
    // A PUBLIC CONSTANT member behind a property
    expect(
      errors(
        `FUNCTION_BLOCK DD
VAR PUBLIC CONSTANT kf : INT := 5; END_VAR
PROPERTY PK : POINTER TO DD GET PK := ADR(THIS^); END_GET END_PROPERTY
END_FUNCTION_BLOCK
VAR_GLOBAL od : DD; END_VAR
PROGRAM Main
od.PK^.kf := 3;
END_PROGRAM`,
        [],
        features,
      ),
    ).toEqual(["Cannot assign to CONSTANT variable 'THIS^.KF'"]);
    // A getter's pointer may point into the constant: refused conservatively
    expect(
      errors(
        `FUNCTION_BLOCK FB
VAR CONSTANT kf : INT := 5; END_VAR
VAR PUBLIC v : INT; END_VAR
PROPERTY RG : POINTER TO FB GET RG := gp; END_GET END_PROPERTY
END_FUNCTION_BLOCK
VAR_GLOBAL gp : POINTER TO FB; END_VAR
VAR_GLOBAL gfb : FB; END_VAR
FUNCTION_BLOCK C
VAR CONSTANT kh : FB := (v := 0); END_VAR
METHOD m
THIS^.kh.RG^.v := 3;
END_METHOD END_FUNCTION_BLOCK
PROGRAM Main VAR c : C; END_VAR c(); c.m(); END_PROGRAM`,
        [],
        features,
      ),
    ).toEqual(["Cannot assign to CONSTANT variable 'THIS^.KH'"]);
  });

  it("treats any pointer a getter returns as possibly inside", () => {
    const features = { features: ["fb_property", "self_caret"] };
    const OUTSIDE = (getter: string): string => `FUNCTION_BLOCK C
VAR PUBLIC v : INT; END_VAR
PROPERTY PK : POINTER TO C GET PK := gp; END_GET END_PROPERTY
END_FUNCTION_BLOCK
VAR_GLOBAL gc : C; END_VAR
VAR_GLOBAL gp : POINTER TO C := ADR(gc); END_VAR
TYPE SC : STRUCT p : POINTER TO C; END_STRUCT END_TYPE
TYPE PC : POINTER TO C; END_TYPE
FUNCTION_BLOCK B
VAR PUBLIC v : INT; p : POINTER TO C; s : SC; pa : ARRAY[0..1] OF POINTER TO C; alias : PC; other : C; END_VAR
PROPERTY PB : POINTER TO C GET ${getter} END_GET END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK P EXTENDS B
VAR CONSTANT k : B := (v := 7); END_VAR
METHOD m THIS^.k.PB^.v := 3; END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR p : P; END_VAR p(); p.m(); END_PROGRAM`;
    for (const getter of [
      "PB := gp;",
      "PB := THIS^.p;",
      "PB := THIS^.p^;",
      "PB := THIS^.s.p;",
      "PB := THIS^.pa[0];",
      "PB := THIS^.alias;",
      "PB := THIS^.other.PK;",
    ]) {
      expect(errors(OUTSIDE(getter), [], features)).toEqual([
        "Cannot assign to CONSTANT variable 'THIS^.K'",
      ]);
    }
    // A parenthesized ADR operand is still the member's address
    expect(
      errors(
        `FUNCTION_BLOCK B VAR PUBLIC v : INT; END_VAR END_FUNCTION_BLOCK
FUNCTION_BLOCK FB
VAR CONSTANT kf : INT := 5; END_VAR
VAR PUBLIC other : B; END_VAR
PROPERTY PB : POINTER TO B GET PB := ADR((THIS^.other)); END_GET END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK C
VAR CONSTANT kh : FB := (other := (v := 0)); END_VAR
METHOD m THIS^.kh.PB^.v := 3; END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR c : C; END_VAR c(); c.m(); END_PROGRAM`,
        [],
        features,
      ),
    ).toEqual(["Cannot assign to CONSTANT variable 'THIS^.KH'"]);
  });

  it("follows a self-returning property and the object's own type", () => {
    const features = { features: ["fb_property", "self_caret"] };
    // One value of a nested property may be the instance
    expect(
      errors(
        `FUNCTION_BLOCK FB
VAR CONSTANT kf : INT := 5; END_VAR
VAR PUBLIC v : INT; b : BOOL; END_VAR
VAR gp : POINTER TO FB; END_VAR
PROPERTY Q : POINTER TO FB
GET IF b THEN Q := ADR(THIS^); ELSE Q := gp; END_IF END_GET END_PROPERTY
PROPERTY PB : POINTER TO FB GET PB := THIS^.Q; END_GET END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK P EXTENDS FB
VAR CONSTANT k : FB := (b := TRUE); END_VAR
METHOD m THIS^.k.PB^.v := 3; END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL gfb : FB; END_VAR
VAR_GLOBAL gp : POINTER TO FB := ADR(gfb); END_VAR
PROGRAM Main VAR p : P; END_VAR p(); p.m(); END_PROGRAM`,
        [],
        features,
      ),
    ).toEqual(["Cannot assign to CONSTANT variable 'THIS^.K'"]);
    // A dereference of a property that returns THIS^ keeps the instance
    expect(
      errors(
        `FUNCTION_BLOCK FB
VAR CONSTANT kf : INT := 5; END_VAR
VAR PUBLIC x : INT; END_VAR
PROPERTY Q : POINTER TO FB GET Q := ADR(THIS^); END_GET END_PROPERTY
PROPERTY PB : POINTER TO INT GET PB := ADR(THIS^.Q^.x); END_GET END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK P EXTENDS FB
VAR CONSTANT k : FB := (x := 0); END_VAR
METHOD m THIS^.k.PB^ := 3; END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR p : P; END_VAR p(); p.m(); END_PROGRAM`,
        [],
        features,
      ),
    ).toEqual(["Cannot assign to CONSTANT variable 'THIS^.K'"]);
    // A by-value member's property is its own type's, not the enclosing one
    expect(
      errors(
        `FUNCTION_BLOCK B
VAR PUBLIC v : INT; END_VAR
PROPERTY PK : POINTER TO B GET PK := ADR(THIS^); END_GET END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS B
VAR PUBLIC other : B; END_VAR
PROPERTY RG : POINTER TO B GET RG := THIS^.other.PK; END_GET END_PROPERTY
PROPERTY PK : POINTER TO B GET PK := gp; END_GET END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK D
VAR CONSTANT kh : FB := (other := (v := 0)); END_VAR
METHOD m THIS^.kh.RG^.v := 3; END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL gb : B; END_VAR
VAR_GLOBAL gp : POINTER TO B := ADR(gb); END_VAR
PROGRAM Main VAR d : D; END_VAR d(); d.m(); END_PROGRAM`,
        [],
        features,
      ),
    ).toEqual(["Cannot assign to CONSTANT variable 'THIS^.KH'"]);
    // SUPER^ picks the base's property, not the derived override
    expect(
      errors(
        `FUNCTION_BLOCK B
VAR PUBLIC v : INT; END_VAR
PROPERTY P : POINTER TO B GET P := ADR(THIS^); END_GET END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK D EXTENDS B
PROPERTY P : POINTER TO B GET P := gp; END_GET END_PROPERTY
PROPERTY PB : POINTER TO B GET PB := SUPER^.P; END_GET END_PROPERTY
END_FUNCTION_BLOCK
VAR_GLOBAL gb : B; END_VAR
VAR_GLOBAL gp : POINTER TO B := ADR(gb); END_VAR
FUNCTION_BLOCK E
VAR CONSTANT kd : D := (v := 0); END_VAR
METHOD m THIS^.kd.PB^.v := 3; END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR e : E; END_VAR e(); e.m(); END_PROGRAM`,
        [],
        features,
      ),
    ).toEqual(["Cannot assign to CONSTANT variable 'THIS^.KD'"]);
  });

  it("resolves a property's members on its declared type", () => {
    const SOURCE = (use: string): string => `FUNCTION_BLOCK B
VAR kf : INT := 5; END_VAR
PROPERTY PK : POINTER TO B
GET PK := ADR(THIS^); END_GET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK D EXTENDS B
VAR CONSTANT kf : INT := 9; END_VAR
VAR p : POINTER TO D; END_VAR
PROPERTY PD : POINTER TO D
GET PD := ADR(THIS^); END_GET
END_PROPERTY
METHOD m
${use}
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR d : D; END_VAR d(); d.m(); END_PROGRAM`;
    // Through a POINTER TO B the write is B::kf (plain), as the generated
    // C++ shows: D's shadowing constant is not reached
    expect(
      errors(SOURCE("THIS^.p^.PK^.kf := 3;"), [], {
        features: ["fb_property", "self_caret"],
      }),
    ).toEqual([]);
    // A property declared on D returns a D, whose kf is the constant
    expect(
      errors(SOURCE("THIS^.p^.PD^.kf := 3;"), [], {
        features: ["fb_property", "self_caret"],
      }),
    ).toEqual(["Cannot assign to CONSTANT variable 'THIS^.KF'"]);
  });

  it("resolves a chain of properties in linear time", () => {
    const members = Array.from({ length: 22 }, (_, i) => {
      const next = i === 21 ? "ADR(THIS^)" : `P${i + 1}`;
      return `PROPERTY P${i} : POINTER TO FB
GET P${i} := ${next}; P${i} := ${next}; END_GET
END_PROPERTY`;
    }).join("\n");
    expect(
      errors(
        `FUNCTION_BLOCK FB
VAR CONSTANT kf : INT := 5; END_VAR
${members}
METHOD m
THIS^.P0^.kf := 3;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR f : FB; END_VAR f(); END_PROGRAM`,
        [],
        { features: ["fb_property", "self_caret"] },
      ),
    ).toEqual(["Cannot assign to CONSTANT variable 'THIS^.KF'"]);
  });
});

describe("S21 item 115: a multi-level pointer to a constant member", () => {
  const MULTI = `FUNCTION_BLOCK G
VAR CONSTANT kf : INT := 1; END_VAR
VAR v : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK D EXTENDS G
VAR pg : POINTER TO G; pp : POINTER TO POINTER TO G; END_VAR
METHOD m
pg^.kf := 3;
pp^^.kf := 4;
pp^^.v := 5;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR d : D; END_VAR
d.m();
END_PROGRAM`;

  it("is followed to the constant member", () => {
    expect(errors(MULTI)).toEqual([
      "Cannot assign to CONSTANT variable 'PG^.KF'",
      "Cannot assign to CONSTANT variable 'PP^^.KF'",
    ]);
  });
});

describe("S21 item 115: a call on an array element of a constant instance", () => {
  const CALL = (flag: string): string => `FUNCTION_BLOCK CH
METHOD kc
VAR_INPUT i : INT; END_VAR
i := i;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB
VAR${flag} gs : ARRAY[0..3] OF CH; END_VAR
METHOD m
THIS^.gs[1].kc(i := 3);
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR f : FB; END_VAR
f.m();
END_PROGRAM`;

  it("is checked through the index and the method name", () => {
    expect(errors(CALL(" CONSTANT"), [], { features: ["self_caret"] })).toEqual(
      [
        "CONSTANT variable 'gs' must have an initializer",
        "Cannot call the CONSTANT function block instance 'THIS^.GS[..]': a call changes its inputs, outputs and state",
      ],
    );
    expect(errors(CALL(""), [], { features: ["self_caret"] })).toEqual([]);
  });
});
