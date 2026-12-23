// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/** The least and the greatest value of each integer and bit-string type but BOOL. */
export const INTEGER_RANGES: Readonly<
  Record<string, readonly [bigint, bigint]>
> = {
  SINT: [-128n, 127n],
  INT: [-32768n, 32767n],
  DINT: [-2147483648n, 2147483647n],
  LINT: [-9223372036854775808n, 9223372036854775807n],
  USINT: [0n, 255n],
  UINT: [0n, 65535n],
  UDINT: [0n, 4294967295n],
  ULINT: [0n, 18446744073709551615n],
  BYTE: [0n, 255n],
  WORD: [0n, 65535n],
  DWORD: [0n, 4294967295n],
  LWORD: [0n, 18446744073709551615n],
};
