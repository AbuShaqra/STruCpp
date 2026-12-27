// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2025 Autonomy®
/**
 * STruC++ Parser
 *
 * Parses IEC 61131-3 Structured Text tokens into an Abstract Syntax Tree.
 * Uses Chevrotain's embedded DSL for grammar definition.
 */

import {
  CstParser,
  CstNode,
  EOF,
  MismatchedTokenException,
  NoViableAltException,
  type IRecognitionException,
  type IToken,
  type TokenType,
} from "chevrotain";
import * as tokens from "./lexer.js";
import { takeGlobalScopeDots } from "./global-scope-operator.js";
import {
  keywordsAsNames,
  testWordsAsNames,
  unfinishedTestStatement,
} from "./keyword-names.js";
import { LazyLookaheadStrategy } from "./lookahead.js";
import { misspelledKeyword } from "./misspelled-keywords.js";
import { FEATURES, type FeatureDef } from "../dialect.js";
import { acceptedWith } from "../semantic/feature-hints.js";
import {
  resolveErrorMessageProvider,
  shouldUseVerboseErrors,
  stParserErrorMessageProvider,
} from "./parser-error-message-provider.js";

/** Contextual keywords accepted as names (derived from keyword metadata). */
const CONTEXTUAL_KEYWORDS: ReadonlySet<TokenType> = new Set(
  tokens.CONTEXTUAL_KEYWORDS,
);

/** Operator keywords excluded from CASE label operands (derived from metadata). */
const OPERATOR_KEYWORDS: ReadonlySet<TokenType> = tokens.OPERATOR_KEYWORDS;

/** The tokens `identifierOrKeyword` accepts as a name. */
const NAME_TOKENS: ReadonlySet<TokenType> = new Set([
  tokens.Identifier,
  ...tokens.CONTEXTUAL_KEYWORDS,
]);

/** The tokens an OR, OPTION or MANY looks ahead. */
const MAX_LOOKAHEAD = 3;

/** The error hooks of Chevrotain's parser that its type declarations leave out. */
interface ErrorHooks {
  raiseNoAltException(occurrence: number, description?: string): never;
  getCurrRuleFullName(): string;
  SAVE_ERROR(error: IRecognitionException): IRecognitionException;
}

/** PUBLIC, PRIVATE or PROTECTED; INTERNAL is no keyword. */
function isAccessSpecifier(type: TokenType): boolean {
  return (
    type === tokens.PUBLIC ||
    type === tokens.PRIVATE ||
    type === tokens.PROTECTED
  );
}

/**
 * STruC++ Parser for IEC 61131-3 Structured Text.
 *
 * This parser produces a Concrete Syntax Tree (CST) which is then
 * transformed into an Abstract Syntax Tree (AST) by the visitor.
 */
export class STParser extends CstParser {
  /** `validateGrammar` checks the rules themselves (ambiguities, left recursion), for tests. */
  constructor(
    tokenVocabulary?: import("chevrotain").TokenType[],
    validateGrammar = false,
  ) {
    // `errorMessageProvider` swaps chevrotain's default
    // alternation-path dump (1,400+ lines for a top-level statement
    // failure) for a rule-aware sentence.  `resolveErrorMessageProvider`
    // returns `undefined` when `STRUCPP_VERBOSE_PARSER_ERRORS=1` is set
    // in the env, falling back to chevrotain's default for
    // grammar-debugging.  See parser-error-message-provider.ts.
    const errorMessageProvider = resolveErrorMessageProvider();
    super(tokenVocabulary ?? tokens.allTokens, {
      recoveryEnabled: true,
      maxLookahead: MAX_LOOKAHEAD,
      lookaheadStrategy: new LazyLookaheadStrategy({
        maxLookahead: MAX_LOOKAHEAD,
      }),
      skipValidations: !validateGrammar,
      ...(errorMessageProvider ? { errorMessageProvider } : {}),
    });

    this.performSelfAnalysis();
  }

  /**
   * Chevrotain's hook for a failed OR. Its own version lists every token path
   * of the rule for the message, which costs far more than the parse; the
   * provider here names the rule and the token only.
   */
  protected raiseNoAltException(
    occurrence: number,
    customUserDescription: string | undefined,
  ): never {
    const hooks = this as unknown as ErrorHooks;
    if (shouldUseVerboseErrors()) {
      const inherited = CstParser.prototype as unknown as ErrorHooks;
      return inherited.raiseNoAltException.call(
        this,
        occurrence,
        customUserDescription,
      );
    }
    const actual = this.LA(1);
    const previous = this.LA(0);
    const message = stParserErrorMessageProvider.buildNoViableAltMessage({
      expectedPathsPerAlt: [],
      actual: [actual],
      previous,
      customUserDescription: customUserDescription ?? "",
      ruleName: hooks.getCurrRuleFullName(),
    });
    throw hooks.SAVE_ERROR(new NoViableAltException(message, actual, previous));
  }

  // ==========================================================================
  // Top-level rules
  // ==========================================================================

  /**
   * Entry point: A compilation unit contains one or more POUs or type definitions.
   */
  public compilationUnit = this.RULE("compilationUnit", () => {
    this.MANY(() => {
      this.OR({
        DEF: [
          {
            ALT: () => this.SUBRULE(this.programDeclaration),
            GATE: () => this.LA(1).tokenType === tokens.PROGRAM,
          },
          {
            ALT: () => this.SUBRULE(this.functionDeclaration),
            GATE: () => this.LA(1).tokenType === tokens.FUNCTION,
          },
          {
            ALT: () => this.SUBRULE(this.functionBlockDeclaration),
            GATE: () => this.LA(1).tokenType === tokens.FUNCTION_BLOCK,
          },
          {
            ALT: () => this.SUBRULE(this.interfaceDeclaration),
            GATE: () => this.LA(1).tokenType === tokens.INTERFACE,
          },
          {
            ALT: () => this.SUBRULE(this.typeDeclaration),
            GATE: () => this.LA(1).tokenType === tokens.TYPE,
          },
          {
            ALT: () => this.SUBRULE(this.configurationDeclaration),
            GATE: () => this.LA(1).tokenType === tokens.CONFIGURATION,
          },
          {
            // ACTION Owner.Name ... END_ACTION outside its POU
            ALT: () => this.SUBRULE(this.topLevelActionDeclaration),
            GATE: () => this.isActionDeclarationAhead(true),
          },
          {
            // Top-level VAR_GLOBAL ... END_VAR (GVL files)
            ALT: () => this.SUBRULE(this.varBlock),
            GATE: () => this.LA(1).tokenType === tokens.VAR_GLOBAL,
          },
        ],
        IGNORE_AMBIGUITIES: true,
      });
    });
  });

  // ==========================================================================
  // Program Organization Units
  // ==========================================================================

  /**
   * PROGRAM declaration
   */
  public programDeclaration = this.RULE("programDeclaration", () => {
    this.CONSUME(tokens.PROGRAM);
    this.OPTION8({
      GATE: (): boolean => this.isPouAccessSpecifierAhead(),
      DEF: (): CstNode => this.SUBRULE(this.pouAccessSpecifier),
    });
    this.CONSUME(tokens.Identifier);
    // A `;` after the header (feature pou_header_semicolon, checked in the analyzer)
    this.OPTION9(() => {
      this.CONSUME9(tokens.Semicolon);
    });
    // VAR blocks, methods and actions interleaved (before body), as in a
    // FUNCTION_BLOCK; the analyzer refuses methods without the feature
    // program_methods. PROPERTY stays out of programs.
    this.MANY(() => {
      this.OR({
        DEF: [
          {
            ALT: () => this.SUBRULE(this.varBlock),
            GATE: () => this.isVarBlockAhead(),
          },
          {
            ALT: () => this.SUBRULE(this.methodDeclaration),
            GATE: () => this.LA(1).tokenType === tokens.METHOD,
          },
          {
            ALT: (): CstNode => this.SUBRULE2(this.actionDeclaration),
            GATE: (): boolean => this.isActionDeclarationAhead(false),
          },
        ],
        IGNORE_AMBIGUITIES: true,
      });
    });
    this.OPTION(() => {
      this.SUBRULE(this.statementList);
    });
    this.MANY2({
      GATE: () => this.isActionDeclarationAhead(false),
      DEF: () => this.SUBRULE(this.actionDeclaration),
    });
    this.CONSUME(tokens.END_PROGRAM);
  });

  /**
   * FUNCTION declaration
   */
  public functionDeclaration = this.RULE("functionDeclaration", () => {
    this.CONSUME(tokens.FUNCTION);
    this.OPTION8({
      GATE: (): boolean => this.isPouAccessSpecifierAhead(),
      DEF: (): CstNode => this.SUBRULE(this.pouAccessSpecifier),
    });
    this.SUBRULE(this.identifierOrKeyword);
    // No result type: a FUNCTION without a result, called as a statement
    this.OPTION2(() => {
      this.CONSUME(tokens.Colon);
      // An inline array result (`FUNCTION F : ARRAY[0..2] OF INT`)
      this.OR([
        {
          GATE: (): boolean => this.LA(1).tokenType === tokens.ARRAY,
          ALT: (): CstNode => this.SUBRULE(this.arrayType),
        },
        { ALT: () => this.SUBRULE(this.dataTypeOrSubrange) },
      ]);
    });
    this.OPTION9(() => {
      this.CONSUME9(tokens.Semicolon);
    });
    this.MANY(() => {
      this.SUBRULE(this.varBlock);
    });
    this.OPTION(() => {
      this.SUBRULE(this.statementList);
    });
    this.CONSUME(tokens.END_FUNCTION);
  });

  /**
   * FUNCTION_BLOCK declaration with OOP extensions
   * Supports: ABSTRACT, FINAL, EXTENDS, IMPLEMENTS, methods, properties
   */
  public functionBlockDeclaration = this.RULE(
    "functionBlockDeclaration",
    () => {
      this.CONSUME(tokens.FUNCTION_BLOCK);
      this.OPTION7({
        GATE: (): boolean => this.isPouAccessSpecifierAhead(),
        DEF: (): CstNode => this.SUBRULE(this.pouAccessSpecifier),
      });
      // Optional ABSTRACT and/or FINAL modifier (semantic analysis catches contradictions)
      this.OPTION(() => {
        this.CONSUME(tokens.ABSTRACT);
      });
      this.OPTION6(() => {
        this.CONSUME(tokens.FINAL);
      });
      this.OPTION8({
        GATE: (): boolean => this.isPouAccessSpecifierAhead(),
        DEF: (): CstNode => this.SUBRULE2(this.pouAccessSpecifier),
      });
      this.SUBRULE(this.identifierOrKeyword);
      // Optional EXTENDS clause; the base may be qualified (`NS.FB`, library_namespaces)
      this.OPTION2(() => {
        this.CONSUME(tokens.EXTENDS);
        this.CONSUME2(tokens.Identifier);
        this.MANY7(() => {
          this.CONSUME(tokens.Dot);
          this.CONSUME4(tokens.Identifier);
        });
      });
      // Optional IMPLEMENTS clause; each interface may be qualified (`NS.I`)
      this.OPTION3(() => {
        this.CONSUME(tokens.IMPLEMENTS);
        this.AT_LEAST_ONE_SEP({
          SEP: tokens.Comma,
          DEF: () => {
            this.CONSUME3(tokens.Identifier);
            this.MANY8(() => {
              this.CONSUME2(tokens.Dot);
              this.CONSUME5(tokens.Identifier);
            });
          },
        });
      });
      this.OPTION9(() => {
        this.CONSUME9(tokens.Semicolon);
      });
      // VAR blocks, methods, properties, actions interleaved (before body)
      this.MANY(() => {
        this.OR2({
          DEF: [
            {
              ALT: () => this.SUBRULE(this.varBlock),
              GATE: () => this.isVarBlockAhead(),
            },
            {
              ALT: () => this.SUBRULE(this.methodDeclaration),
              GATE: () => this.LA(1).tokenType === tokens.METHOD,
            },
            {
              ALT: () => this.SUBRULE(this.propertyDeclaration),
              GATE: () => this.LA(1).tokenType === tokens.PROPERTY,
            },
            {
              ALT: (): CstNode => this.SUBRULE2(this.actionDeclaration),
              GATE: (): boolean => this.isActionDeclarationAhead(false),
            },
          ],
          IGNORE_AMBIGUITIES: true,
        });
      });
      // Optional body statements (the FB's operator() body)
      this.OPTION4(() => {
        this.SUBRULE(this.statementList);
      });
      this.MANY3({
        GATE: () => this.isActionDeclarationAhead(false),
        DEF: () => this.SUBRULE(this.actionDeclaration),
      });
      this.CONSUME(tokens.END_FUNCTION_BLOCK);
    },
  );

  /**
   * ACTION Name [:] statements END_ACTION, inside a PROGRAM or FUNCTION_BLOCK
   * before or after its body. An action has no VAR blocks of its own.
   */
  public actionDeclaration = this.RULE("actionDeclaration", () => {
    this.CONSUME(tokens.ACTION);
    this.SUBRULE(this.identifierOrKeyword);
    this.OPTION(() => {
      this.CONSUME(tokens.Colon);
    });
    this.MANY({
      GATE: (): boolean => this.isVarBlockAhead(),
      DEF: (): void => {
        const block = this.LA(1);
        this.SUBRULE(this.methodVarBlock);
        this.ACTION(() => {
          this.recordActionVariables(block);
        });
      },
    });
    this.OPTION2(() => {
      this.SUBRULE(this.statementList);
    });
    this.CONSUME(tokens.END_ACTION);
  });

  /**
   * ACTION Owner.Name [:] statements END_ACTION, outside the owning POU.
   */
  public topLevelActionDeclaration = this.RULE(
    "topLevelActionDeclaration",
    () => {
      this.CONSUME(tokens.ACTION);
      this.SUBRULE(this.identifierOrKeyword); // owner
      this.CONSUME(tokens.Dot);
      this.SUBRULE2(this.identifierOrKeyword); // action name
      this.OPTION(() => {
        this.CONSUME(tokens.Colon);
      });
      this.MANY({
        GATE: (): boolean => this.isVarBlockAhead(),
        DEF: (): void => {
          const block = this.LA(1);
          this.SUBRULE(this.methodVarBlock);
          this.ACTION(() => {
            this.recordActionVariables(block);
          });
        },
      });
      this.OPTION2(() => {
        this.SUBRULE(this.statementList);
      });
      this.CONSUME(tokens.END_ACTION);
    },
  );

  // ==========================================================================
  // OOP Extensions (IEC 61131-3 Edition 3)
  // ==========================================================================

  /**
   * INTERFACE declaration
   */
  public interfaceDeclaration = this.RULE("interfaceDeclaration", () => {
    this.CONSUME(tokens.INTERFACE);
    this.OPTION8({
      GATE: (): boolean => this.isPouAccessSpecifierAhead(),
      DEF: (): CstNode => this.SUBRULE(this.pouAccessSpecifier),
    });
    this.CONSUME(tokens.Identifier);
    // Optional EXTENDS clause (interface inheritance); a base may be qualified (`NS.I`)
    this.OPTION(() => {
      this.CONSUME(tokens.EXTENDS);
      this.AT_LEAST_ONE_SEP({
        SEP: tokens.Comma,
        DEF: () => {
          this.CONSUME2(tokens.Identifier);
          this.MANY7(() => {
            this.CONSUME(tokens.Dot);
            this.CONSUME3(tokens.Identifier);
          });
        },
      });
    });
    // Method prototypes; PROPERTY prototypes (feature property, checked in
    // the analyzer) reuse the FB rule, whose accessors must have no body here.
    this.MANY(() => {
      this.OR({
        DEF: [
          {
            ALT: () => this.SUBRULE(this.interfaceMethodDeclaration),
            GATE: () => this.LA(1).tokenType === tokens.METHOD,
          },
          {
            ALT: () => this.SUBRULE(this.propertyDeclaration),
            GATE: () => this.LA(1).tokenType === tokens.PROPERTY,
          },
        ],
        IGNORE_AMBIGUITIES: true,
      });
    });
    this.CONSUME(tokens.END_INTERFACE);
  });

  /**
   * Interface method declaration (no body, implicitly abstract)
   */
  public interfaceMethodDeclaration = this.RULE(
    "interfaceMethodDeclaration",
    () => {
      this.CONSUME(tokens.METHOD);
      this.OPTION8({
        GATE: (): boolean => this.isPrototypeAccessAhead(),
        DEF: (): CstNode => this.SUBRULE(this.pouAccessSpecifier),
      });
      this.SUBRULE(this.identifierOrKeyword);
      // Optional return type; an inline ARRAY result as a FUNCTION's
      this.OPTION(() => {
        this.CONSUME(tokens.Colon);
        this.OR([
          {
            GATE: (): boolean => this.LA(1).tokenType === tokens.ARRAY,
            ALT: (): CstNode => this.SUBRULE(this.arrayType),
          },
          { ALT: () => this.SUBRULE(this.dataTypeOrSubrange) },
        ]);
      });
      this.OPTION9(() => {
        this.CONSUME9(tokens.Semicolon);
      });
      // Optional VAR_INPUT blocks
      this.MANY(() => {
        this.SUBRULE(this.varBlock);
      });
      this.CONSUME(tokens.END_METHOD);
    },
  );

  /**
   * METHOD declaration within a Function Block
   */
  public methodDeclaration = this.RULE("methodDeclaration", () => {
    this.CONSUME(tokens.METHOD);
    // Optional visibility modifier
    this.OPTION(() => {
      this.OR({
        DEF: [
          { ALT: () => this.CONSUME(tokens.PUBLIC) },
          { ALT: () => this.CONSUME(tokens.PRIVATE) },
          { ALT: () => this.CONSUME(tokens.PROTECTED) },
        ],
        IGNORE_AMBIGUITIES: true,
      });
    });
    this.OPTION2({
      GATE: (): boolean => this.isInternalVisibilityAhead(),
      DEF: (): void => {
        this.SUBRULE(this.internalVisibility);
      },
    });
    // Optional ABSTRACT/FINAL/OVERRIDE (can appear in any combination and order)
    this.MANY2({
      GATE: (): boolean => this.isMethodModifierAhead(),
      DEF: (): void => {
        this.OR2({
          DEF: [
            {
              ALT: () => this.CONSUME(tokens.ABSTRACT),
              GATE: () => this.LA(1).tokenType === tokens.ABSTRACT,
            },
            {
              ALT: () => this.CONSUME(tokens.FINAL),
              GATE: () => this.LA(1).tokenType === tokens.FINAL,
            },
            {
              ALT: () => this.CONSUME(tokens.OVERRIDE),
              GATE: (): boolean => this.isOverrideModifierAhead(),
            },
          ],
          IGNORE_AMBIGUITIES: true,
        });
      },
    });
    this.SUBRULE(this.identifierOrKeyword);
    // Optional return type; an inline ARRAY result as a FUNCTION's
    this.OPTION3(() => {
      this.CONSUME(tokens.Colon);
      this.OR3([
        {
          GATE: (): boolean => this.LA(1).tokenType === tokens.ARRAY,
          ALT: (): CstNode => this.SUBRULE(this.arrayType),
        },
        { ALT: () => this.SUBRULE(this.dataTypeOrSubrange) },
      ]);
    });
    this.OPTION9(() => {
      this.CONSUME9(tokens.Semicolon);
    });
    // VAR blocks inside method
    this.MANY(() => {
      this.SUBRULE(this.methodVarBlock);
    });
    // Method body (unless abstract)
    this.OPTION4(() => {
      this.SUBRULE(this.statementList);
    });
    this.CONSUME(tokens.END_METHOD);
  });

  /**
   * Variable block inside a method (supports VAR_INST in addition to standard blocks)
   */
  public methodVarBlock = this.RULE("methodVarBlock", () => {
    this.OR({
      DEF: [
        { ALT: () => this.CONSUME(tokens.VAR) },
        { ALT: () => this.CONSUME(tokens.VAR_INPUT) },
        { ALT: () => this.CONSUME(tokens.VAR_OUTPUT) },
        { ALT: () => this.CONSUME(tokens.VAR_IN_OUT) },
        { ALT: () => this.CONSUME(tokens.VAR_EXTERNAL) },
        { ALT: () => this.CONSUME(tokens.VAR_GLOBAL) },
        { ALT: () => this.CONSUME(tokens.VAR_TEMP) },
        { ALT: () => this.CONSUME(tokens.VAR_INST) },
        { ALT: () => this.CONSUME(tokens.VAR_STAT) },
      ],
      IGNORE_AMBIGUITIES: true,
    });
    // MANY, not OPTION: IEC and CODESYS both allow a combination, and
    // `VAR RETAIN PERSISTENT` is the form a converted CODESYS project actually
    // carries. Contradictory or repeated qualifiers are a semantic error, not a
    // grammar one — `validateVarModifiers` reports them with a source span,
    // which reads far better than a parser "expecting END_VAR".
    this.MANY2(() => {
      this.OR2([
        { ALT: () => this.CONSUME(tokens.CONSTANT) },
        { ALT: () => this.CONSUME(tokens.RETAIN) },
        { ALT: () => this.CONSUME(tokens.NON_RETAIN) },
        { ALT: () => this.CONSUME(tokens.PERSISTENT) },
      ]);
    });
    this.MANY(() => {
      this.SUBRULE(this.varDeclaration);
    });
    this.CONSUME(tokens.END_VAR);
  });

  /**
   * PROPERTY declaration within a Function Block
   */
  public propertyDeclaration = this.RULE("propertyDeclaration", () => {
    this.CONSUME(tokens.PROPERTY);
    // Optional visibility modifier
    this.OPTION(() => {
      this.OR({
        DEF: [
          { ALT: () => this.CONSUME(tokens.PUBLIC) },
          { ALT: () => this.CONSUME(tokens.PRIVATE) },
          { ALT: () => this.CONSUME(tokens.PROTECTED) },
        ],
        IGNORE_AMBIGUITIES: true,
      });
    });
    this.OPTION2({
      GATE: (): boolean => this.isInternalVisibilityAhead(),
      DEF: (): void => {
        this.SUBRULE(this.internalVisibility);
      },
    });
    // ABSTRACT, FINAL or OVERRIDE, also before the access specifier
    this.MANY3({
      GATE: (): boolean =>
        this.LA(2).tokenType !== tokens.Colon && this.isMethodModifierAhead(),
      DEF: (): void => {
        this.OR8({
          DEF: [
            { ALT: () => this.CONSUME(tokens.ABSTRACT) },
            { ALT: () => this.CONSUME(tokens.FINAL) },
            { ALT: () => this.CONSUME(tokens.OVERRIDE) },
          ],
          IGNORE_AMBIGUITIES: true,
        });
      },
    });
    this.OPTION5(() => {
      this.OR9({
        DEF: [
          { ALT: () => this.CONSUME2(tokens.PUBLIC) },
          { ALT: () => this.CONSUME2(tokens.PRIVATE) },
          { ALT: () => this.CONSUME2(tokens.PROTECTED) },
        ],
        IGNORE_AMBIGUITIES: true,
      });
    });
    this.SUBRULE(this.identifierOrKeyword);
    this.CONSUME(tokens.Colon);
    this.OR3([
      {
        GATE: (): boolean => this.LA(1).tokenType === tokens.ARRAY,
        ALT: (): CstNode => this.SUBRULE(this.arrayType),
      },
      { ALT: () => this.SUBRULE(this.dataTypeOrSubrange) },
    ]);
    // TwinCAT accepts a trailing semicolon after the property header.
    this.OPTION3(() => {
      this.CONSUME(tokens.Semicolon);
      // `PROPERTY P : INT;;`: one clear error instead of a cascade.
      this.OPTION4(() => {
        const previous = this.LA(0);
        const extra = this.LA(1);
        this.CONSUME2(tokens.Semicolon);
        this.ACTION(() => {
          this.recordExtraDeclarationSemicolon(
            extra,
            previous,
            "property header",
          );
        });
        this.MANY2(() => {
          this.CONSUME3(tokens.Semicolon);
        });
      });
    });
    // GET and/or SET blocks; GET and SET are identifiers, accessors only here
    this.MANY({
      GATE: () =>
        this.isWord(this.LA(1), "GET") || this.isWord(this.LA(1), "SET"),
      DEF: () => {
        this.OR2({
          DEF: [
            {
              GATE: () => this.isWord(this.LA(1), "GET"),
              ALT: () => this.SUBRULE(this.propertyGetter),
            },
            {
              GATE: () => this.isWord(this.LA(1), "SET"),
              ALT: () => this.SUBRULE(this.propertySetter),
            },
          ],
          IGNORE_AMBIGUITIES: true,
        });
      },
    });
    this.CONSUME(tokens.END_PROPERTY);
  });

  /**
   * Property GET accessor
   */
  public propertyGetter = this.RULE("propertyGetter", () => {
    this.CONSUME(tokens.Identifier); // GET
    this.OPTION2({
      GATE: (): boolean => this.isAccessorSpecifierAhead(),
      DEF: (): CstNode => this.SUBRULE(this.pouAccessSpecifier),
    });
    // An optional declaration part: the accessor's own locals
    this.MANY({
      GATE: (): boolean =>
        this.isVarBlockAhead() || this.LA(1).tokenType === tokens.VAR_INST,
      DEF: (): CstNode => this.SUBRULE(this.methodVarBlock),
    });
    this.OPTION(() => {
      this.SUBRULE(this.statementList);
    });
    this.CONSUME(tokens.END_GET);
  });

  /**
   * Property SET accessor
   */
  public propertySetter = this.RULE("propertySetter", () => {
    this.CONSUME(tokens.Identifier); // SET
    this.OPTION2({
      GATE: (): boolean => this.isAccessorSpecifierAhead(),
      DEF: (): CstNode => this.SUBRULE(this.pouAccessSpecifier),
    });
    // An optional declaration part: the accessor's own locals
    this.MANY({
      GATE: (): boolean =>
        this.isVarBlockAhead() || this.LA(1).tokenType === tokens.VAR_INST,
      DEF: (): CstNode => this.SUBRULE(this.methodVarBlock),
    });
    this.OPTION(() => {
      this.SUBRULE(this.statementList);
    });
    this.CONSUME(tokens.END_SET);
  });

  // ==========================================================================
  // Contextual keyword-as-identifier support (CODESYS compatibility)
  // ==========================================================================

  /**
   * Identifier or contextual keyword.
   * Allows ON, OVERRIDE, ABSTRACT, FINAL to be used as
   * variable/parameter/function names in contexts where they are unambiguous.
   */
  public identifierOrKeyword = this.RULE("identifierOrKeyword", () => {
    this.OR({
      DEF: [
        { ALT: () => this.CONSUME(tokens.Identifier) },
        ...tokens.CONTEXTUAL_KEYWORDS.map((token) => ({
          ALT: () => this.CONSUME(token),
        })),
      ],
      IGNORE_AMBIGUITIES: true,
    });
  });

  /** `R_EDGE` or `F_EDGE` after the type of an input. */
  public edgeQualifier = this.RULE("edgeQualifier", () => {
    this.CONSUME(tokens.Identifier);
  });

  /** The access specifier of a declaration (`FUNCTION INTERNAL F`) or of a GET or SET. */
  public pouAccessSpecifier = this.RULE("pouAccessSpecifier", () => {
    this.OR({
      DEF: [
        { ALT: () => this.CONSUME(tokens.PUBLIC) },
        { ALT: () => this.CONSUME(tokens.PRIVATE) },
        { ALT: () => this.CONSUME(tokens.PROTECTED) },
        { ALT: () => this.CONSUME(tokens.Identifier) },
      ],
      IGNORE_AMBIGUITIES: true,
    });
  });

  /** `INTERNAL`, accepted where a METHOD or PROPERTY visibility is written. */
  public internalVisibility = this.RULE("internalVisibility", () => {
    this.CONSUME(tokens.Identifier);
  });

  /** Feature repeated_semicolons, for the parse in progress. */
  repeatedSemicolons = false;

  /** Feature case_else_anywhere, for the parse in progress. */
  caseElseAnywhere = false;

  /** The first label after each ELSE branch that case_else_anywhere would accept. */
  labelsAfterElse = new Set<IToken>();

  /** An ACTION is a name and a body (IEC 61131-3 Ed. 3, Action): an error at each VAR block. */
  private recordActionVariables(block: IToken): void {
    this.errors = [
      ...this.errors,
      new MismatchedTokenException(
        `An ACTION declares no variables: declare them in the PROGRAM or FUNCTION_BLOCK it belongs to, not in a ${block.image.toUpperCase()} block of its own`,
        block,
        block,
      ),
    ];
  }

  /** Record one parse error at the first extra `;` after a declaration or header. */
  private recordExtraDeclarationSemicolon(
    extra: IToken,
    previous: IToken,
    what: string,
  ): void {
    if (this.repeatedSemicolons) return;
    const error = new MismatchedTokenException(
      `Unexpected extra ';' after a ${what}; remove the duplicate ';'`,
      extra,
      previous,
    );
    this.errors = [
      ...this.errors,
      suggesting(error, FEATURES.repeated_semicolons),
    ];
  }

  // ==========================================================================
  // Variable declarations
  // ==========================================================================

  /**
   * Variable block (VAR, VAR_INPUT, VAR_OUTPUT, etc.)
   */
  public varBlock = this.RULE("varBlock", () => {
    this.OR([
      { ALT: () => this.CONSUME(tokens.VAR) },
      { ALT: () => this.CONSUME(tokens.VAR_INPUT) },
      { ALT: () => this.CONSUME(tokens.VAR_OUTPUT) },
      { ALT: () => this.CONSUME(tokens.VAR_IN_OUT) },
      { ALT: () => this.CONSUME(tokens.VAR_EXTERNAL) },
      { ALT: () => this.CONSUME(tokens.VAR_GLOBAL) },
      { ALT: () => this.CONSUME(tokens.VAR_TEMP) },
      { ALT: () => this.CONSUME(tokens.VAR_STAT) },
    ]);
    // MANY, not OPTION: IEC and CODESYS both allow a combination, and
    // `VAR RETAIN PERSISTENT` is the form a converted CODESYS project actually
    // carries. Contradictory or repeated qualifiers are a semantic error, not a
    // grammar one — `validateVarModifiers` reports them with a source span,
    // which reads far better than a parser "expecting END_VAR".
    this.MANY2({
      GATE: (): boolean => this.isVarQualifierAhead(),
      DEF: (): void => {
        this.OR2([
          { ALT: (): IToken => this.CONSUME(tokens.CONSTANT) },
          { ALT: (): IToken => this.CONSUME(tokens.RETAIN) },
          { ALT: (): IToken => this.CONSUME(tokens.NON_RETAIN) },
          { ALT: (): IToken => this.CONSUME(tokens.PERSISTENT) },
          // Variable access specifiers (Ed. 3 Table 53, 11a-11d); INTERNAL is
          // no keyword (the MANY2 gate admits it only before a non-declaration).
          { ALT: (): IToken => this.CONSUME(tokens.PUBLIC) },
          { ALT: (): IToken => this.CONSUME(tokens.PRIVATE) },
          { ALT: (): IToken => this.CONSUME(tokens.PROTECTED) },
          { ALT: (): IToken => this.CONSUME(tokens.Identifier) },
        ]);
      },
    });
    this.MANY(() => {
      this.SUBRULE(this.varDeclaration);
    });
    this.CONSUME(tokens.END_VAR);
  });

  /**
   * Single variable declaration
   *
   * IEC 61131-3 puts the `AT %X…` location directive between the
   * variable name and the colon (`v AT %QX0.0 : BOOL;`).  Several
   * real-world editors — OpenPLC among them — emit the location
   * after the type instead (`v : BOOL AT %QX0.0;`).  Accept both
   * forms so the parser doesn't bail on the second form and skip
   * every subsequent declaration in the VAR block.
   *
   * The operand may also be a plain identifier (`v AT Motor_Start :
   * BOOL;`).  That is not IEC: it is an OpenPLC Editor *alias*, a
   * symbolic name for an I/O channel that the editor resolves to a
   * real `%` address before it ever asks for a compile.  The parser
   * accepts it so the editor can use this parser as its single source
   * of truth for reading declarations — it previously had to keep a
   * second, hand-written parser alive purely because this one refused
   * the alias form, and the two drifted apart.
   *
   * Accepting it here does NOT make it compilable: `analyzer.ts`
   * rejects an address that is not a well-formed `%` location, so an
   * alias that reaches a real compile is still an error, and says so.
   */
  public varDeclaration = this.RULE("varDeclaration", () => {
    // A direct variable without a name: `AT %IW6 : INT;`
    let unnamed = false;
    this.OPTION4({
      GATE: () =>
        this.LA(1).tokenType === tokens.AT &&
        this.LA(2).tokenType === tokens.DirectAddress,
      DEF: (): void => {
        this.CONSUME3(tokens.AT);
        this.CONSUME3(tokens.DirectAddress);
        unnamed = true;
      },
    });
    if (this.RECORDING_PHASE || !unnamed) {
      this.AT_LEAST_ONE_SEP({
        SEP: tokens.Comma,
        DEF: () => this.SUBRULE(this.identifierOrKeyword),
      });
      this.OPTION(() => {
        this.CONSUME(tokens.AT);
        this.OR2([
          { ALT: () => this.CONSUME(tokens.DirectAddress) },
          { ALT: () => this.CONSUME(tokens.Identifier) },
        ]);
      });
    }
    this.CONSUME(tokens.Colon);
    // Optional POINTER TO prefix (for POINTER TO ARRAY[...] OF REAL etc.)
    this.OPTION5(() => {
      this.CONSUME(tokens.POINTER);
      this.CONSUME2(tokens.TO);
    });
    // `REFERENCE TO ARRAY[...] OF T` and `REF_TO ARRAY[...] OF T` (any other
    // REFERENCE TO / REF_TO is read by dataType)
    this.OPTION8({
      GATE: () =>
        (this.LA(1).tokenType === tokens.REFERENCE_TO ||
          this.LA(1).tokenType === tokens.REF_TO) &&
        this.LA(2).tokenType === tokens.ARRAY,
      DEF: (): void => {
        this.OR5([
          {
            ALT: (): void => {
              this.CONSUME(tokens.REFERENCE_TO);
            },
          },
          {
            ALT: (): void => {
              this.CONSUME(tokens.REF_TO);
            },
          },
        ]);
      },
    });
    this.OR([
      {
        ALT: () => this.SUBRULE(this.arrayType),
        GATE: () => this.LA(1).tokenType === tokens.ARRAY,
      },
      // Anonymous enumeration: `state : (Idle, Running) := Idle;`
      {
        ALT: (): CstNode => this.SUBRULE(this.inlineEnumType),
        GATE: (): boolean => this.LA(1).tokenType === tokens.LParen,
      },
      {
        ALT: (): void => {
          this.SUBRULE(this.dataType);
          // Anonymous subrange: `level : INT(0..100) := 50;`
          this.OPTION6({
            GATE: () =>
              this.LA(1).tokenType === tokens.LParen && this.isSubrangeAhead(2),
            DEF: () => {
              this.CONSUME(tokens.LParen);
              this.SUBRULE(this.subrangeBounds);
              this.CONSUME(tokens.RParen);
            },
          });
        },
      },
    ]);
    // `x : BOOL R_EDGE;` (Ed. 3): the words are no keywords elsewhere
    this.MANY9({
      GATE: (): boolean => {
        const isEdge = (token: IToken): boolean =>
          this.isWord(token, "R_EDGE") || this.isWord(token, "F_EDGE");
        return isEdge(this.LA(1)) && !isEdge(this.LA(0));
      },
      DEF: (): CstNode => this.SUBRULE(this.edgeQualifier),
    });
    // Init arguments of an FB instance, `fb : FB_A(p := 1)` (feature fb_init).
    this.OPTION7({
      GATE: () =>
        this.LA(1).tokenType === tokens.LParen ||
        (this.LA(1).tokenType === tokens.LBracket &&
          this.LA(2).tokenType === tokens.LParen),
      DEF: () =>
        this.OR9([
          { ALT: () => this.SUBRULE(this.fbInitArguments) },
          { ALT: () => this.SUBRULE(this.fbInitArgumentLists) },
        ]),
    });
    // Non-standard but widely-used: AT directive after the type.
    this.OPTION3(() => {
      this.CONSUME2(tokens.AT);
      this.OR3([
        { ALT: () => this.CONSUME2(tokens.DirectAddress) },
        { ALT: () => this.CONSUME2(tokens.Identifier) },
      ]);
    });
    this.OPTION2(() => {
      this.OR4([
        { ALT: (): IToken => this.CONSUME(tokens.Assign) },
        // `pr : REFERENCE TO T REF= x;` binds the reference like `:= REF(x)`.
        { ALT: (): IToken => this.CONSUME(tokens.RefAssign) },
      ]);
      this.SUBRULE(this.initializerExpression);
    });
    this.CONSUME(tokens.Semicolon);
    // `VAR x : INT;;`: one clear error at the extra `;` instead of cascading.
    this.OPTION9(() => {
      const previous = this.LA(0);
      const extra = this.LA(1);
      this.CONSUME2(tokens.Semicolon);
      this.ACTION(() => {
        this.recordExtraDeclarationSemicolon(extra, previous, "declaration");
      });
      this.MANY(() => {
        this.CONSUME3(tokens.Semicolon);
      });
    });
  });

  /**
   * Init arguments after an FB instance's type: `(p := 1, q := x)`. Positional
   * and `=>` arguments parse too, so the analyzer can refuse them by name.
   */
  public fbInitArguments = this.RULE("fbInitArguments", () => {
    this.CONSUME(tokens.LParen);
    this.OPTION(() => this.SUBRULE(this.argumentList));
    this.CONSUME(tokens.RParen);
  });

  /** Init arguments of each element of an array of FB instances: `[(1, 2), (3, 4)]`. */
  public fbInitArgumentLists = this.RULE("fbInitArgumentLists", () => {
    this.CONSUME(tokens.LBracket);
    this.AT_LEAST_ONE_SEP({
      SEP: tokens.Comma,
      DEF: () => this.SUBRULE(this.fbInitArguments),
    });
    this.CONSUME(tokens.RBracket);
  });

  /**
   * Initializer expression: a single value, or a comma-separated list for the
   * bracket-less array-initialiser form OpenPLC emits.
   * Handles: `x := 5;`, `arr := 0, 31, 59, 90;` and `arr := 4(0), 31;`
   */
  public initializerExpression = this.RULE("initializerExpression", () => {
    this.AT_LEAST_ONE_SEP({
      SEP: tokens.Comma,
      DEF: () => this.SUBRULE(this.arrayInitialElements),
    });
  });

  /**
   * Array literal: `[value, value, ...]`
   *
   * IEC 61131-3 Annex B.1.4.3 `array_initialization`.
   */
  public arrayLiteral = this.RULE("arrayLiteral", () => {
    this.CONSUME(tokens.LBracket);
    this.OPTION(() => {
      this.SUBRULE(this.arrayInitialElements);
      this.MANY(() => {
        this.CONSUME(tokens.Comma);
        this.SUBRULE2(this.arrayInitialElements);
      });
    });
    this.CONSUME(tokens.RBracket);
  });

  /**
   * One entry of an array initialiser: a single value, or a repetition group
   * `count(value)` standing for `count` copies of that value.
   *
   * IEC 61131-3 Annex B.1.4.3 `array_initial_elements`:
   *
   *   arr : ARRAY[0..9] OF INT := [10(0)];
   *   arr : ARRAY[0..4] OF INT := [3(1), 2(5)];
   *   pts : ARRAY[0..1] OF Point := [2((x := 1.0, y := 2.0))];
   *
   * The repeated value is a full expression, so a repetition group may itself
   * hold a structure initializer or a nested array literal.
   */
  public arrayInitialElements = this.RULE("arrayInitialElements", () => {
    this.OR([
      {
        ALT: () => {
          this.CONSUME(tokens.IntegerLiteral);
          this.CONSUME(tokens.LParen);
          this.SUBRULE(this.expression);
          this.CONSUME(tokens.RParen);
        },
        GATE: () => this.isArrayRepetitionAhead(),
      },
      { ALT: () => this.SUBRULE2(this.expression) },
    ]);
  });

  /**
   * Structure initializer: `(field := value, field := value)`
   *
   * IEC 61131-3 Annex B.1.4.3 `structure_initialization`, used to initialise a
   * STRUCT-typed variable (`p : Point := (x := 1.0, y := 2.0)`) or the inputs of
   * a function block instance (`t : TON := (PT := T#1s)`).
   *
   * Reached through `primaryExpression`, which is what lets element values be
   * arbitrary expressions — including a nested structure initializer or an array
   * literal — without a second grammar for initialisers.
   */
  public structInitializer = this.RULE("structInitializer", () => {
    this.CONSUME(tokens.LParen);
    // None: `fb : FB_A := ()` (feature empty_init_parens)
    this.MANY_SEP({
      SEP: tokens.Comma,
      DEF: () => this.SUBRULE(this.structElementInitializer),
    });
    this.CONSUME(tokens.RParen);
  });

  /**
   * One `element := value` pair of a structure initializer.
   */
  public structElementInitializer = this.RULE(
    "structElementInitializer",
    () => {
      this.SUBRULE(this.identifierOrKeyword);
      this.CONSUME(tokens.Assign);
      this.SUBRULE(this.expression);
      // `(a := b := x)`: only an assignment inside an expression
      this.MANY(() => {
        this.CONSUME2(tokens.Assign);
        this.SUBRULE2(this.expression);
      });
    },
  );

  // ==========================================================================
  // Type declarations
  // ==========================================================================

  /**
   * TYPE declaration block
   */
  public typeDeclaration = this.RULE("typeDeclaration", () => {
    this.CONSUME(tokens.TYPE);
    this.MANY(() => {
      this.SUBRULE(this.singleTypeDeclaration);
    });
    this.CONSUME(tokens.END_TYPE);
  });

  /**
   * Single type definition
   * Supports: struct, enum (simple or typed), array, subrange, or alias
   */
  public singleTypeDeclaration = this.RULE("singleTypeDeclaration", () => {
    this.OPTION8({
      GATE: (): boolean => this.isPouAccessSpecifierAhead(),
      DEF: (): CstNode => this.SUBRULE(this.pouAccessSpecifier),
    });
    this.CONSUME(tokens.Identifier);
    // `TYPE X EXTENDS Base : STRUCT`; gated by the feature struct_extends in the analyzer.
    this.OPTION5(() => {
      this.CONSUME(tokens.EXTENDS);
      this.CONSUME2(tokens.Identifier);
      // A library STRUCT named through its namespace (`NS.ST`)
      this.MANY9(() => {
        this.CONSUME(tokens.Dot);
        this.CONSUME3(tokens.Identifier);
      });
    });
    // `TYPE X STRUCT` without the colon; gated by the feature type_colon_optional in the analyzer.
    if (this.RECORDING_PHASE || this.LA(1).tokenType !== tokens.STRUCT) {
      this.CONSUME(tokens.Colon);
    }
    // IGNORE_AMBIGUITIES: ARRAY keyword has LONGER_ALT=Identifier which causes
    // Chevrotain to see ambiguity between arrayType (starts with ARRAY token) and
    // typedEnumOrSubrangeOrAlias (starts with Identifier). The GATE on arrayType
    // ensures correct runtime disambiguation.
    this.OR({
      DEF: [
        { ALT: () => this.SUBRULE(this.structType) },
        // `UNION ... END_UNION`, recognised by spelling only; gated by the feature union in the analyzer.
        {
          ALT: (): CstNode => this.SUBRULE(this.unionType),
          GATE: (): boolean => this.isUnionTypeAhead(),
        },
        { ALT: () => this.SUBRULE(this.simpleEnumType) },
        {
          // POINTER TO ARRAY[...] OF T (must come before bare arrayType)
          ALT: () => {
            this.CONSUME(tokens.POINTER);
            this.CONSUME(tokens.TO);
            this.SUBRULE2(this.arrayType);
          },
          GATE: () =>
            this.LA(1).tokenType === tokens.POINTER &&
            this.LA(2).tokenType === tokens.TO &&
            this.LA(3).tokenType === tokens.ARRAY,
        },
        {
          ALT: (): void => {
            this.CONSUME(tokens.REF_TO);
            this.SUBRULE3(this.arrayType);
          },
          GATE: (): boolean =>
            this.LA(1).tokenType === tokens.REF_TO &&
            this.LA(2).tokenType === tokens.ARRAY,
        },
        {
          ALT: () => this.SUBRULE(this.arrayType),
          GATE: () => this.LA(1).tokenType === tokens.ARRAY,
        },
        { ALT: () => this.SUBRULE(this.typedEnumOrSubrangeOrAlias) },
      ],
      IGNORE_AMBIGUITIES: true,
    });
    // Default value carried by the type itself: `Temp : REAL := 25.0;`,
    // `Origin : Point := (x := 0.0, y := 0.0);`. IEC 61131-3 Annex B.1.3.3
    // (`initialized_simple_type_declaration` and friends). Every declaration of
    // the type inherits it unless it supplies its own initialiser.
    this.OPTION4(() => {
      this.CONSUME(tokens.Assign);
      this.SUBRULE(this.initializerExpression);
    });
    // Semicolon is optional after END_STRUCT END_TYPE (CODESYS tolerance)
    this.OPTION3(() => {
      this.CONSUME(tokens.Semicolon);
      // `X : INT;;`: one clear error, as after a variable
      this.OPTION6(() => {
        const previous = this.LA(0);
        const extra = this.LA(1);
        this.CONSUME2(tokens.Semicolon);
        this.ACTION(() => {
          this.recordExtraDeclarationSemicolon(extra, previous, "declaration");
        });
        this.MANY2(() => {
          this.CONSUME3(tokens.Semicolon);
        });
      });
    });
  });

  /**
   * Structure type definition
   */
  public structType = this.RULE("structType", () => {
    this.CONSUME(tokens.STRUCT);
    // Ed. 3 `STRUCT OVERLAP`: OVERLAP is a word, not a keyword, so a field
    // named overlap (`STRUCT overlap : INT;`) still parses as a field.
    this.OPTION({
      GATE: (): boolean =>
        this.isWord(this.LA(1), "OVERLAP") &&
        (this.isIdentifierOrKeywordToken(this.LA(2).tokenType) ||
          this.LA(2).tokenType === tokens.END_STRUCT),
      DEF: (): IToken => this.CONSUME(tokens.Identifier),
    });
    this.MANY(() => {
      this.SUBRULE(this.varDeclaration);
    });
    this.CONSUME(tokens.END_STRUCT);
  });

  /**
   * Union type definition: `UNION <fields> END_UNION`. UNION and END_UNION are
   * identifiers, not keywords, so they stay usable as names everywhere else.
   * Entered only when {@link isUnionTypeAhead} holds.
   */
  public unionType = this.RULE("unionType", () => {
    this.CONSUME(tokens.Identifier); // UNION
    this.MANY({
      GATE: (): boolean => !this.isWord(this.LA(1), "END_UNION"),
      DEF: (): CstNode => this.SUBRULE(this.varDeclaration),
    });
    this.CONSUME2(tokens.Identifier); // END_UNION
  });

  /**
   * Simple enumeration type definition: (RED, YELLOW, GREEN)
   * Optionally with default value: (RED, YELLOW, GREEN) := RED, or the
   * type-qualified := E_Color#RED or := E_Color.RED
   * Optionally with a base type after the list: (RED, GREEN) DINT := RED.
   * That order is gated by the feature postfix_enum_base in the analyzer.
   */
  public simpleEnumType = this.RULE("simpleEnumType", () => {
    this.CONSUME(tokens.LParen);
    this.SUBRULE(this.enumMember);
    this.MANY({
      GATE: (): boolean =>
        this.LA(1).tokenType === tokens.Comma &&
        this.LA(2).tokenType !== tokens.RParen,
      DEF: (): void => {
        this.CONSUME(tokens.Comma);
        this.SUBRULE2(this.enumMember);
      },
    });
    this.OPTION4(() => {
      this.CONSUME2(tokens.Comma);
    });
    this.CONSUME(tokens.RParen);
    // A type name, not the name of the next declaration (`Next : ...`).
    this.OPTION2({
      GATE: () =>
        this.isIdentifierToken(this.LA(1).tokenType) &&
        this.LA(2).tokenType !== tokens.Colon,
      DEF: () => this.SUBRULE(this.dataType),
    });
    this.OPTION(() => {
      this.CONSUME(tokens.Assign);
      this.OR([
        {
          ALT: (): void => {
            this.CONSUME(tokens.Identifier);
            // Dotted default: (RED, GREEN) := E_Color.RED
            this.OPTION3(() => {
              this.CONSUME(tokens.Dot);
              this.CONSUME2(tokens.Identifier);
            });
          },
        },
        // Type-qualified default: (RED, GREEN) := E_Color#RED
        { ALT: (): IToken => this.CONSUME(tokens.EnumLiteral) },
      ]);
    });
  });

  /**
   * Anonymous enumeration inside a declaration: (IDLE, RUNNING := 5). Its
   * default is the declaration's own initializer, so unlike simpleEnumType it
   * takes no `:= member` of its own.
   */
  public inlineEnumType = this.RULE("inlineEnumType", () => {
    this.CONSUME(tokens.LParen);
    this.SUBRULE(this.enumMember);
    this.MANY({
      GATE: (): boolean =>
        this.LA(1).tokenType === tokens.Comma &&
        this.LA(2).tokenType !== tokens.RParen,
      DEF: (): void => {
        this.CONSUME(tokens.Comma);
        this.SUBRULE2(this.enumMember);
      },
    });
    this.OPTION(() => {
      this.CONSUME2(tokens.Comma);
    });
    this.CONSUME(tokens.RParen);
  });

  /**
   * Enumeration member: NAME or NAME := value
   */
  public enumMember = this.RULE("enumMember", () => {
    this.SUBRULE(this.identifierOrKeyword);
    this.OPTION(() => {
      this.CONSUME(tokens.Assign);
      this.SUBRULE(this.expression);
    });
  });

  /**
   * Typed enumeration, subrange, or simple alias
   * - Typed enum: INT (IDLE := 0, RUNNING := 1)
   * - Subrange: INT(0..100)
   * - Alias: INT
   */
  public typedEnumOrSubrangeOrAlias = this.RULE(
    "typedEnumOrSubrangeOrAlias",
    () => {
      this.SUBRULE(this.dataType);
      this.OPTION(() => {
        this.CONSUME(tokens.LParen);
        this.OR([
          {
            ALT: () => {
              // Subrange: expression..expression
              this.SUBRULE(this.subrangeBounds);
            },
            GATE: () => this.isSubrangeAhead(),
          },
          {
            ALT: () => {
              // Typed enum: member, member, ...
              this.SUBRULE(this.enumMember);
              this.MANY({
                GATE: (): boolean =>
                  this.LA(1).tokenType === tokens.Comma &&
                  this.LA(2).tokenType !== tokens.RParen,
                DEF: (): void => {
                  this.CONSUME(tokens.Comma);
                  this.SUBRULE2(this.enumMember);
                },
              });
              this.OPTION2(() => {
                this.CONSUME2(tokens.Comma);
              });
            },
          },
        ]);
        this.CONSUME(tokens.RParen);
      });
    },
  );

  /**
   * Subrange bounds: expression..expression
   */
  public subrangeBounds = this.RULE("subrangeBounds", () => {
    this.SUBRULE(this.expression);
    this.CONSUME(tokens.DoubleDot);
    this.SUBRULE2(this.expression);
  });

  /**
   * Lookahead for the `..` of a subrange. `first` is the first token of the
   * bounds; a `..`, comma or `)` inside parentheses or brackets is skipped.
   */
  private isSubrangeAhead(first = 1): boolean {
    let depth = 0;
    for (let i = first; ; i++) {
      const type = this.LA(i).tokenType;
      if (type === tokens.LParen || type === tokens.LBracket) {
        depth++;
      } else if (type === tokens.RParen || type === tokens.RBracket) {
        if (--depth < 0) return false;
      } else if (type === tokens.DoubleDot) {
        if (depth === 0) return true;
      } else if (
        type === tokens.Semicolon ||
        type === EOF ||
        (type === tokens.Comma && depth === 0)
      ) {
        return false;
      }
    }
  }

  /**
   * Array type definition
   */
  public arrayType = this.RULE("arrayType", () => {
    this.CONSUME(tokens.ARRAY);
    const open = this.CONSUME(tokens.LBracket);
    const variable: boolean[] = [this.isStarDimensionAhead()];
    this.SUBRULE(this.arrayDimension);
    this.MANY(() => {
      this.CONSUME(tokens.Comma);
      variable.push(this.isStarDimensionAhead());
      this.SUBRULE2(this.arrayDimension);
    });
    this.CONSUME(tokens.RBracket);
    if (new Set(variable).size > 1) {
      this.refuse(
        "An ARRAY mixes '*' with fixed bounds: '*' stands for every dimension or for none",
        open,
      );
    }
    this.CONSUME(tokens.OF);
    // `ARRAY[..] OF ARRAY[..] OF T`: an array of arrays, as TwinCAT and CODESYS
    // write it; lowered to a TYPE by lowerInlineArrayElements.
    this.OR({
      DEF: [
        {
          GATE: (): boolean => this.LA(1).tokenType === tokens.ARRAY,
          ALT: (): CstNode => this.SUBRULE(this.arrayType),
        },
        {
          // `ARRAY[..] OF (Idle, Run)` (feature inline_enum_elements)
          GATE: (): boolean => this.LA(1).tokenType === tokens.LParen,
          ALT: (): CstNode => this.SUBRULE(this.inlineEnumType),
        },
        { ALT: () => this.SUBRULE(this.dataTypeOrSubrange) },
      ],
      IGNORE_AMBIGUITIES: true,
    });
  });

  /**
   * Array dimension: either fixed bounds (start..end) or variable-length (*)
   */
  public arrayDimension = this.RULE("arrayDimension", () => {
    this.OR([
      {
        ALT: () => {
          // Variable-length: ARRAY[*]
          this.CONSUME(tokens.Star);
        },
      },
      {
        ALT: () => {
          // Fixed bounds: ARRAY[1..10]
          this.SUBRULE(this.expression);
          this.CONSUME(tokens.DoubleDot);
          this.SUBRULE2(this.expression);
        },
      },
    ]);
  });

  /** The type of an ARRAY's element or of a result: a data type, or `UINT(1..5)` (feature inline_subranges). */
  public dataTypeOrSubrange = this.RULE("dataTypeOrSubrange", () => {
    const type = this.SUBRULE(this.dataType);
    this.OPTION({
      GATE: () =>
        this.LA(1).tokenType === tokens.LParen &&
        ["POINTER", "REF_TO", "REFERENCE_TO"].every(
          (prefix) => type.children[prefix] === undefined,
        ) &&
        this.isSubrangeAhead(2),
      DEF: () => {
        this.CONSUME(tokens.LParen);
        this.SUBRULE(this.subrangeBounds);
        this.CONSUME(tokens.RParen);
      },
    });
  });

  /**
   * Data type reference: a type name after any number of reference prefixes
   * (`REF_TO`, `REFERENCE TO`, `POINTER TO`), so `REF_TO REF_TO INT` and
   * `POINTER TO REF_TO INT` keep every level.
   */
  public dataType = this.RULE("dataType", () => {
    // `REFERENCE TO ARRAY[..]` where no variable is declared (a result, an
    // element, a TYPE): read after its REFERENCE TO, so ARRAY stays out of
    // this rule's first tokens, and refused by the analyzer by name.
    let referenceArray = false;
    this.MANY(() => {
      this.OR([
        {
          ALT: (): void => {
            this.CONSUME(tokens.REF_TO);
            this.OPTION4({
              GATE: (): boolean => this.LA(1).tokenType === tokens.ARRAY,
              DEF: (): void => {
                this.SUBRULE2(this.arrayType);
                if (!this.RECORDING_PHASE) referenceArray = true;
              },
            });
          },
        },
        {
          ALT: (): void => {
            this.CONSUME(tokens.REFERENCE_TO);
            this.OPTION9({
              GATE: (): boolean => this.LA(1).tokenType === tokens.ARRAY,
              DEF: (): void => {
                this.SUBRULE(this.arrayType);
                if (!this.RECORDING_PHASE) referenceArray = true;
              },
            });
          },
        },
        {
          ALT: () => {
            this.CONSUME(tokens.POINTER);
            this.CONSUME(tokens.TO);
            this.OPTION5({
              GATE: (): boolean => this.LA(1).tokenType === tokens.ARRAY,
              DEF: (): void => {
                this.SUBRULE3(this.arrayType);
                if (!this.RECORDING_PHASE) referenceArray = true;
              },
            });
          },
        },
      ]);
    });
    const typeNameTok: IToken | undefined =
      this.RECORDING_PHASE || !referenceArray
        ? this.CONSUME(tokens.Identifier)
        : undefined;
    // `Namespace.Type`: a type of a library qualified by its namespace (the
    // feature library_namespaces; refused without it)
    // `Outer.Namespace.Type`: the library Namespace that Outer references
    this.MANY2({
      GATE: () =>
        !referenceArray &&
        this.LA(1).tokenType === tokens.Dot &&
        this.isIdentifierToken(this.LA(2).tokenType),
      DEF: () => {
        this.CONSUME(tokens.Dot);
        this.CONSUME6(tokens.Identifier);
      },
    });
    // Optional parameterized length for STRING(n) / WSTRING(n) / STRING(CONSTANT_NAME)
    // GATE: only when the type name is STRING or WSTRING, consume ( IntegerLiteral ) or ( Identifier )
    // Avoid ( Identifier ) for typed enums and ( IntegerLiteral .. ) for subrange types
    this.OPTION2({
      GATE: () => {
        const name = typeNameTok?.image.toUpperCase() ?? "";
        return (
          (name === "STRING" || name === "WSTRING") &&
          this.LA(1).tokenType === tokens.LParen &&
          ((this.LA(2).tokenType === tokens.IntegerLiteral &&
            this.LA(3).tokenType === tokens.RParen) ||
            (this.isIdentifierToken(this.LA(2).tokenType) &&
              this.LA(3).tokenType === tokens.RParen))
        );
      },
      DEF: () => {
        this.CONSUME(tokens.LParen);
        this.OR4({
          DEF: [
            { ALT: () => this.CONSUME(tokens.IntegerLiteral) },
            { ALT: () => this.CONSUME4(tokens.Identifier) },
          ],
          IGNORE_AMBIGUITIES: true,
        });
        this.CONSUME(tokens.RParen);
      },
    });
    // STRING(GVL.n), STRING(n + 1): an expression (feature string_length_expressions)
    this.OPTION6({
      GATE: () =>
        this.LA(0) === typeNameTok &&
        /^W?STRING$/i.test(typeNameTok?.image ?? "") &&
        this.LA(1).tokenType === tokens.LParen &&
        this.LA(2).tokenType !== tokens.RParen &&
        this.LA(3).tokenType !== tokens.Assign &&
        this.LA(3).tokenType !== tokens.Comma &&
        !this.isSubrangeAhead(2),
      DEF: () => {
        this.CONSUME7(tokens.LParen);
        this.SUBRULE(this.expression);
        this.CONSUME7(tokens.RParen);
      },
    });
    // Ed. 3 spelling of the same length: STRING[n] / WSTRING[n] / STRING[CONSTANT_NAME]
    this.OPTION3({
      GATE: () => {
        const name = typeNameTok?.image.toUpperCase() ?? "";
        // Not after a parenthesised length, and only an Unsigned_Int (no base)
        return (
          (name === "STRING" || name === "WSTRING") &&
          this.LA(0).tokenType !== tokens.RParen &&
          this.LA(1).tokenType === tokens.LBracket &&
          ((this.LA(2).tokenType === tokens.IntegerLiteral &&
            !this.LA(2).image.includes("#")) ||
            this.isIdentifierToken(this.LA(2).tokenType)) &&
          this.LA(3).tokenType === tokens.RBracket
        );
      },
      DEF: () => {
        this.CONSUME(tokens.LBracket);
        this.OR5({
          DEF: [
            { ALT: (): IToken => this.CONSUME2(tokens.IntegerLiteral) },
            { ALT: (): IToken => this.CONSUME5(tokens.Identifier) },
          ],
          IGNORE_AMBIGUITIES: true,
        });
        this.CONSUME(tokens.RBracket);
      },
    });
    this.OPTION7({
      GATE: () =>
        this.LA(0) === typeNameTok &&
        /^W?STRING$/i.test(typeNameTok?.image ?? "") &&
        this.LA(1).tokenType === tokens.LBracket &&
        !this.LA(2).image.includes("#") &&
        this.LA(3).tokenType !== tokens.RBracket &&
        this.LA(3).tokenType !== tokens.Comma,
      DEF: () => {
        this.CONSUME7(tokens.LBracket);
        this.SUBRULE2(this.expression);
        this.CONSUME7(tokens.RBracket);
      },
    });
  });

  // ==========================================================================
  // Configuration
  // ==========================================================================

  /**
   * CONFIGURATION declaration
   */
  public configurationDeclaration = this.RULE(
    "configurationDeclaration",
    () => {
      this.CONSUME(tokens.CONFIGURATION);
      this.CONSUME(tokens.Identifier);
      this.MANY({
        GATE: (): boolean =>
          this.LA(1).tokenType !== tokens.Identifier ||
          this.isWord(this.LA(1), "VAR_ACCESS") ||
          this.isWord(this.LA(1), "VAR_CONFIG"),
        DEF: (): void => {
          this.OR([
            { ALT: (): CstNode => this.SUBRULE(this.varBlock) },
            { ALT: (): CstNode => this.SUBRULE(this.resourceDeclaration) },
            // Parsed so the project model refuses them by name
            { ALT: (): CstNode => this.SUBRULE(this.taskDeclaration) },
            { ALT: (): CstNode => this.SUBRULE(this.programInstance) },
            {
              GATE: (): boolean => this.isWord(this.LA(1), "VAR_ACCESS"),
              ALT: (): CstNode => this.SUBRULE(this.accessVarBlock),
            },
            {
              GATE: (): boolean => this.isWord(this.LA(1), "VAR_CONFIG"),
              ALT: (): CstNode => this.SUBRULE(this.configVarBlock),
            },
          ]);
        },
      });
      this.CONSUME(tokens.END_CONFIGURATION);
    },
  );

  /** `VAR_ACCESS name : R.p.x : INT READ_WRITE; END_VAR` (not supported). */
  public accessVarBlock = this.RULE("accessVarBlock", () => {
    this.CONSUME(tokens.Identifier); // VAR_ACCESS
    this.MANY(() => {
      this.CONSUME2(tokens.Identifier);
      this.CONSUME(tokens.Colon);
      this.SUBRULE(this.variable);
      this.CONSUME2(tokens.Colon);
      this.SUBRULE(this.dataType);
      this.OPTION(() => this.CONSUME3(tokens.Identifier)); // READ_ONLY, READ_WRITE
      this.CONSUME(tokens.Semicolon);
    });
    this.CONSUME(tokens.END_VAR);
  });

  /** `VAR_CONFIG R.p.x AT %IW2 : INT := 5; END_VAR` (not supported). */
  public configVarBlock = this.RULE("configVarBlock", () => {
    this.CONSUME(tokens.Identifier); // VAR_CONFIG
    this.MANY(() => {
      this.SUBRULE(this.variable);
      this.OPTION(() => {
        this.CONSUME(tokens.AT);
        this.CONSUME(tokens.DirectAddress);
      });
      this.CONSUME(tokens.Colon);
      this.OR([
        { ALT: (): CstNode => this.SUBRULE(this.arrayType) },
        { ALT: (): CstNode => this.SUBRULE(this.dataType) },
      ]);
      this.OPTION2(() => {
        this.CONSUME(tokens.Assign);
        this.SUBRULE(this.initializerExpression);
      });
      this.CONSUME(tokens.Semicolon);
    });
    this.CONSUME(tokens.END_VAR);
  });

  /**
   * RESOURCE declaration
   */
  public resourceDeclaration = this.RULE("resourceDeclaration", () => {
    this.CONSUME(tokens.RESOURCE);
    this.CONSUME(tokens.Identifier);
    this.CONSUME(tokens.ON);
    this.CONSUME2(tokens.Identifier);
    this.MANY(() => {
      this.OR([
        { ALT: (): CstNode => this.SUBRULE(this.varBlock) },
        { ALT: () => this.SUBRULE(this.taskDeclaration) },
        { ALT: () => this.SUBRULE(this.programInstance) },
      ]);
    });
    this.CONSUME(tokens.END_RESOURCE);
  });

  /**
   * TASK declaration
   */
  public taskDeclaration = this.RULE("taskDeclaration", () => {
    this.CONSUME(tokens.TASK);
    this.CONSUME(tokens.Identifier);
    this.CONSUME(tokens.LParen);
    this.MANY_SEP({
      SEP: tokens.Comma,
      DEF: () => {
        this.CONSUME2(tokens.Identifier);
        this.CONSUME(tokens.Assign);
        this.SUBRULE(this.expression);
      },
    });
    this.CONSUME(tokens.RParen);
    this.CONSUME(tokens.Semicolon);
  });

  /**
   * Program instance declaration
   */
  public programInstance = this.RULE("programInstance", () => {
    this.CONSUME(tokens.PROGRAM);
    // RETAIN and the list after the type are refused by the project model
    this.OPTION2(() => {
      this.OR([
        { ALT: (): IToken => this.CONSUME(tokens.RETAIN) },
        { ALT: (): IToken => this.CONSUME(tokens.NON_RETAIN) },
      ]);
    });
    this.CONSUME(tokens.Identifier);
    this.OPTION(() => {
      this.CONSUME(tokens.WITH);
      this.CONSUME2(tokens.Identifier);
    });
    this.CONSUME(tokens.Colon);
    this.CONSUME3(tokens.Identifier);
    this.OPTION3(() => this.SUBRULE(this.programElements));
    this.CONSUME(tokens.Semicolon);
  });

  /** `(x := a, y => b, fb1 WITH T2)` after the type of a program instance. */
  public programElements = this.RULE("programElements", () => {
    this.CONSUME(tokens.LParen);
    this.MANY_SEP({
      SEP: tokens.Comma,
      DEF: (): void => {
        this.OR([
          {
            GATE: (): boolean => this.LA(2).tokenType === tokens.WITH,
            ALT: (): void => {
              this.CONSUME(tokens.Identifier);
              this.CONSUME(tokens.WITH);
              this.CONSUME2(tokens.Identifier);
            },
          },
          {
            ALT: (): void => {
              this.SUBRULE(this.argument);
            },
          },
        ]);
      },
    });
    this.CONSUME(tokens.RParen);
  });

  // ==========================================================================
  // Statements
  // ==========================================================================

  /**
   * List of statements
   */
  public statementList = this.RULE("statementList", () => {
    this.MANY({
      // an ACTION block after the body ends the statement list
      GATE: () => !this.isActionDeclarationAhead(false),
      DEF: () => {
        this.SUBRULE(this.statement);
      },
    });
  });

  /**
   * Single statement
   */
  public statement = this.RULE("statement", () => {
    this.OR({
      DEF: [
        // `label : statement` (TwinCAT jump labels).
        {
          ALT: () => this.SUBRULE(this.labeledStatement),
          GATE: () => this.isStatementLabelAhead(),
        },
        // `JMP label;`: parsed so that one error says ST has no jump.
        {
          ALT: (): CstNode => this.SUBRULE(this.jumpStatement),
          GATE: (): boolean => this.isJumpAhead(),
        },
        // `F().a := v;`: parsed so the type checker refuses the write.
        {
          ALT: (): CstNode => this.SUBRULE(this.callResultWriteStatement),
          GATE: (): boolean => this.isCallResultWriteAhead(),
        },
        // `F().M();`, `fb.M().a.N();`: a call on a call result's selectors.
        {
          ALT: (): CstNode => this.SUBRULE(this.callSelectorStatement),
          GATE: (): boolean => this.isCallSelectorStatementAhead(),
        },
        // `a.b.M();` — before the THIS/SUPER and assignment alternatives,
        // which would claim the chain's first tokens.
        {
          ALT: () => this.SUBRULE(this.memberChainCallStatement),
          GATE: () => this.isMemberChainCallAhead(),
        },
        {
          ALT: () => this.SUBRULE(this.refAssignStatement),
          GATE: () => this.isRefAssignAhead(),
        },
        // `THIS^();`: parsed so that one error says what is wrong with it.
        {
          ALT: (): CstNode => this.SUBRULE(this.thisBodyCallStatement),
          GATE: (): boolean => this.isThisBodyCallAhead(),
        },
        {
          ALT: () => this.SUBRULE(this.thisStatement),
          GATE: () => this.LA(1).tokenType === tokens.THIS,
        },
        {
          ALT: () => this.SUBRULE(this.superCallStatement),
          GATE: () => this.isSuperAhead(),
        },
        // methodCallStatement must come before assignmentStatement/functionCallStatement
        // since all start with Identifier but methodCall needs Ident.Ident( lookahead
        {
          ALT: () => this.SUBRULE(this.methodCallStatement),
          GATE: () => this.isMethodCallAhead(),
        },
        // `units[0](…)` — invoking an FB instance in an array element. Must also
        // precede assignmentStatement, which would otherwise consume the
        // subscripted variable and then demand `:=`.
        {
          ALT: () => this.SUBRULE(this.instanceCallStatement),
          GATE: () => this.isInstanceCallAhead(),
        },
        // TwinCAT `a S= b` / `a R= b`, before assignmentStatement, which would
        // otherwise consume `a` and demand `:=`.
        {
          ALT: () => this.SUBRULE(this.setResetAssignmentStatement),
          GATE: () => this.isSetResetAssignmentAhead(),
        },
        // assignmentStatement and functionCallStatement both start with Identifier;
        // Chevrotain resolves by trying assignmentStatement first (it has := after the LHS)
        { ALT: () => this.SUBRULE(this.assignmentStatement) },
        {
          ALT: () => this.SUBRULE(this.ifStatement),
          GATE: () => this.LA(1).tokenType === tokens.IF,
        },
        {
          ALT: () => this.SUBRULE(this.caseStatement),
          GATE: () => this.LA(1).tokenType === tokens.CASE,
        },
        {
          ALT: () => this.SUBRULE(this.forStatement),
          GATE: () => this.LA(1).tokenType === tokens.FOR,
        },
        {
          ALT: () => this.SUBRULE(this.whileStatement),
          GATE: () => this.LA(1).tokenType === tokens.WHILE,
        },
        {
          ALT: () => this.SUBRULE(this.repeatStatement),
          GATE: () => this.LA(1).tokenType === tokens.REPEAT,
        },
        {
          ALT: () => this.SUBRULE(this.exitStatement),
          GATE: () => this.LA(1).tokenType === tokens.EXIT,
        },
        {
          ALT: () => this.SUBRULE(this.continueStatement),
          GATE: () => this.isContinueStatementAhead(),
        },
        {
          ALT: () => this.SUBRULE(this.returnStatement),
          GATE: () => this.LA(1).tokenType === tokens.RETURN,
        },
        {
          ALT: () => this.SUBRULE(this.deleteStatement),
          GATE: () => this.LA(1).tokenType === tokens.__DELETE,
        },
        { ALT: () => this.SUBRULE(this.functionCallStatement) },
        {
          ALT: () => this.SUBRULE(this.externalCodePragma),
          GATE: () => this.LA(1).tokenType === tokens.ExternalPragma,
        },
        {
          ALT: () => this.SUBRULE(this.assertCall),
          GATE: () => this.isAssertAhead(),
        },
        {
          // Test files only: the token is lexed there alone, so IF/loop bodies reach it
          ALT: () => this.SUBRULE(this.advanceTimeStatement),
          GATE: () => this.LA(1).tokenType === tokens.ADVANCE_TIME,
        },
        {
          ALT: () => this.SUBRULE(this.mockVerifyStatement),
          GATE: () => this.isMockVerifyAhead(),
        },
        {
          ALT: () => this.SUBRULE(this.mockStatement),
          GATE: () => this.isMockAhead(),
        },
        {
          // Empty statement (bare semicolon) — tolerates ELSE; and similar CODESYS patterns
          ALT: () => this.CONSUME2(tokens.Semicolon),
          GATE: () => this.LA(1).tokenType === tokens.Semicolon,
        },
      ],
      IGNORE_AMBIGUITIES: true,
    });
  });

  private isThisBodyCallAhead(): boolean {
    if (this.LA(1).tokenType !== tokens.THIS) return false;
    const next = this.LA(2).tokenType === tokens.Caret ? 3 : 2;
    return this.LA(next).tokenType === tokens.LParen;
  }

  /** `THIS^(args);`, `THIS(args);`: a call of the block's own body. */
  public thisBodyCallStatement = this.RULE("thisBodyCallStatement", () => {
    this.CONSUME(tokens.THIS);
    this.OPTION(() => this.CONSUME(tokens.Caret));
    this.CONSUME(tokens.LParen);
    this.OPTION2(() => this.SUBRULE(this.argumentList));
    this.CONSUME(tokens.RParen);
    this.CONSUME(tokens.Semicolon);
  });

  /**
   * THIS.member := expr; THIS.member REF= var; or THIS.method(args); statement.
   * `THIS^.` is accepted here and gated by the feature self_caret in the analyzer.
   */
  public thisStatement = this.RULE("thisStatement", () => {
    this.CONSUME(tokens.THIS);
    this.OPTION4(() => this.CONSUME(tokens.Caret));
    this.CONSUME(tokens.Dot);
    this.SUBRULE(this.identifierOrKeyword);
    // `THIS.a.b`, `THIS.arr[i]`: further steps of the access path
    this.OPTION5({
      GATE: (): boolean => this.isMemberStepAhead(),
      DEF: () => this.SUBRULE(this.memberSteps),
    });
    // Determine if this is an assignment or method call
    this.OR([
      {
        // Assignment: THIS.member := expression;
        ALT: () => {
          this.assignOperator();
          this.MANY2({
            GATE: (): boolean => this.isAssignTargetTailAhead(),
            DEF: () => this.SUBRULE(this.assignTargetTail),
          });
          this.SUBRULE(this.expression);
          this.CONSUME(tokens.Semicolon);
        },
      },
      {
        // Reference assignment: THIS.member REF= variable; (feature ref_assign)
        ALT: () => {
          this.CONSUME(tokens.RefAssign);
          this.refSource(1);
          this.CONSUME4(tokens.Semicolon);
        },
      },
      {
        // THIS.member S= expression;
        ALT: () => {
          this.SUBRULE(this.setResetAssignOperator);
          this.SUBRULE2(this.expression);
          this.CONSUME5(tokens.Semicolon);
        },
      },
      {
        // Method call: THIS.method(args); or THIS.method(args).N(); on its result
        ALT: () => {
          this.CONSUME(tokens.LParen);
          this.OPTION(() => {
            this.SUBRULE(this.argumentList);
          });
          this.CONSUME(tokens.RParen);
          this.MANY({
            GATE: (): boolean =>
              this.isCallResultSelectorAhead() && this.isCallLastAhead(),
            DEF: (): CstNode => this.SUBRULE(this.callResultSelector),
          });
          this.CONSUME2(tokens.Semicolon);
        },
      },
      {
        // Simple semicolon: THIS.method; (no-arg call)
        ALT: () => {
          this.CONSUME3(tokens.Semicolon);
        },
      },
    ]);
  });

  /**
   * A VAR section qualifier next: CONSTANT, RETAIN, ..., or an access
   * specifier. One that a declaration follows on is a name: `VAR Public : INT;`.
   */
  private isVarQualifierAhead(): boolean {
    const t = this.LA(1).tokenType;
    if (
      t === tokens.CONSTANT ||
      t === tokens.RETAIN ||
      t === tokens.NON_RETAIN ||
      t === tokens.PERSISTENT
    ) {
      return true;
    }
    const next = this.LA(2).tokenType;
    return (
      (isAccessSpecifier(t) || this.isWord(this.LA(1), "INTERNAL")) &&
      next !== tokens.Colon &&
      next !== tokens.Comma &&
      next !== tokens.AT
    );
  }

  /** Lookahead helper to detect if next token starts a VAR block. */
  private isVarBlockAhead(): boolean {
    const t = this.LA(1).tokenType;
    return (
      t === tokens.VAR ||
      t === tokens.VAR_INPUT ||
      t === tokens.VAR_OUTPUT ||
      t === tokens.VAR_IN_OUT ||
      t === tokens.VAR_EXTERNAL ||
      t === tokens.VAR_GLOBAL ||
      t === tokens.VAR_TEMP ||
      t === tokens.VAR_STAT
    );
  }

  /** True when the token after a candidate name continues a statement using it (not a declaration). */
  private usesNameAsStatementAhead(): boolean {
    if (this.LA(2).tokenType === tokens.CONTINUE) return true;
    const third = this.LA(3).tokenType;
    return (
      third === tokens.Assign ||
      third === tokens.RefAssign ||
      third === tokens.AssignAttempt ||
      third === tokens.OutputAssign ||
      third === tokens.Dot ||
      third === tokens.LBracket ||
      third === tokens.LParen ||
      third === tokens.Caret
    );
  }

  /** An access specifier before the name of a declaration, or before its ABSTRACT or FINAL. */
  private isPouAccessSpecifierAhead(): boolean {
    const next = this.LA(2).tokenType;
    const named =
      this.isIdentifierOrKeywordToken(next) || this.isIdentifierToken(next);
    if (isAccessSpecifier(this.LA(1).tokenType)) {
      // Else it is written as the name, which the error message says
      return (
        named ||
        next === tokens.ABSTRACT ||
        next === tokens.FINAL ||
        isAccessSpecifier(next)
      );
    }
    return (
      this.isWord(this.LA(1), "INTERNAL") &&
      named &&
      !this.usesNameAsStatementAhead() &&
      !this.isSetOrResetAt(3) &&
      // A POU named INTERNAL that begins with a label; FUNCTION and TYPE have a type there
      !(
        this.LA(3).tokenType === tokens.Colon &&
        [
          tokens.FUNCTION_BLOCK,
          tokens.PROGRAM,
          tokens.ABSTRACT,
          tokens.FINAL,
        ].includes(this.LA(0).tokenType)
      ) &&
      // A POU named INTERNAL that begins with `ACTION A:`
      !(next === tokens.ACTION && this.LA(4).tokenType === tokens.Colon)
    );
  }

  /** `S=` or `R=` at lookahead `k`, two tokens. */
  private isSetOrResetAt(k: number): boolean {
    return (
      /^[SR]$/i.test(this.LA(k).image) &&
      this.LA(k + 1).tokenType === tokens.Equal
    );
  }

  /** An access specifier after GET or SET; a statement may use the name INTERNAL. */
  private isAccessorSpecifierAhead(): boolean {
    if (isAccessSpecifier(this.LA(1).tokenType)) return true;
    if (!this.isWord(this.LA(1), "INTERNAL") || this.isSetOrResetAt(2)) {
      return false;
    }
    const next = this.LA(2).tokenType;
    return ![
      tokens.Assign,
      tokens.RefAssign,
      tokens.AssignAttempt,
      tokens.Dot,
      tokens.LBracket,
      tokens.LParen,
      tokens.Caret,
      tokens.Colon,
    ].includes(next);
  }

  /** `INTERNAL` before a method or property name is a visibility modifier. */
  private isPrototypeAccessAhead(): boolean {
    const first = this.LA(1).tokenType;
    return first === tokens.PUBLIC ||
      first === tokens.PRIVATE ||
      first === tokens.PROTECTED
      ? this.isIdentifierOrKeywordToken(this.LA(2).tokenType) ||
          this.isIdentifierToken(this.LA(2).tokenType)
      : this.isInternalVisibilityAhead();
  }

  /** True when `INTERNAL` is an access specifier rather than the member's name. */
  private isInternalVisibilityAhead(): boolean {
    const previous = this.LA(0).tokenType;
    if (
      previous === tokens.PUBLIC ||
      previous === tokens.PRIVATE ||
      previous === tokens.PROTECTED
    ) {
      return false;
    }
    return (
      this.isWord(this.LA(1), "INTERNAL") &&
      (this.isIdentifierOrKeywordToken(this.LA(2).tokenType) ||
        this.isIdentifierToken(this.LA(2).tokenType)) &&
      !this.usesNameAsStatementAhead()
    );
  }

  /** True when `OVERRIDE` starts a method modifier rather than the method name. */
  private isOverrideModifierAhead(): boolean {
    if (this.LA(1).tokenType !== tokens.OVERRIDE) return false;
    const second = this.LA(2).tokenType;
    if (
      !(
        this.isIdentifierOrKeywordToken(second) ||
        this.isIdentifierToken(second) ||
        second === tokens.ABSTRACT ||
        second === tokens.FINAL ||
        second === tokens.OVERRIDE
      )
    ) {
      return false;
    }
    return !this.usesNameAsStatementAhead();
  }

  /** True when the next token starts an ABSTRACT, FINAL or OVERRIDE method modifier. */
  private isMethodModifierAhead(): boolean {
    const first = this.LA(1).tokenType;
    if (first === tokens.ABSTRACT || first === tokens.FINAL) return true;
    return this.isOverrideModifierAhead();
  }

  /**
   * True when `REF(...)` is the reference operator applied to one addressable
   * operand (a variable, THIS or SUPER, with selectors). Any other parenthesised
   * expression is a call of a user function or method named `Ref`.
   */
  private isRefExpressionAhead(): boolean {
    if (
      this.LA(1).tokenType !== tokens.REF ||
      this.LA(2).tokenType !== tokens.LParen
    ) {
      return false;
    }
    const first = this.LA(3).tokenType;
    if (
      first !== tokens.THIS &&
      first !== tokens.SUPER &&
      first !== tokens.DirectAddress &&
      !this.isIdentifierToken(first) &&
      !this.isIdentifierOrKeywordToken(first)
    ) {
      return false;
    }
    const terminalCallAllowed = first === tokens.THIS || first === tokens.SUPER;
    let i = 4;
    let callNeedsSelector = false;
    for (let step = 0; step < 400; step++, i++) {
      const type = this.LA(i).tokenType;
      if (type === EOF) return false;
      if (type === tokens.RParen) {
        return !callNeedsSelector;
      }
      if (type === tokens.LParen) {
        let depth = 1;
        while (depth > 0) {
          i++;
          const inner = this.LA(i).tokenType;
          if (inner === EOF) return false;
          if (inner === tokens.LParen) depth++;
          else if (inner === tokens.RParen) depth--;
        }
        callNeedsSelector = !terminalCallAllowed;
        continue;
      }
      if (type === tokens.LBracket) {
        let depth = 1;
        while (depth > 0) {
          i++;
          const inner = this.LA(i).tokenType;
          if (inner === EOF) return false;
          if (inner === tokens.LBracket) depth++;
          else if (inner === tokens.RBracket) depth--;
        }
        callNeedsSelector = false;
        continue;
      }
      if (type === tokens.Dot) {
        i++;
        const next = this.LA(i).tokenType;
        if (
          next !== tokens.IntegerLiteral &&
          !this.isIdentifierToken(next) &&
          !this.isIdentifierOrKeywordToken(next)
        ) {
          return false;
        }
        callNeedsSelector = false;
        continue;
      }
      if (type === tokens.Caret) {
        callNeedsSelector = false;
        continue;
      }
      return false;
    }
    return false;
  }

  private isNamedArgumentAhead(): boolean {
    return (
      this.isIdentifierOrKeywordToken(this.LA(1).tokenType) &&
      (this.LA(2).tokenType === tokens.Assign ||
        this.LA(2).tokenType === tokens.OutputAssign)
    );
  }

  /** `NOT q =>`: an output captured as its complement. */
  private isNegatedOutputAhead(): boolean {
    return (
      this.LA(1).tokenType === tokens.NOT &&
      this.isIdentifierOrKeywordToken(this.LA(2).tokenType) &&
      this.LA(3).tokenType === tokens.OutputAssign
    );
  }

  private isIdentifierOrKeywordToken(tokenType: TokenType): boolean {
    return (
      tokenType === tokens.Identifier || CONTEXTUAL_KEYWORDS.has(tokenType)
    );
  }

  /** A token that may stand where an Identifier is expected. */
  private isIdentifierToken(tokenType: TokenType): boolean {
    return (
      tokenType === tokens.Identifier ||
      tokens.IDENTIFIER_CATEGORY_TOKENS.has(tokenType)
    );
  }

  /** True when `token` is an Identifier spelled `word` (any case). */
  private isWord(token: IToken, word: string): boolean {
    return (
      token.tokenType === tokens.Identifier &&
      token.image.toUpperCase() === word
    );
  }

  /**
   * Lookahead helper, after the `:` of a TYPE: does `UNION <fields> END_UNION`
   * start here? `UNION` must be followed by END_UNION or by a field (`name :`,
   * `name ,` or `name AT`), and END_UNION must come before the next END_TYPE,
   * so an alias of a type named UNION (`T : Union;`) still parses as an alias.
   */
  private isUnionTypeAhead(): boolean {
    if (!this.isWord(this.LA(1), "UNION")) return false;
    const second = this.LA(2);
    if (!this.isWord(second, "END_UNION")) {
      const third = this.LA(3).tokenType;
      if (
        !this.isIdentifierOrKeywordToken(second.tokenType) ||
        (third !== tokens.Colon &&
          third !== tokens.Comma &&
          third !== tokens.AT)
      ) {
        return false;
      }
    }
    for (let i = 2; ; i++) {
      const token = this.LA(i);
      if (token.tokenType === EOF || token.tokenType === tokens.END_TYPE) {
        return false;
      }
      if (this.isWord(token, "END_UNION")) return true;
    }
  }

  /**
   * Lookahead helper: does a structure initializer start here?
   *
   * `(NAME :=` can only be `structure_initialization` — `:=` is not an operator
   * inside an expression, so this never competes with a parenthesised
   * expression.
   */
  private isStructInitializerAhead(): boolean {
    return (
      this.LA(1).tokenType === tokens.LParen &&
      (this.LA(2).tokenType === tokens.RParen ||
        (this.isIdentifierOrKeywordToken(this.LA(2).tokenType) &&
          this.LA(3).tokenType === tokens.Assign))
    );
  }

  /**
   * Lookahead helper: does an array repetition group `count(value)` start here?
   *
   * An integer immediately followed by `(` is never an expression — ST has no
   * implicit multiplication and only an identifier can be called — so this never
   * competes with a function call or a parenthesised sub-expression.
   */
  private isArrayRepetitionAhead(): boolean {
    return (
      this.LA(1).tokenType === tokens.IntegerLiteral &&
      this.LA(2).tokenType === tokens.LParen
    );
  }

  /**
   * Lookahead helper to detect if the current position starts a CASE label.
   * Scans forward, however far, for a bare Colon (:) before finding Assign
   * (:=), REF= or Semicolon — which would indicate a statement, not a label.
   * Handles: `42:`, `x:`, `MyEnum.RED:`, `1..5:`, `MAX(K, 8):`, `(K + 1):`,
   * long label lists.
   */
  private isCaseLabelStart(): boolean {
    // `MOD(7, 4)`: the operator's name as a function call
    const callAt = (i: number): boolean =>
      [tokens.MOD, tokens.AND, tokens.OR, tokens.XOR].includes(
        this.LA(i).tokenType,
      ) && this.LA(i + 1).tokenType === tokens.LParen;
    const la1Type = this.LA(1).tokenType;
    // Case labels must start with a value expression: integer literal,
    // identifier, contextual keyword, typed literal (INT#-7) or typed enum
    // value (E_State#Idle)
    if (
      la1Type !== tokens.IntegerLiteral &&
      la1Type !== tokens.TypedLiteral &&
      la1Type !== tokens.Minus &&
      la1Type !== tokens.EnumLiteral &&
      la1Type !== tokens.CharLiteral &&
      la1Type !== tokens.StringLiteral &&
      la1Type !== tokens.WideStringLiteral &&
      la1Type !== tokens.TypedStringLiteral &&
      la1Type !== tokens.LParen &&
      !callAt(1) &&
      !this.isIdentifierOrKeywordToken(la1Type)
    ) {
      return false;
    }
    // Scan to the label list's colon. A label list (`1, 2:`, `1..10:`,
    // `E.A, E.B, E.C:`, `NOT 16#00F0, 16#3 AND 16#1:`) holds no `:=`, `REF=`
    // or `;` outside parentheses, and every statement reaches one of them (or the CASE's ELSE
    // / END_CASE) before any colon: no fixed window is needed. The values and
    // operators must also alternate: two values in a row (`k k`), two binary
    // operators in a row (`AND OR`) or a repeated prefix (`NOT NOT`) end it.
    // The AT_LEAST_ONE_SEP in caseElement parses the labels themselves.
    let needValue = true;
    let previousPrefix: TokenType | undefined;
    for (let i = 1; ; i++) {
      const t = this.LA(i).tokenType;
      if (t === tokens.Colon) return true;
      if (
        t === EOF ||
        t === tokens.Assign ||
        t === tokens.RefAssign ||
        t === tokens.AssignAttempt ||
        t === tokens.Semicolon ||
        t === tokens.END_CASE ||
        t === tokens.ELSE
      ) {
        return false;
      }
      if (t === tokens.LParen) {
        // A call's arguments, or a value in parentheses
        i = this.closingParen(i);
        if (i === 0) return false;
        needValue = false;
      } else if (t === tokens.NOT || (t === tokens.Minus && needValue)) {
        // A prefix: only where a value is due, and never right after another
        // prefix (the expression grammar has no `- -x`, `NOT NOT x` or `-NOT x`).
        if (!needValue || previousPrefix !== undefined) return false;
        previousPrefix = t;
        continue;
      } else if (OPERATOR_KEYWORDS.has(t)) {
        if (needValue) {
          if (callAt(i)) {
            previousPrefix = undefined;
            continue;
          }
          if (t === tokens.AND_THEN || t === tokens.OR_ELSE) {
            needValue = false;
            previousPrefix = undefined;
            continue;
          }
          return false;
        }
        needValue = true;
      } else if (this.isLabelOperand(t)) {
        if (!needValue) return false;
        needValue = false;
      } else if (t === tokens.RBracket) {
        needValue = false;
      } else {
        // `.`, `,`, `..`, `-` and the other operators join two values.
        needValue = true;
      }
      previousPrefix = undefined;
    }
  }

  /** The place of the `)` that closes the `(` at LA(`open`); 0 when the statement ends before it. */
  private closingParen(open: number): number {
    let depth = 0;
    for (let i = open; ; i++) {
      const t = this.LA(i).tokenType;
      if (t === tokens.LParen) depth++;
      else if (t === tokens.RParen) {
        if (--depth === 0) return i;
      } else if (t === EOF || t === tokens.Semicolon || t === tokens.END_CASE) {
        return 0;
      }
    }
  }

  /** A name or literal: one value of a CASE label. */
  private isLabelOperand(tokenType: TokenType): boolean {
    return (
      tokenType === tokens.Identifier ||
      (CONTEXTUAL_KEYWORDS.has(tokenType) &&
        !OPERATOR_KEYWORDS.has(tokenType)) ||
      tokenType.name.endsWith("Literal")
    );
  }

  /**
   * CONTINUE starts the statement unless the next token makes it a name
   * (`Continue := x`, `Continue.a`, `Continue[0]`, `Continue(...)`, `Continue^`),
   * so a variable or member named Continue keeps compiling.
   */
  private isContinueStatementAhead(): boolean {
    if (this.LA(1).tokenType !== tokens.CONTINUE) return false;
    const next = this.LA(2).tokenType;
    return (
      next !== tokens.Assign &&
      next !== tokens.RefAssign &&
      next !== tokens.AssignAttempt &&
      next !== tokens.Dot &&
      next !== tokens.LBracket &&
      next !== tokens.LParen &&
      next !== tokens.Caret
    );
  }

  /**
   * ACTION starts a declaration when a name follows (`ACTION Name`; the name may
   * itself be a contextual keyword such as Set or On). The top-level form
   * `ACTION Owner.Name` also needs the dot. Anything else (`action := 1`,
   * `action.x`) is the identifier `action`. An access specifier is read as the
   * name, which refuses it there.
   */
  private isActionDeclarationAhead(topLevel: boolean): boolean {
    if (this.LA(1).tokenType !== tokens.ACTION) return false;
    const name = this.LA(2).tokenType;
    if (!this.isIdentifierOrKeywordToken(name) && !isAccessSpecifier(name)) {
      return false;
    }
    return topLevel ? this.LA(3).tokenType === tokens.Dot : true;
  }

  private isMethodCallAhead(): boolean {
    return (
      this.isIdentifierOrKeywordToken(this.LA(1).tokenType) &&
      this.LA(2).tokenType === tokens.Dot &&
      this.isIdentifierOrKeywordToken(this.LA(3).tokenType) &&
      this.LA(4)?.tokenType === tokens.LParen
    );
  }

  /**
   * Lookahead helper: does a method call through a member chain start here?
   * The chain has at least two field or subscript steps and ends in
   * `.Name(`: `a.b.M(`, `arr[i].M(`, `THIS.f.M(`, `SUPER^.f.M(`. One step
   * (`a.M(`, `THIS.M(`) and `arr[i](` stay with their own rules. A THIS or
   * SUPER root takes field steps only.
   */
  private isMemberChainCallAhead(): boolean {
    const first = this.LA(1).tokenType;
    const selfRoot = first === tokens.THIS || first === tokens.SUPER;
    if (!selfRoot && !this.isIdentifierOrKeywordToken(first)) return false;
    let i = 2;
    if (selfRoot && this.LA(2).tokenType === tokens.Caret) i = 3;
    let steps = 0;
    let lastWasField = false;
    // 256 tokens covers any realistic chain, subscripts included.
    const MAX_LOOKAHEAD = 256;
    while (i <= MAX_LOOKAHEAD) {
      const t = this.LA(i)?.tokenType;
      if (t === undefined) return false;
      if (
        t === tokens.Dot &&
        this.isIdentifierOrKeywordToken(this.LA(i + 1).tokenType)
      ) {
        steps++;
        lastWasField = true;
        i += 2;
      } else if (!selfRoot && t === tokens.Caret) {
        // `p^.M(`: a dereference step
        steps++;
        lastWasField = false;
        i++;
      } else if (!selfRoot && t === tokens.LBracket) {
        let depth = 0;
        for (; i <= MAX_LOOKAHEAD; i++) {
          const inner = this.LA(i)?.tokenType;
          if (inner === undefined || inner === tokens.Semicolon) return false;
          if (inner === tokens.LBracket) depth++;
          else if (inner === tokens.RBracket && --depth === 0) break;
        }
        steps++;
        lastWasField = false;
        i++;
      } else {
        return t === tokens.LParen && lastWasField && steps >= 2;
      }
    }
    return false;
  }

  /**
   * Lookahead helper: does an invocation of a subscripted function block
   * instance start here (`units[0](…)`, `grid[i, j]()`)?
   *
   * Requires the `(` to follow the closing `]` directly, so this claims exactly
   * the array-element invocation and leaves `arr[0].m(…)` — which could equally
   * be a method call on the element — to the existing rules.
   */
  private isInstanceCallAhead(): boolean {
    if (!this.isIdentifierOrKeywordToken(this.LA(1).tokenType)) return false;
    // `pf^(…)`: invoking the function block a pointer or REF_TO points at
    if (
      this.LA(2).tokenType === tokens.Caret &&
      this.LA(3).tokenType === tokens.LParen
    ) {
      return true;
    }
    // `units[0](`, `kps^.fa[1](`, `kh.pc^(`: a path whose last step is a
    // subscript or a dereference, followed directly by `(`.
    // 64 tokens covers any realistic path and index list.
    const MAX_LOOKAHEAD = 64;
    let i = 2;
    let callable = false;
    while (i <= MAX_LOOKAHEAD) {
      const t = this.LA(i)?.tokenType;
      if (t === undefined) return false;
      if (
        t === tokens.Dot &&
        this.isIdentifierOrKeywordToken(this.LA(i + 1).tokenType)
      ) {
        callable = false;
        i += 2;
      } else if (t === tokens.LBracket) {
        // Walk to the matching `]`, allowing nested subscripts (`a[b[i]]`)
        let depth = 0;
        for (; i <= MAX_LOOKAHEAD; i++) {
          const inner = this.LA(i)?.tokenType;
          if (inner === undefined || inner === tokens.Semicolon) return false;
          if (inner === tokens.LBracket) depth++;
          else if (inner === tokens.RBracket && --depth === 0) break;
        }
        callable = true;
        i++;
      } else if (t === tokens.Caret) {
        callable = true;
        i++;
      } else {
        return t === tokens.LParen && callable;
      }
    }
    return false;
  }

  /**
   * instance.method(args); statement
   */
  public methodCallStatement = this.RULE("methodCallStatement", () => {
    this.SUBRULE(this.identifierOrKeyword); // instance name
    this.CONSUME(tokens.Dot);
    this.SUBRULE2(this.identifierOrKeyword); // method name
    this.CONSUME(tokens.LParen);
    this.OPTION(() => {
      this.SUBRULE(this.argumentList);
    });
    this.CONSUME(tokens.RParen);
    // Method chaining: .method2(args).method3(args)...
    this.MANY(() => {
      this.SUBRULE(this.chainedMethodCall);
    });
    this.CONSUME(tokens.Semicolon);
  });

  /** `a.b.M(args);` — a method call through a member chain as a statement. */
  public memberChainCallStatement = this.RULE(
    "memberChainCallStatement",
    () => {
      this.SUBRULE(this.memberChainCall);
      this.CONSUME(tokens.Semicolon);
    },
  );

  /**
   * A method call through a member chain: `a.b.M(args)`, `arr[i].M(args)`,
   * `THIS.f.M(args)`, `SUPER.f.M(args)`. The `variable` holds
   * the chain with the method name as its last field.
   */
  public memberChainCall = this.RULE("memberChainCall", () => {
    this.OPTION(() => {
      this.OR([
        { ALT: () => this.CONSUME(tokens.THIS) },
        { ALT: () => this.CONSUME(tokens.SUPER) },
      ]);
      this.OPTION2(() => this.CONSUME(tokens.Caret));
      this.CONSUME(tokens.Dot);
    });
    this.SUBRULE(this.variable);
    this.CONSUME(tokens.LParen);
    this.OPTION3(() => {
      this.SUBRULE(this.argumentList);
    });
    this.CONSUME(tokens.RParen);
    this.MANY({
      GATE: () => this.isChainedMethodCallAhead(),
      DEF: () => this.SUBRULE(this.chainedMethodCall),
    });
  });

  /**
   * `units[0](args);` — invoke a function block instance held in an array
   * element. IEC 61131-3 allows an array of function block instances, and an
   * element is invoked like any other instance.
   */
  public instanceCallStatement = this.RULE("instanceCallStatement", () => {
    this.SUBRULE(this.variable);
    this.CONSUME(tokens.LParen);
    this.OPTION(() => {
      this.SUBRULE(this.argumentList);
    });
    this.CONSUME(tokens.RParen);
    this.CONSUME(tokens.Semicolon);
  });

  /**
   * SUPER.method(args); (IEC) or the caret forms SUPER^(); and SUPER^.method(args);
   */
  public superCallStatement = this.RULE("superCallStatement", () => {
    this.CONSUME(tokens.SUPER);
    this.OR([
      {
        // SUPER(); — parent body call (Ed. 3 form)
        GATE: (): boolean => this.LA(1).tokenType === tokens.LParen,
        ALT: (): void => {
          this.CONSUME2(tokens.LParen);
          this.OPTION2(() => this.SUBRULE2(this.argumentList));
          this.CONSUME2(tokens.RParen);
        },
      },
      {
        GATE: (): boolean => this.LA(1).tokenType === tokens.Caret,
        ALT: (): void => {
          this.CONSUME(tokens.Caret);
          this.OR2([
            {
              // SUPER^(); — parent body call
              GATE: (): boolean => this.LA(1).tokenType === tokens.LParen,
              ALT: (): void => {
                this.CONSUME(tokens.LParen);
                this.OPTION(() => this.SUBRULE(this.argumentList));
                this.CONSUME(tokens.RParen);
              },
            },
            {
              // SUPER^.method(args);
              ALT: (): CstNode => this.SUBRULE(this.superMemberTail),
            },
          ]);
        },
      },
      {
        // SUPER.method(args);
        ALT: (): CstNode => this.SUBRULE2(this.superMemberTail),
      },
    ]);
    // `SUPER^.cb[1].M().N();`: selectors on the call result, ending with a call
    this.MANY({
      GATE: (): boolean =>
        this.isCallResultSelectorAhead() && this.isCallLastAhead(),
      DEF: (): CstNode => this.SUBRULE(this.callResultSelector),
    });
    // SUPER.member := expr; SUPER.member REF= variable;
    this.OPTION3(() => {
      this.OR3([
        {
          ALT: (): void => {
            this.assignOperator();
            this.MANY2({
              GATE: (): boolean => this.isAssignTargetTailAhead(),
              DEF: () => this.SUBRULE(this.assignTargetTail),
            });
            this.SUBRULE(this.expression);
          },
        },
        {
          ALT: (): void => {
            this.CONSUME(tokens.RefAssign);
            this.refSource(1);
          },
        },
      ]);
    });
    this.CONSUME(tokens.Semicolon);
  });

  /** Further steps of a THIS or SUPER access path: `.b`, `.0`, `[i, j]`, `^`. */
  public memberSteps = this.RULE("memberSteps", () => {
    this.AT_LEAST_ONE(() => {
      this.OR([
        {
          ALT: (): void => {
            this.CONSUME(tokens.LBracket);
            this.AT_LEAST_ONE_SEP({
              SEP: tokens.Comma,
              DEF: () => this.SUBRULE(this.expression),
            });
            this.CONSUME(tokens.RBracket);
          },
        },
        {
          ALT: (): void => {
            this.CONSUME(tokens.Dot);
            this.OR2({
              DEF: [
                { ALT: (): CstNode => this.SUBRULE(this.identifierOrKeyword) },
                { ALT: (): IToken => this.CONSUME(tokens.IntegerLiteral) },
              ],
              IGNORE_AMBIGUITIES: true,
            });
          },
        },
        { ALT: (): IToken => this.CONSUME(tokens.Caret) },
      ]);
    });
  });

  /** `.member`, `.member[.step...].method(args)` or `.method(args)` after SUPER or SUPER^. */
  public superMemberTail = this.RULE("superMemberTail", () => {
    this.CONSUME(tokens.Dot);
    this.SUBRULE(this.identifierOrKeyword);
    this.OPTION({
      GATE: (): boolean => this.isMemberStepAhead(),
      DEF: (): CstNode => this.SUBRULE(this.memberSteps),
    });
    this.OPTION2({
      GATE: (): boolean => this.LA(1).tokenType === tokens.LParen,
      DEF: (): void => {
        this.CONSUME(tokens.LParen);
        this.OPTION3(() => this.SUBRULE(this.argumentList));
        this.CONSUME(tokens.RParen);
      },
    });
  });

  /** SUPER followed by `^` (caret form) or `.` (IEC form). */
  private isSuperAhead(): boolean {
    if (this.LA(1).tokenType !== tokens.SUPER) return false;
    const next = this.LA(2).tokenType;
    return (
      next === tokens.Caret || next === tokens.Dot || next === tokens.LParen
    );
  }

  /** The forms parsed only to be refused with one message, in source order. */
  public refusals: Array<{
    message: string;
    line: number;
    column: number;
    suggestion?: string;
  }> = [];

  /** Feature for_any_variable: a FOR takes a member, an element or `p^`. */
  public forAnyVariable = false;

  /** Report `message` at `at` as an error of the parse, with the `feature` that takes the form. */
  private refuse(message: string, at: IToken, feature?: FeatureDef): void {
    this.ACTION(() => {
      this.refusals.push({
        message,
        line: at.startLine ?? 1,
        column: at.startColumn ?? 1,
        ...(feature !== undefined ? { suggestion: acceptedWith(feature) } : {}),
      });
    });
  }

  /** `*` as an ARRAY's dimension next. */
  private isStarDimensionAhead(): boolean {
    return this.LA(1).tokenType === tokens.Star;
  }

  /** A further step of an access path next: `.name`, `.0`, `[i]` or `^`. */
  private isMemberStepAhead(): boolean {
    const t = this.LA(1).tokenType;
    return t === tokens.Dot || t === tokens.LBracket || t === tokens.Caret;
  }

  /**
   * External code pragma: {external ... }
   * Content is passed through AS-IS to generated C++ code.
   */
  public externalCodePragma = this.RULE("externalCodePragma", () => {
    this.CONSUME(tokens.ExternalPragma);
  });

  /**
   * Lookahead helper to detect if we're parsing a refAssign statement (has REF=)
   */
  /**
   * The source of `REF=`: a variable, or `THIS^` / `THIS.x` (the own instance
   * or one of its members), a call and its selectors (`F().a`), which the type
   * checker judges, or a constant, which it judges too.
   * `idx` is the caller's next free SUBRULE index.
   */
  private refSource(idx: 1 | 2): void {
    let viaThis = false;
    this.option(20, {
      GATE: (): boolean =>
        this.isCallResultOperandAhead() || this.isCallSourceAhead(),
      DEF: (): void => {
        this.SUBRULE(this.callResultTarget);
        viaThis = true;
      },
    });
    const constant = {
      GATE: (): boolean =>
        !viaThis &&
        (this.LA(1).tokenType === tokens.IntegerLiteral ||
          this.LA(1).tokenType === tokens.TypedLiteral ||
          this.LA(1).tokenType === tokens.Minus ||
          this.LA(1).tokenType === tokens.LParen),
      DEF: (): void => {
        if (idx === 1) this.SUBRULE8(this.expression);
        else this.SUBRULE9(this.expression);
        viaThis = true;
      },
    };
    if (idx === 1) this.OPTION7(constant);
    else this.OPTION6(constant);
    const self = {
      GATE: (): boolean => !viaThis && this.LA(1).tokenType === tokens.THIS,
      DEF: (): void => {
        if (idx === 1) this.SUBRULE(this.thisAccess);
        else this.SUBRULE2(this.thisAccess);
        viaThis = true;
      },
    };
    // A source other than THIS keeps the variable's own parse errors
    if (idx === 1) this.OPTION9(self);
    else this.OPTION8(self);
    if (this.RECORDING_PHASE || !viaThis) {
      if (idx === 1) this.SUBRULE(this.variable);
      else this.SUBRULE2(this.variable);
    }
  }

  /** Whether this statement has TwinCAT's adjacent `S=` or `R=` assignment operator. */
  private isSetResetAssignmentAhead(): boolean {
    let i = 2;
    for (let guard = 0; guard < 100000; guard++) {
      const token = this.LA(i);
      if (token.tokenType === tokens.Dot) {
        i += 2;
        continue;
      }
      if (token.tokenType === tokens.Caret) {
        i++;
        continue;
      }
      if (token.tokenType === tokens.LBracket) {
        let depth = 1;
        i++;
        while (depth > 0) {
          const inner = this.LA(i);
          if (inner.tokenType === EOF || inner.tokenType === tokens.Semicolon) {
            return false;
          }
          if (inner.tokenType === tokens.LBracket) depth++;
          else if (inner.tokenType === tokens.RBracket) depth--;
          i++;
        }
        continue;
      }
      break;
    }
    return i < 100000 && this.isSetResetOperatorAt(i);
  }

  /** Whether token `i` ahead is an `S` or `R` with `=` right after it. */
  private isSetResetOperatorAt(i: number): boolean {
    const op = this.LA(i);
    if (op.tokenType !== tokens.Identifier) return false;
    const image = op.image.toUpperCase();
    if (image !== "S" && image !== "R") return false;
    const eq = this.LA(i + 1);
    return (
      eq.tokenType === tokens.Equal &&
      op.endOffset !== undefined &&
      eq.startOffset !== undefined &&
      op.endOffset + 1 === eq.startOffset
    );
  }

  private isRefAssignAhead(): boolean {
    // Look ahead to see if there's a RefAssign token before Semicolon or Assign
    const MAX_LOOKAHEAD = 50;
    for (let i = 1; i <= MAX_LOOKAHEAD; i++) {
      const token = this.LA(i);
      if (token === undefined || token.tokenType === tokens.Semicolon) {
        return false;
      }
      if (token.tokenType === tokens.RefAssign) {
        return true;
      }
      if (token.tokenType === tokens.Assign) {
        return false;
      }
    }
    return false;
  }

  /**
   * A statement writing to a member of a call result (`F().a := v;`,
   * `F().a REF= v;`): a call followed by `.` or `[` before the first
   * top-level `:=` or `REF=`; or to the result itself (`F() := v;`).
   */
  private isCallResultWriteAhead(): boolean {
    if (!this.isStatementRootAhead()) return false;
    const MAX_LOOKAHEAD = 200;
    let depth = 0;
    let callClosed = false;
    let selectorAfterCall = false;
    for (let i = 1; i <= MAX_LOOKAHEAD; i++) {
      const type = this.LA(i).tokenType;
      if (type === EOF || (depth === 0 && type === tokens.Semicolon)) {
        return false;
      }
      if (type === tokens.LParen || type === tokens.LBracket) {
        depth++;
        if (depth === 1 && type === tokens.LBracket && callClosed) {
          selectorAfterCall ||= this.LA(i - 1).tokenType === tokens.RParen;
        }
      } else if (type === tokens.RParen || type === tokens.RBracket) {
        depth--;
        callClosed = depth === 0 && type === tokens.RParen;
      } else if (depth === 0) {
        // A CASE label `C_A:` ends the statement start.
        if (type === tokens.Colon) return false;
        if (
          (selectorAfterCall || callClosed) &&
          this.LA(i - 1).tokenType !== tokens.Dot &&
          this.isSetResetOperatorAt(i)
        ) {
          return true;
        }
        if (
          type === tokens.Assign ||
          type === tokens.RefAssign ||
          type === tokens.AssignAttempt
        ) {
          return (
            selectorAfterCall ||
            (callClosed &&
              type !== tokens.RefAssign &&
              this.LA(i - 1).tokenType === tokens.RParen)
          );
        }
        if (callClosed && (type === tokens.Dot || type === tokens.Caret)) {
          selectorAfterCall = true;
        }
      }
    }
    return false;
  }

  /**
   * A statement that calls a method on a call result through selectors the
   * other call statements do not take: `F().M();`, `fb.M().a.N();`,
   * `FP()^.f.M();`. It ends with `)` and has no top-level `:=` or `REF=`.
   */
  /** A name, THIS or SUPER, which a call statement or its selectors start with. */
  private isStatementRootAhead(): boolean {
    const first = this.LA(1).tokenType;
    return (
      first === tokens.THIS ||
      this.isIdentifierToken(first) ||
      this.isSuperAhead()
    );
  }

  private isCallSelectorStatementAhead(): boolean {
    if (!this.isStatementRootAhead()) return false;
    const plainCall = this.LA(2).tokenType === tokens.LParen;
    let depth = 0;
    let callClosed = false;
    let needed = false;
    for (let i = 1; i <= 200; i++) {
      const type = this.LA(i).tokenType;
      if (type === EOF) return false;
      if (depth === 0 && type === tokens.Semicolon) {
        return needed && this.LA(i - 1).tokenType === tokens.RParen;
      }
      if (type === tokens.LParen || type === tokens.LBracket) {
        if (depth === 0 && callClosed && type === tokens.LBracket) {
          needed = true;
        }
        depth++;
        callClosed = false;
      } else if (type === tokens.RParen || type === tokens.RBracket) {
        depth--;
        callClosed = depth === 0 && type === tokens.RParen;
      } else if (depth === 0) {
        if (
          type === tokens.Assign ||
          type === tokens.RefAssign ||
          type === tokens.AssignAttempt ||
          type === tokens.Colon
        ) {
          return false;
        }
        if (callClosed) {
          if (type === tokens.Caret) needed = true;
          else if (type === tokens.Dot) {
            needed ||= plainCall || this.LA(i + 2).tokenType !== tokens.LParen;
          }
        }
        callClosed = false;
      }
    }
    return false;
  }

  /** The tokens up to the statement's `;` end with `)`: the statement ends with a call. */
  private isCallLastAhead(): boolean {
    let depth = 0;
    for (let i = 1; i <= 200; i++) {
      const type = this.LA(i).tokenType;
      if (type === EOF) return false;
      if (type === tokens.LParen || type === tokens.LBracket) depth++;
      else if (type === tokens.RParen || type === tokens.RBracket) depth--;
      else if (depth === 0 && type === tokens.Semicolon) {
        return this.LA(i - 1).tokenType === tokens.RParen;
      }
    }
    return false;
  }

  /** `F().M();`: the call and its selectors, ending with a method call. */
  public callSelectorStatement = this.RULE("callSelectorStatement", () => {
    this.SUBRULE(this.callResultTarget);
    this.CONSUME(tokens.Semicolon);
  });

  /** `F().a := v;`, `F().a REF= v;`: refused by the type checker (a call result is a temporary). */
  public callResultWriteStatement = this.RULE(
    "callResultWriteStatement",
    () => {
      this.SUBRULE(this.callResultTarget);
      this.OR([
        { ALT: (): IToken => this.CONSUME(tokens.Assign) },
        { ALT: (): IToken => this.CONSUME(tokens.RefAssign) },
        { ALT: (): IToken => this.CONSUME(tokens.AssignAttempt) },
        { ALT: (): CstNode => this.SUBRULE(this.setResetAssignOperator) },
      ]);
      this.MANY({
        GATE: (): boolean => this.isAssignTargetTailAhead(),
        DEF: () => this.SUBRULE(this.assignTargetTail),
      });
      this.SUBRULE(this.expression);
      this.CONSUME(tokens.Semicolon);
    },
  );

  /**
   * A call and its selectors written to or referenced (`F().a := v`, `REF(F().a)`), as in
   * primaryExpression. Kept apart from it so `:=` does not join what may
   * follow an expression, which error recovery uses.
   */
  public callResultTarget = this.RULE("callResultTarget", () => {
    this.OR([
      {
        GATE: (): boolean => this.isMemberChainCallAhead(),
        ALT: (): CstNode => this.SUBRULE(this.memberChainCall),
      },
      {
        GATE: (): boolean => this.LA(1).tokenType === tokens.THIS,
        ALT: (): CstNode => this.SUBRULE(this.thisAccess),
      },
      {
        GATE: (): boolean => this.isSuperAhead(),
        ALT: (): CstNode => this.SUBRULE(this.superAccess),
      },
      {
        GATE: (): boolean => this.isMethodCallAhead(),
        ALT: (): CstNode => this.SUBRULE(this.methodCall),
      },
      { ALT: (): CstNode => this.SUBRULE(this.functionCall) },
    ]);
    this.MANY({
      GATE: (): boolean => this.isCallResultSelectorAhead(),
      DEF: (): CstNode => this.SUBRULE(this.callResultSelector),
    });
  });

  /**
   * REF= assignment statement (bind REFERENCE_TO to a variable)
   */
  public refAssignStatement = this.RULE("refAssignStatement", () => {
    this.SUBRULE(this.variable);
    this.CONSUME(tokens.RefAssign);
    this.refSource(2);
    this.CONSUME(tokens.Semicolon);
  });

  /**
   * Assignment statement, including CODESYS-style chained assignment
   * `a := b := expr;` (every target on the chain receives the value).
   * Each extra `target :=` is a gated `assignTargetTail`; the BACKTRACK
   * gate distinguishes a chained target from the final RHS expression
   * (both can start with an identifier).
   */
  public assignmentStatement = this.RULE("assignmentStatement", () => {
    this.SUBRULE(this.variable);
    this.assignOperator();
    this.MANY({
      GATE: (): boolean => this.isAssignTargetTailAhead(),
      DEF: () => this.SUBRULE(this.assignTargetTail),
    });
    this.SUBRULE(this.expression);
    this.CONSUME(tokens.Semicolon);
  });

  /** `:=`, or the assignment attempt `?=`; once in a rule. */
  private assignOperator(): void {
    this.OR9([
      { ALT: (): IToken => this.CONSUME9(tokens.Assign) },
      { ALT: (): IToken => this.CONSUME9(tokens.AssignAttempt) },
    ]);
  }

  /** TwinCAT `target S= value;` or `target R= value;`. */
  public setResetAssignmentStatement = this.RULE(
    "setResetAssignmentStatement",
    () => {
      this.SUBRULE(this.variable);
      this.SUBRULE(this.setResetAssignOperator);
      this.SUBRULE(this.expression);
      this.CONSUME(tokens.Semicolon);
    },
  );

  /** TwinCAT `S=` (set) or `R=` (reset) assignment operator after a target. */
  public setResetAssignOperator = this.RULE("setResetAssignOperator", () => {
    this.CONSUME(tokens.Identifier);
    this.CONSUME(tokens.Equal);
  });

  /** One extra `target :=` link in a chained assignment (`… := target := …`). */
  public assignTargetTail = this.RULE("assignTargetTail", () => {
    this.OR({
      DEF: [
        {
          GATE: (): boolean => this.isSelfOrCallTargetAhead(),
          ALT: (): CstNode => this.SUBRULE(this.callResultTarget),
        },
        { ALT: (): CstNode => this.SUBRULE(this.variable) },
      ],
      IGNORE_AMBIGUITIES: true,
    });
    this.CONSUME(tokens.Assign);
  });

  /** After an assignment operator: another `target :=`. A chain is written with `:=` only. */
  private isAssignTargetTailAhead(): boolean {
    if (this.LA(0).tokenType !== tokens.Assign) return false;
    return (
      this.isSelfOrCallTargetAhead() ||
      (this.isAssignBeforeSemicolon() &&
        this.BACKTRACK(this.assignTargetTail).call(this))
    );
  }

  /** A `:=` before the next `;`: without one no target follows, as none holds a `;`. */
  private isAssignBeforeSemicolon(): boolean {
    for (let i = 1; ; i++) {
      const type = this.LA(i).tokenType;
      if (type === tokens.Assign) return true;
      if (type === tokens.Semicolon || type === EOF) return false;
    }
  }

  /** `THIS^.a :=`, `SUPER.a :=`, `f.M().a :=`: a target the rule `variable` does not take. */
  private isSelfOrCallTargetAhead(): boolean {
    const first = this.LA(1).tokenType;
    let other = first === tokens.THIS || first === tokens.SUPER;
    if (!other && !this.isIdentifierOrKeywordToken(first)) return false;
    let i = 2;
    for (;;) {
      const type = this.LA(i).tokenType;
      if (type === tokens.Assign) return other;
      if (type === tokens.Dot) {
        i += 2;
      } else if (type === tokens.Caret) {
        i++;
      } else if (type === tokens.LParen || type === tokens.LBracket) {
        other ||= type === tokens.LParen;
        let depth = 0;
        do {
          const inner = this.LA(i++).tokenType;
          if (inner === EOF || inner === tokens.Semicolon) return false;
          if (inner === tokens.LParen || inner === tokens.LBracket) depth++;
          if (inner === tokens.RParen || inner === tokens.RBracket) depth--;
        } while (depth > 0);
      } else {
        return false;
      }
    }
  }

  /**
   * IF statement
   */
  public ifStatement = this.RULE("ifStatement", () => {
    this.CONSUME(tokens.IF);
    this.SUBRULE(this.expression);
    this.CONSUME(tokens.THEN);
    this.SUBRULE(this.statementList);
    this.MANY(() => {
      this.CONSUME(tokens.ELSIF);
      this.SUBRULE2(this.expression);
      this.CONSUME2(tokens.THEN);
      this.SUBRULE2(this.statementList);
    });
    this.OPTION(() => {
      this.CONSUME(tokens.ELSE);
      this.SUBRULE3(this.statementList);
    });
    this.CONSUME(tokens.END_IF);
    this.OPTION2(() => {
      this.CONSUME(tokens.Semicolon);
    });
  });

  /**
   * CASE statement
   */
  public caseStatement = this.RULE("caseStatement", () => {
    this.CONSUME(tokens.CASE);
    this.SUBRULE(this.expression);
    this.CONSUME(tokens.OF);
    this.MANY({
      GATE: () => this.isCaseLabelStart(),
      DEF: () => this.SUBRULE(this.caseElement),
    });
    // Feature case_else_anywhere: more labels may follow the ELSE branch
    this.OPTION3({
      GATE: () => this.caseElseAnywhere,
      DEF: () => {
        this.CONSUME2(tokens.ELSE);
        this.SUBRULE(this.caseStatementList);
        this.MANY2({
          GATE: () => this.isCaseLabelStart(),
          DEF: () => this.SUBRULE2(this.caseElement),
        });
      },
    });
    this.OPTION({
      GATE: () => !this.caseElseAnywhere,
      DEF: () => {
        this.CONSUME(tokens.ELSE);
        this.SUBRULE(this.statementList);
        this.ACTION(() => {
          if (
            this.LA(1).tokenType !== tokens.END_CASE &&
            this.isCaseLabelStart()
          ) {
            this.labelsAfterElse.add(this.LA(1));
          }
        });
      },
    });
    this.CONSUME(tokens.END_CASE);
    this.OPTION2(() => {
      this.CONSUME(tokens.Semicolon);
    });
  });

  /**
   * CASE element (one or more case labels with statements)
   */
  public caseElement = this.RULE("caseElement", () => {
    this.AT_LEAST_ONE_SEP({
      SEP: tokens.Comma,
      DEF: () => this.SUBRULE(this.caseLabel),
    });
    this.CONSUME(tokens.Colon);
    this.SUBRULE(this.caseStatementList);
  });

  /**
   * Statement list inside a CASE element.
   * Stops iterating when the next tokens look like a new case label
   * (identifier/integer followed by Colon), preventing the parser from
   * consuming the next case label as an assignment statement.
   */
  public caseStatementList = this.RULE("caseStatementList", () => {
    this.MANY({
      GATE: () => !this.isCaseLabelStart(),
      DEF: () => this.SUBRULE(this.statement),
    });
  });

  /**
   * Case label (single value or range)
   */
  public caseLabel = this.RULE("caseLabel", () => {
    this.SUBRULE(this.expression);
    this.OPTION(() => {
      this.CONSUME(tokens.DoubleDot);
      this.SUBRULE2(this.expression);
    });
  });

  /**
   * TwinCAT statement label: `label : statement`.
   */
  public labeledStatement = this.RULE("labeledStatement", () => {
    this.SUBRULE(this.identifierOrKeyword);
    this.CONSUME(tokens.Colon);
    this.SUBRULE(this.statement);
  });

  /** `JMP label;`, refused where it is parsed: labels are accepted, jumps are not. */
  public jumpStatement = this.RULE("jumpStatement", () => {
    const jump = this.CONSUME(tokens.Identifier);
    this.SUBRULE(this.identifierOrKeyword);
    this.CONSUME(tokens.Semicolon);
    this.ACTION(() => {
      this.errors = [
        ...this.errors,
        new MismatchedTokenException(
          "JMP is not supported; use IF, EXIT, CONTINUE or RETURN",
          jump,
          this.LA(0),
        ),
      ];
    });
  });

  /** True at `JMP label;`, JMP being no name of a variable or call there. */
  private isJumpAhead(): boolean {
    const label = this.LA(2).tokenType;
    return (
      this.LA(1).tokenType === tokens.Identifier &&
      this.LA(1).image.toUpperCase() === "JMP" &&
      (this.isIdentifierOrKeywordToken(label) ||
        this.isIdentifierToken(label)) &&
      this.LA(3).tokenType === tokens.Semicolon
    );
  }

  /** True when `Identifier :` starts a labeled statement (but not `:=`). */
  private isStatementLabelAhead(): boolean {
    const first = this.LA(1).tokenType;
    if (
      !this.isIdentifierOrKeywordToken(first) &&
      !this.isIdentifierToken(first)
    ) {
      return false;
    }
    return this.LA(2).tokenType === tokens.Colon;
  }

  /**
   * FOR statement
   */
  public forStatement = this.RULE("forStatement", () => {
    this.CONSUME(tokens.FOR);
    const first = this.LA(1);
    const own = first.tokenType === tokens.THIS;
    this.OPTION5({
      GATE: (): boolean => own,
      DEF: () => this.CONSUME(tokens.THIS),
    });
    if (this.RECORDING_PHASE || !own) this.CONSUME(tokens.Identifier);
    // Parsed whole, so that one message says what is wrong with it
    const plain = !own && !this.isMemberStepAhead();
    this.OPTION({
      GATE: (): boolean => this.isMemberStepAhead(),
      DEF: () => this.SUBRULE(this.memberSteps),
    });
    // `FOR THIS` and `FOR THIS^` name no variable
    const whole =
      own &&
      (this.LA(0) === first ||
        (this.LA(0).tokenType === tokens.Caret && this.LA(-1) === first));
    if (!plain && (whole || !this.forAnyVariable)) {
      this.refuse(
        "The control variable of a FOR must be a plain variable, not a member or an element",
        first,
        whole ? undefined : FEATURES.for_any_variable,
      );
    }
    this.CONSUME(tokens.Assign);
    this.SUBRULE(this.expression);
    this.CONSUME(tokens.TO);
    this.SUBRULE2(this.expression);
    // TwinCAT/CODESYS permissive form: `TO endVar := endValue`.
    this.OPTION2({
      GATE: (): boolean => this.LA(1).tokenType === tokens.Assign,
      DEF: (): void => {
        this.CONSUME2(tokens.Assign);
        this.SUBRULE4(this.expression);
      },
    });
    this.OPTION3(() => {
      this.CONSUME(tokens.BY);
      this.SUBRULE3(this.expression);
    });
    this.CONSUME(tokens.DO);
    this.SUBRULE(this.statementList);
    this.CONSUME(tokens.END_FOR);
    this.OPTION4(() => {
      this.CONSUME(tokens.Semicolon);
    });
  });

  /**
   * WHILE statement
   */
  public whileStatement = this.RULE("whileStatement", () => {
    this.CONSUME(tokens.WHILE);
    this.SUBRULE(this.expression);
    this.CONSUME(tokens.DO);
    this.SUBRULE(this.statementList);
    this.CONSUME(tokens.END_WHILE);
    this.OPTION(() => {
      this.CONSUME(tokens.Semicolon);
    });
  });

  /**
   * REPEAT statement
   */
  public repeatStatement = this.RULE("repeatStatement", () => {
    this.CONSUME(tokens.REPEAT);
    this.SUBRULE(this.statementList);
    this.CONSUME(tokens.UNTIL);
    this.SUBRULE(this.expression);
    this.CONSUME(tokens.END_REPEAT);
    this.OPTION(() => {
      this.CONSUME(tokens.Semicolon);
    });
  });

  /**
   * EXIT statement
   */
  public exitStatement = this.RULE("exitStatement", () => {
    this.CONSUME(tokens.EXIT);
    this.CONSUME(tokens.Semicolon);
  });

  /**
   * CONTINUE statement
   */
  public continueStatement = this.RULE("continueStatement", () => {
    this.CONSUME(tokens.CONTINUE);
    this.CONSUME(tokens.Semicolon);
  });

  /**
   * RETURN statement
   */
  public returnStatement = this.RULE("returnStatement", () => {
    this.CONSUME(tokens.RETURN);
    // `RETURN (cond);`; gated by the feature conditional_return in the analyzer.
    this.OPTION({
      GATE: (): boolean => this.LA(1).tokenType === tokens.LParen,
      DEF: (): void => {
        this.CONSUME(tokens.LParen);
        this.SUBRULE(this.expression);
        this.CONSUME(tokens.RParen);
      },
    });
    this.CONSUME(tokens.Semicolon);
  });

  /**
   * Function/FB call as statement
   */
  public functionCallStatement = this.RULE("functionCallStatement", () => {
    this.SUBRULE(this.functionCall);
    this.CONSUME(tokens.Semicolon);
  });

  /**
   * __DELETE(expression) statement - deallocate dynamic memory
   */
  public deleteStatement = this.RULE("deleteStatement", () => {
    this.CONSUME(tokens.__DELETE);
    this.CONSUME(tokens.LParen);
    this.SUBRULE(this.expression);
    this.CONSUME(tokens.RParen);
    this.CONSUME(tokens.Semicolon);
  });

  // ==========================================================================
  // Expressions
  // ==========================================================================

  /**
   * Expression (entry point for expression parsing)
   */
  public expression = this.RULE("expression", () => {
    this.SUBRULE(this.orExpression);
  });

  /**
   * OR expression
   */
  public orExpression = this.RULE("orExpression", () => {
    this.SUBRULE(this.xorExpression);
    this.MANY(() => {
      this.OR([
        { ALT: () => this.CONSUME(tokens.OR) },
        { ALT: () => this.CONSUME(tokens.OR_ELSE) },
      ]);
      this.SUBRULE2(this.xorExpression);
    });
  });

  /**
   * XOR expression
   */
  public xorExpression = this.RULE("xorExpression", () => {
    this.SUBRULE(this.andExpression);
    this.MANY(() => {
      this.CONSUME(tokens.XOR);
      this.SUBRULE2(this.andExpression);
    });
  });

  /**
   * AND expression
   */
  public andExpression = this.RULE("andExpression", () => {
    this.SUBRULE(this.comparisonExpression);
    this.MANY(() => {
      this.OR([
        { ALT: () => this.CONSUME(tokens.AND) },
        { ALT: () => this.CONSUME(tokens.AND_THEN) },
        { ALT: () => this.CONSUME(tokens.Ampersand) },
      ]);
      this.SUBRULE2(this.comparisonExpression);
    });
  });

  /**
   * Comparison expression: relational expressions joined by `=` or `<>`.
   * Follows the IEC 61131-3 Annex A grammar: `=` and `<>` bind looser than
   * `<`, `>`, `<=`, `>=`, and both levels repeat left-associatively, so
   * `a < b = c` is `(a < b) = c` and `a = b = c` is `(a = b) = c`.
   */
  public comparisonExpression = this.RULE("comparisonExpression", () => {
    this.SUBRULE(this.relationalExpression);
    this.MANY(() => {
      this.OR([
        { ALT: () => this.CONSUME(tokens.Equal) },
        { ALT: () => this.CONSUME(tokens.NotEqual) },
      ]);
      this.SUBRULE2(this.relationalExpression);
    });
  });

  /**
   * Relational expression: additive expressions joined by `<`, `>`, `<=`
   * or `>=`, left-associative (`a < b < c` is `(a < b) < c`).
   */
  public relationalExpression = this.RULE("relationalExpression", () => {
    this.SUBRULE(this.addExpression);
    this.MANY(() => {
      this.OR([
        { ALT: () => this.CONSUME(tokens.Less) },
        { ALT: () => this.CONSUME(tokens.Greater) },
        { ALT: () => this.CONSUME(tokens.LessEqual) },
        { ALT: () => this.CONSUME(tokens.GreaterEqual) },
      ]);
      this.SUBRULE2(this.addExpression);
    });
  });

  /**
   * Addition/subtraction expression
   */
  public addExpression = this.RULE("addExpression", () => {
    this.SUBRULE(this.mulExpression);
    this.MANY(() => {
      this.OR([
        { ALT: () => this.CONSUME(tokens.Plus) },
        { ALT: () => this.CONSUME(tokens.Minus) },
      ]);
      this.SUBRULE2(this.mulExpression);
    });
  });

  /**
   * Multiplication/division expression
   */
  public mulExpression = this.RULE("mulExpression", () => {
    this.SUBRULE(this.powerExpression);
    this.MANY(() => {
      this.OR([
        { ALT: () => this.CONSUME(tokens.Star) },
        { ALT: () => this.CONSUME(tokens.Slash) },
        { ALT: () => this.CONSUME(tokens.MOD) },
      ]);
      this.SUBRULE2(this.powerExpression);
    });
  });

  /**
   * Power expression: `a ** b ** c` is `(a ** b) ** c` (Ed. 3, Power_Expr)
   */
  public powerExpression = this.RULE("powerExpression", () => {
    this.SUBRULE(this.unaryExpression);
    this.MANY(() => {
      this.CONSUME(tokens.Power);
      this.SUBRULE2(this.unaryExpression);
    });
  });

  /** `NS.E_State#Idle`: a typed enumeration value qualified by a namespace. */
  public qualifiedEnumLiteral = this.RULE("qualifiedEnumLiteral", () => {
    this.CONSUME(tokens.Identifier);
    this.CONSUME(tokens.Dot);
    this.CONSUME(tokens.EnumLiteral);
  });

  /**
   * Unary expression
   */
  public unaryExpression = this.RULE("unaryExpression", () => {
    this.OPTION({
      // When NOT is followed by '(', skip the unary prefix so it falls through
      // to primaryExpression → functionCall, parsing NOT(x) as a function call.
      GATE: () =>
        this.LA(1).tokenType !== tokens.NOT ||
        this.LA(2).tokenType !== tokens.LParen,
      DEF: () => {
        this.OR([
          { ALT: () => this.CONSUME(tokens.NOT) },
          { ALT: () => this.CONSUME(tokens.Minus) },
          { ALT: () => this.CONSUME(tokens.Plus) },
        ]);
      },
    });
    this.SUBRULE(this.primaryExpression);
  });

  /**
   * Primary expression
   */
  public primaryExpression = this.RULE("primaryExpression", () => {
    this.OR({
      DEF: [
        // Typed enumeration value `E_State#Idle`; built as `E_State.Idle`.
        { ALT: (): IToken => this.CONSUME(tokens.EnumLiteral) },
        // `NS.E_State#Idle`: the same, qualified by a library namespace
        {
          ALT: (): CstNode => this.SUBRULE(this.qualifiedEnumLiteral),
          GATE: (): boolean =>
            this.isIdentifierToken(this.LA(1).tokenType) &&
            this.LA(2).tokenType === tokens.Dot &&
            this.LA(3).tokenType === tokens.EnumLiteral,
        },
        { ALT: () => this.SUBRULE(this.literal) },
        {
          ALT: () => this.SUBRULE(this.refExpression),
          GATE: () => this.isRefExpressionAhead(),
        },
        {
          ALT: () => this.SUBRULE(this.drefExpression),
          GATE: () => this.LA(1).tokenType === tokens.DREF,
        },
        {
          ALT: () => this.SUBRULE(this.newExpression),
          GATE: () => this.LA(1).tokenType === tokens.__NEW,
        },
        {
          ALT: (): void => {
            this.SUBRULE(this.memberChainCall);
            this.MANY({
              GATE: (): boolean => this.isCallResultSelectorAhead(),
              DEF: (): CstNode => this.SUBRULE(this.callResultSelector),
            });
          },
          GATE: () => this.isMemberChainCallAhead(),
        },
        {
          ALT: (): void => {
            this.SUBRULE(this.thisAccess);
            this.MANY4({
              GATE: (): boolean => this.isCallResultSelectorAhead(),
              DEF: (): CstNode => this.SUBRULE4(this.callResultSelector),
            });
          },
          GATE: () => this.LA(1).tokenType === tokens.THIS,
        },
        {
          ALT: (): void => {
            this.SUBRULE(this.superAccess);
            this.MANY5({
              GATE: (): boolean => this.isCallResultSelectorAhead(),
              DEF: (): CstNode => this.SUBRULE5(this.callResultSelector),
            });
          },
          GATE: () => this.isSuperAhead(),
        },
        {
          ALT: (): void => {
            this.SUBRULE(this.methodCall);
            this.MANY2({
              GATE: (): boolean => this.isCallResultSelectorAhead(),
              DEF: (): CstNode => this.SUBRULE2(this.callResultSelector),
            });
          },
          GATE: () => this.isMethodCallAhead(),
        },
        {
          ALT: () => this.SUBRULE(this.arrayLiteral),
          GATE: () => this.LA(1).tokenType === tokens.LBracket,
        },
        // Structure initializer `(field := value, ...)` — must precede the
        // parenthesised-expression alternative below, which would otherwise
        // consume the `(` and then demand `)` at the `:=`.
        {
          ALT: () => this.SUBRULE(this.structInitializer),
          GATE: () => this.isStructInitializerAhead(),
        },
        // functionCall and variable both start with Identifier;
        // functionCall needs Ident( lookahead to disambiguate
        {
          ALT: (): void => {
            this.SUBRULE(this.functionCall);
            this.MANY3({
              GATE: (): boolean => this.isCallResultSelectorAhead(),
              DEF: (): CstNode => this.SUBRULE3(this.callResultSelector),
            });
          },
        },
        { ALT: () => this.SUBRULE(this.variable) },
        {
          ALT: () => {
            this.CONSUME(tokens.LParen);
            this.SUBRULE(this.expression);
            // `(a.b := x)`: an assignment inside an expression
            this.MANY6(() => {
              this.CONSUME(tokens.Assign);
              this.SUBRULE2(this.expression);
            });
            this.CONSUME(tokens.RParen);
          },
          GATE: () => this.LA(1).tokenType === tokens.LParen,
        },
      ],
      IGNORE_AMBIGUITIES: true,
    });
  });

  /**
   * instance.method(args) expression
   */
  public methodCall = this.RULE("methodCall", () => {
    this.SUBRULE(this.identifierOrKeyword); // instance name
    this.CONSUME(tokens.Dot);
    this.SUBRULE2(this.identifierOrKeyword); // method name
    this.CONSUME(tokens.LParen);
    this.OPTION(() => {
      this.SUBRULE(this.argumentList);
    });
    this.CONSUME(tokens.RParen);
    // Method chaining: .method2(args).method3(args)...
    this.MANY({
      GATE: () => this.isChainedMethodCallAhead(),
      DEF: () => this.SUBRULE(this.chainedMethodCall),
    });
  });

  /** `[`, `^`, or `.` and a name or bit number, follows a call: a selector of its result. */
  private isCallResultSelectorAhead(): boolean {
    const first = this.LA(1).tokenType;
    if (first === tokens.LBracket || first === tokens.Caret) return true;
    if (first !== tokens.Dot) return false;
    const next = this.LA(2).tokenType;
    return next === tokens.IntegerLiteral || NAME_TOKENS.has(next);
  }

  /** `.name(` follows: a chained method call, not a member of a call result. */
  private isChainedMethodCallAhead(): boolean {
    return (
      this.LA(1).tokenType === tokens.Dot &&
      this.LA(3).tokenType === tokens.LParen
    );
  }

  /**
   * Chained method call: .methodName(args)
   * Used inside methodCall/methodCallStatement for fluent interface patterns.
   */
  public chainedMethodCall = this.RULE("chainedMethodCall", () => {
    this.CONSUME(tokens.Dot);
    this.SUBRULE(this.identifierOrKeyword);
    this.CONSUME(tokens.LParen);
    this.OPTION(() => {
      this.SUBRULE(this.argumentList);
    });
    this.CONSUME(tokens.RParen);
  });

  /**
   * A selector after a call in an expression: `.M(args)`, `.member`, `.0`,
   * `[i, j]` or `^`. Member, subscript and `^` need the feature
   * call_result_access (checked in the analyzer); `.M(args)` is a chained method call.
   */
  public callResultSelector = this.RULE("callResultSelector", () => {
    this.OR({
      DEF: [
        {
          GATE: (): boolean => this.LA(1).tokenType === tokens.Caret,
          ALT: (): IToken => this.CONSUME(tokens.Caret),
        },
        {
          GATE: (): boolean => this.LA(1).tokenType === tokens.LBracket,
          ALT: (): void => {
            this.CONSUME(tokens.LBracket);
            this.AT_LEAST_ONE_SEP({
              SEP: tokens.Comma,
              DEF: () => this.SUBRULE(this.expression),
            });
            this.CONSUME(tokens.RBracket);
          },
        },
        {
          GATE: (): boolean => this.isChainedMethodCallAhead(),
          ALT: (): CstNode => this.SUBRULE(this.chainedMethodCall),
        },
        {
          ALT: (): void => {
            this.CONSUME(tokens.Dot);
            this.OR2({
              DEF: [
                { ALT: (): CstNode => this.SUBRULE(this.identifierOrKeyword) },
                { ALT: (): IToken => this.CONSUME(tokens.IntegerLiteral) },
              ],
              IGNORE_AMBIGUITIES: true,
            });
          },
        },
      ],
      IGNORE_AMBIGUITIES: true,
    });
  });

  /**
   * THIS.member or THIS.method(args) access; bare THIS^ is the own instance,
   * and bare THIS refers to it (e.g. passed into an interface-typed input).
   * `THIS^.member` is accepted here and gated by the feature self_caret in the analyzer.
   */
  public thisAccess = this.RULE("thisAccess", () => {
    this.CONSUME(tokens.THIS);
    this.OPTION(() => {
      this.OR([
        {
          // THIS^ (dereference - return self), optionally THIS^.member
          GATE: () => this.LA(1).tokenType === tokens.Caret,
          ALT: () => {
            this.CONSUME(tokens.Caret);
            this.OPTION3(() => this.SUBRULE2(this.selfMemberTail));
          },
        },
        {
          // THIS.member or THIS.method(args)
          ALT: () => this.SUBRULE(this.selfMemberTail),
        },
      ]);
    });
  });

  /** `.member`, `.member[.step...].method(args)` or `.method(args)` after THIS or THIS^. */
  public selfMemberTail = this.RULE("selfMemberTail", () => {
    this.CONSUME(tokens.Dot);
    this.SUBRULE(this.identifierOrKeyword);
    this.OPTION(() => {
      this.SUBRULE(this.memberSteps);
    });
    this.OPTION2({
      GATE: (): boolean => this.LA(1).tokenType === tokens.LParen,
      DEF: (): void => {
        this.CONSUME(tokens.LParen);
        this.OPTION3(() => this.SUBRULE(this.argumentList));
        this.CONSUME(tokens.RParen);
      },
    });
  });

  /**
   * SUPER.method(args) or SUPER.member (IEC), or the caret forms SUPER^(),
   * SUPER^.method(args) and SUPER^.member.
   */
  public superAccess = this.RULE("superAccess", () => {
    this.CONSUME(tokens.SUPER);
    this.OR([
      {
        GATE: () => this.LA(1).tokenType === tokens.Caret,
        ALT: () => {
          this.CONSUME(tokens.Caret);
          this.OR2([
            {
              // SUPER^() — parent body call
              GATE: () => this.LA(1).tokenType === tokens.LParen,
              ALT: () => {
                this.CONSUME(tokens.LParen);
                this.OPTION(() => this.SUBRULE(this.argumentList));
                this.CONSUME(tokens.RParen);
              },
            },
            {
              // SUPER^.method(args) or SUPER^.member
              ALT: () => this.SUBRULE(this.superMemberTail),
            },
          ]);
        },
      },
      {
        // SUPER.method(args) or SUPER.member
        ALT: () => this.SUBRULE2(this.superMemberTail),
      },
    ]);
  });

  /**
   * REF(variable) expression - get reference to a variable
   */
  public refExpression = this.RULE("refExpression", () => {
    this.CONSUME(tokens.REF);
    this.CONSUME(tokens.LParen);
    this.OR([
      {
        // `REF(F().a)`: parsed so the type checker refuses it (a temporary).
        GATE: (): boolean => this.isCallResultOperandAhead(),
        ALT: (): CstNode => this.SUBRULE(this.callResultTarget),
      },
      // `REF(THIS^)`, `REF(THIS.x)`: the own instance or one of its members
      {
        GATE: (): boolean => this.LA(1).tokenType === tokens.THIS,
        ALT: (): CstNode => this.SUBRULE(this.thisAccess),
      },
      // `REF(SUPER^.x)`: a base member
      {
        GATE: (): boolean => this.LA(1).tokenType === tokens.SUPER,
        ALT: (): CstNode => this.SUBRULE(this.superAccess),
      },
      { ALT: () => this.SUBRULE(this.variable) },
    ]);
    this.CONSUME(tokens.RParen);
  });

  /** A call that ends the statement: `r REF= f.M(1);`. */
  private isCallSourceAhead(): boolean {
    if (this.isSuperAhead()) return true;
    if (!this.isIdentifierToken(this.LA(1).tokenType)) return false;
    let depth = 0;
    for (let i = 2; i <= 200; i++) {
      const type = this.LA(i).tokenType;
      if (type === EOF) return false;
      if (type === tokens.Semicolon) {
        return this.LA(i - 1).tokenType === tokens.RParen;
      }
      if (type === tokens.LParen || type === tokens.LBracket) depth++;
      else if (type === tokens.RParen || type === tokens.RBracket) depth--;
      else if (
        depth === 0 &&
        type !== tokens.Dot &&
        type !== tokens.Caret &&
        !this.isIdentifierToken(type)
      ) {
        return false;
      }
    }
    return false;
  }

  /** A call followed by `.` or `[` before the `)` or `;` that ends this operand. */
  private isCallResultOperandAhead(): boolean {
    if (
      !this.isIdentifierToken(this.LA(1).tokenType) &&
      this.LA(1).tokenType !== tokens.THIS &&
      !this.isSuperAhead()
    ) {
      return false;
    }
    let depth = 0;
    let callClosed = false;
    for (let i = 1; i <= 200; i++) {
      const type = this.LA(i).tokenType;
      if (type === EOF || type === tokens.Semicolon) return false;
      if (type === tokens.LParen || type === tokens.LBracket) {
        if (depth === 0 && type === tokens.LBracket && callClosed) return true;
        depth++;
      } else if (type === tokens.RParen || type === tokens.RBracket) {
        if (depth === 0) return false;
        depth--;
        callClosed = depth === 0 && type === tokens.RParen;
      } else if (depth === 0) {
        if (callClosed && (type === tokens.Dot || type === tokens.Caret)) {
          return true;
        }
        callClosed = false;
      }
    }
    return false;
  }

  /**
   * DREF(expression) expression - dereference a reference
   */
  public drefExpression = this.RULE("drefExpression", () => {
    this.CONSUME(tokens.DREF);
    this.CONSUME(tokens.LParen);
    this.SUBRULE(this.expression);
    this.CONSUME(tokens.RParen);
  });

  /**
   * __NEW(dataType) or __NEW(dataType, expression) - allocate dynamic memory
   */
  public newExpression = this.RULE("newExpression", () => {
    this.CONSUME(tokens.__NEW);
    this.CONSUME(tokens.LParen);
    this.SUBRULE(this.dataType);
    // The FB_init inputs of the block, `__NEW(FB_A(p := 1))`
    this.OPTION2(() => this.SUBRULE(this.fbInitArguments));
    this.OPTION(() => {
      this.CONSUME(tokens.Comma);
      this.SUBRULE(this.expression);
    });
    this.CONSUME(tokens.RParen);
  });

  /**
   * Variable reference (with optional array subscripts and field access), by
   * name or by direct address (`%IW6`)
   */
  public variable = this.RULE("variable", () => {
    this.OR2([
      {
        ALT: (): void => {
          this.SUBRULE(this.identifierOrKeyword);
        },
      },
      {
        ALT: (): void => {
          this.CONSUME(tokens.DirectAddress);
        },
      },
    ]);
    this.MANY(() => {
      this.OR([
        {
          ALT: () => {
            this.CONSUME(tokens.LBracket);
            this.AT_LEAST_ONE_SEP({
              SEP: tokens.Comma,
              DEF: () => this.SUBRULE(this.expression),
            });
            this.CONSUME(tokens.RBracket);
          },
        },
        {
          ALT: () => {
            this.CONSUME(tokens.Dot);
            this.OR3({
              DEF: [
                { ALT: () => this.SUBRULE2(this.identifierOrKeyword) },
                // Bit access: var.0, var.31
                { ALT: () => this.CONSUME(tokens.IntegerLiteral) },
              ],
              IGNORE_AMBIGUITIES: true,
            });
          },
        },
        {
          ALT: () => {
            this.CONSUME(tokens.Caret);
          },
        },
      ]);
    });
  });

  /**
   * Function or FB call
   */
  public functionCall = this.RULE("functionCall", () => {
    this.SUBRULE(this.identifierOrKeyword);
    this.CONSUME(tokens.LParen);
    this.OPTION(() => {
      this.SUBRULE(this.argumentList);
    });
    this.CONSUME(tokens.RParen);
  });

  /**
   * Argument list for function calls
   */
  public argumentList = this.RULE("argumentList", () => {
    this.SUBRULE(this.argument);
    this.MANY({
      GATE: (): boolean =>
        this.LA(1).tokenType === tokens.Comma &&
        this.LA(2).tokenType !== tokens.RParen,
      DEF: (): void => {
        this.CONSUME(tokens.Comma);
        this.SUBRULE2(this.argument);
      },
    });
    // TwinCAT/CODESYS allows a trailing comma before the closing parenthesis.
    this.OPTION({
      GATE: (): boolean => this.LA(1).tokenType === tokens.Comma,
      DEF: (): void => {
        this.CONSUME2(tokens.Comma);
      },
    });
  });

  /**
   * Single argument (positional or named). A named argument may omit its
   * value (`X := ,`, `Y => )`), and `NOT` may stand before an output's name.
   */
  public argument = this.RULE("argument", () => {
    this.OR([
      {
        GATE: (): boolean =>
          this.isNamedArgumentAhead() || this.isNegatedOutputAhead(),
        ALT: (): void => {
          this.OPTION2({
            GATE: (): boolean => this.isNegatedOutputAhead(),
            DEF: (): IToken => this.CONSUME(tokens.NOT),
          });
          this.SUBRULE(this.identifierOrKeyword);
          this.OR2([
            { ALT: () => this.CONSUME(tokens.Assign) },
            { ALT: () => this.CONSUME(tokens.OutputAssign) },
          ]);
          this.OPTION(() => this.SUBRULE(this.expression));
        },
      },
      {
        ALT: (): void => {
          this.SUBRULE2(this.expression);
        },
      },
    ]);
  });

  /**
   * Literal value
   */
  public literal = this.RULE("literal", () => {
    this.OR([
      { ALT: () => this.CONSUME(tokens.TRUE) },
      { ALT: () => this.CONSUME(tokens.FALSE) },
      { ALT: () => this.CONSUME(tokens.TypedLiteral) },
      { ALT: () => this.CONSUME(tokens.IntegerLiteral) },
      { ALT: () => this.CONSUME(tokens.RealLiteral) },
      { ALT: () => this.CONSUME(tokens.StringLiteral) },
      { ALT: () => this.CONSUME(tokens.WideStringLiteral) },
      { ALT: (): IToken => this.CONSUME(tokens.CharLiteral) },
      { ALT: (): IToken => this.CONSUME(tokens.TypedStringLiteral) },
      { ALT: () => this.CONSUME(tokens.TimeLiteral) },
      { ALT: () => this.CONSUME(tokens.DateLiteral) },
      { ALT: () => this.CONSUME(tokens.TimeOfDayLiteral) },
      { ALT: () => this.CONSUME(tokens.DateTimeLiteral) },
      { ALT: () => this.CONSUME(tokens.NULL) },
    ]);
  });

  // ==========================================================================
  // Test file rules (used only when parsing test files)
  // ==========================================================================

  /**
   * Top-level rule for test files: at most one SETUP and one TEARDOWN, and
   * TEST blocks, in any order
   */
  public testFile = this.RULE("testFile", () => {
    const seen = new Set<string>();
    const once = (): void => {
      this.ACTION(() => {
        const at = this.LA(1);
        const name = at.image.toUpperCase();
        if (seen.has(name)) {
          this.refuse(
            `A test file has one ${name}: this is a second one. Put their statements into one ${name} block`,
            at,
          );
        }
        seen.add(name);
      });
    };
    this.MANY(() => {
      this.OR([
        {
          ALT: () => {
            once();
            this.SUBRULE(this.setupBlock);
          },
        },
        {
          ALT: () => {
            once();
            this.SUBRULE(this.teardownBlock);
          },
        },
        { ALT: () => this.SUBRULE(this.testCase) },
      ]);
    });
  });

  /**
   * SETUP ... END_SETUP block with optional VAR declarations and statements
   */
  public setupBlock = this.RULE("setupBlock", () => {
    this.CONSUME(tokens.SETUP);
    this.MANY(() => {
      this.SUBRULE(this.varBlock);
    });
    this.SUBRULE(this.testStatementList);
    this.CONSUME(tokens.END_SETUP);
  });

  /**
   * TEARDOWN ... END_TEARDOWN block
   */
  public teardownBlock = this.RULE("teardownBlock", () => {
    this.CONSUME(tokens.TEARDOWN);
    this.SUBRULE(this.testStatementList);
    this.CONSUME(tokens.END_TEARDOWN);
  });

  /**
   * Individual TEST block
   */
  public testCase = this.RULE("testCase", () => {
    this.CONSUME(tokens.TEST);
    // Test name, in single or double quotes
    this.OR([
      { ALT: (): IToken => this.CONSUME(tokens.StringLiteral) },
      { ALT: (): IToken => this.CONSUME(tokens.WideStringLiteral) },
    ]);
    this.MANY(() => {
      this.SUBRULE(this.varBlock);
    });
    this.SUBRULE(this.testStatementList);
    this.CONSUME(tokens.END_TEST);
  });

  /**
   * List of statements inside a test block (includes assert calls)
   */
  public testStatementList = this.RULE("testStatementList", () => {
    this.MANY(() => {
      this.SUBRULE(this.testStatement);
    });
  });

  /**
   * Single statement inside a test block: assert call, mock statement, or regular statement
   */
  public testStatement = this.RULE("testStatement", () => {
    this.OR({
      DEF: [
        {
          ALT: () => this.SUBRULE(this.assertCall),
          GATE: () => this.isAssertAhead(),
        },
        {
          ALT: () => this.SUBRULE(this.advanceTimeStatement),
          GATE: () => this.LA(1).tokenType === tokens.ADVANCE_TIME,
        },
        {
          ALT: () => this.SUBRULE(this.mockVerifyStatement),
          GATE: () => this.isMockVerifyAhead(),
        },
        {
          ALT: () => this.SUBRULE(this.mockStatement),
          GATE: () => this.isMockAhead(),
        },
        { ALT: () => this.SUBRULE(this.statement) },
      ],
      IGNORE_AMBIGUITIES: true,
    });
  });

  /**
   * ADVANCE_TIME(expression) ; - Advance scan-cycle time in tests
   */
  public advanceTimeStatement = this.RULE("advanceTimeStatement", () => {
    this.CONSUME(tokens.ADVANCE_TIME);
    this.CONSUME(tokens.LParen);
    this.SUBRULE(this.expression);
    this.CONSUME(tokens.RParen);
    this.CONSUME(tokens.Semicolon);
  });

  /**
   * Assert function call (all assert types)
   */
  public assertCall = this.RULE("assertCall", () => {
    this.OR([
      { ALT: () => this.CONSUME(tokens.ASSERT_EQ) },
      { ALT: () => this.CONSUME(tokens.ASSERT_NEQ) },
      { ALT: () => this.CONSUME(tokens.ASSERT_TRUE) },
      { ALT: () => this.CONSUME(tokens.ASSERT_FALSE) },
      { ALT: () => this.CONSUME(tokens.ASSERT_GT) },
      { ALT: () => this.CONSUME(tokens.ASSERT_LT) },
      { ALT: () => this.CONSUME(tokens.ASSERT_GE) },
      { ALT: () => this.CONSUME(tokens.ASSERT_LE) },
      { ALT: () => this.CONSUME(tokens.ASSERT_NEAR) },
    ]);
    this.CONSUME(tokens.LParen);
    this.SUBRULE(this.expression);
    this.MANY(() => {
      this.CONSUME(tokens.Comma);
      this.SUBRULE2(this.expression);
    });
    this.CONSUME(tokens.RParen);
    this.CONSUME(tokens.Semicolon);
  });

  /** The token the parser stands before. */
  nextToken(): IToken {
    return this.LA(1);
  }

  /**
   * Lookahead helper to detect if next token is an ASSERT_* keyword
   */
  private isAssertAhead(): boolean {
    const t = this.LA(1).tokenType;
    return (
      t === tokens.ASSERT_EQ ||
      t === tokens.ASSERT_NEQ ||
      t === tokens.ASSERT_TRUE ||
      t === tokens.ASSERT_FALSE ||
      t === tokens.ASSERT_GT ||
      t === tokens.ASSERT_LT ||
      t === tokens.ASSERT_GE ||
      t === tokens.ASSERT_LE ||
      t === tokens.ASSERT_NEAR
    );
  }

  // ==========================================================================
  // Mock framework rules (used only when parsing test files)
  // ==========================================================================

  /**
   * Mock statement: MOCK instance.path ; or MOCK_FUNCTION FuncName RETURNS expr ;
   */
  public mockStatement = this.RULE("mockStatement", () => {
    this.OR([
      {
        // MOCK_FUNCTION [Library.]FuncName RETURNS expression ;
        ALT: () => {
          this.CONSUME(tokens.MOCK_FUNCTION);
          this.CONSUME(tokens.Identifier);
          this.MANY(() => {
            this.CONSUME(tokens.Dot);
            this.SUBRULE(this.identifierOrKeyword);
          });
          this.CONSUME(tokens.RETURNS);
          this.SUBRULE(this.expression);
          this.CONSUME(tokens.Semicolon);
        },
        GATE: () => this.LA(1).tokenType === tokens.MOCK_FUNCTION,
      },
      {
        // MOCK instance.path ;
        ALT: () => {
          this.CONSUME2(tokens.MOCK);
          this.SUBRULE(this.variable);
          this.CONSUME2(tokens.Semicolon);
        },
      },
    ]);
  });

  /**
   * Mock verification statements
   */
  public mockVerifyStatement = this.RULE("mockVerifyStatement", () => {
    this.OR([
      {
        // MOCK_VERIFY_CALL_COUNT(instance.path, count);
        ALT: () => {
          this.CONSUME(tokens.MOCK_VERIFY_CALL_COUNT);
          this.CONSUME(tokens.LParen);
          this.SUBRULE(this.variable);
          this.CONSUME(tokens.Comma);
          this.SUBRULE(this.expression);
          this.CONSUME(tokens.RParen);
          this.CONSUME(tokens.Semicolon);
        },
        GATE: () => this.LA(1).tokenType === tokens.MOCK_VERIFY_CALL_COUNT,
      },
      {
        // MOCK_VERIFY_CALLED(instance.path);
        ALT: () => {
          this.CONSUME2(tokens.MOCK_VERIFY_CALLED);
          this.CONSUME2(tokens.LParen);
          this.SUBRULE2(this.variable);
          this.CONSUME2(tokens.RParen);
          this.CONSUME2(tokens.Semicolon);
        },
      },
    ]);
  });

  /**
   * Lookahead helper to detect MOCK or MOCK_FUNCTION
   */
  private isMockAhead(): boolean {
    const t = this.LA(1).tokenType;
    return t === tokens.MOCK || t === tokens.MOCK_FUNCTION;
  }

  /**
   * Lookahead helper to detect MOCK_VERIFY_CALLED or MOCK_VERIFY_CALL_COUNT
   */
  private isMockVerifyAhead(): boolean {
    const t = this.LA(1).tokenType;
    return (
      t === tokens.MOCK_VERIFY_CALLED || t === tokens.MOCK_VERIFY_CALL_COUNT
    );
  }
}

let sourceParserInstance: STParser | undefined;

/**
 * Singleton parser instance for source files, built on first use as the one
 * for test files is.
 *
 * @returns The shared source-file parser
 */
export function getParser(): STParser {
  sourceParserInstance ??= new STParser();
  return sourceParserInstance;
}

let testParserInstance: STParser | undefined;

/**
 * Singleton parser instance for test files, built on first use.
 * Uses the test token list which includes TEST/END_TEST/ASSERT_* tokens.
 * Construction runs chevrotain's self-analysis, so it is deferred until a
 * test file is parsed instead of paid on every module load.
 *
 * @returns The shared test-file parser
 */
export function getTestParser(): STParser {
  testParserInstance ??= new STParser(tokens.allTestTokens);
  return testParserInstance;
}

/** Dialect features the parser itself reads. */
export interface ParseOptions {
  /** Feature global_scope_operator. */
  globalScopeOperator?: boolean;
  /** Feature repeated_semicolons. */
  repeatedSemicolons?: boolean;
  /** Feature case_else_anywhere. */
  caseElseAnywhere?: boolean;
  /** Feature for_any_variable. */
  forAnyVariable?: boolean;
}

/** `error` with the feature that accepts the form, read by toCompileErrors. */
function suggesting(
  error: IRecognitionException,
  feature: FeatureDef,
): IRecognitionException {
  return Object.assign(error, { suggestion: acceptedWith(feature) });
}

/** Name the keyword meant by `ENDIF`, `END IF` or `ELSEIF` at `error` or just before it. */
function suggestKeyword(
  error: IRecognitionException & { previousToken?: IToken },
  input: IToken[],
): void {
  const next =
    error.token.image.toUpperCase() === "END"
      ? input[input.indexOf(error.token) + 1]
      : undefined;
  const suggestion =
    misspelledKeyword(error.token, next) ??
    misspelledKeyword(error.previousToken);
  if (suggestion !== undefined && !("suggestion" in error)) {
    Object.assign(error, { suggestion });
  }
}

/**
 * Give each of `errors` the token before its own in `input`: an error found by
 * skipping tokens in a repetition names the last one skipped instead.
 */
function setPreviousTokens(
  errors: ReadonlyArray<IRecognitionException & { previousToken?: IToken }>,
  input: readonly IToken[],
): void {
  const before = new Map(input.map((token, i) => [token, input[i - 1]]));
  for (const error of errors) {
    const previous = before.get(error.token);
    if (previous !== undefined) error.previousToken = previous;
  }
}

/**
 * The errors of `parser` over `input`, each at a form a feature would accept
 * with that feature named (a leading dot, a label after ELSE in a CASE), or at
 * a misspelled keyword with the keyword named.
 */
function withFeatureNames(
  parser: STParser,
  input: IToken[],
  options: ParseOptions,
): IRecognitionException[] {
  const { errors } = parser;
  if (errors.length === 0) return errors;
  setPreviousTokens(errors, input);
  const dots = new Set(
    options.globalScopeOperator === true
      ? []
      : takeGlobalScopeDots(input).dots.values(),
  );
  for (const error of errors) {
    const feature = dots.has(error.token)
      ? FEATURES.global_scope_operator
      : parser.labelsAfterElse.has(error.token)
        ? FEATURES.case_else_anywhere
        : undefined;
    if (feature !== undefined) suggesting(error, feature);
    else suggestKeyword(error, input);
  }
  return errors;
}

/** Whether `e` is the overflow of the call stack in a parse of deep nesting. */
export function nestedTooDeeply(e: unknown): boolean {
  return e instanceof RangeError && /call stack/i.test(e.message);
}

/** The CST `rule` of `parser` gives, or the one error of a source nested too deeply, where the parse stopped. */
function parseNested(
  parser: STParser,
  rule: () => CstNode,
): { cst: CstNode | null; tooDeep?: unknown[] } {
  try {
    return { cst: rule() };
  } catch (e) {
    if (!nestedTooDeeply(e)) throw e;
    const message =
      "Nested too deeply to be compiled: split the expression or statement here into several";
    return { cst: null, tooDeep: [{ message, token: parser.nextToken() }] };
  }
}

/**
 * Parse ST source code into a CST.
 *
 * The lexer skips characters it cannot match and still yields the other
 * tokens, so a lexer error does not stop parsing: the result carries the
 * lexer errors followed by the parser's, and the CST of what was recognised.
 *
 * @param source - The ST source code to parse
 * @param options - The dialect features that change what parses
 * @returns Parse result with CST, any errors (lexer errors first), the
 *   skipped pragma tokens and the lexer's tokens (offsets into `source`)
 */
export function parse(
  source: string,
  options: ParseOptions = {},
): {
  cst: CstNode | null;
  errors: unknown[];
  pragmas: IToken[];
  tokens: IToken[];
  /** The leading dots taken out (feature global_scope_operator), for markGlobalScopeDots. */
  globalDots: ReadonlyMap<string, IToken>;
} {
  const lexResult = tokens.tokenize(source);
  const named = tokens.withStrayOperators(
    lexResult,
    keywordsAsNames(lexResult.tokens),
  );
  const scoped =
    options.globalScopeOperator === true
      ? takeGlobalScopeDots(named)
      : { tokens: named, dots: new Map<string, IToken>() };

  const parser = getParser();
  parser.input = scoped.tokens;
  parser.repeatedSemicolons = options.repeatedSemicolons === true;
  parser.caseElseAnywhere = options.caseElseAnywhere === true;
  parser.forAnyVariable = options.forAnyVariable === true;
  parser.labelsAfterElse.clear();
  parser.refusals = [];
  const { cst, tooDeep } = parseNested(parser, () => parser.compilationUnit());

  return {
    cst,
    errors: [
      ...tokens.missingQuoteErrors(lexResult, parser.errors),
      ...lexResult.errors,
      ...(tooDeep ?? [
        ...tokens.withoutStrayFollowers(
          lexResult,
          withFeatureNames(parser, named, options),
        ),
        ...parser.refusals,
      ]),
    ],
    pragmas: lexResult.groups[tokens.PRAGMA_GROUP] ?? [],
    tokens: lexResult.tokens,
    globalDots: scoped.dots,
  };
}

/**
 * Parse a test file into a CST using the test lexer/parser. Like
 * {@link parse}, it keeps parsing after lexer errors.
 *
 * @param source - The test file source code to parse
 * @param options - The dialect features that change what parses
 * @returns Parse result with CST, any errors, the skipped pragma tokens and
 *   the lexer's tokens
 */
export function parseTestSource(
  source: string,
  options: ParseOptions = {},
): {
  cst: CstNode | null;
  errors: unknown[];
  pragmas: IToken[];
  tokens: IToken[];
  /** The leading dots taken out, as of {@link parse}. */
  globalDots: ReadonlyMap<string, IToken>;
} {
  const lexResult = tokens.tokenizeTest(source);
  const words = testWordsAsNames(lexResult.tokens);
  const named = tokens.withStrayOperators(lexResult, keywordsAsNames(words));
  const scoped =
    options.globalScopeOperator === true
      ? takeGlobalScopeDots(named)
      : { tokens: named, dots: new Map<string, IToken>() };

  const testParser = getTestParser();
  testParser.input = scoped.tokens;
  testParser.repeatedSemicolons = options.repeatedSemicolons === true;
  testParser.caseElseAnywhere = options.caseElseAnywhere === true;
  testParser.forAnyVariable = options.forAnyVariable === true;
  testParser.labelsAfterElse.clear();
  testParser.refusals = [];
  const { cst, tooDeep } = parseNested(testParser, () => testParser.testFile());
  // What the parser reports from an unfinished statement on follows from it
  const unfinished =
    testParser.errors.length > 0 ? unfinishedTestStatement(words) : undefined;
  const reported = tokens.withoutStrayFollowers(
    lexResult,
    withFeatureNames(testParser, named, options),
  );
  const parserErrors =
    unfinished === undefined
      ? reported
      : [
          ...reported.filter((e) => e.token.startOffset < unfinished.start),
          unfinished,
        ];

  return {
    cst,
    errors: [
      ...tokens.missingQuoteErrors(lexResult, testParser.errors),
      ...lexResult.errors,
      ...(tooDeep ?? [...parserErrors, ...testParser.refusals]),
    ],
    pragmas: lexResult.groups[tokens.PRAGMA_GROUP] ?? [],
    tokens: lexResult.tokens,
    globalDots: scoped.dots,
  };
}
