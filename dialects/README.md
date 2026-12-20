# Dialect profile backups

This folder holds backup copies of external vendor add-on dialect profiles.
They are **not built-in profiles**: the compiler only builds in `iec-3` and the
default feature set. Load a profile as input data with `--dialect-file`,
`--dialect-path` or the library API (`dialectFiles` / `dialect` object plus
`nodeDialectIO`).

- `twincat3.json` — TwinCAT 3 add-on profile, a backup of the profile shipped
  by TC_PLC_Toolkit (`resources/dialects/twincat3.json`), including the S21
  default-set feature ids.

Examples:

```bash
strucpp main.st -o main.cpp --dialect-file dialects/twincat3.json
strucpp main.st -o main.cpp --dialect-path dialects --dialect twincat3
```

The switchable feature ids and their descriptors are listed in
`docs/DIALECT_FEATURES.md`. The TwinCAT profile lists TwinCAT-specific feature ids only; IEC-common
behaviour (`METHOD`/`PROPERTY INTERNAL`, default variable initialization,
unqualified enum members) stays in the built-in `iec-3` profile. `conditional_return` is CODESYS-specific and is not
part of this TwinCAT backup.
