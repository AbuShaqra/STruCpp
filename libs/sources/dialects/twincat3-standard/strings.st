(* TwinCAT 3 standard library: strings. Texts hold up to 255 characters. *)

(* Number of characters *)
FUNCTION LEN : INT
VAR_INPUT
    STR : STRING(255);
END_VAR
    WHILE LEN < 255 AND_THEN STR[LEN] <> 0 DO
        LEN := LEN + 1;
    END_WHILE;
END_FUNCTION

(* The first SIZE characters *)
FUNCTION LEFT : STRING(255)
VAR_INPUT
    STR : STRING(255);
    SIZE : INT;
END_VAR
    LEFT := MID(STR, SIZE, 1);
END_FUNCTION

(* The last SIZE characters *)
FUNCTION RIGHT : STRING(255)
VAR_INPUT
    STR : STRING(255);
    SIZE : INT;
END_VAR
VAR
    count : INT;
END_VAR
    count := MIN(SIZE, LEN(STR));
    RIGHT := MID(STR, count, LEN(STR) - count + 1);
END_FUNCTION

(* LEN characters from position POS; the first character has position 1. None from a position below 1. *)
FUNCTION MID : STRING(255)
VAR_INPUT
    STR : STRING(255);
    LEN : INT;
    POS : INT;
END_VAR
VAR
    count : INT;
    from : INT;
END_VAR
    from := POS - 1;
    WHILE from >= 0 AND_THEN count < LEN AND_THEN from < 255 AND_THEN STR[from] <> 0 DO
        MID[count] := STR[from];
        count := count + 1;
        from := from + 1;
    END_WHILE;
    MID[count] := 0;
END_FUNCTION

(* STR1 followed by STR2, cut at 255 characters *)
FUNCTION CONCAT : STRING(255)
VAR_INPUT
    STR1 : STRING(255);
    STR2 : STRING(255);
END_VAR
VAR
    count : INT;
    from : INT;
END_VAR
    CONCAT := STR1;
    count := LEN(STR1);
    WHILE count < 255 AND_THEN STR2[from] <> 0 DO
        CONCAT[count] := STR2[from];
        count := count + 1;
        from := from + 1;
    END_WHILE;
    CONCAT[count] := 0;
END_FUNCTION

(* STR1 with STR2 after its first POS characters; STR1 where it has fewer *)
FUNCTION INSERT : STRING(255)
VAR_INPUT
    STR1 : STRING(255);
    STR2 : STRING(255);
    POS : INT;
END_VAR
    IF POS < 0 OR POS > LEN(STR1) THEN
        INSERT := STR1;
        RETURN;
    END_IF;
    INSERT := CONCAT(CONCAT(LEFT(STR1, POS), STR2), MID(STR1, 255, POS + 1));
END_FUNCTION

(* STR without LEN characters from position POS. Position 0 is the place before the first character. *)
FUNCTION DELETE : STRING(255)
VAR_INPUT
    STR : STRING(255);
    LEN : INT;
    POS : INT;
END_VAR
    IF LEN < 1 OR POS < 0 OR POS > 255 THEN
        DELETE := STR;
        RETURN;
    END_IF;
    DELETE := CONCAT(LEFT(STR, POS - 1), MID(STR, 255, POS + MIN(LEN, 256)));
END_FUNCTION

(* STR1 with STR2 in place of L characters from position P, up to one past its end. Position 0 is the place before the first character. *)
FUNCTION REPLACE : STRING(255)
VAR_INPUT
    STR1 : STRING(255);
    STR2 : STRING(255);
    L : INT;
    P : INT;
END_VAR
    IF L < 1 OR P < 0 OR P + MIN(L, 2) < 2 OR P > LEN(STR1) + 1 THEN
        REPLACE := STR1;
        RETURN;
    END_IF;
    REPLACE := CONCAT(CONCAT(LEFT(STR1, P - 1), STR2), MID(STR1, 255, P + MIN(L, 256)));
END_FUNCTION

(* Position of the first STR2 in STR1, 0 if there is none *)
FUNCTION FIND : INT
VAR_INPUT
    STR1 : STRING(255);
    STR2 : STRING(255);
END_VAR
VAR
    start : INT;
    count : INT;
    length : INT;
    last : INT;
END_VAR
    length := LEN(STR2);
    IF length = 0 THEN
        RETURN;
    END_IF;
    last := LEN(STR1) - length;
    FOR start := 0 TO last DO
        count := 0;
        WHILE count < length AND_THEN STR1[start + count] = STR2[count] DO
            count := count + 1;
        END_WHILE;
        IF count = length THEN
            FIND := start + 1;
            RETURN;
        END_IF;
    END_FOR;
END_FUNCTION

(* Number of characters *)
FUNCTION WLEN : INT
VAR_INPUT
    STR : WSTRING(255);
END_VAR
    WHILE WLEN < 255 AND_THEN STR[WLEN] <> 0 DO
        WLEN := WLEN + 1;
    END_WHILE;
END_FUNCTION

(* The first SIZE characters *)
FUNCTION WLEFT : WSTRING(255)
VAR_INPUT
    STR : WSTRING(255);
    SIZE : INT;
END_VAR
    WLEFT := WMID(STR, SIZE, 1);
END_FUNCTION

(* The last SIZE characters *)
FUNCTION WRIGHT : WSTRING(255)
VAR_INPUT
    STR : WSTRING(255);
    SIZE : INT;
END_VAR
VAR
    count : INT;
END_VAR
    count := MIN(SIZE, WLEN(STR));
    WRIGHT := WMID(STR, count, WLEN(STR) - count + 1);
END_FUNCTION

(* LEN characters from position POS; the first character has position 1. None from a position below 1. *)
FUNCTION WMID : WSTRING(255)
VAR_INPUT
    STR : WSTRING(255);
    LEN : INT;
    POS : INT;
END_VAR
VAR
    count : INT;
    from : INT;
END_VAR
    from := POS - 1;
    WHILE from >= 0 AND_THEN count < LEN AND_THEN from < 255 AND_THEN STR[from] <> 0 DO
        WMID[count] := STR[from];
        count := count + 1;
        from := from + 1;
    END_WHILE;
    WMID[count] := 0;
END_FUNCTION

(* STR1 followed by STR2, cut at 255 characters *)
FUNCTION WCONCAT : WSTRING(255)
VAR_INPUT
    STR1 : WSTRING(255);
    STR2 : WSTRING(255);
END_VAR
VAR
    count : INT;
    from : INT;
END_VAR
    WCONCAT := STR1;
    count := WLEN(STR1);
    WHILE count < 255 AND_THEN STR2[from] <> 0 DO
        WCONCAT[count] := STR2[from];
        count := count + 1;
        from := from + 1;
    END_WHILE;
    WCONCAT[count] := 0;
END_FUNCTION

(* STR1 with STR2 after its first POS characters; STR1 where it has fewer *)
FUNCTION WINSERT : WSTRING(255)
VAR_INPUT
    STR1 : WSTRING(255);
    STR2 : WSTRING(255);
    POS : INT;
END_VAR
    IF POS < 0 OR POS > WLEN(STR1) THEN
        WINSERT := STR1;
        RETURN;
    END_IF;
    WINSERT := WCONCAT(WCONCAT(WLEFT(STR1, POS), STR2), WMID(STR1, 255, POS + 1));
END_FUNCTION

(* STR without LEN characters from position POS. Position 0 is the place before the first character. *)
FUNCTION WDELETE : WSTRING(255)
VAR_INPUT
    STR : WSTRING(255);
    LEN : INT;
    POS : INT;
END_VAR
    IF LEN < 1 OR POS < 0 OR POS > 255 THEN
        WDELETE := STR;
        RETURN;
    END_IF;
    WDELETE := WCONCAT(WLEFT(STR, POS - 1), WMID(STR, 255, POS + MIN(LEN, 256)));
END_FUNCTION

(* STR1 with STR2 in place of L characters from position P, up to one past its end. Position 0 is the place before the first character. *)
FUNCTION WREPLACE : WSTRING(255)
VAR_INPUT
    STR1 : WSTRING(255);
    STR2 : WSTRING(255);
    L : INT;
    P : INT;
END_VAR
    IF L < 1 OR P < 0 OR P + MIN(L, 2) < 2 OR P > WLEN(STR1) + 1 THEN
        WREPLACE := STR1;
        RETURN;
    END_IF;
    WREPLACE := WCONCAT(WCONCAT(WLEFT(STR1, P - 1), STR2), WMID(STR1, 255, P + MIN(L, 256)));
END_FUNCTION

(* Position of the first STR2 in STR1, 0 if there is none *)
FUNCTION WFIND : INT
VAR_INPUT
    STR1 : WSTRING(255);
    STR2 : WSTRING(255);
END_VAR
VAR
    start : INT;
    count : INT;
    length : INT;
    last : INT;
END_VAR
    length := WLEN(STR2);
    IF length = 0 THEN
        RETURN;
    END_IF;
    last := WLEN(STR1) - length;
    FOR start := 0 TO last DO
        count := 0;
        WHILE count < length AND_THEN STR1[start + count] = STR2[count] DO
            count := count + 1;
        END_WHILE;
        IF count = length THEN
            WFIND := start + 1;
            RETURN;
        END_IF;
    END_FOR;
END_FUNCTION
