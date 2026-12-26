(* TwinCAT 3 standard library: counters. They count WORD values, past PV up to 65535 and down to 0. *)

FUNCTION_BLOCK CTU
  VAR_INPUT
    CU : BOOL;
    RESET : BOOL;
    PV : WORD;
  END_VAR
  VAR_OUTPUT
    Q : BOOL;
    CV : WORD;
  END_VAR
  VAR
    CU_T : R_TRIG;
  END_VAR
  CU_T(CLK := CU);
  IF RESET THEN
    CV := 0;
  ELSIF CU_T.Q AND (CV < 16#FFFF) THEN
    CV := CV + 1;
  END_IF;
  Q := (CV >= PV);
END_FUNCTION_BLOCK

FUNCTION_BLOCK CTD
  VAR_INPUT
    CD : BOOL;
    LOAD : BOOL;
    PV : WORD;
  END_VAR
  VAR_OUTPUT
    Q : BOOL;
    CV : WORD;
  END_VAR
  VAR
    CD_T : R_TRIG;
  END_VAR
  CD_T(CLK := CD);
  IF LOAD THEN
    CV := PV;
  ELSIF CD_T.Q AND (CV > 0) THEN
    CV := CV - 1;
  END_IF;
  Q := (CV <= 0);
END_FUNCTION_BLOCK

FUNCTION_BLOCK CTUD
  VAR_INPUT
    CU : BOOL;
    CD : BOOL;
    RESET : BOOL;
    LOAD : BOOL;
    PV : WORD;
  END_VAR
  VAR_OUTPUT
    QU : BOOL;
    QD : BOOL;
    CV : WORD;
  END_VAR
  VAR
    CU_T : R_TRIG;
    CD_T : R_TRIG;
  END_VAR
  CU_T(CLK := CU);
  CD_T(CLK := CD);
  IF RESET THEN
    CV := 0;
  ELSIF LOAD THEN
    CV := PV;
  ELSIF NOT (CU_T.Q AND CD_T.Q) THEN
    IF CU_T.Q AND (CV < 16#FFFF) THEN
      CV := CV + 1;
    ELSIF CD_T.Q AND (CV > 0) THEN
      CV := CV - 1;
    END_IF;
  END_IF;
  QU := (CV >= PV);
  QD := (CV <= 0);
END_FUNCTION_BLOCK
